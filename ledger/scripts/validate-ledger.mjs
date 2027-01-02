#!/usr/bin/env node
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh Ledger Validator
// Enforces: append-only (immutability), schema-valid, signature-valid, attestor authorization,
// unique events, timestamp sanity.
//
// Immutability is enforced INDEPENDENT of BASE_LEDGER (LDG-001): when BASE_LEDGER is set we do the
// classic base/head prefix comparison; in addition (and unconditionally) we verify every committed
// XRPL anchor manifest's Merkle root against the actual ledger events (BOTH sha256-merkle-v1 and the
// RFC-6962 v2 algorithm — LEDGER-A-002), so a reorder/deletion of any anchored event is caught even
// by the documented local `npm run validate:ledger`.
//
// COVERAGE INVARIANT (LEDGER-A-001): "any anchored event" is only as wide as the committed manifests.
// The committed `all.json` manifest pins the WHOLE ledger; `ledger/tests/immutability-coverage.test.mjs`
// asserts `all.json.count === <live event count>` so the coverage cannot silently regress as the
// ledger grows. When you append events, regenerate it: `node anchor/xrpl/scripts/compute-root.mjs --all`
// (then re-anchor on-chain). A committed manifest closes LOCAL reorder/truncation detection; the
// on-chain XRPL anchor (verify-anchor) is the EXTERNAL tamper-evidence layer — see docs/threat-model.md.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { canonicalizeForHash } from "./canonicalize.mjs";
import {
  keyWindow,
  isKeyValidForSignature,
  resolveTrustedSignatureTimeSync,
  deriveKeyWindowConstraints,
  mergeStricterWindow,
  isBundledTrustedAnchorEvent,
} from "../../verifiers/lib/key-window.mjs";
// SEAM-PARSE-001: the ONE canonical anchor-note metadata parser (replaces this file's old
// indexOf("{") rule, which would have grabbed a brace appearing in the anchor's prose line).
import { parseAnchorPartitionMeta } from "../../verifiers/lib/anchor-notes.mjs";
// #7 verifier-plugin contract: node-kind permissions (which node KIND may sign which event type) are
// resolved from verifier.policy.json, not hardcoded here. Falls back, per-field, to the v1 map.
import {
  nodeKindsForEvent,
  canNodeSignAttestations,
} from "../../verifiers/lib/policy.mjs";
import {
  isSafeSegment,
  parseRepoId,
  resolveContainedPath,
  resolveNodeFile,
} from "../../verifiers/lib/path-safety.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(ROOT, "..");

const LEDGER_PATH = path.join(ROOT, "events", "events.jsonl");
const EVENT_SCHEMA_PATH = path.join(REPO_ROOT, "schemas", "event.schema.json");
const NODE_SCHEMA_PATH = path.join(REPO_ROOT, "schemas", "node.schema.json");
// #7: the trust policy itself is schema-validated at startup — a malformed policy must HALT (fail
// closed), never be silently trusted as if it carried no restrictions.
const VERIFIER_POLICY_SCHEMA_PATH = path.join(REPO_ROOT, "schemas", "verifier.policy.schema.json");
// NODES_DIR is env-overridable (matches policy/check-policy.mjs) so the validator is testable.
const NODES_DIR = process.env.REPOMESH_NODES_PATH || path.join(ROOT, "nodes");
// Verifier policy is the source of truth for the trusted-attestor allowlist (D2).
const VERIFIER_POLICY_PATH =
  process.env.REPOMESH_VERIFIER_POLICY_PATH || path.join(REPO_ROOT, "verifier.policy.json");
// Committed anchor manifests pin partition Merkle roots for unconditional immutability (LDG-001).
const MANIFESTS_DIR =
  process.env.REPOMESH_MANIFESTS_PATH || path.join(REPO_ROOT, "anchor", "xrpl", "manifests");

// Directory names under nodes/ that are NOT real org dirs (fixtures, scaffolding) — LDG-006.
const FIXTURE_DIRS = new Set(["a", "fixtures", "__fixtures__", "test", "tests", "example", "examples"]);

// Allow override via env (for CI: base branch comparison)
const basePath = process.env.BASE_LEDGER || "";
const headPath = process.env.HEAD_LEDGER || LEDGER_PATH;

// Timestamp sanity: reject events more than 1 hour in the future or more than 1 year in the past
const MAX_FUTURE_MS = 60 * 60 * 1000;
const MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

// LDG-004: reject interior blank / whitespace-only lines. Only a single trailing newline is allowed.
function readLines(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  if (raw.length === 0) return [];
  // Strip exactly one trailing newline (\n or \r\n) — everything else must be a real line.
  const body = raw.replace(/\r?\n$/, "");
  if (body.length === 0) return [];
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].replace(/\r$/, "").trim().length === 0) {
      fail(
        `Interior blank/whitespace-only line at ${path.relative(REPO_ROOT, filePath)}:${i + 1}. ` +
        `The ledger must contain one JSON event per line with only a single trailing newline.`
      );
    }
  }
  return lines.map((l) => l.replace(/\r$/, ""));
}

function fail(msg) {
  console.error(`❌ ${msg}`);
  process.exit(1);
}

function warn(msg) {
  console.error(`⚠️  ${msg}`);
}

function loadJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function stripSignature(ev) {
  const copy = JSON.parse(JSON.stringify(ev));
  delete copy.signature;
  return copy;
}

function computeCanonicalHash(ev) {
  const canonical = canonicalizeForHash(stripSignature(ev));
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
}

// Strict path traversal guard via verifiers/lib/path-safety.mjs (R26).

// --- LDG-002: ONE shared key-builder for base-seeding AND head-checking ---------------------
// For AttestationPublished the key is the composite of the sorted (type::uri) attestation pairs,
// so independent verifiers can attest different dimensions AND legitimately-distinct anchors
// (different txHash in the uri) do not collide, while a byte-identical re-publish does.
function attestationCompositeKey(e) {
  const list = Array.isArray(e.attestations) ? e.attestations : [];
  const pairs = list
    .map((a) => {
      if (!a || typeof a.type !== "string") return "";
      const type = a.type.trim();
      const uri = typeof a.uri === "string" ? a.uri.trim() : "";
      return `${type}::${uri}`;
    })
    .filter(Boolean)
    .sort();
  return pairs.join("|") || "none";
}

function buildEventKey(ev) {
  if (ev.type === "AttestationPublished") {
    return `${ev.repo}|${ev.version}|AttestationPublished|${attestationCompositeKey(ev)}`;
  }
  return `${ev.repo}|${ev.version}|${ev.type}`;
}

// Run-event attestation types (Trio Phase 1, GAPS §3 PR 3):
//   - run.preregistered: uri = urn:cognate:run:prereg:<runId>, sha256 = <preregSha256>
//   - run.outcome:       uri = urn:cognate:run:outcome:<runId>[:prereg:<preregSha256>], sha256 = <outcomeSha256>
//   - cognate.root.anchored: uri = urn:cognate:root:anchored:<partitionId>, sha256 = <rootSha256>
// Cross-event invariant enforced below: every run.outcome must reference a runId that already has a
// prior run.preregistered event in the ledger (and any linked prereg hash must match).
export const RUN_ATTESTATION_TYPES = Object.freeze([
  "run.preregistered",
  "run.outcome",
  "cognate.root.anchored",
]);
const RUN_PREREG_URI_RE = /^urn:cognate:run:prereg:([A-Za-z0-9_.-]+)$/;
const RUN_OUTCOME_URI_RE = /^urn:cognate:run:outcome:([A-Za-z0-9_.-]+)(?::prereg:([0-9a-f]{64}))?$/;
const COGNATE_ROOT_URI_RE = /^urn:cognate:root:anchored:([A-Za-z0-9_.:-]+)$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export function recordRunPreregistrations(ev, preregByRunId) {
  if (!ev || ev.type !== "AttestationPublished" || !Array.isArray(ev.attestations)) return;
  for (const att of ev.attestations) {
    if (!att || att.type !== "run.preregistered") continue;
    const m = typeof att.uri === "string" ? att.uri.match(RUN_PREREG_URI_RE) : null;
    if (m && typeof att.sha256 === "string" && SHA256_HEX_RE.test(att.sha256)) {
      const runId = m[1];
      let set = preregByRunId.get(runId);
      if (!set) {
        set = new Set();
        preregByRunId.set(runId, set);
      }
      set.add(att.sha256);
    }
  }
}

export function validateRunAttestations(ev, lineNo, preregByRunId) {
  if (!ev || !Array.isArray(ev.attestations)) return;
  for (const att of ev.attestations) {
    if (!att || !RUN_ATTESTATION_TYPES.includes(att.type)) continue;
    if (typeof att.sha256 !== "string" || !SHA256_HEX_RE.test(att.sha256)) {
      fail(`Run attestation "${att.type}" at line ${lineNo} must carry a 64-hex sha256 digest.`);
    }
    if (att.type === "run.preregistered") {
      const m = typeof att.uri === "string" ? att.uri.match(RUN_PREREG_URI_RE) : null;
      if (!m) {
        fail(
          `Invalid run.preregistered uri at line ${lineNo}: expected "urn:cognate:run:prereg:<runId>", got "${att.uri}".`
        );
      }
      const runId = m[1];
      let set = preregByRunId.get(runId);
      if (!set) {
        set = new Set();
        preregByRunId.set(runId, set);
      }
      set.add(att.sha256);
    } else if (att.type === "run.outcome") {
      const m = typeof att.uri === "string" ? att.uri.match(RUN_OUTCOME_URI_RE) : null;
      if (!m) {
        fail(
          `Invalid run.outcome uri at line ${lineNo}: expected "urn:cognate:run:outcome:<runId>[:prereg:<sha256>]", got "${att.uri}".`
        );
      }
      const runId = m[1];
      const uriPreregHash = m[2] || null;
      const notePreregMatch = typeof ev.notes === "string" ? ev.notes.match(/\bprereg=([0-9a-f]{64})\b/) : null;
      const notePreregHash = notePreregMatch ? notePreregMatch[1] : null;
      const artPrereg = (ev.artifacts || []).find(
        (a) => a && a.uri === `urn:cognate:run:prereg:${runId}` && typeof a.sha256 === "string"
      );
      const artPreregHash = artPrereg ? artPrereg.sha256 : null;

      const registeredHashes = preregByRunId.get(runId);
      if (!registeredHashes || registeredHashes.size === 0) {
        fail(
          `Invalid run.outcome at line ${lineNo}: run "${runId}" has no prior run.preregistered event in the ledger.`
        );
      }
      for (const linkedHash of [uriPreregHash, notePreregHash, artPreregHash].filter(Boolean)) {
        if (!registeredHashes.has(linkedHash)) {
          fail(
            `Invalid run.outcome at line ${lineNo}: run "${runId}" references pre-registration hash ${linkedHash}, ` +
            `which does not match prior run.preregistered sha256 (${[...registeredHashes].join(", ")}).`
          );
        }
      }
    } else if (att.type === "cognate.root.anchored") {
      if (typeof att.uri !== "string" || !COGNATE_ROOT_URI_RE.test(att.uri)) {
        fail(
          `Invalid cognate.root.anchored uri at line ${lineNo}: expected "urn:cognate:root:anchored:<partitionId>", got "${att.uri}".`
        );
      }
    }
  }
}

function findNodeManifest(repoId) {
  if (!parseRepoId(repoId)) {
    fail(`Invalid repoId "${repoId}": must be org/repo without dot-only traversal segments.`);
  }
  let p;
  try {
    p = resolveNodeFile(NODES_DIR, repoId, "node.json");
  } catch (e) {
    fail(`Invalid repoId "${repoId}": ${e.message}`);
  }
  if (!fs.existsSync(p)) {
    const [org, repo] = repoId.split("/");
    fail(
      `No node manifest for ${repoId} at ${path.relative(REPO_ROOT, p)}. ` +
      `Register the repo by adding its node.json under ledger/nodes/${org}/${repo}/.`
    );
  }
  return loadJson(p);
}

// `windowCheck(maintainer) -> { valid, reason }` (contract §5.3): applied AFTER the maintainer is
// found by keyId and BEFORE its key is returned. A grandfathered maintainer (no window fields) always
// returns valid → byte-identical to today. A windowed key outside its valid window fails with the
// predicate's reason surfaced in this site's existing structured `fail(...)` error.
function extractPublicKey(nodeManifest, keyId, windowCheck) {
  const maints = nodeManifest.maintainers || [];
  const m = maints.find((x) => x.keyId === keyId);

  if (!m) {
    const available = maints.map((x) => x.keyId).filter(Boolean).join(", ") || "(none)";
    fail(
      `No maintainer with keyId="${keyId}" in node.json for ${nodeManifest.id}. ` +
      `Available keyIds: ${available}`
    );
  }

  if (typeof windowCheck === "function") {
    const dec = windowCheck(m);
    if (!dec.valid) {
      fail(
        `No usable key for keyId="${keyId}" in ${nodeManifest.id}: ${dec.reason}. ` +
        `The key's lifecycle window in node.json excludes this signature's trusted time.`
      );
    }
  }

  if (!m.publicKey) {
    fail(`Maintainer "${keyId}" in ${nodeManifest.id} has no publicKey.`);
  }

  const pk = String(m.publicKey).trim();
  if (!pk.includes("BEGIN PUBLIC KEY")) {
    fail(
      `Public key for ${nodeManifest.id} (keyId: ${keyId}) must be PEM format (BEGIN PUBLIC KEY). ` +
      `Update ledger/nodes/${nodeManifest.id}/node.json.`
    );
  }
  return pk;
}

// Enumerate every registered node manifest, skipping fixture dirs (LDG-006 / R26).
function listNodeManifests() {
  if (!fs.existsSync(NODES_DIR)) return [];
  const out = [];
  const orgs = fs
    .readdirSync(NODES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !FIXTURE_DIRS.has(d.name))
    .map((d) => d.name)
    .sort();
  for (const org of orgs) {
    if (!isSafeSegment(org)) {
      fail(`Unsafe org directory segment "${org}" under ${path.relative(REPO_ROOT, NODES_DIR)}`);
    }
    const orgDir = resolveContainedPath(NODES_DIR, org);
    const repos = fs
      .readdirSync(orgDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !FIXTURE_DIRS.has(d.name))
      .map((d) => d.name)
      .sort();
    for (const repo of repos) {
      if (!isSafeSegment(repo)) {
        fail(`Unsafe repo directory segment "${repo}" under ${path.relative(REPO_ROOT, orgDir)}`);
      }
      const manifestPath = resolveContainedPath(orgDir, repo, "node.json");
      if (!fs.existsSync(manifestPath)) continue;
      try {
        out.push({ id: `${org}/${repo}`, manifestPath, manifest: loadJson(manifestPath) });
      } catch (e) {
        fail(`Invalid JSON in node manifest ${path.relative(REPO_ROOT, manifestPath)}: ${e.message}`);
      }
    }
  }
  return out;
}

// R02 / R19: eagerly validate EVERY registered node manifest under NODES_DIR at startup so
// corrupt, schema-invalid, or invariant-violating snapshots fail closed even when no ledger
// event for that node is appended in the current diff.
export function validateNodeManifestInvariants(manifest, expectedRepoId, validateNodeFn = validateNode) {
  if (!validateNodeFn(manifest)) {
    return `node.json schema failed for ${expectedRepoId}: ${ajv.errorsText(validateNodeFn.errors)}`;
  }
  if (manifest.id !== expectedRepoId) {
    return `node.json id "${manifest.id}" does not match directory path "${expectedRepoId}"`;
  }
  if (manifest.kind === "governance" && manifest.invariants?.signedReleases === true) {
    return (
      `Governance node "${manifest.id}" must set invariants.signedReleases=false ` +
      `(governance nodes may only sign run attestation types, not releases).`
    );
  }
  return null;
}

function validateAllNodeManifestsEagerly() {
  const manifests = listNodeManifests();
  for (const { id, manifest } of manifests) {
    const err = validateNodeManifestInvariants(manifest, id, validateNode);
    if (err) fail(err);
  }
}

// D2 + LDG-007: resolve the verifying key for a third-party event from a TRUSTED, correctly-kinded
// node whose maintainer advertises this keyId. Fails on: not-allowlisted signer, wrong kind, or
// keyId collision across trusted nodes (ambiguous resolution).
function resolveTrustedKey(keyId, eventType, allowlist, allowedKinds, windowCheck, ev = null) {
  const matches = [];
  for (const { id, manifest } of listNodeManifests()) {
    if (!allowlist.has(id)) continue;
    if (!allowedKinds.has(manifest.kind)) continue;
    const m = (manifest.maintainers || []).find((x) => x.keyId === keyId);
    if (m?.publicKey) {
      const pk = String(m.publicKey).trim();
      if (pk.includes("BEGIN PUBLIC KEY")) {
        // LDG-006: every maintainer key must be attributable to a non-empty contact.
        if (!m.contact || String(m.contact).trim().length === 0) {
          return {
            error:
              `Maintainer "${keyId}" in trusted node ${id} has an empty contact. ` +
              `Every maintainer key must have an attributable contact.`,
          };
        }
        // Trio Phase 1 (GAPS §3 PR 3): governance nodes and trustedRunAttestors are restricted
        // strictly to run attestation types (run.preregistered, run.outcome, cognate.root.anchored).
        if (eventType === "AttestationPublished") {
          const attTypes = Array.isArray(ev?.attestations)
            ? ev.attestations.map((a) => a?.type).filter(Boolean)
            : [];
          const scopeCheck = canNodeSignAttestations(verifierPolicy, id, manifest.kind, attTypes);
          if (!scopeCheck.ok) {
            return { error: scopeCheck.reason };
          }
        }
        // Key-lifecycle time gate (contract §5.3): a windowed third-party key whose signature falls
        // outside its valid window must not resolve. Grandfathered keys (no window fields) pass
        // unchanged. Surfaced via the existing structured {error} shape, carrying the predicate reason.
        if (typeof windowCheck === "function") {
          const dec = windowCheck(m);
          if (!dec.valid) {
            return {
              error:
                `No usable key for keyId="${keyId}" in trusted node ${id}: ${dec.reason}. ` +
                `The key's lifecycle window excludes this signature's trusted time.`,
            };
          }
        }
        matches.push({ id, pk });
      }
    }
  }
  if (matches.length === 0) {
    return {
      error:
        `No TRUSTED ${eventType} signer advertises keyId="${keyId}". ` +
        `The signing key must belong to a node in verifier.policy.json's ` +
        `${eventType === "PolicyViolation" ? "trustedPolicy" : "trustedAttestors"} allowlist ` +
        `whose kind is one of {${[...allowedKinds].join(", ")}}.`,
    };
  }
  if (matches.length > 1) {
    return {
      error:
        `keyId="${keyId}" collides across multiple trusted nodes ` +
        `(${matches.map((x) => x.id).join(", ")}). keyIds must resolve to a single node ` +
        `for ${eventType} — give each node its own keyId.`,
    };
  }
  return { pk: matches[0].pk, signerNode: matches[0].id };
}

// Ed25519 signing contract (New 1, Trio Phase 1):
//   RepoMesh Ed25519 signatures MUST sign the raw 32-byte SHA-256 digest:
//     Buffer.from(canonicalHash, "hex")   (32 raw bytes)
//   and NEVER the UTF-8 canonical JSON bytes (Buffer.from(canonicalJson, "utf8")) or the 64-byte
//   ASCII hex string (Buffer.from(canonicalHash, "utf8")).
export function verifyEd25519(pubKeyPem, msgHex, sigB64) {
  if (typeof msgHex !== "string" || !SHA256_HEX_RE.test(msgHex)) return false;
  const msg = Buffer.from(msgHex, "hex");
  if (msg.length !== 32) return false;
  const sig = Buffer.from(sigB64, "base64");
  try {
    return crypto.verify(null, msg, pubKeyPem, sig);
  } catch (e) {
    console.error("Signature verification error: " + e.message);
    return false;
  }
}

export function diagnoseEd25519Failure(pubKeyPem, ev, sigB64) {
  const sig = Buffer.from(sigB64 || "", "base64");
  try {
    const canonicalJson = canonicalizeForHash(stripSignature(ev));
    if (crypto.verify(null, Buffer.from(canonicalJson, "utf8"), pubKeyPem, sig)) {
      return (
        `signature was computed over UTF-8 canonical JSON instead of the raw 32-byte ` +
        `canonicalHash digest (Buffer.from(canonicalHash, "hex")). RepoMesh Ed25519 signatures ` +
        `must sign the raw 32 bytes Buffer.from(canonicalHash, "hex").`
      );
    }
    const msgHex = ev?.signature?.canonicalHash || "";
    if (crypto.verify(null, Buffer.from(msgHex, "utf8"), pubKeyPem, sig)) {
      return (
        `signature was computed over the 64-byte UTF-8 hex string instead of the raw 32-byte ` +
        `canonicalHash digest (Buffer.from(canonicalHash, "hex")). RepoMesh Ed25519 signatures ` +
        `must sign the raw 32 bytes Buffer.from(canonicalHash, "hex").`
      );
    }
  } catch {
    // Fall through to default contract message
  }
  return (
    `Ed25519 signature did not verify against the raw 32-byte canonicalHash digest ` +
    `(Buffer.from(canonicalHash, "hex")).`
  );
}

// --- Offline trusted-time ctx (contract §5.2/§5.3) --------------------------------------------
// validate-ledger runs OFFLINE → the SYNC resolver. The ctx is built from the already-loaded ledger
// events + the trustedAttestors allowlist (D18 rung-2 gate). See verify-release.mjs for the same shape.
//   findEarliestAnchorForLeaf(leafHash): earliest AttestationPublished ledger.anchor whose pinned
//     partition range [firstLeaf..lastLeaf] contains leafHash (contiguous slice in ledger order).
//   isBundledTrustedAnchor(anchorEvent): the anchor's signer keyId resolves to a trustedAttestors
//     node AND the anchor's own signature verifies. A forged/untrusted anchor is not a trusted clock.
function buildOfflineTrustCtx(events, trustedAttestorsSet) {
  const nodeCache = new Map();
  const leafOrder = events.map((e) => e?.signature?.canonicalHash);

  const anchors = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev?.type !== "AttestationPublished") continue;
    const isAnchor = Array.isArray(ev.attestations) &&
      ev.attestations.some((a) => a?.type === "ledger.anchor");
    if (!isAnchor) continue;
    // SEAM-PARSE-001: parse via the canonical parser. Unparseable anchor notes → null → not usable
    // as a clock (fail-closed, exactly as the prior try/catch did).
    const meta = parseAnchorPartitionMeta(ev.notes);
    const range = meta && Array.isArray(meta.range) && meta.range.length === 2 ? meta.range : null;
    if (range) anchors.push({ ev, range });
  }

  function loadNode(repoId) {
    if (nodeCache.has(repoId)) return nodeCache.get(repoId);
    let node = null;
    try {
      node = findNodeManifestSafe(repoId);
    } catch {
      node = null;
    }
    nodeCache.set(repoId, node);
    return node;
  }

  function findEarliestAnchorForLeaf(leafHash) {
    for (const { ev, range } of anchors) {
      const start = leafOrder.indexOf(range[0]);
      const end = leafOrder.indexOf(range[1]);
      if (start === -1 || end === -1 || end < start) continue;
      for (let j = start; j <= end; j++) {
        if (leafOrder[j] === leafHash) return ev;
      }
    }
    return null;
  }

  function isBundledTrustedAnchor(anchorEvent) {
    return isBundledTrustedAnchorEvent(anchorEvent, {
      trustedAttestors: trustedAttestorsSet,
      trustedRunAttestors: new Set(verifierPolicy?.trustedRunAttestors || []),
      trustedPolicy,
      events,
      loadNode,
      verifySignature: (pem, ev) =>
        verifyEd25519(pem, ev.signature?.canonicalHash, ev.signature?.value),
    });
  }

  return { findEarliestAnchorForLeaf, isBundledTrustedAnchor };
}

// Like findNodeManifest but returns null (instead of fail()) when absent — for ctx anchor resolution.
function findNodeManifestSafe(repoId) {
  if (!parseRepoId(repoId)) return null;
  let p;
  try {
    p = resolveNodeFile(NODES_DIR, repoId, "node.json");
  } catch { return null; }
  if (!fs.existsSync(p)) return null;
  try { return loadJson(p); } catch { return null; }
}

// --- LDG-001: immutability via committed anchor manifests (Merkle-root inclusion) -----------
// v1 Merkle: leaf = the event's canonicalHash bytes; internal node = sha256(left || right);
// a lone odd node is duplicated (sha256-merkle-v1, byte-identical to anchor/xrpl/scripts/merkle.mjs).
function merkleRootV1(leavesHex) {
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

// v2 Merkle: RFC-6962 (Certificate Transparency) with domain separation — leaf = sha256(0x00||leaf),
// internal node = sha256(0x01||left||right), lone odd node carried up UNCHANGED. Byte-identical to
// merkleRootHexV2 in anchor/xrpl/scripts/merkle.mjs (a drift test pins the two). LDG-001/LEDGER-A-002:
// validate-ledger MUST recompute v2 roots locally too — compute-root.mjs defaults to v2, so skipping
// v2 manifests (the prior behavior) left every post-genesis partition unverifiable by local validation.
const V2_LEAF_PREFIX = Buffer.from([0x00]);
const V2_NODE_PREFIX = Buffer.from([0x01]);
function merkleRootV2(leavesHex) {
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
        next.push(level[i]); // carry the lone odd node up unchanged
      }
    }
    level = next;
  }
  return level[0].toString("hex");
}

// Dispatch root computation on the manifest's declared algorithm. An unknown algo FAILS CLOSED
// (a manifest must not be silently un-verified). LEDGER-A-002.
function merkleRootForManifestAlgo(leavesHex, algo) {
  if (algo === "sha256-merkle-v2") return merkleRootV2(leavesHex);
  if (algo === "sha256-merkle-v1") return merkleRootV1(leavesHex);
  throw new Error(`unknown merkle algo "${algo}"`);
}

function loadManifests() {
  if (!fs.existsSync(MANIFESTS_DIR)) return [];
  return fs
    .readdirSync(MANIFESTS_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        return { file: f, manifest: loadJson(path.join(MANIFESTS_DIR, f)) };
      } catch (e) {
        fail(`Invalid JSON in anchor manifest ${f}: ${e.message}`);
      }
    });
}

// For each committed manifest, find the contiguous slice of ledger events whose canonicalHash
// range + count match, recompute the v1 Merkle root, and assert it equals manifest.root.
function verifyAnchorManifests(events) {
  const manifests = loadManifests();
  if (manifests.length === 0) {
    warn("No anchor manifests found — immutability is only enforced via BASE_LEDGER prefix check.");
    return;
  }
  const hashes = events.map((e) => e?.signature?.canonicalHash);
  let verified = 0;
  for (const { file, manifest } of manifests) {
    // LEDGER-A-002: verify BOTH v1 and v2 manifests locally (compute-root defaults to v2). An
    // absent algo means a legacy v1 manifest; an unknown algo fails closed below.
    const algo = manifest.algo || "sha256-merkle-v1";
    const { range, count, root } = manifest;
    if (!Array.isArray(range) || range.length !== 2 || typeof root !== "string") {
      fail(`Anchor manifest ${file} is malformed (range/root missing).`);
    }
    const start = hashes.indexOf(range[0]);
    if (start === -1) {
      fail(
        `Immutability violation: anchor manifest ${file} pins a partition starting at ` +
        `canonicalHash ${range[0]} which is no longer present in the ledger.`
      );
    }
    const slice = hashes.slice(start, start + count);
    if (slice.length !== count || slice.some((h) => !h)) {
      fail(`Immutability violation: anchor manifest ${file} partition (count=${count}) is truncated.`);
    }
    if (slice[slice.length - 1] !== range[1]) {
      fail(
        `Immutability violation: anchor manifest ${file} partition end ${range[1]} does not match ` +
        `the ledger (events were reordered or replaced).`
      );
    }
    let computed;
    try {
      computed = merkleRootForManifestAlgo(slice, algo);
    } catch (e) {
      fail(`Anchor manifest ${file} has an unverifiable algo: ${e.message}`);
    }
    if (computed !== root) {
      fail(
        `Immutability violation: anchor manifest ${file} Merkle root mismatch.\n` +
        `  manifest.root: ${root}\n  recomputed:    ${computed}\n` +
        `  An anchored event was modified, reordered, or removed.`
      );
    }
    verified++;
  }
  if (verified > 0) {
    console.log(`✅ ${verified} anchor manifest(s) verified — anchored partitions are immutable.`);
  }
}

// --- main ---

console.error("[validate] Loading schemas...");
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

const eventSchema = loadJson(EVENT_SCHEMA_PATH);
const nodeSchema = loadJson(NODE_SCHEMA_PATH);
const verifierPolicySchema = loadJson(VERIFIER_POLICY_SCHEMA_PATH);
const validateEvent = ajv.compile(eventSchema);
const validateNode = ajv.compile(nodeSchema);
const validateVerifierPolicy = ajv.compile(verifierPolicySchema);

// Load the trusted-attestor allowlist (D2). Absence is a hard error — there is no implicit trust.
let verifierPolicy = {};
if (fs.existsSync(VERIFIER_POLICY_PATH)) {
  try {
    verifierPolicy = loadJson(VERIFIER_POLICY_PATH);
  } catch (e) {
    fail(`Invalid JSON in verifier policy ${path.relative(REPO_ROOT, VERIFIER_POLICY_PATH)}: ${e.message}`);
  }
} else {
  fail(
    `Verifier policy not found at ${path.relative(REPO_ROOT, VERIFIER_POLICY_PATH)}. ` +
    `It defines trustedAttestors/trustedPolicy — third-party events cannot be authorized without it.`
  );
}
// #7: FAIL CLOSED on a malformed trust policy. The policy decides who may sign what; a structurally
// invalid policy (bad mode enum, missing required field, etc.) must HALT, not be silently trusted as
// if it imposed no restrictions. Validated against schemas/verifier.policy.schema.json (v1 + v2).
if (!validateVerifierPolicy(verifierPolicy)) {
  fail(
    `Verifier policy ${path.relative(REPO_ROOT, VERIFIER_POLICY_PATH)} failed schema validation: ` +
    `${ajv.errorsText(validateVerifierPolicy.errors)}. ` +
    `A malformed trust policy is refused (fail-closed) — fix it before validating the ledger.`
  );
}
const trustedAttestors = new Set(verifierPolicy.trustedAttestors || []);
const trustedPolicy = new Set(verifierPolicy.trustedPolicy || verifierPolicy.trustedAttestors || []);
// #7: which node KINDS may sign which event type is resolved from verifier.policy.json (nodeKinds),
// NOT hardcoded — so the network is extended by DATA, not code. The resolver falls back, per-field, to
// the v1 map (AttestationPublished → attestor/registry; PolicyViolation → policy/registry) when the
// policy omits nodeKinds, so a v1 policy (or the shipped v2 whose map mirrors the old constants)
// authorizes byte-identically to the pre-#7 hardcoded sets. Resolved once per event type.
// Must mirror packages/repomesh-cli/src/remote-defaults.mjs BUNDLED_ATTESTOR_KINDS and
// registry/scripts/build-trust.mjs ATTESTOR_KINDS.
export const ATTESTOR_KINDS = nodeKindsForEvent(verifierPolicy, "AttestationPublished");
export const POLICY_KINDS = nodeKindsForEvent(verifierPolicy, "PolicyViolation");

const INVOKED_AS_SCRIPT =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.dirname, "validate-ledger.mjs");

if (INVOKED_AS_SCRIPT) {
// R02 / R19: eagerly validate all registered node manifests under NODES_DIR so corrupt or
// schema-invalid snapshots fail closed immediately, even on an empty ledger diff.
validateAllNodeManifestsEagerly();

const headLines = readLines(headPath);
const baseLines = basePath ? readLines(basePath) : [];
console.error(`[validate] Base: ${baseLines.length} events, Head: ${headLines.length} events`);

// 1. Append-only check (prefix comparison when a base is supplied)
if (baseLines.length > 0) {
  if (headLines.length < baseLines.length) {
    fail("Ledger shrank — append-only violation.");
  }
  for (let i = 0; i < baseLines.length; i++) {
    if (headLines[i] !== baseLines[i]) {
      fail(`Ledger modified at line ${i + 1}. Append-only violation.`);
    }
  }
}

// 1b. Immutability INDEPENDENT of BASE_LEDGER (LDG-001): verify committed anchor manifests against
// the FULL head ledger. This runs even when BASE_LEDGER is unset (the documented local path).
const allHeadEvents = [];
for (let i = 0; i < headLines.length; i++) {
  try {
    allHeadEvents.push(JSON.parse(headLines[i]));
  } catch (e) {
    fail(`Invalid JSON at line ${i + 1}: ${e.message}`);
  }
}
verifyAnchorManifests(allHeadEvents);

const newLines = baseLines.length > 0 ? headLines.slice(baseLines.length) : headLines;
if (newLines.length === 0) {
  console.log("✅ No new ledger entries (append-only OK).");
  process.exit(0);
}

console.error(`[validate] Checking ${newLines.length} events...`);
console.log(`Validating ${newLines.length} new event(s)...\n`);

// Build uniqueness set and run pre-registration index from existing (base) events (LDG-002).
const seen = new Set();
const preregByRunId = new Map();
for (const line of baseLines) {
  try {
    const ev = JSON.parse(line);
    seen.add(buildEventKey(ev));
    recordRunPreregistrations(ev, preregByRunId);
  } catch {
    // Base lines already validated; skip parse errors
  }
}

const now = Date.now();

// Offline trusted-time ctx (contract §5.2/§5.3), built ONCE from the full head ledger (anchors may
// live in base events). Reused for every event's key-lifecycle time gate (sites 4 + 5 + §8).
const trustCtx = buildOfflineTrustCtx(allHeadEvents, trustedAttestors);

// Per-event window check: resolve THIS event's trusted signature time, then apply the shared predicate
// to the maintainer found by keyId. Returns the predicate's { valid, reason }. Grandfathered keys
// (no window fields) always return valid → byte-identical to today.
function windowCheckFor(targetEvent) {
  const tt = resolveTrustedSignatureTimeSync(targetEvent, trustCtx);
  return (maintainer) => isKeyValidForSignature(maintainer, tt);
}

// --- §8: KeyRotation/KeyRevocation validation + binding -------------------------------------
// Asserts (1) schema [done in main loop], (2) semantic shape per action, (3) signature verifies,
// (4) signer AUTHORIZED, (5) node.json BINDING reflects the event. Any failure => fail(...).
function validateKeyLifecycleEvent(ev, lineNo) {
  const key = ev.key || {};
  const action = key.action;

  // (2) Semantic shape per action (contract §3.2 note / §8.2). The schema is permissive on the
  // sub-object; the actionable per-action error lives here.
  if (action === "rotate") {
    for (const f of ["retiringKeyId", "newKeyId", "newPublicKey", "effectiveAt"]) {
      if (!key[f]) {
        fail(`KeyRotation at line ${lineNo} is missing key.${f} (rotate requires retiringKeyId+newKeyId+newPublicKey+effectiveAt).`);
      }
    }
    if (!String(key.newPublicKey).includes("BEGIN PUBLIC KEY")) {
      fail(`KeyRotation at line ${lineNo}: key.newPublicKey must be PEM (BEGIN PUBLIC KEY).`);
    }
    if (isNaN(new Date(key.effectiveAt).getTime())) {
      fail(`KeyRotation at line ${lineNo}: key.effectiveAt is not a valid date-time.`);
    }
  } else if (action === "revoke") {
    for (const f of ["revokedKeyId", "reason"]) {
      if (!key[f]) {
        fail(`KeyRevocation at line ${lineNo} is missing key.${f} (revoke requires revokedKeyId+reason).`);
      }
    }
    if (key.reason === "compromise" && !key.invalidAfter) {
      fail(`KeyRevocation at line ${lineNo}: reason=compromise requires key.invalidAfter (RFC 5280 §5.3.2 invalidity date).`);
    }
    if (key.invalidAfter && isNaN(new Date(key.invalidAfter).getTime())) {
      fail(`KeyRevocation at line ${lineNo}: key.invalidAfter is not a valid date-time.`);
    }
  } else {
    fail(`Key-lifecycle event at line ${lineNo}: unknown key.action "${action}" (expected rotate|revoke).`);
  }

  const targetKeyId = action === "rotate" ? key.retiringKeyId : key.revokedKeyId;
  const signerKeyId = ev.signature.keyId;

  // Load + schema-check the target node manifest (the node that owns the affected key).
  const node = findNodeManifest(ev.repo);
  if (!validateNode(node)) {
    fail(`node.json schema failed for ${ev.repo} (line ${lineNo}): ${ajv.errorsText(validateNode.errors)}`);
  }
  const maints = node.maintainers || [];

  // (3)+(4) Resolve the SIGNING key and assert the signer is AUTHORIZED (contract §4.1/§4.2):
  //   path A — a surviving SAME-NODE maintainer key (!= the revoked/retiring key) that is ITSELF
  //            currently valid; OR
  //   path B — a node in verifier.policy.json.trustedPolicy (the governance floor, §4.3).
  let signerPem = null;
  const sameNodeSigner = maints.find((m) => m.keyId === signerKeyId);

  if (sameNodeSigner) {
    // Derive strictly-earlier ledger constraints for ev.repo so a prior revocation/rotation in
    // the ledger still blocks a key even if node.json was edited for this PR.
    const priorEvents = allHeadEvents.slice(0, Math.max(0, lineNo - 1));
    const priorConstraints = deriveKeyWindowConstraints(priorEvents, ev.repo, {
      verifySignature(priorEv) {
        const sigKeyId = priorEv?.signature?.keyId;
        if (typeof sigKeyId !== "string" || sigKeyId === "") {
          return { ok: false, signerKeyId: null, signerNodeRepo: null };
        }
        if (computeCanonicalHash(priorEv) !== priorEv?.signature?.canonicalHash) {
          return { ok: false, signerKeyId: null, signerNodeRepo: null };
        }
        const candidateRepos = [priorEv?.repo, ...trustedPolicy];
        for (const repoId of candidateRepos) {
          if (!repoId) continue;
          const n = findNodeManifestSafe(repoId);
          const m = (n?.maintainers || []).find((x) => x.keyId === sigKeyId);
          const pem = String(m?.publicKey || "").trim();
          if (!pem.includes("BEGIN PUBLIC KEY")) continue;
          if (verifyEd25519(pem, priorEv.signature.canonicalHash, priorEv.signature.value)) {
            return { ok: true, signerKeyId: sigKeyId, signerNodeRepo: repoId };
          }
        }
        return { ok: false, signerKeyId: null, signerNodeRepo: null };
      },
      getMaintainer(kId, nodeRepo) {
        const n = findNodeManifestSafe(nodeRepo);
        return (n?.maintainers || []).find((x) => x.keyId === kId) ?? null;
      },
      timeOf(priorEv) {
        return resolveTrustedSignatureTimeSync(priorEv, trustCtx);
      },
      trustedPolicy,
    });
    const evTime = resolveTrustedSignatureTimeSync(ev, trustCtx);

    // Path A: the signer is a maintainer of the target node itself.
    if (signerKeyId === targetKeyId) {
      // The retiring/revoked key cannot authorize its own removal for a REVOCATION (it may be
      // compromised). A ROTATION is allowed to be self-signed (proves possession, §4.1),
      // provided the retiring key itself is still valid at the rotation's trusted time (not
      // already compromise-revoked, retired, or expired before effectiveAt).
      if (action === "revoke") {
        fail(
          `KeyRevocation at line ${lineNo}: signed by the revoked key "${signerKeyId}" itself. ` +
          `A revocation must be signed by a SURVIVING same-node key or a trustedPolicy node (§4.2).`
        );
      }
      const effMs = new Date(key.effectiveAt).getTime();
      const sw = keyWindow(sameNodeSigner);
      // In a legitimate self-signed rotation PR, node.json already carries THIS rotation's
      // prospective binding (validUntil=effectiveAt, optional revokedAt=effectiveAt,
      // revocationReason="rotation"). Strip ONLY those self-binding fields when checking
      // pre-rotation validity (preserving validFrom, compromise/retirement/invalidAfter,
      // earlier expirations, and any prior ledger revocation).
      const isOwnRotationBinding =
        !sameNodeSigner.invalidAfter &&
        (sw.revocationReason === null || sw.revocationReason === "rotation") &&
        sw.validUntil !== null &&
        sw.validUntil.getTime() === effMs &&
        (sw.revokedAt === null || sw.revokedAt.getTime() === effMs) &&
        evTime.time instanceof Date &&
        !Number.isNaN(evTime.time.getTime()) &&
        evTime.time.getTime() <= effMs;
      let preRotationSigner = sameNodeSigner;
      if (isOwnRotationBinding) {
        preRotationSigner = { ...sameNodeSigner };
        delete preRotationSigner.validUntil;
        delete preRotationSigner.revokedAt;
        delete preRotationSigner.revocationReason;
      }
      const effectiveSigner = mergeStricterWindow(preRotationSigner, priorConstraints.get(signerKeyId));
      const dec = isKeyValidForSignature(effectiveSigner, evTime);
      if (!dec.valid) {
        fail(
          `${ev.type} at line ${lineNo}: self-signing retiring key "${signerKeyId}" is not valid ` +
          `(${dec.reason}). A compromised, revoked, or expired key cannot self-sign a rotation (§4.1).`
        );
      }
    } else {
      // A different same-node key: it must itself be currently valid (not revoked/rotated-out).
      const effectiveSigner = mergeStricterWindow(sameNodeSigner, priorConstraints.get(signerKeyId));
      const dec = isKeyValidForSignature(effectiveSigner, evTime);
      if (!dec.valid) {
        fail(
          `${ev.type} at line ${lineNo}: signing key "${signerKeyId}" is itself not currently valid ` +
          `(${dec.reason}). A surviving signer must be a valid same-node key (§4.2).`
        );
      }
    }
    if (!sameNodeSigner.publicKey || !String(sameNodeSigner.publicKey).includes("BEGIN PUBLIC KEY")) {
      fail(`${ev.type} at line ${lineNo}: signer "${signerKeyId}" in ${ev.repo} has no PEM publicKey.`);
    }
    signerPem = String(sameNodeSigner.publicKey).trim();
  } else {
    // Path B: governance floor — the signer must be a trustedPolicy node advertising this keyId.
    // Gate the trustedPolicy signer on its own lifecycle window too (a revoked policy key cannot sign).
    const resolved = resolveTrustedKey(
      signerKeyId, "PolicyViolation", trustedPolicy, POLICY_KINDS, windowCheckFor(ev)
    );
    if (resolved.error) {
      fail(
        `${ev.type} at line ${lineNo}: signer "${signerKeyId}" is neither a surviving same-node key ` +
        `of ${ev.repo} nor a trustedPolicy node. ${resolved.error}`
      );
    }
    signerPem = resolved.pk;
  }

  // (3) Signature verifies against the resolved signing key.
  if (!verifyEd25519(signerPem, ev.signature.canonicalHash, ev.signature.value)) {
    fail(`${ev.type} at line ${lineNo}: signature verification failed (keyId=${signerKeyId}).`);
  }

  // (5) BINDING: the target node.json maintainer fields MUST reflect the event. node.json and the
  // ledger cannot revoke/un-revoke unilaterally — a mismatch in EITHER direction is a violation.
  if (action === "revoke") {
    const revoked = maints.find((m) => m.keyId === targetKeyId);
    if (!revoked) {
      fail(
        `KeyRevocation at line ${lineNo}: revoked key "${targetKeyId}" is not present in ` +
        `${ev.repo} node.json. The revocation has no backing node.json entry (binding §6).`
      );
    }
    const w = keyWindow(revoked);
    if (!w.revokedAt) {
      fail(
        `KeyRevocation at line ${lineNo}: node.json maintainer "${targetKeyId}" has no revokedAt. ` +
        `A signed revocation must be reflected in node.json (binding §6/§8.5).`
      );
    }
    if (w.revocationReason !== key.reason) {
      fail(
        `KeyRevocation at line ${lineNo}: node.json revocationReason "${w.revocationReason}" does not ` +
        `match the event reason "${key.reason}" for "${targetKeyId}" (binding §8.5).`
      );
    }
    if (key.reason === "compromise") {
      const nodeInvalid = w.invalidAfter ? w.invalidAfter.getTime() : null;
      const evInvalid = new Date(key.invalidAfter).getTime();
      if (nodeInvalid !== evInvalid) {
        fail(
          `KeyRevocation at line ${lineNo}: node.json invalidAfter for "${targetKeyId}" does not match ` +
          `the event's invalidAfter (${key.invalidAfter}) (binding §8.5).`
        );
      }
    }
  } else {
    // rotate: retiring key gets validUntil=effectiveAt; the new key must exist with validFrom=effectiveAt.
    const effectiveMs = new Date(key.effectiveAt).getTime();
    const retiring = maints.find((m) => m.keyId === key.retiringKeyId);
    if (!retiring) {
      fail(
        `KeyRotation at line ${lineNo}: retiring key "${key.retiringKeyId}" is not present in ` +
        `${ev.repo} node.json (binding §6).`
      );
    }
    const rw = keyWindow(retiring);
    if (!rw.validUntil || rw.validUntil.getTime() !== effectiveMs) {
      fail(
        `KeyRotation at line ${lineNo}: node.json retiring key "${key.retiringKeyId}" must have ` +
        `validUntil=effectiveAt (${key.effectiveAt}) (binding §8.5).`
      );
    }
    const fresh = maints.find((m) => m.keyId === key.newKeyId);
    if (!fresh) {
      fail(
        `KeyRotation at line ${lineNo}: new key "${key.newKeyId}" must be appended to ${ev.repo} ` +
        `node.json (binding §6/§8.5).`
      );
    }
    const fw = keyWindow(fresh);
    if (!fw.validFrom || fw.validFrom.getTime() !== effectiveMs) {
      fail(
        `KeyRotation at line ${lineNo}: node.json new key "${key.newKeyId}" must have ` +
        `validFrom=effectiveAt (${key.effectiveAt}) (binding §8.5).`
      );
    }
    if (String(fresh.publicKey || "").trim() !== String(key.newPublicKey || "").trim()) {
      fail(
        `KeyRotation at line ${lineNo}: node.json new key "${key.newKeyId}" publicKey does not match ` +
        `the event's newPublicKey (binding §8.5).`
      );
    }
  }
}

for (let idx = 0; idx < newLines.length; idx++) {
  const lineNo = baseLines.length + idx + 1;
  let ev;

  // Parse
  try {
    ev = JSON.parse(newLines[idx]);
  } catch (e) {
    fail(`Invalid JSON at line ${lineNo}: ${e.message}`);
  }

  // Schema validation
  if (!validateEvent(ev)) {
    fail(`Event schema failed at line ${lineNo}: ${ajv.errorsText(validateEvent.errors)}`);
  }

  // Uniqueness via the shared key-builder (LDG-002)
  const key = buildEventKey(ev);
  if (seen.has(key)) {
    fail(`Duplicate event at line ${lineNo}: key="${key}" already exists.`);
  }
  seen.add(key);

  // Timestamp sanity
  const ts = new Date(ev.timestamp).getTime();
  if (isNaN(ts)) {
    fail(`Invalid timestamp at line ${lineNo}: ${ev.timestamp}`);
  }
  if (ts > now + MAX_FUTURE_MS) {
    fail(`Timestamp too far in the future at line ${lineNo}: ${ev.timestamp}`);
  }
  if (ts < now - MAX_AGE_MS) {
    fail(`Timestamp too old at line ${lineNo}: ${ev.timestamp} (>1 year ago)`);
  }

  // D6: warn (do not reject) when an sbom attestation lacks a sha256 digest (grandfather old events;
  // new ones SHOULD carry it — verifiers refuse to award trust credit without it).
  for (const att of ev.attestations || []) {
    if (att && att.type === "sbom" && !att.sha256) {
      warn(
        `line ${lineNo}: sbom attestation has no sha256 digest — verifiers will not award trust ` +
        `credit (D6). New events should bind the SBOM by digest.`
      );
    }
  }

  // Trio Phase 1 (GAPS §3 PR 3): validate run attestation structure and outcome -> preregistration link.
  validateRunAttestations(ev, lineNo, preregByRunId);

  // Canonical hash verification
  const computedHash = computeCanonicalHash(ev);
  if (computedHash !== ev.signature.canonicalHash) {
    fail(
      `canonicalHash mismatch at line ${lineNo}.\n` +
      `  computed: ${computedHash}\n` +
      `  ledger:   ${ev.signature.canonicalHash}`
    );
  }

  // Key-lifecycle events (KeyRotation/KeyRevocation) have their OWN signer-authorization + binding
  // rules (contract §8) — validated separately, then skip the release/attestation signer flow.
  if (ev.type === "KeyRotation" || ev.type === "KeyRevocation") {
    validateKeyLifecycleEvent(ev, lineNo);
    console.log(`  ✅ line ${lineNo}: ${ev.type} ${ev.repo} (${ev.key?.action}) — verified`);
    continue;
  }

  // Signature verification
  console.error(`[validate] Verifying signature for line ${lineNo}...`);
  // For ReleasePublished (and any non-third-party type): signer must be a maintainer of the event's
  //   OWN repo (repo-bound).
  // For AttestationPublished/PolicyViolation: signer must be a TRUSTED, correctly-kinded node
  //   (D2 allowlist) and the keyId must resolve to exactly one such node (LDG-007).
  let pubKeyPem;
  const isThirdPartySigned = ["AttestationPublished", "PolicyViolation"].includes(ev.type);
  // Contract §5.3: resolve THIS event's trusted signature time once, gate the resolved key on it.
  const windowCheck = windowCheckFor(ev);

  if (isThirdPartySigned) {
    const allowlist = ev.type === "PolicyViolation" ? trustedPolicy : trustedAttestors;
    const kinds = ev.type === "PolicyViolation" ? POLICY_KINDS : ATTESTOR_KINDS;
    const resolved = resolveTrustedKey(ev.signature.keyId, ev.type, allowlist, kinds, windowCheck, ev);
    if (resolved.error) {
      fail(`${resolved.error} (line ${lineNo})`);
    }
    pubKeyPem = resolved.pk;
  } else {
    // Repo-bound: load + validate the event's own repo node manifest.
    const node = findNodeManifest(ev.repo);
    // Trio Phase 1 (GAPS §3 PR 3): a `governance` node may only sign run attestation types, not releases.
    if (node.kind === "governance") {
      fail(
        `Node "${ev.repo}" has kind="governance", which may only sign run attestation types ` +
        `(${RUN_ATTESTATION_TYPES.join(", ")}), not ${ev.type} (line ${lineNo}).`
      );
    }
    if (!validateNode(node)) {
      fail(`node.json schema failed for ${ev.repo}: ${ajv.errorsText(validateNode.errors)}`);
    }
    // LDG-006: every maintainer must carry a non-empty contact.
    for (const m of node.maintainers || []) {
      if (!m.contact || String(m.contact).trim().length === 0) {
        fail(
          `Maintainer "${m.keyId}" in ${ev.repo} node.json has an empty contact. ` +
          `Every maintainer key must have an attributable contact.`
        );
      }
    }
    pubKeyPem = extractPublicKey(node, ev.signature.keyId, windowCheck);
  }

  const ok = verifyEd25519(pubKeyPem, ev.signature.canonicalHash, ev.signature.value);
  if (!ok) {
    const reason = diagnoseEd25519Failure(pubKeyPem, ev, ev.signature.value);
    fail(`Signature verification failed at line ${lineNo} for ${ev.repo} (keyId=${ev.signature.keyId}): ${reason}`);
  }

  console.log(`  ✅ line ${lineNo}: ${ev.type} ${ev.repo}@${ev.version} — verified`);
}

console.log(`\n✅ All ${newLines.length} event(s) validated. Append-only preserved. Signatures verified.`);
}
