// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh — verified anchor-membership index (R03 / 2fa22124).
//
// Replaces flawed lexicographic range comparisons (build-trust.mjs) and timestamp-only
// partition matching (attest-release.mjs) with cryptographic, ledger-order leaf-slice
// verification:
//   1. Parse trailing metadata via the canonical parseAnchorPartitionMeta parser.
//   2. Locate the anchor's exact contiguous leaf slice [range[0]..range[1]] in ledger order
//      (bounded by eventCount/count when present).
//   3. Recompute the partition Merkle root (sha256-merkle-v1 or RFC-6962 sha256-merkle-v2;
//      unknown algorithms fail closed) and verify exact equality with meta.merkleRoot.
//   4. Verify the anchor event's signer trust, signature, and ledger-order key window via
//      isBundledTrustedAnchorEvent (plus optional allowedAnchorKinds check).
//   5. Index exact verified leaf hashes -> earliest verified anchor event.

import crypto from "node:crypto";
import { parseAnchorPartitionMeta } from "./anchor-notes.mjs";
import { createAnchorTrustContext, isBundledTrustedAnchorEvent } from "./key-window.mjs";

const HEX64_RE = /^[0-9a-fA-F]{64}$/;
const V2_LEAF_PREFIX = Buffer.from([0x00]);
const V2_NODE_PREFIX = Buffer.from([0x01]);

export function merkleRootV1(leavesHex) {
  if (!Array.isArray(leavesHex) || leavesHex.length === 0) {
    throw new Error("merkleRootV1: leavesHex must be a non-empty array");
  }
  let level = leavesHex.map((h) => Buffer.from(h, "hex"));
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : level[i];
      next.push(crypto.createHash("sha256").update(Buffer.concat([left, right])).digest());
    }
    level = next;
  }
  return level[0].toString("hex");
}

export function merkleRootV2(leavesHex) {
  if (!Array.isArray(leavesHex) || leavesHex.length === 0) {
    throw new Error("merkleRootV2: leavesHex must be a non-empty array");
  }
  let level = leavesHex.map((h) =>
    crypto.createHash("sha256").update(Buffer.concat([V2_LEAF_PREFIX, Buffer.from(h, "hex")])).digest()
  );
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      if (i + 1 < level.length) {
        next.push(
          crypto.createHash("sha256").update(Buffer.concat([V2_NODE_PREFIX, level[i], level[i + 1]])).digest()
        );
      } else {
        next.push(level[i]);
      }
    }
    level = next;
  }
  return level[0].toString("hex");
}

export function merkleRootForAlgo(leavesHex, algo = "sha256-merkle-v1") {
  if (algo === "sha256-merkle-v2") return merkleRootV2(leavesHex);
  if (algo === "sha256-merkle-v1") return merkleRootV1(leavesHex);
  throw new Error(`Unknown merkle algorithm "${String(algo)}"`);
}

function isLedgerAnchorEvent(ev) {
  return (
    ev?.type === "AttestationPublished" &&
    Array.isArray(ev.attestations) &&
    ev.attestations.some((a) => a?.type === "ledger.anchor")
  );
}

// Resolve and cryptographically verify the exact ledger-order leaf slice committed by `meta`.
// Returns { leaves, start, end, merkleRoot, algo } or null on any structural or Merkle mismatch.
export function resolveVerifiedAnchorSlice(events, meta, leafHashes = null, firstIndexByLeaf = null) {
  if (!meta || typeof meta !== "object") return null;
  const range = meta.range;
  if (!Array.isArray(range) || range.length !== 2) return null;
  const [firstLeaf, lastLeaf] = range;
  if (typeof firstLeaf !== "string" || typeof lastLeaf !== "string") return null;
  if (!HEX64_RE.test(firstLeaf) || !HEX64_RE.test(lastLeaf)) return null;

  const claimedRoot = meta.merkleRoot;
  if (typeof claimedRoot !== "string" || !HEX64_RE.test(claimedRoot)) return null;

  const hashes = leafHashes || (Array.isArray(events) ? events.map((e) => e?.signature?.canonicalHash) : []);
  const start = firstIndexByLeaf instanceof Map
    ? (firstIndexByLeaf.get(firstLeaf) ?? -1)
    : hashes.indexOf(firstLeaf);
  if (start === -1) return null;

  const explicitCount = Number.isInteger(meta.count)
    ? meta.count
    : Number.isInteger(meta.eventCount)
      ? meta.eventCount
      : null;

  let end;
  if (explicitCount !== null) {
    if (explicitCount <= 0) return null;
    end = start + explicitCount - 1;
    if (end >= hashes.length) return null;
    if (hashes[end] !== lastLeaf) return null;
  } else {
    const firstLast = firstIndexByLeaf instanceof Map ? firstIndexByLeaf.get(lastLeaf) : undefined;
    end = firstLast !== undefined && firstLast >= start ? firstLast : hashes.indexOf(lastLeaf, start);
    if (end === -1 || end < start) return null;
  }

  const slice = hashes.slice(start, end + 1);
  if (slice.length === 0) return null;
  for (const h of slice) {
    if (typeof h !== "string" || !HEX64_RE.test(h)) return null;
  }

  const algo = meta.algo || "sha256-merkle-v1";
  let computedRoot;
  try {
    computedRoot = merkleRootForAlgo(slice, algo);
  } catch {
    return null; // fail closed on unknown algo
  }
  if (computedRoot.toLowerCase() !== claimedRoot.toLowerCase()) return null;

  return { leaves: slice, start, end, merkleRoot: computedRoot, algo };
}

// Build an offline, cryptographically verified anchor-membership index over `events`.
//
// opts:
//   trustedAttestors     : Set<string> | string[]
//   trustedRunAttestors  : Set<string> | string[]
//   trustedPolicy        : Set<string> | string[]
//   allowedAnchorKinds   : Optional Set<string> (restricts signer node.kind when supplied)
//   loadNode(repoId)     : nodeManifest | null
//   verifySignature(pem, ev) : boolean (optional; defaults to Ed25519 verify in key-window.mjs)
export function buildVerifiedAnchorIndex(events, opts = {}) {
  const evs = Array.isArray(events) ? events : [];
  const leafHashes = new Array(evs.length);
  const firstIndexByLeaf = new Map();
  for (let i = 0; i < evs.length; i++) {
    const h = evs[i]?.signature?.canonicalHash;
    leafHashes[i] = h;
    if (typeof h === "string" && !firstIndexByLeaf.has(h)) {
      firstIndexByLeaf.set(h, i);
    }
  }
  const trusted =
    opts.trustedAttestors instanceof Set
      ? opts.trustedAttestors
      : new Set(Array.isArray(opts.trustedAttestors) ? opts.trustedAttestors : []);
  const allowedKinds =
    opts.allowedAnchorKinds instanceof Set ? opts.allowedAnchorKinds : null;
  const rawLoadNode = typeof opts.loadNode === "function" ? opts.loadNode : () => null;
  const nodeCache = new Map();
  const loadNode = (repoId) => {
    if (typeof repoId !== "string" || !repoId) return null;
    if (nodeCache.has(repoId)) return nodeCache.get(repoId);
    const node = rawLoadNode(repoId);
    nodeCache.set(repoId, node);
    return node;
  };
  const anchorTrustCtx = createAnchorTrustContext(evs, {
    trustedAttestors: opts.trustedAttestors,
    trustedRunAttestors: opts.trustedRunAttestors,
    trustedPolicy: opts.trustedPolicy,
    loadNode,
    verifySignature: opts.verifySignature,
  });
  const trustCache = new Map();

  function isTrustedAnchor(anchorEvent) {
    if (!anchorEvent || typeof anchorEvent !== "object") return false;
    if (trustCache.has(anchorEvent)) return trustCache.get(anchorEvent);

    const baseOk = isBundledTrustedAnchorEvent(anchorEvent, {
      _anchorContext: anchorTrustCtx,
    });
    if (!baseOk) {
      trustCache.set(anchorEvent, false);
      return false;
    }

    // Optional node-kind restriction (e.g. policy.nodeKinds for AttestationPublished).
    if (allowedKinds) {
      const keyId = anchorEvent?.signature?.keyId;
      let kindAllowed = false;
      for (const id of trusted) {
        const node = loadNode(id);
        if (!node || !allowedKinds.has(node.kind)) continue;
        if ((node.maintainers || []).some((m) => m?.keyId === keyId)) {
          kindAllowed = true;
          break;
        }
      }
      if (!kindAllowed) {
        trustCache.set(anchorEvent, false);
        return false;
      }
    }

    trustCache.set(anchorEvent, true);
    return true;
  }

  // Exact leafHash -> earliest verified anchor covering that leaf.
  const earliestByLeaf = new Map();
  const verifiedAnchors = [];

  for (let i = 0; i < evs.length; i++) {
    const ev = evs[i];
    if (!isLedgerAnchorEvent(ev)) continue;

    const anchorTime = ev.timestamp ? new Date(ev.timestamp) : null;
    if (!anchorTime || Number.isNaN(anchorTime.getTime())) continue;

    const meta = parseAnchorPartitionMeta(ev.notes);
    if (!meta) continue;

    if (!isTrustedAnchor(ev)) continue;

    const slice = resolveVerifiedAnchorSlice(evs, meta, leafHashes, firstIndexByLeaf);
    if (!slice) continue;

    const record = { anchor: ev, meta, slice, anchorTime, ledgerIndex: i };
    verifiedAnchors.push(record);

    for (const leaf of slice.leaves) {
      const prev = earliestByLeaf.get(leaf);
      if (!prev || anchorTime.getTime() < prev.anchorTime.getTime()) {
        earliestByLeaf.set(leaf, record);
      }
    }
  }

  return {
    findEarliestAnchorForLeaf(leafHash) {
      if (typeof leafHash !== "string" || !HEX64_RE.test(leafHash)) return null;
      const hit = earliestByLeaf.get(leafHash);
      return hit ? { anchor: hit.anchor, meta: hit.meta, slice: hit.slice } : null;
    },
    isBundledTrustedAnchor(anchorEvent) {
      return isTrustedAnchor(anchorEvent);
    },
    verifiedAnchors,
  };
}
