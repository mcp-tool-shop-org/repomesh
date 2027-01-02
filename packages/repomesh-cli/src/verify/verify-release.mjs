// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// verify-release — Verify a release's trust chain from anywhere.
// In standalone mode: fetches ledger + node data from GitHub.
// In dev mode: reads local files.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { debug as debugLog } from "../log.mjs";

function progress(step, msg) { console.error(`[verify] step ${step}: ${msg}`); }

// B-FP-02: ONE indentation style for every --json exit path. Pretty (2-space) everywhere so
// CI logs and human eyeballs see a consistent shape regardless of which exit the run took.
function emitJson(obj) { console.log(JSON.stringify(obj, null, 2)); }

// B-OBS-01: actionable, machine-readable remediation per failure cause. Keyed by the
// `reason` slug a gate failure carries, with a per-attestation-type fallback so a missing
// required attestation always tells the operator exactly which check to publish and how.
const ATTESTATION_HINTS = {
  "sbom.present": "Publish an SBOM attestation (e.g. via the security verifier) for this release.",
  "provenance.present": "Publish a build-provenance attestation (SLSA/in-toto) for this release.",
  "license.audit": "Run the license verifier and publish a license.audit attestation.",
  "security.scan": "Run a vulnerability scan and publish a passing security.scan attestation.",
  "repro.build": "Reproduce the build and publish a repro.build attestation.",
  "signature.chain": "Ensure the release is signed by a key registered under the release repo's node.json.",
};
function hintForFailure({ type, reason }) {
  if (reason === "missing") {
    return ATTESTATION_HINTS[type]
      || `Publish a passing, independently-signed '${type}' attestation for this release.`;
  }
  if (reason === "no passing attestation (warn/unknown only)") {
    return `The '${type}' attestation exists but did not pass. Resolve the finding and re-publish a passing attestation.`;
  }
  if (/invalid signature/.test(reason)) {
    return `The '${type}' attestation's signature did not verify. Re-publish it signed by a trusted attestor key.`;
  }
  if (/result=fail/.test(reason)) {
    return `The '${type}' attestation reported fail. Fix the underlying issue and re-publish a passing attestation.`;
  }
  return ATTESTATION_HINTS[type]
    || `Publish a passing, independently-signed '${type}' attestation for this release.`;
}

import { isRepoMeshCheckout } from "../mode.mjs";
import { fetchText, fetchJson } from "../http.mjs";
import {
  DEFAULT_LEDGER_URL, DEFAULT_NODES_URL,
  DEFAULT_MANIFESTS_URL,
  BUNDLED_TRUSTED_ATTESTORS, BUNDLED_TRUSTED_RUN_ATTESTORS, BUNDLED_ATTESTOR_KINDS,
  BUNDLED_RUN_ATTESTATION_TYPES, BUNDLED_CHECK_POLICIES,
  preloadVerifierPolicy, readVerifierPolicy, checkPolicyForCli,
  isSafeRepoId, isSafeProfileId,
} from "../remote-defaults.mjs";
import { createVerifyContext, mapBounded } from "./verify-context.mjs";
import { canonicalize } from "./canonicalize.mjs";
import { merkleRootForAlgo, isSupportedMerkleAlgo } from "./merkle.mjs";
// SEAM-PARSE-001: the ONE canonical anchor-note metadata parser. SELF-CONTAINED CLI copy of
// verifiers/lib/anchor-notes.mjs (the published package cannot import across the repo boundary); a
// drift test (tests/anchor-notes-drift.test.mjs) pins the two copies byte-identical. The local
// parseAnchorMeta below keeps this site's field-type validation around the canonical parse.
import { parseAnchorPartitionMeta } from "./anchor-notes.mjs";
import { parseStrictJson, isPathInside } from "./safe-json.mjs";
import { verifyAnchorTx } from "./verify-anchor.mjs";
// Key-lifecycle trust predicate + trusted-time resolvers (the shared stable secret, contract §5).
// Imported from the LOCAL CLI mirror (the published package is self-contained). The online CLI
// path uses the ASYNC resolver wired to verify-anchor's closeTime; everyone else is offline/sync.
import {
  isKeyValidForSignature,
  resolveTrustedSignatureTime,
  resolveTrustedSignatureTimeSync,
  deriveKeyWindowConstraints,
  mergeStricterWindow,
  isBundledTrustedAnchorEvent,
  isSignerTrustedForCheck,
  selectLatestVerdictPerSigner,
} from "./key-window.mjs";
import {
  exitCodeForStatus, normalizeFailOn, normalizeFormat,
  buildSarif, buildMarkdown,
} from "./format.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, "..", "..");

// Trust-critical fetches must not be silently redirected, and must be size-capped (CLI-005/006).
const TRUST_FETCH_OPTS = { manualRedirect: true };

// --- Data loading (local or remote) ---

function parseJsonlLines(lines) {
  const results = [];
  let lineNo = 0;
  for (const line of lines) {
    lineNo++;
    if (!line.trim()) continue;
    try {
      // CLI-010: strict parse rejects duplicate keys and non-finite numbers.
      results.push(parseStrictJson(line));
    } catch (e) {
      debugLog(`skipping malformed JSONL line ${lineNo}: ${e.message}`);
    }
  }
  return results;
}

async function loadEvents(opts) {
  if (opts.local) {
    const p = path.join(opts.root, "ledger", "events", "events.jsonl");
    if (!fs.existsSync(p)) return [];
    return parseJsonlLines(fs.readFileSync(p, "utf8").split("\n"));
  }
  const url = opts.ledgerUrl || DEFAULT_LEDGER_URL;
  const text = await fetchText(url, TRUST_FETCH_OPTS);
  return parseJsonlLines(text.split("\n"));
}

// Third-party event types: the signer is allowed to be a different node than ev.repo.
const THIRD_PARTY_TYPES = new Set(["AttestationPublished", "PolicyViolation"]);

function readNodeFromDir(nodePath) {
  if (!fs.existsSync(nodePath)) return null;
  try {
    return parseStrictJson(fs.readFileSync(nodePath, "utf8"));
  } catch (e) {
    debugLog(`failed to parse ${nodePath}: ${e.message}`);
    return null;
  }
}

function extractKeyFromNode(node, keyId) {
  if (!node || typeof node !== "object") return null;
  const m = (node.maintainers || []).find(m => m.keyId === keyId);
  // Carry the matched maintainer (its window fields) so the key-lifecycle predicate (contract §5.3)
  // can decide validity at the trusted signature time AFTER the key is resolved. A window-less
  // maintainer is grandfathered => the predicate returns valid => byte-identical to today.
  if (m?.publicKey) return { publicKey: m.publicKey, nodeId: node.id, kind: node.kind, maintainer: m };
  return null;
}

// D12 (CRITICAL #1): the EFFECTIVE trusted-attestor allowlist. The bundled set (the 5 org nodes)
// is the non-removable floor a remote ledger cannot widen. A fetched verifier.policy.json may
// NARROW the set (intersection only) but NEVER add to it. Disallowed-kind nodes are rejected even
// if their id is allowlisted. Mirrors tools/verify-release.mjs effectiveTrustedAttestors().
function effectiveTrustedAttestors(opts) {
  const bundled = new Set(BUNDLED_TRUSTED_ATTESTORS);
  // Read a validated local or fetched verifier.policy.json and INTERSECT (narrow-only).
  const policy = readVerifierPolicy(opts);
  const fetched = Array.isArray(policy?.trustedAttestors) ? policy.trustedAttestors : null;
  if (fetched) {
    // narrow-only: keep just the bundled nodes the policy ALSO lists.
    return new Set([...bundled].filter(id => fetched.includes(id)));
  }
  return bundled;
}

// A resolved third-party signer is trusted for release verification iff its node id is in the
// effective allowlist AND its node kind is in BUNDLED_ATTESTOR_KINDS, excluding `governance`
// on non-run events (`governance` nodes may only sign run.preregistered / run.outcome /
// cognate.root.anchored, never releases or release attestations).
function isTrustedAttestorNode(key, allowlist, event = null) {
  if (!key || !key.nodeId) return false;
  if (!allowlist.has(key.nodeId)) return false;
  if (!BUNDLED_ATTESTOR_KINDS.includes(key.kind)) return false;
  if (key.kind === "governance") {
    const atts = Array.isArray(event?.attestations) ? event.attestations : [];
    if (atts.length === 0 || !atts.every((a) => a && BUNDLED_RUN_ATTESTATION_TYPES.includes(a.type))) {
      return false;
    }
  }
  return true;
}

function effectiveTrustedRunAttestors(opts) {
  const out = new Set(BUNDLED_TRUSTED_RUN_ATTESTORS);
  const policy = readVerifierPolicy(opts);
  for (const id of Array.isArray(policy?.trustedRunAttestors) ? policy.trustedRunAttestors : []) {
    if (typeof id === "string") out.add(id);
  }
  return out;
}

function getNodeCache(opts) {
  if (opts?.ctx?.nodeCache instanceof Map) return opts.ctx.nodeCache;
  if (!opts || typeof opts !== "object") return new Map();
  if (!(opts.nodeCache instanceof Map)) opts.nodeCache = new Map();
  return opts.nodeCache;
}

function getNodeInFlight(opts) {
  if (opts?.ctx?.nodeInFlight instanceof Map) return opts.ctx.nodeInFlight;
  if (!opts || typeof opts !== "object") return new Map();
  if (!(opts.nodeInFlight instanceof Map)) opts.nodeInFlight = new Map();
  return opts.nodeInFlight;
}

function loadNodeSync(repoId, opts) {
  if (!isSafeRepoId(repoId)) return null;
  const cache = getNodeCache(opts);
  if (cache.has(repoId)) return cache.get(repoId);
  if (opts?.local && opts?.root) {
    const [org, repo] = repoId.split("/");
    const nodesRoot = path.join(opts.root, "ledger", "nodes");
    const nodePath = path.resolve(nodesRoot, org, repo, "node.json");
    if (!isPathInside(nodesRoot, nodePath)) return null;
    if (opts.ctx?.stats) opts.ctx.stats.nodeFetches++;
    const node = readNodeFromDir(nodePath);
    cache.set(repoId, node);
    return node;
  }
  return null;
}

async function preloadNodeForOpts(repoId, opts) {
  if (!isSafeRepoId(repoId)) return null;
  if (opts?.local) return loadNodeSync(repoId, opts);
  const cache = getNodeCache(opts);
  if (cache.has(repoId)) return cache.get(repoId);
  const inFlight = getNodeInFlight(opts);
  if (inFlight.has(repoId)) return inFlight.get(repoId);
  const p = (async () => {
    try {
      if (opts?.ctx?.stats) opts.ctx.stats.nodeFetches++;
      const node = await fetchJson(`${opts?.nodesUrl || DEFAULT_NODES_URL}/${repoId}/node.json`, TRUST_FETCH_OPTS);
      const valid = node && typeof node === "object" ? node : null;
      cache.set(repoId, valid);
      return valid;
    } catch (e) {
      debugLog(e.message);
      cache.set(repoId, null);
      return null;
    } finally {
      inFlight.delete(repoId);
    }
  })();
  inFlight.set(repoId, p);
  return p;
}

async function preloadKeyEventNodes(events, opts, trustedPolicy) {
  if (opts?.local || !Array.isArray(events)) return;
  const cache = getNodeCache(opts);
  const needed = new Set();
  for (const ev of events) {
    if (ev && (ev.type === "KeyRotation" || ev.type === "KeyRevocation") && isSafeRepoId(ev.repo)) {
      if (!cache.has(ev.repo)) needed.add(ev.repo);
      for (const p of trustedPolicy || []) {
        if (isSafeRepoId(p) && !cache.has(p)) needed.add(p);
      }
    }
  }
  if (needed.size === 0) return;
  await mapBounded([...needed], opts?.ctx?.concurrency || 6, (id) => preloadNodeForOpts(id, opts));
}

// Shared anchor-trust evaluation (#153): decides anchor trust with isBundledTrustedAnchorEvent
// over the loaded ledger events and active node source (--local or remote), failing closed.
async function evaluateAnchorTrust(anchorEvent, events, opts) {
  const sig = anchorEvent?.signature;
  if (!sig?.keyId || !Array.isArray(events) || events.length === 0) {
    return { trusted: false, nodeId: null, reason: "anchor event signature invalid" };
  }
  const trustCache = opts?.ctx?.anchorTrustCache;
  let byAnchor = null;
  if (trustCache) {
    byAnchor = trustCache.get(events);
    if (!byAnchor) {
      byAnchor = new Map();
      trustCache.set(events, byAnchor);
    }
    if (byAnchor.has(anchorEvent)) return byAnchor.get(anchorEvent);
  }
  const evalPromise = (async () => {
    const trustedPolicy = readTrustedPolicyNodes(opts);
    const trustedRunAttestors = effectiveTrustedRunAttestors(opts);
    const allowlist = effectiveTrustedAttestors(opts);
    const candidates = BUNDLED_TRUSTED_ATTESTORS.filter((id) => !trustedRunAttestors.has(id));
    if (!opts?.local) {
      if (isSafeRepoId(anchorEvent.repo)) await preloadNodeForOpts(anchorEvent.repo, opts);
      await preloadKeyEventNodes(events, opts, trustedPolicy);
      if (!candidates.some((id) => (loadNodeSync(id, opts)?.maintainers || []).some((m) => m.keyId === sig.keyId))) {
        await mapBounded(candidates, opts?.ctx?.concurrency || 6, (id) => preloadNodeForOpts(id, opts));
      }
    }
    const loadNode = (repoId) => loadNodeSync(repoId, opts);
    if (typeof anchorEvent.repo === "string" && anchorEvent.repo && !loadNode(anchorEvent.repo)) {
      return { trusted: false, nodeId: null, reason: `anchor node ${anchorEvent.repo} could not be loaded` };
    }
    for (const e of events) {
      if (e && (e.type === "KeyRotation" || e.type === "KeyRevocation") && BUNDLED_TRUSTED_ATTESTORS.includes(e.repo) && !loadNode(e.repo)) {
        return { trusted: false, nodeId: null, reason: `node ${e.repo} could not be loaded` };
      }
    }
    const verifySig = (pem, targetEv) => verifyKeyEventSig(targetEv, pem);
    const sharedTrusted = isBundledTrustedAnchorEvent(anchorEvent, {
      trustedAttestors: BUNDLED_TRUSTED_ATTESTORS, trustedRunAttestors, loadNode, events, verifySignature: verifySig, trustedPolicy,
    });
    const matchedNodeId = candidates.find((id) => {
      const node = loadNode(id);
      const m = node && node.kind !== "governance" ? (node.maintainers || []).find((x) => x.keyId === sig.keyId) : null;
      return m?.publicKey && verifySig(String(m.publicKey).trim(), anchorEvent);
    }) || null;
    if (!sharedTrusted || !matchedNodeId || !allowlist.has(matchedNodeId)) {
      const reason = matchedNodeId && !allowlist.has(matchedNodeId)
        ? `anchor signed by non-allowlisted node ${matchedNodeId}`
        : `anchor event signature invalid: no valid trusted anchor key for keyId=${sig.keyId}`;
      return { trusted: false, nodeId: matchedNodeId, reason };
    }
    return { trusted: true, nodeId: matchedNodeId, reason: null };
  })();
  if (byAnchor) byAnchor.set(anchorEvent, evalPromise);
  return evalPromise;
}

// --- Key-lifecycle trust gate (contract §5.3) -------------------------------------------------
// Build a resolver ctx for the event being verified, pre-resolving the earliest TRUSTED anchor
// that covers ev's leaf so the (SYNC) resolver API stays sync while the manifest-loading anchor
// lookup (which IS async in this CLI) happens here. For the ONLINE path we also wire
// ctx.anchorCloseTime to verify-anchor's new closeTime (rung-1 'xrpl'); offline omits it.
//
// `events` is the already-loaded ledger; `anchorIndex` is an OPTIONAL precomputed
// { leaf -> anchorEvent } map (computeVerifyResult builds it once). When absent we resolve the
// single anchor for ev's leaf on demand via the existing findAnchorForHash.
async function buildKeyWindowCtx(ev, events, opts, { online } = {}) {
  // The leaf is the event's own canonicalHash (the same leaf the Merkle tree commits to).
  const leaf = ev?.signature?.canonicalHash;
  let anchorEvent = null;
  let anchorManifest = null;
  let anchorLeaves = null;
  if (typeof leaf === "string" && /^[0-9a-fA-F]{64}$/.test(leaf) && Array.isArray(events)) {
    try {
      const found = await findAnchorForHash(events, leaf, opts, { verifiedOnly: true });
      anchorEvent = found?.anchor || null;
      anchorManifest = found?.manifest || null;
      anchorLeaves = found?.leaves || null;
    } catch (e) { debugLog(`key-window anchor lookup failed: ${e.message}`); }
  }
  // Rung-2 trust gate (§5.2): precompute the trust decision for the resolved anchor via the
  // shared isBundledTrustedAnchorEvent rule so the SYNC resolver below can read it. A
  // non-trusted or rotated-out anchor's timestamp is NOT a trusted clock => the resolver
  // falls through to the self time (provable: false).
  let ctxAnchorTrusted = false;
  if (anchorEvent) {
    try {
      const anchorTrust = await evaluateAnchorTrust(anchorEvent, events, opts);
      ctxAnchorTrusted = anchorTrust.trusted;
    } catch (e) { debugLog(`anchor trust check failed: ${e.message}`); }
  }
  const ctx = {
    findEarliestAnchorForLeaf: (l) => (anchorEvent && l === leaf ? { anchor: anchorEvent } : null),
    isBundledTrustedAnchor: () => ctxAnchorTrusted,
  };
  if (online) {
    // Rung-1 'xrpl': fetch the anchor tx's ledger close-time. Only consulted for a TRUSTED anchor
    // (the resolver applies the rung-2 gate before ever asking). Parses txHash/network from the
    // anchor event's notes meta and binds expected root/manifestHash/count to the verified
    // manifest so a mismatched on-chain tx cannot supply a close-time.
    ctx.anchorCloseTime = async (_txHash, _network) => {
      const meta = parseAnchorMeta(anchorEvent);
      if (!meta?.txHash || !anchorManifest || !Array.isArray(anchorLeaves)) return null;
      try {
        const r = await verifyAnchorTx({
          tx: meta.txHash,
          network: meta.network || anchorManifest.network || "testnet",
          expect: {
            r: anchorManifest.root,
            h: anchorManifest.manifestHash,
            c: anchorLeaves.length,
          },
          opts,
        });
        return r?.ok ? (r.closeTime ?? null) : null;
      } catch (e) { debugLog(`anchorCloseTime fetch failed: ${e.message}`); return null; }
    };
  }
  return ctx;
}

// --- Derive-the-stricter-window hardening (contract §12.1) ------------------------------------
// Finding ① (node.json-tamper / grandfather-strip bypass): this site reads window state from
// node.json and (unlike validate-ledger) does NOT run the §8 binding check, so a tampered node.json
// that STRIPS a revoked key's window fields re-grandfathers it (isWindowed=false => VALID). The
// defence: derive the window INDEPENDENTLY from the signed KeyRotation/KeyRevocation events in the
// ledger and merge the STRICTER of node.json + derived. A tampered node.json can then only ADD
// restriction, never remove what the signed events assert.
//
// §13.1 consolidation: the §4 authorization *validity decision* now lives INSIDE the shared module
// (deriveKeyWindowConstraints's order-aware forward pass). This site supplies ONLY I/O via the NEW
// opts shape — verifySignature/getMaintainer/timeOf/trustedPolicy — each reusing the site's existing
// machinery. The local verifyAndAuthorize implementation is DELETED (a latent drift surface): the
// signer-validity ordering decision (residual ③) is no longer duplicated here.

// Read trustedPolicy node ids from a LOCAL verifier.policy.json (the governance floor, §4.3). Remote
// policy is intentionally not fetched to AUTHORIZE (a remote policy must not be able to widen who may
// revoke); absence => no governance signer, only Path A (surviving same-node) authorizes.
function readTrustedPolicyNodes(opts) {
  if (!opts?.local || !opts?.root) return new Set();
  const policy = readVerifierPolicy(opts);
  const ids = Array.isArray(policy?.trustedPolicy) ? policy.trustedPolicy : [];
  return new Set(ids.filter(id => typeof id === "string"));
}

// Resolve a maintainer object {keyId,publicKey,...} by keyId from a loaded node.json (local or cached remote).
function findMaintainerInNode(orgRepo, keyId, opts) {
  const node = loadNodeSync(orgRepo, opts);
  if (!node) return null;
  const m = (node.maintainers || []).find(x => x.keyId === keyId);
  return m || null;
}

// Resolve the signing PEM for a key-lifecycle event's signer keyId (§13.1 verifySignature I/O):
// same-node (the event's own repo) FIRST, then any trustedPolicy node. Returns
// { pem, nodeRepo } | null.
function resolveKeyEventSigner(keyEvent, opts, trustedPolicy) {
  const signerKeyId = keyEvent?.signature?.keyId;
  if (typeof signerKeyId !== "string" || !signerKeyId) return null;
  const sameNode = findMaintainerInNode(keyEvent.repo, signerKeyId, opts);
  if (sameNode?.publicKey && String(sameNode.publicKey).includes("BEGIN PUBLIC KEY")) {
    return { pem: String(sameNode.publicKey).trim(), nodeRepo: keyEvent.repo };
  }
  for (const policyNode of trustedPolicy) {
    const m = findMaintainerInNode(policyNode, signerKeyId, opts);
    if (m?.publicKey && String(m.publicKey).includes("BEGIN PUBLIC KEY")) {
      return { pem: String(m.publicKey).trim(), nodeRepo: policyNode };
    }
  }
  return null;
}

// Run the canonical-hash + ed25519 check for a key-lifecycle event against a resolved PEM (own
// canonical-hash check; mirrors verifySignature's core without re-entering the window gate, so it
// stays recursion-free and does not re-trigger the derive).
function verifyKeyEventSig(keyEvent, pem) {
  try {
    const ev = parseStrictJson(JSON.stringify(keyEvent));
    const sig = ev.signature;
    if (!sig || typeof sig !== "object" || !sig.canonicalHash || !sig.value) return false;
    delete ev.signature;
    const canonHash = crypto.createHash("sha256").update(canonicalize(ev), "utf8").digest("hex");
    if (canonHash !== sig.canonicalHash) return false;
    return crypto.verify(null, Buffer.from(canonHash, "hex"), pem, Buffer.from(sig.value, "base64"));
  } catch (e) { debugLog(`key-event sig verify failed: ${e.message}`); return false; }
}

// Build the NEW-shape opts for the shared module's ORDER-AWARE deriveKeyWindowConstraints (§13.1).
// The shared module now owns the §4 authorization VALIDITY decision (the order-aware forward pass);
// this site supplies only I/O, each from the site's EXISTING machinery:
//   verifySignature(ev) -> { ok, signerKeyId, signerNodeRepo }
//       Reuses the site's canonical-hash + ed25519 verify + signer-key resolution (same-node FIRST,
//       then a trustedPolicy node). signerNodeRepo is the node the key resolved from (so the shared
//       module's same-node-vs-governance authorization can decide). A non-resolvable / cryptographically
//       invalid signer => ok:false (the event contributes nothing — fail-closed).
//   getMaintainer(keyId, nodeRepo) -> maintainer|null
//       Loads the maintainer (its window fields) from the relevant node.json — same-node = ev.repo,
//       or a trustedPolicy node's repo. The shared module merges it with derivedSoFar for the
//       signer-validity check (the residual ③ fix).
//   timeOf(ev) -> trustedTime
//       Reuses the site's SYNC (offline) trusted-time resolver, with the per-event anchor lookup
//       precomputed (the close-time async rung is the online release path's concern, not the
//       authorization pass — authorization runs sync/offline here).
//   trustedPolicy: Set<nodeRepo>   — the governance floor from verifier.policy.json.
function makeDeriveOpts(events, opts) {
  const trustedPolicy = readTrustedPolicyNodes(opts);
  return {
    verifySignature: (ev) => {
      const signerKeyId = ev?.signature?.keyId ?? null;
      const signer = resolveKeyEventSigner(ev, opts, trustedPolicy);
      if (!signer) return { ok: false, signerKeyId, signerNodeRepo: null };
      const ok = verifyKeyEventSig(ev, signer.pem);
      return { ok, signerKeyId, signerNodeRepo: ok ? signer.nodeRepo : null };
    },
    getMaintainer: (keyId, nodeRepo) => findMaintainerInNode(nodeRepo, keyId, opts),
    timeOf: (ev) => resolveTrustedSignatureTimeSync(ev, buildKeyWindowCtxSyncForAuth(ev, events, opts)),
    trustedPolicy,
  };
}

// A minimal SYNC key-window ctx for the signer-validity time resolution inside the order-aware derive
// pass (§13.1 timeOf I/O). The CLI's anchor lookup is async (it may load a remote manifest), so the
// sync authorization pass uses NO anchor => the resolver falls to the event's self time. This is
// sufficient for the ③ ordering: a key whose compromise invalidity date precedes the event's
// (self-asserted) signing time fails the predicate's `t >= boundary` check regardless of provability,
// and an authorized same-node signer is a grandfathered/valid key whose self time validates it.
function buildKeyWindowCtxSyncForAuth(_ev, _events, _opts) {
  return {
    findEarliestAnchorForLeaf: () => null,
    isBundledTrustedAnchor: () => false,
  };
}

// Apply the key-lifecycle predicate (contract §5.3) to a resolved key candidate. Returns the SAME
// key on valid, or null (the site's existing "no key" shape) carrying dec.reason on invalid. A
// window-less (grandfathered) maintainer always passes => byte-identical to today. `keyCtx` carries
// the event + resolver ctx + online flag the predicate needs; when absent (no ledger context) the
// gate degrades to grandfather-only (windowed keys with no resolvable time fail closed).
//
// §12.1 derive-stricter: BEFORE the predicate, the resolved maintainer's window is merged with the
// constraint derived from the signed ledger events (deriveKeyWindowConstraints) — the MOST
// RESTRICTIVE of node.json + signed-events. A tampered (stripped) node.json can only ADD restriction.
// GRANDFATHER stays byte-identical: no key events for this repo => empty constraints =>
// mergeStricterWindow(maintainer, undefined) returns the maintainer UNCHANGED.
async function gateKeyByWindow(key, keyCtx) {
  if (!key) return key;
  const maintainer = key.maintainer;
  // No maintainer window context at all => treat as grandfathered (preserves today's behavior for
  // every call path that doesn't thread events, e.g. legacy direct callers).
  if (!maintainer || !keyCtx) return key;
  const { ev, ctx, online, events, opts } = keyCtx;
  // §12.1: derive the signed-event window constraint for THIS key (over the node that owns it) and
  // take the stricter. Grandfather: no KeyRotation/KeyRevocation for key.nodeId => undefined => the
  // maintainer is returned unchanged by mergeStricterWindow.
  let eff = maintainer;
  if (Array.isArray(events) && events.length) {
    // §13.1: the shared module runs the ORDER-AWARE forward pass + consolidated §4 authorization; we
    // supply only I/O via the NEW opts shape (verifySignature/getMaintainer/timeOf/trustedPolicy).
    // R21: cache derived constraints per (events, nodeId) across the run so batch verifications
    // never replay the full ledger per signature check.
    let constraintMap;
    const kwCache = opts?.ctx?.keyWindowCache;
    if (kwCache) {
      let byNode = kwCache.get(events);
      if (!byNode) {
        byNode = new Map();
        kwCache.set(events, byNode);
      }
      if (byNode.has(key.nodeId)) {
        constraintMap = byNode.get(key.nodeId);
      } else {
        if (opts.ctx?.stats) opts.ctx.stats.keyWindowDerivations++;
        constraintMap = deriveKeyWindowConstraints(events, key.nodeId, makeDeriveOpts(events, opts));
        byNode.set(key.nodeId, constraintMap);
      }
    } else {
      constraintMap = deriveKeyWindowConstraints(events, key.nodeId, makeDeriveOpts(events, opts));
    }
    const constraint = constraintMap.get(maintainer.keyId);
    eff = mergeStricterWindow(maintainer, constraint);
  }
  const tt = online
    ? await resolveTrustedSignatureTime(ev, ctx)
    : resolveTrustedSignatureTimeSync(ev, ctx);
  keyCtx.trustedTime = { source: tt.source, provable: tt.provable };
  const dec = isKeyValidForSignature(eff, tt);
  if (!dec.valid) {
    debugLog(`key-window gate rejected keyId=${ev?.signature?.keyId}: ${dec.reason}`);
    return null; // the site's existing "no key" shape; dec.reason surfaced via the caller's reason
  }
  return key;
}

// D1: For ReleasePublished (and any NON-third-party event), resolve the verifying key
// ONLY from ev.repo's own node.json, and require signerNode === ev.repo. Cross-node
// keyId lookup is retained ONLY for third-party event types (AttestationPublished,
// PolicyViolation), where the signer is a distinct attestor/policy node.
//
// keyCtx (contract §5.3, OPTIONAL): { ev, ctx, online } for the key-lifecycle window gate. When
// provided, the resolved key is gated at the trusted signature time AFTER the maintainer is found
// by keyId and BEFORE it is returned (§5.3). A windowed key whose signature time is out of window
// resolves to NO key (null). Grandfathered keys pass through unchanged.
async function findPublicKey(keyId, ev, opts, keyCtx) {
  const isThirdParty = THIRD_PARTY_TYPES.has(ev?.type);

  if (!isThirdParty) {
    // Repo-bound: ev.repo's node.json is the ONLY authority.
    if (!isSafeRepoId(ev?.repo)) return null;
    if (opts.local) {
      return gateKeyByWindow(extractKeyFromNode(loadNodeSync(ev.repo, opts), keyId), keyCtx);
    }
    const node = await preloadNodeForOpts(ev.repo, opts);
    if (!node) return null;
    return gateKeyByWindow(extractKeyFromNode(node, keyId), keyCtx);
  }

  // Third-party (AttestationPublished / PolicyViolation): the signer must be a TRUSTED attestor.
  // D12: ONLY nodes in the bundled allowlist (narrowed by a local verifier.policy.json, never
  // widened) and of an allowed kind {attestor, registry} may sign. A valid signature from a
  // non-allowlisted / wrong-kind node resolves to NO key — its attestation is excluded from the
  // gate AND from independent witnesses.
  const allowlist = effectiveTrustedAttestors(opts);
  if (opts.local) {
    // Resolve ONLY from allowlisted node dirs — never scan arbitrary nodes.
    for (const nodeId of allowlist) {
      const found = extractKeyFromNode(loadNodeSync(nodeId, opts), keyId);
      if (found && isTrustedAttestorNode(found, allowlist)) return gateKeyByWindow(found, keyCtx);
    }
    return null;
  }
  // Remote third-party: check cached allowlisted nodes first, then bounded-parallel fetch any
  // uncached allowlisted nodes (eliminating the sequential waterfall while preserving deterministic
  // allowlist scan order). We never fetch arbitrary event-repo nodes.
  const cache = getNodeCache(opts);
  const allowlistIds = [...allowlist];
  for (const nodeId of allowlistIds) {
    if (!cache.has(nodeId)) continue;
    const found = extractKeyFromNode(cache.get(nodeId), keyId);
    if (found && isTrustedAttestorNode(found, allowlist)) return gateKeyByWindow(found, keyCtx);
  }
  const missing = allowlistIds.filter((id) => !cache.has(id));
  if (missing.length > 0) {
    await mapBounded(missing, opts?.ctx?.concurrency || 6, (id) => preloadNodeForOpts(id, opts));
  }
  for (const nodeId of allowlistIds) {
    const node = cache.get(nodeId);
    if (!node) continue;
    const found = extractKeyFromNode(node, keyId);
    if (found && isTrustedAttestorNode(found, allowlist)) return gateKeyByWindow(found, keyCtx);
  }
  return null;
}

// verifySignature(event, opts, keyOpts?) — keyOpts threads the key-lifecycle window context:
//   { events, online }. When `events` is present, the resolved key is gated at the trusted
//   signature time (contract §5.3). Without keyOpts (legacy callers), behavior is grandfather-only
//   (byte-identical to today).
async function verifySignature(event, opts, keyOpts) {
  // CLI-010: round-trip via strict parse so duplicate keys can't split signed/displayed views.
  let ev;
  try {
    ev = parseStrictJson(JSON.stringify(event));
  } catch (e) {
    return { ok: false, reason: `event rejected: ${e.message}` };
  }
  const sig = ev.signature;
  if (!sig || typeof sig !== "object") return { ok: false, reason: "missing signature" };
  delete ev.signature;
  const canonHash = crypto.createHash("sha256").update(canonicalize(ev), "utf8").digest("hex");
  if (canonHash !== sig.canonicalHash) return { ok: false, reason: "canonical hash mismatch" };

  // Build the key-lifecycle window gate ctx (contract §5.3) when ledger events are threaded.
  // The ONLINE path (computeVerifyResult) sets online:true so the async resolver consults the XRPL
  // close-time (rung-1); everyone else stays offline/sync.
  let keyCtx = null;
  if (keyOpts && keyOpts.events) {
    const online = keyOpts.online === true;
    await preloadKeyEventNodes(keyOpts.events, opts, readTrustedPolicyNodes(opts));
    const ctx = await buildKeyWindowCtx(event, keyOpts.events, opts, { online });
    // §12.1: thread the loaded events + opts so gateKeyByWindow can derive the stricter window from
    // the signed KeyRotation/KeyRevocation events (independent of a possibly-tampered node.json).
    keyCtx = { ev: event, ctx, online, events: keyOpts.events, opts, trustedTime: null };
  }

  const key = await findPublicKey(sig.keyId, event, opts, keyCtx);
  const signatureTime = keyCtx?.trustedTime ?? null;
  const withTime = (r) => (signatureTime ? { ...r, signatureTime } : r);
  if (!key) return withTime({ ok: false, reason: `no public key for keyId=${sig.keyId}`, hint: "Ensure the signing repo has registered node.json in the ledger. Run: npx repomesh doctor --repo <org/repo> to check node registration" });

  // D1: for non-third-party events, the resolving node MUST be the event's own repo.
  if (!THIRD_PARTY_TYPES.has(event?.type) && key.nodeId !== event.repo) {
    return withTime({ ok: false, reason: `signer node ${key.nodeId} does not match event repo ${event.repo}` });
  }

  try {
    const ok = crypto.verify(null, Buffer.from(canonHash, "hex"), key.publicKey, Buffer.from(sig.value, "base64"));
    return withTime(ok ? { ok: true, nodeId: key.nodeId } : { ok: false, reason: "signature invalid", hint: "The release may have been tampered with, or the signing key has changed" });
  } catch (e) {
    return withTime({ ok: false, reason: `verify error: ${e.message}`, hint: "The release may have been tampered with, or the signing key has changed" });
  }
}

function getPartitionEvents(events, partitionId) {
  if (partitionId === "all" || partitionId === "genesis") return events;
  if (partitionId.startsWith("since:")) {
    const sinceTs = partitionId.slice(6);
    const idx = events.findIndex(ev =>
      ev.type === "AttestationPublished" && ev.timestamp === sinceTs &&
      (ev.attestations || []).some(a => a.type === "ledger.anchor")
    );
    return idx >= 0 ? events.slice(idx + 1) : events;
  }
  return events.filter(ev => ev.timestamp?.startsWith(partitionId));
}

// Parse an anchor event's notes meta blob (the trailing JSON line). Returns null on failure.
function parseAnchorMeta(anchor) {
  // SEAM-PARSE-001: canonical parse, then keep this site's field-type validation. The canonical
  // parser is byte-identical to verifiers/lib/anchor-notes.mjs (drift test pinned). It already
  // fail-closes (null) on a non-string / no-trailing-JSON / unparseable notes.
  const meta = parseAnchorPartitionMeta(anchor.notes);
  if (!meta) return null;
  if (
    typeof meta.manifestPath !== "string" ||
    (meta.txHash !== undefined && typeof meta.txHash !== "string") ||
    (meta.network !== undefined && typeof meta.network !== "string")
  ) return null;
  return meta;
}

async function loadManifest(meta, opts) {
  const mCache = opts?.ctx?.manifestCache;
  const mInFlight = opts?.ctx?.manifestInFlight;

  if (opts.local) {
    // CLI-011: path.sep-safe containment guard against traversal.
    const resolved = path.resolve(opts.root, meta.manifestPath);
    if (!isPathInside(opts.root, resolved)) return null;
    const cacheKey = `local::${resolved}`;
    if (mCache && mCache.has(cacheKey)) return mCache.get(cacheKey);
    if (!fs.existsSync(resolved)) {
      if (mCache) mCache.set(cacheKey, null);
      return null;
    }
    try {
      if (opts?.ctx?.stats) opts.ctx.stats.manifestFetches++;
      const parsed = parseStrictJson(fs.readFileSync(resolved, "utf8"));
      if (mCache) mCache.set(cacheKey, parsed);
      return parsed;
    } catch (e) {
      debugLog(`failed to parse manifest at ${resolved}: ${e.message}`);
      if (mCache) mCache.set(cacheKey, null);
      return null;
    }
  }
  const manifestsUrl = opts.manifestsUrl || DEFAULT_MANIFESTS_URL;
  const manifestFile = meta.manifestPath.split("/").pop();
  // CLI-011: reject any traversal characters in the basename before composing the URL.
  if (!manifestFile || /[\\/]|\.\./.test(manifestFile)) return null;
  const url = `${manifestsUrl}/${manifestFile}`;
  const cacheKey = `remote::${url}`;
  if (mCache && mCache.has(cacheKey)) return mCache.get(cacheKey);
  if (mInFlight && mInFlight.has(cacheKey)) return mInFlight.get(cacheKey);
  const p = (async () => {
    try {
      if (opts?.ctx?.stats) opts.ctx.stats.manifestFetches++;
      const parsed = await fetchJson(url, TRUST_FETCH_OPTS);
      if (mCache) mCache.set(cacheKey, parsed);
      return parsed;
    } catch (e) {
      debugLog(e.message);
      if (mCache) mCache.set(cacheKey, null);
      return null;
    } finally {
      if (mInFlight) mInFlight.delete(cacheKey);
    }
  })();
  if (mInFlight) mInFlight.set(cacheKey, p);
  return p;
}

// Resolve the exact ordered leaf list a manifest pins. PREFER the manifest's own
// `range` (2-element [firstHash, lastHash]) + `count` to slice a contiguous window of the
// ordered ledger canonicalHash list (hashes.slice(start, start + count)). This is drift-proof:
// it mirrors tools/verify-release.mjs resolveLeavesForManifest AND
// ledger/scripts/validate-ledger.mjs verifyAnchorManifests, which slice the PINNED window
// rather than re-deriving leaves by partition id. The partition-id resolver is wrong for
// 'genesis'/'all' partitions: getPartitionEvents returns ALL current ledger events, so the
// root is recomputed over (today) the full ledger instead of the 8 anchored leaves → MISMATCH
// → false exit-1 for a legitimately anchored release. Falls back to the partition-id resolver
// ONLY for legacy manifests that carry no range/count.
function resolveLeavesForManifest(events, manifest, precomputedHashes = null) {
  const hashes = precomputedHashes || events
    .map(ev => ev.signature?.canonicalHash)
    .filter(h => typeof h === "string" && /^[0-9a-fA-F]{64}$/.test(h));

  if (Array.isArray(manifest.range) && manifest.range.length === 2 && Number.isInteger(manifest.count)) {
    const start = hashes.indexOf(manifest.range[0]);
    if (start === -1) return null; // pinned start no longer present → not anchored here
    const slice = hashes.slice(start, start + manifest.count);
    if (slice.length !== manifest.count) return null; // partition truncated
    if (slice[slice.length - 1] !== manifest.range[1]) return null; // reordered/replaced
    return slice;
  }

  // Legacy fallback: resolve by partition id (only for manifests with no pinned range/count).
  return getPartitionEvents(events, manifest.partitionId)
    .map(ev => ev.signature?.canonicalHash)
    .filter(h => typeof h === "string" && /^[0-9a-fA-F]{64}$/.test(h));
}

// Verify that a loaded anchor manifest cryptographically binds to the resolved leaf slice and
// to any root/manifestHash/count claims carried in the signed anchor event's notes metadata.
// Used by key-window trusted-time resolution so a tampered manifest can never assign an earlier
// provable timestamp to a compromise-revoked signature.
export function isVerifiedAnchorManifest(manifest, meta, leaves) {
  if (!manifest || typeof manifest !== "object" || !Array.isArray(leaves) || leaves.length === 0) {
    return false;
  }
  if (!Number.isInteger(manifest.count) || manifest.count !== leaves.length) {
    return false;
  }
  if (Number.isInteger(meta?.count) && meta.count !== leaves.length) {
    return false;
  }
  if (Number.isInteger(meta?.eventCount) && meta.eventCount !== leaves.length) {
    return false;
  }
  const algo = manifest.algo || "sha256-merkle-v1";
  if (!isSupportedMerkleAlgo(algo)) return false;
  if (typeof manifest.root !== "string" || !manifest.root) return false;
  let recomputedRoot;
  try {
    recomputedRoot = merkleRootForAlgo(leaves, algo);
  } catch {
    return false;
  }
  if (recomputedRoot !== manifest.root) return false;

  const { manifestHash: mh, ...base } = manifest;
  if (typeof mh !== "string" || !mh) return false;
  const recomputedMh = crypto.createHash("sha256").update(canonicalize(base), "utf8").digest("hex");
  if (recomputedMh !== mh) return false;

  if (typeof meta?.merkleRoot === "string" && meta.merkleRoot !== manifest.root) return false;
  if (typeof meta?.root === "string" && meta.root !== manifest.root) return false;
  if (typeof meta?.manifestHash === "string" && meta.manifestHash !== mh) return false;
  return true;
}

async function getAnchorLeafIndex(events, opts, { verifiedOnly = false } = {}) {
  const indexCache = opts?.ctx?.anchorIndexCache;
  if (indexCache && indexCache.has(events)) {
    const cached = await indexCache.get(events);
    return verifiedOnly ? cached.verified : cached.raw;
  }
  const buildPromise = (async () => {
    const anchors = [];
    for (const ev of events) {
      if (
        ev.type === "AttestationPublished" &&
        (ev.attestations || []).some(a => a.type === "ledger.anchor")
      ) {
        const meta = parseAnchorMeta(ev);
        if (meta) anchors.push({ anchor: ev, meta });
      }
    }
    const raw = new Map();
    const verified = new Map();
    if (anchors.length === 0) return { raw, verified };

    const loaded = await mapBounded(
      anchors,
      opts?.ctx?.concurrency || 6,
      async ({ anchor, meta }) => ({ anchor, meta, manifest: await loadManifest(meta, opts) }),
    );
    const hashes = events
      .map(ev => ev.signature?.canonicalHash)
      .filter(h => typeof h === "string" && /^[0-9a-fA-F]{64}$/.test(h));

    // Preserve exact ledger order: the earliest anchor containing a leaf wins.
    for (const { anchor, meta, manifest } of loaded) {
      if (!manifest || typeof manifest !== "object" || !manifest.partitionId) continue;
      const leaves = resolveLeavesForManifest(events, manifest, hashes);
      if (!leaves) continue;
      const entry = { anchor, manifest, meta, leaves };
      const manifestOk = isVerifiedAnchorManifest(manifest, meta, leaves);
      for (const leaf of leaves) {
        if (!raw.has(leaf)) raw.set(leaf, entry);
        if (manifestOk && !verified.has(leaf)) verified.set(leaf, entry);
      }
    }
    return { raw, verified };
  })();
  if (indexCache) indexCache.set(events, buildPromise);
  const built = await buildPromise;
  return verifiedOnly ? built.verified : built.raw;
}

async function findAnchorForHash(events, canonicalHash, opts, { verifiedOnly = false } = {}) {
  const leafMap = await getAnchorLeafIndex(events, opts, { verifiedOnly });
  return leafMap.get(canonicalHash) || null;
}

// --- LEDGER-A-005: local-ledger immutability via committed anchor manifests -------------------
// The exploit: drop a signed KeyRevocation event (+ strip node.json window fields) from a LOCAL
// checkout's ledger so a compromise-revoked key looks live, then verify a post-revocation release.
// The §12.1 derive-stricter window defence CANNOT see a DELETED event. The committed anchor manifests
// (anchor/xrpl/manifests/*.json) pin each partition's Merkle root, so dropping/reordering ANY anchored
// event makes the recomputed root diverge — unforgeable without re-anchoring the partition on-chain.
// This recomputes every committed manifest's root over the LOADED ledger and FAILS on the first
// mismatch/truncation/reorder. Self-contained (uses ./merkle.mjs merkleRootForAlgo), and byte-identical
// in BEHAVIOUR to ledger/scripts/validate-ledger.mjs verifyAnchorManifests (v1+v2 aware) and to the
// tools/verify-release.mjs copy. LOCAL-only: the manifests are read from opts.root (the checkout the
// local ledger lives in); the remote path independently commits to order via on-chain --anchored.
//
// Returns { ok:true } or { ok:false, file, reason, category }. The category distinguishes:
//   - "ledger-tamper": the LEDGER itself was truncated/reordered or an anchored event removed (start
//     not found / slice truncated / partition end moved). This is the LEDGER-A-005 exploit class — the
//     committed manifest is internally fine but the loaded ledger no longer matches it. The per-release
//     --anchored path CANNOT catch this for events outside the verified release's own partition, and is
//     not run at all without --anchored. Always a hard early FAIL.
//   - "manifest-issue": the ledger SLICE is intact (present, contiguous, correct end) but the manifest's
//     own root/algo can't be reproduced (forged manifest root, or an unsupported/future algo). When the
//     verifier is ALSO going to run the per-release anchor path (anchored || anchoredOrLocal), that path
//     produces the richer, established verdict (rootMatch:false hard-FAIL, or unsupportedAlgo UNVERIFIED)
//     for the release's own partition — so we defer to it rather than preempt with a generic verdict.
//     The caller still hard-fails this category when NO anchor path will run (a forged manifest must not
//     pass a plain local verify either).
export function checkLedgerImmutability(events, opts) {
  // LOCAL path only — the threat is a tampered local checkout/clone/cache.
  if (!opts?.local || !opts?.root) return { ok: true };
  // Resolve strictly from the local checkout root (where this ledger lives). REPOMESH_MANIFESTS_PATH
  // is a remote URL default for the online path, so it is honored here ONLY when it names a real local
  // directory — otherwise (unset, or a URL) we use opts.root's committed manifests. This keeps the
  // check self-contained and prevents a URL-valued env var from silently skipping immutability.
  const envManifests = process.env.REPOMESH_MANIFESTS_PATH;
  const useEnvManifests = typeof envManifests === "string"
    && !/^[a-z]+:\/\//i.test(envManifests) && fs.existsSync(envManifests);
  const manifestsDir = path.resolve(useEnvManifests
    ? envManifests
    : path.join(opts.root, "anchor", "xrpl", "manifests"));

  // R21: cache per (events, manifestsDir) on the shared context so verifyAll never recomputes
  // every committed Merkle tree once per release.
  const immCache = opts?.ctx?.immutabilityCache;
  let byDir = null;
  if (immCache) {
    byDir = immCache.get(events);
    if (!byDir) {
      byDir = new Map();
      immCache.set(events, byDir);
    }
    if (byDir.has(manifestsDir)) return byDir.get(manifestsDir);
  }
  const finish = (res) => {
    if (byDir) byDir.set(manifestsDir, res);
    return res;
  };
  if (opts?.ctx?.stats) opts.ctx.stats.immutabilityChecks++;

  let manifestFiles;
  try {
    if (!fs.existsSync(manifestsDir)) return finish({ ok: true });
    manifestFiles = fs.readdirSync(manifestsDir).filter(f => f.endsWith(".json"));
  } catch (e) {
    debugLog(`anchor manifests dir unreadable (immutability check skipped): ${e.message}`);
    return finish({ ok: true });
  }
  if (manifestFiles.length === 0) return finish({ ok: true });

  const hashes = events.map(e => e?.signature?.canonicalHash);
  for (const file of manifestFiles) {
    let manifest;
    try {
      // CLI-010: strict parse (rejects duplicate keys / non-finite numbers) for trust-critical input.
      manifest = parseStrictJson(fs.readFileSync(path.join(manifestsDir, file), "utf8"));
    } catch (e) {
      return finish({ ok: false, file, category: "manifest-issue",
        reason: `anchor manifest ${file} is unreadable/corrupt: ${e.message}` });
    }
    const algo = manifest.algo || "sha256-merkle-v1";
    const { range, count, root } = manifest;
    if (!Array.isArray(range) || range.length !== 2 || typeof root !== "string" || !Number.isInteger(count)) {
      return finish({ ok: false, file, category: "manifest-issue",
        reason: `anchor manifest ${file} is malformed (range/count/root missing)` });
    }
    const start = hashes.indexOf(range[0]);
    if (start === -1) {
      return finish({ ok: false, file, category: "ledger-tamper", reason:
        `immutability violation: anchor manifest ${file} pins a partition starting at ${range[0]} ` +
        `which is no longer present in the ledger (an anchored event was removed)` });
    }
    const slice = hashes.slice(start, start + count);
    if (slice.length !== count || slice.some(h => !h)) {
      return finish({ ok: false, file, category: "ledger-tamper", reason:
        `immutability violation: anchor manifest ${file} partition (count=${count}) is truncated` });
    }
    if (slice[slice.length - 1] !== range[1]) {
      return finish({ ok: false, file, category: "ledger-tamper", reason:
        `immutability violation: anchor manifest ${file} partition end ${range[1]} does not match ` +
        `the ledger (events were reordered or replaced)` });
    }
    // The ledger slice for this partition is INTACT from here on; anything below is a manifest-level
    // issue (forged root / unsupported algo) the per-release anchor path also detects for the release's
    // own partition. B-FP-01 parity: a future/unknown algo is "upgrade the CLI", not a tamper MISMATCH.
    if (!isSupportedMerkleAlgo(algo)) {
      return finish({ ok: false, file, category: "manifest-issue", reason:
        `anchor manifest ${file} pins unsupported merkle algo '${algo}' — upgrade the CLI to verify it` });
    }
    let computed;
    try {
      computed = merkleRootForAlgo(slice, algo);
    } catch (e) {
      return finish({ ok: false, file, category: "manifest-issue",
        reason: `anchor manifest ${file} has an unverifiable algo: ${e.message}` });
    }
    if (computed !== root) {
      return finish({ ok: false, file, category: "manifest-issue", reason:
        `immutability violation: anchor manifest ${file} Merkle root mismatch ` +
        `(manifest.root=${root} recomputed=${computed}) — the manifest does not match the ledger slice ` +
        `(forged manifest root, or an anchored event was modified)` });
    }
  }
  return finish({ ok: true });
}

// --- Profile resolution (D5) ---

// Structural integrity checks that are NOT attestation types.
const NON_ATTESTATION_CHECKS = new Set(["signed", "hasArtifacts", "noPolicyViolations"]);

function loadProfileId(repo, opts) {
  // Repo declares its profile via ledger/nodes/<org>/<repo>/repomesh.profile.json.
  // R26: reject traversal segments in repoId and profileId.
  if (isSafeRepoId(repo) && opts.local && opts.root) {
    const [org, repoName] = repo.split("/");
    const nodesRoot = path.join(opts.root, "ledger", "nodes");
    const p = path.resolve(nodesRoot, org, repoName, "repomesh.profile.json");
    if (isPathInside(nodesRoot, p)) {
      const parsed = readNodeFromDir(p); // reuses strict parse + tolerant failure
      if (parsed?.profileId && isSafeProfileId(parsed.profileId)) return parsed.profileId;
    }
  }
  // Default to baseline (requires no attestation types) when undeclared.
  return "baseline";
}

function loadProfileDef(profileId) {
  const valid = new Set(["baseline", "open-source", "regulated"]);
  const id = isSafeProfileId(profileId) && valid.has(profileId) ? profileId : "baseline";
  const profilesRoot = path.join(PKG_ROOT, "profiles");
  const target = path.resolve(profilesRoot, `${id}.json`);
  if (!isPathInside(profilesRoot, target)) {
    return { id: "baseline", requiredChecks: { integrity: [], assurance: [] } };
  }
  try {
    return parseStrictJson(fs.readFileSync(target, "utf8"));
  } catch (e) {
    debugLog(`failed to load profile ${id}: ${e.message}`);
    return { id, requiredChecks: { integrity: [], assurance: [] } };
  }
}

// The set of attestation types this profile requires to be PRESENT + pass + valid.
// D19: dedup so the reported gate.satisfied array stays aligned with tools/verify-release.mjs
// (which builds requiredAttestationTypes via [...new Set(...)]) — a profile that lists the same
// check in both integrity and assurance must not produce a duplicated satisfied entry.
function requiredAttestationTypes(profileDef) {
  const all = [
    ...(profileDef.requiredChecks?.integrity || []),
    ...(profileDef.requiredChecks?.assurance || []),
  ];
  return [...new Set(all.filter(c => !NON_ATTESTATION_CHECKS.has(c)))];
}

// --- Main verification logic ---

// computeVerifyResult — the pure-ish core. Performs the full verification and RETURNS
// { result, status } where status is one of "PASS" | "FAIL" | "UNVERIFIED" | "ERROR".
// It NEVER calls process.exit and NEVER emits a structured blob — that is the caller's job
// (verifyRelease for the single command, verifyAll for the batch). When `human` is true it
// prints the progressive human/text output inline (preserving the legacy text UX); otherwise
// it stays quiet so a json/sarif/markdown caller can emit a single blob.
//
// FC3: `local` / `localDir` thread a REAL offline path. Resolution order:
//   - explicit local===true OR a defined localDir  -> local mode, root = localDir || cwd  (WINS)
//   - otherwise                                     -> isRepoMeshCheckout() auto-detect, root = cwd
// This fixes the doc/impl drift where `local` was unconditionally overwritten by the auto-detect.
// Resolve local mode + checkout root. Accepts `local: true`, `local: "./path"` (directory string,
// R07), or `localDir: "./path"`. An explicit `local: false` forces remote mode; omitted `local`
// auto-detects via `isRepoMeshCheckout()`.
export function resolveLocalTarget({ local, localDir } = {}) {
  const localString = typeof local === "string" && local.trim().length > 0 ? local.trim() : null;
  const hasLocalDir = typeof localDir === "string" && localDir.trim().length > 0;
  const explicitLocal = local === true || localString !== null || hasLocalDir;
  if (explicitLocal) {
    return { useLocal: true, root: hasLocalDir ? localDir : (localString || process.cwd()) };
  }
  if (local === false) {
    return { useLocal: false, root: process.cwd() };
  }
  return { useLocal: isRepoMeshCheckout(), root: process.cwd() };
}

export async function computeVerifyResult({
  repo, version, anchored, anchoredOrLocal, ledgerUrl, nodesUrl, manifestsUrl, policyUrl,
  local, localDir, failOn, human = false,
  preloadedEvents = null,
  ctx = null,
  _clientFactory = null,
}) {
  const normalizedFailOn = normalizeFailOn(failOn);
  const pack = (result, status) => ({
    result,
    status,
    exitCode: exitCodeForStatus(status, normalizedFailOn),
    failOn: normalizedFailOn,
  });

  const { useLocal, root } = resolveLocalTarget({ local, localDir });
  const ownsCtx = !ctx;
  const activeCtx = ctx || createVerifyContext();
  const opts = {
    local: useLocal,
    root,
    ledgerUrl,
    nodesUrl,
    manifestsUrl,
    policyUrl,
    ctx: activeCtx,
    ...(_clientFactory ? { _clientFactory } : {}),
  };

  try {
    if (human) progress("1/4", "Loading events...");
    let events;
    if (preloadedEvents) {
      events = preloadedEvents;
    } else {
      try {
        events = await loadEvents(opts);
      } catch (e) {
        const isTimeout = e.message?.includes('Timeout') || e.message?.includes('timeout') || e.message?.includes('AbortError');
        const isNetwork = e.message?.includes('fetch') || e.message?.includes('ENOTFOUND');
        const msg = isNetwork || isTimeout
          ? `Network unavailable. Use --local with a local ledger clone for offline verification. (${e.message})`
          : e.message;
        const hint = isTimeout
          ? "Try --local with a local ledger clone, or set REPOMESH_FETCH_TIMEOUT"
          : isNetwork ? "Check your network connection, or use --local with a local ledger clone" : undefined;
        if (human) {
          console.error(`Error: ${msg}`);
          if (hint) console.error(`Hint: ${hint}`);
        }
        // FC1: a load/network failure is an environment error -> exit 2, not a trust FAIL.
        return pack({ ok: false, repo, version, error: msg, ...(hint ? { hint } : {}) }, "ERROR");
      }
    }

    if (events.length === 0) {
      if (human) console.error("Error: No ledger events found.");
      // FC1: empty/unreachable ledger is a usage/environment error -> exit 2.
      return pack({ ok: false, repo, version, error: "No ledger events found.", hint: "Verify the ledger URL, or use --local inside a RepoMesh checkout." }, "ERROR");
    }

    const result = { ok: true, repo, version, release: null, attestations: [], anchor: null, gate: null };

    if (human) {
      console.log(`\nVerifying release: ${repo}@${version}`);
      console.log(`  Mode: ${useLocal ? "local (dev)" : "remote"}`);
      console.log(`  Anchored check: ${anchored ? "yes" : "no"}\n`);
    }

    // LEDGER-A-005: BEFORE any trust logic, assert the LOCAL ledger has not been truncated/reordered
    // relative to the committed anchor manifests. Cached per (events, manifestsDir) on activeCtx.
    const immutability = checkLedgerImmutability(events, opts);
    const deferToAnchorPath = immutability.category === "manifest-issue" && (anchored || anchoredOrLocal);
    if (!immutability.ok && !deferToAnchorPath) {
      result.ok = false;
      result.gate = {
        status: "FAIL",
        failures: [{
          check: "ledger.immutability",
          reason: immutability.reason,
          hint: "The local ledger no longer matches a committed anchor manifest (an anchored event was " +
            "removed, reordered, or modified). Re-clone the ledger from a trusted source and re-verify.",
        }],
      };
      result.anchor = { immutabilityValid: false, manifest: immutability.file, reason: immutability.reason };
      if (human) {
        console.error(`  Ledger immutability: FAIL — ${immutability.reason}`);
        console.log(`\n  Verification: FAIL — ${immutability.reason}\n`);
      }
      return pack(result, "FAIL");
    }

    // 1. Find ReleasePublished event
    const release = events.find(ev =>
      ev.type === "ReleasePublished" && ev.repo === repo && ev.version === version
    );
    if (!release) {
      if (human) console.error(`  ReleasePublished event not found for ${repo}@${version}`);
      // FC1: a missing release is a usage error (wrong --repo/--version) -> exit 2.
      return pack({ ok: false, repo, version, error: `ReleasePublished not found for ${repo}@${version}`, hint: "Check the --repo and --version values, and confirm the release has been broadcast to the ledger." }, "ERROR");
    }

    result.release = {
      timestamp: release.timestamp,
      commit: release.commit,
      artifacts: (release.artifacts || []).length,
      canonicalHash: release.signature?.canonicalHash,
    };

    // 2. Verify signature (D1: repo-bound)
    if (human) progress("2/4", "Discovering keys...");
    if (!release?.signature?.keyId) {
      const reason = "release event missing signature or keyId";
      const hint = "The release was broadcast without a signature. Re-broadcast it signed by the repo's registered key.";
      if (human) console.error(`  Release event missing signature or keyId`);
      return pack({
        ok: false, repo, version, error: `Release event missing signature or keyId`, hint,
        gate: { status: "FAIL", failures: [{ check: "signature.chain", reason, hint }] },
      }, "FAIL");
    }
    if (human) progress("3/4", "Verifying signature...");
    const forceOffline = process.env.REPOMESH_FORCE_OFFLINE === "1" || process.env.REPOMESH_OFFLINE === "1";
    const online = !useLocal && !forceOffline;
    const keyOpts = { events, online };
    const sigResult = await verifySignature(release, opts, keyOpts);
    result.release.signatureValid = sigResult.ok;
    result.release.signerNode = sigResult.ok ? sigResult.nodeId : null;
    result.release.keyId = release.signature.keyId;
    if (sigResult.signatureTime) {
      result.release.signatureTime = sigResult.signatureTime;
    }

    if (!sigResult.ok) {
      result.ok = false;
      result.release.signatureReason = sigResult.reason;
      if (sigResult.hint) result.release.hint = sigResult.hint;
      result.gate = {
        status: "FAIL",
        failures: [{
          check: "signature.chain",
          reason: sigResult.reason,
          hint: sigResult.hint || "The release signature did not verify. Confirm the signing key is registered under the release repo's node.json.",
        }],
      };
      if (human) {
        console.error(`    Signature: FAILED (${sigResult.reason})`);
        if (sigResult.hint) console.error(`    Hint: ${sigResult.hint}`);
        console.log(`\n  Verification: FAIL — ${sigResult.reason}\n`);
      }
      return pack(result, "FAIL");
    }

    const releaseSignerNode = sigResult.nodeId;

    if (human) {
      console.log(`  Release event found: ${release.timestamp}`);
      console.log(`    Commit:    ${release.commit}`);
      console.log(`    Artifacts: ${(release.artifacts || []).length}`);
      console.log(`    Signature: VALID (keyId=${release.signature.keyId}, node=${releaseSignerNode})`);
    }

    // Resolve profile early so profileOverrides from verifier.policy.json apply consistently
    // to both independent-witness recognition and the attestation gate (R12).
    const profileId = loadProfileId(repo, opts);
    const profileDef = loadProfileDef(profileId);
    const required = requiredAttestationTypes(profileDef);

    // 3. Index + verify attestations, select latest by ledger index per (type, signerNode) — CLI-003.
    const rawAttestations = events
      .map((ev, ledgerIndex) => ({ att: ev, ledgerIndex }))
      .filter(({ att }) =>
        att.type === "AttestationPublished" && att.repo === repo && att.version === version
      );

    // Map: type -> Map(signerNode -> { result, signatureValid, timestamp, signerNode, ledgerIndex })
    const byType = new Map();
    const invalidTypes = new Set();
    const independentSigners = new Set();
    const policyState = await preloadVerifierPolicy(opts);

    for (const { att, ledgerIndex } of rawAttestations) {
      const sigOk = await verifySignature(att, opts, keyOpts);
      const signerNode = sigOk.ok ? sigOk.nodeId : null;
      const ts = att.timestamp || "";
      const types = new Set((att.attestations || []).map(a => a.type));
      const noteLines = String(att.notes || "").split("\n").filter(Boolean);
      for (const t of types) {
        let attResult = "unknown";
        for (const line of noteLines) {
          const noteMatch = line.match(/^([^:]+):\s*(pass|warn|fail|unscored)\b/);
          if (noteMatch && noteMatch[1].trim() === t) {
            attResult = noteMatch[2];
            break;
          }
        }
        if (attResult === "unknown") {
          for (const a of (att.attestations || [])) {
            if (a?.type === t && typeof a.uri === "string") {
              const uriMatch = a.uri.match(/^repomesh:attestor:([^:]+):(pass|warn|fail|unscored)$/);
              if (uriMatch && uriMatch[1] === t) {
                attResult = uriMatch[2];
                break;
              }
            }
          }
        }
        if (!sigOk.ok || !signerNode) {
          invalidTypes.add(t);
        }
        selectLatestVerdictPerSigner(byType, t, signerNode, {
          result: attResult,
          signatureValid: sigOk.ok,
          timestamp: ts,
          signerNode,
          ledgerIndex,
        });
        if (
          sigOk.ok &&
          signerNode &&
          signerNode !== releaseSignerNode &&
          Object.hasOwn(BUNDLED_CHECK_POLICIES, t) &&
          isSignerTrustedForCheck(signerNode, checkPolicyForCli(t, policyState, profileId))
        ) {
          independentSigners.add(signerNode);
        }
      }
    }

    // Flatten the selected (latest-per-signer) attestations for reporting.
    const selected = [];
    for (const [type, perSigner] of byType) {
      for (const [, sel] of perSigner) {
        selected.push({ type, ...sel });
      }
    }
    result.attestations = selected.map(s => ({
      type: s.type, result: s.result, signatureValid: s.signatureValid, signerNode: s.signerNode,
    }));

    if (human) {
      console.log(`\n  Attestations (${result.attestations.length} selected, latest-per-signer):`);
      for (const a of result.attestations) {
        console.log(`    ${a.signatureValid ? "VALID" : "FAIL"}  ${a.type}: ${a.result}${a.signerNode ? ` (${a.signerNode})` : ""}`);
      }
    }

    // 4. Attestation GATE driven by the repo trust profile + verifier policy profileOverrides.
    const gate = {
      profile: profileId,
      requiredTypes: required,
      satisfied: [],
      failures: [],
      independentAttestors: [...independentSigners],
      status: "PASS",
    };
    if (!policyState.ok) {
      gate.policyError = policyState.error;
      result.policyError = policyState.error;
      gate.failures.push({
        check: "verifier.policy",
        type: "verifier.policy",
        reason: policyState.error.reason,
        hint: policyState.error.hint,
      });
    }

    for (const type of required) {
      const checkPolicy = checkPolicyForCli(type, policyState, profileId);
      const perSigner = byType.get(type);
      const relevant = perSigner
        ? [...perSigner.values()].filter(
            sel => sel.signatureValid && isSignerTrustedForCheck(sel.signerNode, checkPolicy)
          )
        : [];
      if (type === "signature.chain" && result.release.signatureValid && relevant.length === 0 && !invalidTypes.has(type)) {
        gate.satisfied.push(type);
        continue;
      }
      if (relevant.length === 0) {
        const reason = "missing";
        gate.failures.push({ check: type, type, reason, hint: hintForFailure({ type, reason }) });
        continue;
      }
      const quorum = Number.isInteger(checkPolicy.quorum) && checkPolicy.quorum >= 1 ? checkPolicy.quorum : 1;
      const conflictPolicy = checkPolicy.conflictPolicy || "fail-wins";
      let passCount = 0;
      let warnCount = 0;
      let failCount = 0;
      let unscoredCount = 0;
      let otherCount = 0;
      for (const sel of relevant) {
        if (!sel.signatureValid) { failCount++; continue; }
        if (sel.result === "fail") { failCount++; continue; }
        if (sel.result === "pass") passCount++;
        else if (sel.result === "warn") warnCount++;
        else if (sel.result === "unscored") unscoredCount++;
        else otherCount++;
      }
      if (conflictPolicy === "quorum-pass") {
        if (passCount >= quorum) {
          gate.satisfied.push(type);
        } else {
          const reason = failCount > 0
            ? "selected attestation failed or has invalid signature"
            : `quorum not met (${passCount}/${quorum} passing attestations)`;
          gate.failures.push({ check: type, type, reason, hint: hintForFailure({ type, reason }) });
        }
      } else if (conflictPolicy === "majority") {
        const nonPassMax = Math.max(failCount, warnCount, unscoredCount, otherCount);
        if (passCount > nonPassMax && passCount >= quorum) {
          gate.satisfied.push(type);
        } else {
          const reason = failCount > 0 && failCount >= passCount
            ? "selected attestation failed or has invalid signature"
            : unscoredCount > 0 && unscoredCount >= passCount
              ? "selected attestation is unscored (verifier could not certify)"
              : warnCount > 0 && warnCount >= passCount
                ? "no passing attestation (warn/unknown only)"
                : passCount > 0 && passCount < quorum
                  ? `quorum not met (${passCount}/${quorum} passing attestations)`
                  : "no passing attestation (warn/unknown only)";
          gate.failures.push({ check: type, type, reason, hint: hintForFailure({ type, reason }) });
        }
      } else {
        // Default: fail-wins (matches build-trust.mjs: fail > unscored > warn > pass)
        if (failCount > 0) {
          const reason = "selected attestation failed or has invalid signature";
          gate.failures.push({ check: type, type, reason, hint: hintForFailure({ type, reason }) });
        } else if (unscoredCount > 0) {
          const reason = "selected attestation is unscored (verifier could not certify)";
          gate.failures.push({ check: type, type, reason, hint: hintForFailure({ type, reason }) });
        } else if (warnCount > 0) {
          const reason = "selected attestation reported warn (mixed pass/warn does not pass under fail-wins)";
          gate.failures.push({ check: type, type, reason, hint: hintForFailure({ type, reason }) });
        } else if (passCount >= quorum) {
          gate.satisfied.push(type);
        } else if (passCount > 0) {
          const reason = `quorum not met (${passCount}/${quorum} passing attestations)`;
          gate.failures.push({ check: type, type, reason, hint: hintForFailure({ type, reason }) });
        } else {
          const reason = "no passing attestation (warn/unknown only)";
          gate.failures.push({ check: type, type, reason, hint: hintForFailure({ type, reason }) });
        }
      }
    }

    // Also surface any selected attestation (even non-required) that is a hard fail from a signer allowed for that check.
    for (const a of result.attestations) {
      const cp = checkPolicyForCli(a.type, policyState, profileId);
      if (
        a.signatureValid &&
        a.result === "fail" &&
        cp.conflictPolicy !== "majority" &&
        cp.conflictPolicy !== "quorum-pass" &&
        isSignerTrustedForCheck(a.signerNode, cp)
      ) {
        const reason = "attestation result=fail";
        gate.failures.push({ check: a.type, type: a.type, reason, hint: hintForFailure({ type: a.type, reason }) });
      }
    }

    const hasIndependentAttestor = independentSigners.size > 0;

    if (gate.failures.length > 0) {
      gate.status = "FAIL";
      result.ok = false;
    }

    result.gate = gate;

    if (human) {
      console.log(`\n  Trust gate (profile=${profileId}): ${gate.status === "FAIL" ? "FAIL" : "(pending independence/anchor)"}`);
      if (required.length) console.log(`    Required: ${required.join(", ")}`);
      if (gate.satisfied.length) console.log(`    Satisfied: ${gate.satisfied.join(", ")}`);
      for (const f of gate.failures) {
        console.log(`    MISSING/FAILED: ${f.type} (${f.reason})`);
        if (f.hint) console.log(`      Hint: ${f.hint}`);
      }
      console.log(`    Independent attestors: ${hasIndependentAttestor ? [...independentSigners].join(", ") : "NONE"}`);
    }

    // 5. Anchor verification (D4)
    if (human) progress("4/4", "Checking anchor...");
    let anchorXrplVerified = false;
    let anchorSignerTrusted = false;
    if (anchored) {
      const releaseHash = release.signature.canonicalHash;
      if (human) {
        console.log(`\n  Anchor verification:`);
        console.log(`    Release canonicalHash: ${releaseHash}`);
      }

      const anchorResult = await findAnchorForHash(events, releaseHash, opts);
      if (!anchorResult) {
        const reason = "no anchor partition contains this release";
        const hint = "This release has not been anchored to the XRPL ledger yet. Drop --anchored, or wait for the next anchor cycle.";
        result.ok = false;
        result.anchor = { anchored: false, reason, hint };
        result.gate.status = "UNVERIFIED";
        result.gate.failures.push({ check: "anchor", reason: `anchor-not-found: ${reason}`, hint });
        if (human) {
          console.error(`    NOT anchored: ${reason} (--anchored requires a verified anchor)`);
          console.error(`    Hint: ${hint}`);
          console.log(`\n  Verification: UNVERIFIED — ${reason}\n`);
        }
        return pack(result, "UNVERIFIED");
      }

      const { anchor: anchorEvent, manifest, meta, leaves } = anchorResult;

      const anchorTrust = await evaluateAnchorTrust(anchorEvent, events, opts);
      anchorSignerTrusted = anchorTrust.trusted;
      const anchorSignerReason = anchorSignerTrusted ? null : anchorTrust.reason;

      // 5a. Manifest hash integrity.
      const { manifestHash: mh, ...base } = manifest;
      const recomputedMh = crypto.createHash("sha256").update(canonicalize(base), "utf8").digest("hex");
      if (recomputedMh !== mh) {
        result.ok = false;
        const reason = "manifest hash does not match its contents";
        const hint = "The anchor manifest is internally inconsistent (its declared manifestHash does not match its body). Do not trust this anchor.";
        result.anchor = { anchored: true, manifestValid: false, reason, hint };
        result.gate.status = "FAIL";
        result.gate.failures.push({ check: "anchor.manifest", reason, hint });
        if (human) {
          console.error(`    ManifestHash: MISMATCH`);
          console.error(`    Hint: ${hint}`);
        }
        return pack(result, "FAIL");
      }

      // 5b. D4 step 2: recompute the Merkle root from leaves (algo-dispatched) and assert == manifest.root.
      if (!isSupportedMerkleAlgo(manifest.algo)) {
        const reason = `unsupported merkle algo ${manifest.algo} — upgrade CLI`;
        const hint = `This release was anchored with merkle algorithm '${manifest.algo}', which this version of repomesh cannot recompute. Upgrade: npm install -g @mcptoolshop/repomesh@latest`;
        result.ok = false;
        result.anchor = { anchored: true, manifestValid: true, algo: manifest.algo, unsupportedAlgo: true, reason, hint };
        result.gate.status = "UNVERIFIED";
        result.gate.failures.push({ check: "anchor.merkle", reason, hint });
        if (human) {
          console.error(`    Merkle root: ${reason}`);
          console.error(`    Hint: ${hint}`);
          console.log(`\n  Verification: UNVERIFIED — ${reason}\n`);
        }
        return pack(result, "UNVERIFIED");
      }
      let recomputedRoot = null;
      try {
        recomputedRoot = merkleRootForAlgo(leaves, manifest.algo);
      } catch (e) { debugLog(`merkle recompute failed: ${e.message}`); }
      const rootMatch = recomputedRoot === manifest.root;
      if (!rootMatch) {
        result.ok = false;
        const reason = "recomputed merkle root does not match the manifest root";
        const hint = "The anchored leaves do not reproduce the manifest's root. The ledger may have been altered, or this is the wrong partition. Do not trust this release.";
        result.anchor = { anchored: true, manifestValid: true, rootMatch: false, reason, hint };
        result.gate.status = "FAIL";
        result.gate.failures.push({ check: "anchor.merkle", reason, hint });
        if (human) {
          console.error(`    Merkle root: MISMATCH (recomputed != manifest.root)`);
          console.error(`    Hint: ${hint}`);
        }
        return pack(result, "FAIL");
      }

      // 5c. D4 step 3/4: XRPL on-chain verification when txHash present + online.
      let xrplVerified = false;
      let xrplReason = null;
      const forceOfflineAnchor = process.env.REPOMESH_FORCE_OFFLINE === "1" || process.env.REPOMESH_OFFLINE === "1";
      if (meta.txHash && !forceOfflineAnchor) {
        try {
          const xr = await verifyAnchorTx({
            tx: meta.txHash,
            network: meta.network || manifest.network || "testnet",
            expect: { r: manifest.root, h: manifest.manifestHash, c: leaves.length },
            opts,
          });
          xrplVerified = xr.ok;
          if (!xr.ok) xrplReason = xr.reason;
        } catch (e) {
          xrplReason = `XRPL fetch failed: ${e.message}`;
          debugLog(xrplReason);
        }
      } else if (meta.txHash) {
        xrplReason = "offline (XRPL NOT verified)";
      } else {
        xrplReason = "no txHash in anchor (local-manifest-only)";
      }
      anchorXrplVerified = xrplVerified;

      result.anchor = {
        anchored: true, manifestValid: true, rootMatch: true,
        partition: manifest.partitionId, root: manifest.root,
        manifestHash: manifest.manifestHash,
        txHash: meta.txHash || null, network: meta.network || null,
        xrplVerified,
        signerTrusted: anchorSignerTrusted,
        ...(anchorSignerReason ? { signerReason: anchorSignerReason } : {}),
        ...(anchorTrust.nodeId ? { signerNode: anchorTrust.nodeId } : {}),
        ...(xrplReason ? { xrplReason } : {}),
      };

      if (!xrplVerified && !anchoredOrLocal) {
        const hint = "Re-run online for on-chain XRPL verification, or use --anchored-or-local to accept the locally-recomputed manifest.";
        result.ok = false;
        result.gate.status = "UNVERIFIED";
        result.gate.failures.push({ check: "anchor.xrpl", reason: `XRPL not verified: ${xrplReason || "offline"}`, hint });
        if (human) {
          console.error(`    anchored: local-manifest-only (XRPL NOT verified${xrplReason ? `: ${xrplReason}` : ""})`);
          console.error(`    Hint: ${hint}`);
          console.log(`\n  Verification: UNVERIFIED — XRPL not verified${xrplReason ? `: ${xrplReason}` : ""}\n`);
        }
        return pack(result, "UNVERIFIED");
      }

      if (human) {
        console.log(`    Partition:    ${manifest.partitionId}`);
        console.log(`    Root:         ${manifest.root} (recomputed MATCH)`);
        console.log(`    ManifestHash: VERIFIED`);
        if (meta.txHash) console.log(`    XRPL tx:      ${meta.txHash} (${xrplVerified ? "VERIFIED on-chain" : "NOT verified"})`);
      }
    }

    // 6. Finalize the gate verdict now that anchor status is known.
    if (gate.status !== "FAIL") {
      const anchorWitness = anchorXrplVerified ||
        (anchoredOrLocal && result.anchor?.rootMatch === true && anchorSignerTrusted === true);
      const hasIndependentWitness = hasIndependentAttestor || anchorWitness;
      if (!hasIndependentWitness) {
        gate.status = "UNVERIFIED";
        result.ok = false;
        const anchorReason = result.anchor?.signerReason;
        gate.failures.push(anchorReason
          ? {
              check: "independence",
              reason: `no independent witness — ${anchorReason}`,
              hint: "The anchor signer is not a trusted RepoMesh attestor node, so it cannot witness this release. Wait for a trusted on-chain anchor, or obtain an independent attestation.",
            }
          : {
              check: "independence",
              reason: "no independent witness (self-signed only; no trusted attestation or verified anchor)",
              hint: "A release needs at least one independent witness. Obtain an attestation signed by a trusted RepoMesh attestor, or verify it with --anchored once it is anchored on-chain.",
            });
      } else {
        gate.status = "PASS";
      }
    }
    result.gate = gate;

    if (human) {
      if (anchored && result.anchor?.anchored) {
        const a = result.anchor;
        if (a.xrplVerified) {
          console.log(`\n  Anchored: YES (partition=${a.partition}, tx=${a.txHash}, XRPL-verified)`);
        } else {
          console.log(`\n  Anchored: local-manifest-only (XRPL NOT verified)`);
        }
      } else if (anchored) {
        console.log(`\n  Anchored: NO`);
      }
      if (gate.status === "PASS") {
        console.log(`\n  Verification: PASS\n`);
      } else {
        const primary = (gate.failures && gate.failures[0]) || null;
        const cause = primary ? (primary.reason || primary.check) : "no independent witness";
        console.log(`\n  Verification: ${gate.status} — ${cause}`);
        if (primary?.hint) console.log(`  Hint: ${primary.hint}`);
        console.log("");
      }
    }

    return pack(result, gate.status);
  } finally {
    if (ownsCtx) await activeCtx.close();
  }
}

// --- Single emit path (FC4) ----------------------------------------------
// All non-text structured formats flow through here. text is emitted progressively inside
// computeVerifyResult (human=true), so emit() handles only json/sarif/markdown.
export function emitResult(result, format) {
  if (format === "json") { emitJson(result); return; }
  if (format === "sarif") { emitJson(buildSarif(result)); return; }
  if (format === "markdown") { console.log(buildMarkdown(result)); return; }
  // text: nothing to do here — already printed progressively.
}

// --- The verify-release command wrapper (FC1 + FC4 + FC3) ----------------
// Backwards-compatible signature: still accepts `json`. New: `format`, `failOn`, `local`,
// `localDir`. Computes the result, emits in the chosen format, then exits with the FC1 code.
export async function verifyRelease(args = {}) {
  const failOn = normalizeFailOn(args.failOn);
  const format = normalizeFormat({ format: args.format, json: args.json });
  const human = format === "text";

  const { result, status, exitCode } = await computeVerifyResult({
    repo: args.repo,
    version: args.version,
    anchored: args.anchored,
    anchoredOrLocal: args.anchoredOrLocal,
    ledgerUrl: args.ledgerUrl,
    nodesUrl: args.nodesUrl,
    manifestsUrl: args.manifestsUrl,
    policyUrl: args.policyUrl,
    local: args.local,
    localDir: args.localDir,
    failOn,
    human,
  });

  // Single structured emit path (text already printed progressively above).
  emitResult(result, format);

  // FC1: with --fail-on=fail, an UNVERIFIED status is success — print a warning so the operator
  // sees the status didn't change, only the gate severity.
  if (status === "UNVERIFIED" && failOn === "fail" && human) {
    console.error("Warning: status is UNVERIFIED but --fail-on=fail treats it as success (exit 0).");
  }

  process.exit(exitCode);
}
