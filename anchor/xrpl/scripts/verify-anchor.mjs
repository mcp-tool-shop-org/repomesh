#!/usr/bin/env node
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// verify-anchor.mjs — Public verifiability for XRPL-anchored Merkle roots.
//
// Usage:
//   node anchor/xrpl/scripts/verify-anchor.mjs --tx <txHash>
//   node anchor/xrpl/scripts/verify-anchor.mjs --tx <txHash> --network testnet
//
// Verifies (D4 / ANC-001 / ANC-002 / REG-001 / R18 / R28):
//   1. Fetches the XRPL tx, extracts the repomesh-anchor-v1 memo.
//   2. Resolves the bounded historical partition (committed manifest range/count, with on-chain
//      memo rg/c bounds fallback) so appending newer events never breaks older anchor verification.
//   3. Recomputes the Merkle root from the local ledger partition USING THE ALGO the memo/manifest
//      declares (sha256-merkle-v1 vs sha256-merkle-v2).
//   4. Recomputes manifestHash from the canonical manifest base.
//   5. Asserts the on-chain tx is real and authoritative:
//        - tx.validated === true                      (ANC-002)
//        - meta.TransactionResult === 'tesSUCCESS'
//        - tx.Account ∈ trustedAnchorAccounts          (ANC-001)
//   6. Asserts the on-chain memo r/h/c bind to the local root/manifestHash/count (REG-001).
//   7. Validates the chain link (prev) via shared parseAnchorPartitionMeta.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { merkleRootForAlgo } from "./merkle.mjs";
import { parseAnchorPartitionMeta } from "../../../verifiers/lib/anchor-notes.mjs";
import {
  BUNDLED_TRUSTED_ACCOUNTS,
  resolveTrustedAnchorAccounts,
  noteRippledBuild,
} from "../../../packages/repomesh-cli/src/trusted-anchor-accounts.mjs";

// Manifest version — bump when anchor format changes (future: version negotiation)
const MANIFEST_VERSION = 1;
const HEX64_RE = /^[0-9a-fA-F]{64}$/;

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const LEDGER_PATH = path.join(ROOT, "ledger", "events", "events.jsonl");
const CONFIG_PATH = path.join(import.meta.dirname, "..", "config.json");
const MANIFESTS_DIR = path.join(import.meta.dirname, "..", "manifests");

// Re-export so callers and the drift test see the same array the CLI ships.
export { BUNDLED_TRUSTED_ACCOUNTS };

function hexToString(hex) { return Buffer.from(hex, "hex").toString("utf8"); }

function canonicalize(value) {
  return JSON.stringify(sortKeys(value));
}
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.keys(v).sort().reduce((o, k) => { o[k] = sortKeys(v[k]); return o; }, {});
  }
  return v;
}
function sha256hex(str) {
  return crypto.createHash("sha256").update(str, "utf8").digest("hex");
}

// LEDGER-A-004: convert an XRPL Ripple-epoch close-time (seconds since 2000-01-01T00:00:00Z) to a
// JS Date. Ripple epoch offset from the Unix epoch is 946684800 s (contract §5.2).
export function rippleDateToCloseTime(rippleEpochSeconds) {
  if (typeof rippleEpochSeconds !== "number" || !Number.isFinite(rippleEpochSeconds)) return null;
  const d = new Date((rippleEpochSeconds + 946684800) * 1000);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Best-effort local Merkle root for operator guidance when the network/tx is unavailable (ANC-B01).
export function localManifestRoot(root) {
  const manifestsDir = path.join(root, "anchor", "xrpl", "manifests");
  if (!fs.existsSync(manifestsDir)) return null;
  const files = fs.readdirSync(manifestsDir).filter(f => f.endsWith(".json"));
  const ordered = [...files].sort((a, b) => (a === "genesis.json" ? -1 : b === "genesis.json" ? 1 : 0));
  for (const f of ordered) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(manifestsDir, f), "utf8"));
      if (m && typeof m.root === "string") return m.root;
    } catch { /* skip unreadable manifest */ }
  }
  return null;
}

function readEvents(ledgerPath = LEDGER_PATH) {
  if (!fs.existsSync(ledgerPath)) return [];
  return fs.readFileSync(ledgerPath, "utf8")
    .split("\n").filter(l => l.trim().length > 0).map(l => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
}

// R18: locate committed manifest bounds (`range` + `count`) matching an on-chain memo.
// Matches primarily on `manifestHash === memo.h` (unique partition identity, ANC-004), falling
// back to `partitionId === memo.p` when present. If no local manifest matches, falls back to the
// on-chain memo's own `rg` ("first..last") and `c` (count) bounds so historical partitions still
// verify even after newer events are appended to the ledger.
export function loadManifestBoundsForMemo(manifestsDir, memo) {
  if (manifestsDir && fs.existsSync(manifestsDir)) {
    const files = fs.readdirSync(manifestsDir).filter(f => f.endsWith(".json")).sort();
    let byPartitionId = null;
    for (const file of files) {
      let manifest;
      try {
        manifest = JSON.parse(fs.readFileSync(path.join(manifestsDir, file), "utf8"));
      } catch {
        continue;
      }
      if (!manifest || typeof manifest !== "object") continue;
      if (memo?.h && manifest.manifestHash === memo.h) {
        return {
          source: "manifest",
          file,
          range: Array.isArray(manifest.range) && manifest.range.length === 2 ? manifest.range : null,
          count: Number.isInteger(manifest.count) && manifest.count > 0 ? manifest.count : null,
        };
      }
      if (!byPartitionId && memo?.p && manifest.partitionId === memo.p) {
        byPartitionId = {
          source: "manifest",
          file,
          range: Array.isArray(manifest.range) && manifest.range.length === 2 ? manifest.range : null,
          count: Number.isInteger(manifest.count) && manifest.count > 0 ? manifest.count : null,
        };
      }
    }
    if (byPartitionId) return byPartitionId;
  }

  // Fallback to on-chain memo bounds (`rg` and `c`).
  const rangeParts =
    typeof memo?.rg === "string" && memo.rg !== "0" && memo.rg.includes("..")
      ? memo.rg.split("..")
      : null;
  const range =
    rangeParts && rangeParts.length === 2 && HEX64_RE.test(rangeParts[0]) && HEX64_RE.test(rangeParts[1])
      ? [rangeParts[0], rangeParts[1]]
      : null;
  const count = Number.isInteger(Number(memo?.c)) && Number(memo?.c) > 0 ? Number(memo.c) : null;
  if (range || count) {
    return { source: "memo", file: null, range, count };
  }
  return null;
}

// Resolve a partition's events.
//
// R18: when `bounds` (`{ range: [firstHash, lastHash], count }`) is supplied (from a committed
// manifest or on-chain memo), slice the EXACT committed historical window so appending newer
// events to the ledger never breaks verification of older anchors.
//
// When `bounds` is omitted (backward-compatible 2-arg call), preserves existing partition behavior
// including `fellBack: true` when a `since:` boundary anchor marker is missing (ANC-B06).
export function resolvePartition(events, partitionId, bounds = null) {
  const evs = Array.isArray(events) ? events : [];
  const validEvents = evs.filter(ev => {
    const h = ev?.signature?.canonicalHash;
    return typeof h === "string" && HEX64_RE.test(h);
  });

  if (bounds && typeof bounds === "object") {
    const range = Array.isArray(bounds.range) && bounds.range.length === 2 ? bounds.range : null;
    const count = Number.isInteger(bounds.count) && bounds.count > 0 ? bounds.count : null;

    if (range && HEX64_RE.test(range[0]) && HEX64_RE.test(range[1])) {
      const start = validEvents.findIndex(ev => ev.signature.canonicalHash === range[0]);
      if (start === -1) {
        return { events: [], fellBack: false, bounded: true, boundError: "partition start leaf not found" };
      }
      if (count !== null) {
        const slice = validEvents.slice(start, start + count);
        if (slice.length !== count) {
          return { events: slice, fellBack: false, bounded: true, boundError: "partition truncated" };
        }
        if (slice[slice.length - 1].signature.canonicalHash !== range[1]) {
          return { events: slice, fellBack: false, bounded: true, boundError: "partition end leaf mismatch" };
        }
        return { events: slice, fellBack: false, bounded: true };
      }
      const end = validEvents.findIndex((ev, idx) => idx >= start && ev.signature.canonicalHash === range[1]);
      if (end === -1) {
        return { events: [], fellBack: false, bounded: true, boundError: "partition end leaf not found" };
      }
      return { events: validEvents.slice(start, end + 1), fellBack: false, bounded: true };
    }

    if (count !== null) {
      const base = resolvePartition(evs, partitionId, null);
      return {
        events: base.events.slice(0, count),
        fellBack: base.fellBack,
        bounded: true,
      };
    }
  }

  if (partitionId === "all" || partitionId === "genesis") return { events: evs, fellBack: false };
  if (typeof partitionId === "string" && partitionId.startsWith("since:")) {
    const sinceTs = partitionId.slice(6);
    const idx = evs.findIndex(ev =>
      ev.type === "AttestationPublished" &&
      ev.timestamp === sinceTs &&
      (ev.attestations || []).some(a => a.type === "ledger.anchor")
    );
    if (idx >= 0) return { events: evs.slice(idx + 1), fellBack: false };
    // Boundary anchor marker not found — fall back to the full ledger, but flag it.
    return { events: evs, fellBack: true };
  }
  // date-based partition
  return { events: evs.filter(ev => ev.timestamp?.startsWith(partitionId)), fellBack: false };
}

// Backward-compatible thin wrapper (returns just the events array).
export function partitionEvents(events, partitionId, bounds = null) {
  return resolvePartition(events, partitionId, bounds).events;
}

// Shipped list is the ceiling. Config may drop an account. Config may not add one.
function resolveTrustedAccounts(config) {
  return [...resolveTrustedAnchorAccounts(config)];
}

// Pure, testable core (D4 / ANC-001 / ANC-002 / REG-001). No network, no fs.
// Returns { ok, reason, checks } where checks records each sub-assertion.
export function verifyAnchorTx({ tx, memo, localRoot, localManifestHash, leafCount, trustedAnchorAccounts }) {
  const checks = {};
  const trusted = new Set(trustedAnchorAccounts || []);

  // ANC-002 — the tx must be validated (final) on the ledger.
  checks.validated = tx?.validated === true;
  if (!checks.validated) {
    return { ok: false, reason: `tx.validated is not true (anchor not finalized on-chain)`, checks };
  }

  // tesSUCCESS — the tx must have actually succeeded.
  const txResult = tx?.meta?.TransactionResult;
  checks.tesSUCCESS = txResult === "tesSUCCESS";
  if (!checks.tesSUCCESS) {
    return { ok: false, reason: `meta.TransactionResult is "${txResult}" (expected tesSUCCESS)`, checks };
  }

  // ANC-001 — the signing wallet must be a trusted anchor account.
  checks.account = trusted.has(tx?.Account);
  if (!checks.account) {
    return {
      ok: false,
      reason: `tx.Account "${tx?.Account}" is not in trustedAnchorAccounts — any funded wallet can post a memo; the account allowlist is the authorization root.`,
      checks,
    };
  }

  // REG-001 — on-chain memo binds to the local root / manifestHash / count.
  checks.root = memo?.r === localRoot;
  if (!checks.root) {
    return { ok: false, reason: `Merkle root mismatch: memo.r=${memo?.r} local=${localRoot}`, checks };
  }
  checks.manifestHash = memo?.h === localManifestHash;
  if (!checks.manifestHash) {
    return { ok: false, reason: `manifestHash mismatch: memo.h=${memo?.h} local=${localManifestHash}`, checks };
  }
  checks.count = Number(memo?.c) === Number(leafCount);
  if (!checks.count) {
    return { ok: false, reason: `event count mismatch: memo.c=${memo?.c} local=${leafCount}`, checks };
  }

  return { ok: true, reason: "all anchor checks passed", checks };
}

// R28: locate the previous anchor in the local ledger using the shared parseAnchorPartitionMeta parser.
export function findPrevAnchorEvent(events, prevRoot) {
  if (!prevRoot || !Array.isArray(events)) return null;
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev?.type !== "AttestationPublished") continue;
    const parsed = parseAnchorPartitionMeta(ev.notes);
    if (parsed && parsed.merkleRoot === prevRoot) return ev;
  }
  return null;
}

// Testable orchestration core — injects XRPL client, events, and manifestsDir for offline testing.
export async function verifyAnchorWithClient({
  txHash,
  config,
  wsUrl,
  events,
  manifestsDir = MANIFESTS_DIR,
  rootDir = ROOT,
  client,
  log = console.log,
  warn = console.warn,
  error = console.error,
}) {
  const WS_URL = wsUrl || process.env.XRPL_WS_URL || config.rippledUrl;
  const trustedAccounts = resolveTrustedAccounts(config);

  log(`\nVerifying anchor: ${txHash}`);
  log(`  Network: ${config.network}`);
  log(`  XRPL:    ${WS_URL}\n`);

  // 1. Fetch transaction from XRPL and decode memo + tx metadata.
  try {
    await client.connect();
    noteRippledBuild(client);
  } catch (connErr) {
    error(
      `\n  Could not connect to the XRPL network "${config.network}" at ${WS_URL}` +
      `\n  (${connErr.message}).` +
      `\n  The network may be down or unreachable from here. The local manifest root is ${localManifestRoot(rootDir) || "(unknown — run compute-root.mjs)"}.` +
      `\n  Retry when connectivity is restored, or point --ws-url / XRPL_WS_URL at a reachable rippled.\n`
    );
    return { ok: false, stage: "connect", reason: connErr.message };
  }

  let memo, txObj;
  try {
    let response;
    try {
      response = await client.request({ command: "tx", transaction: txHash });
    } catch (txErr) {
      const code = txErr?.data?.error || txErr?.message || String(txErr);
      error(
        `\n  Transaction ${txHash} not found on ${config.network} (${code}).` +
        `\n  It may have been purged after a testnet reset, or the network is unreachable.` +
        `\n  The local manifest root is ${localManifestRoot(rootDir) || "(unknown — run compute-root.mjs)"}.` +
        `\n  On testnet, re-anchor the current partition (compute-root.mjs + post-anchor.mjs) to mint a fresh tx.\n`
      );
      return { ok: false, stage: "tx-fetch", reason: String(code) };
    }
    txObj = response.result;
    const memos = txObj?.Memos || [];
    const anchorMemo = memos.find(m =>
      hexToString(m.Memo?.MemoType || "") === "repomesh-anchor-v1"
    );
    if (!anchorMemo) {
      error(
        `\n  No repomesh-anchor-v1 memo found in transaction ${txHash}.` +
        `\n  This tx exists on ${config.network} but is not a RepoMesh anchor (wrong tx hash?).\n`
      );
      return { ok: false, stage: "memo-missing", reason: "No repomesh-anchor-v1 memo found" };
    }
    try {
      memo = JSON.parse(hexToString(anchorMemo.Memo.MemoData || ""));
    } catch (parseErr) {
      error(`\n  Malformed JSON in repomesh-anchor-v1 memo: ${parseErr.message}\n`);
      return { ok: false, stage: "memo-parse", reason: parseErr.message };
    }
  } finally {
    await client.disconnect();
  }

  const rangeParts = memo.rg && memo.rg !== "0" ? memo.rg.split("..") : null;
  const prevRoot = memo.pv && memo.pv !== "0" ? memo.pv : null;
  const algo = memo.algo || "sha256-merkle-v1";

  log("  Memo decoded:");
  log(`    Version:      ${memo.v}`);
  log(`    Algo:         ${algo}`);
  log(`    Partition:    ${memo.p}`);
  log(`    Network:      ${memo.n}`);
  log(`    Root:         ${memo.r}`);
  log(`    ManifestHash: ${memo.h}`);
  log(`    Count:        ${memo.c}`);
  log(`    Prev:         ${prevRoot || "(genesis)"}`);
  log(`    Range:        ${rangeParts ? `${rangeParts[0].slice(0, 12)}...${rangeParts[1].slice(0, 12)}` : "(none)"}`);

  // 2. Read local ledger and resolve bounded historical partition (R18).
  if (!Array.isArray(events) || events.length === 0) {
    error("\n  No local ledger events found.");
    return { ok: false, stage: "ledger-empty", reason: "No local ledger events found" };
  }

  const bounds = loadManifestBoundsForMemo(manifestsDir, memo);
  const { events: partition, fellBack, boundError } = resolvePartition(events, memo.p, bounds);
  if (boundError) {
    error(`\n  Partition bounds check failed for "${memo.p}": ${boundError}\n`);
    return { ok: false, stage: "partition-bounds", reason: boundError };
  }
  if (fellBack) {
    warn(
      `\n  WARNING: partition boundary "${memo.p}" not found in the local ledger — ` +
      `falling back to the FULL ledger (${events.length} events). The recomputed root will not match ` +
      `the anchor unless the boundary anchor is present locally. Sync the ledger to the anchored state ` +
      `(the boundary AttestationPublished with timestamp ${String(memo.p || "").slice(6)}) before trusting a PASS.`
    );
  }
  const leaves = partition
    .map(ev => ev.signature?.canonicalHash)
    .filter(h => typeof h === "string" && HEX64_RE.test(h));

  log(`\n  Local partition "${memo.p}": ${partition.length} events, ${leaves.length} leaves`);

  if (leaves.length === 0) {
    error("  No valid canonical hashes in partition.");
    return { ok: false, stage: "no-leaves", reason: "No valid canonical hashes in partition" };
  }

  // 3. Recompute Merkle root using the declared algorithm.
  let localRoot;
  try {
    localRoot = merkleRootForAlgo(leaves, algo);
  } catch (algoErr) {
    error(`  Unsupported merkle algo "${algo}": ${algoErr.message}`);
    return { ok: false, stage: "algo", reason: algoErr.message };
  }

  // 4. Recompute manifestHash from the canonical manifest base.
  const localRange = [leaves[0], leaves[leaves.length - 1]];
  const manifestBase = {
    v: MANIFEST_VERSION,
    algo,
    partitionId: memo.p,
    network: memo.n,
    prev: prevRoot,
    range: localRange,
    count: leaves.length,
    root: localRoot,
  };
  const localManifestHash = sha256hex(canonicalize(manifestBase));

  // 5. Run the full on-chain + binding verification (pure core).
  const verdict = verifyAnchorTx({
    tx: txObj,
    memo,
    localRoot,
    localManifestHash,
    leafCount: leaves.length,
    trustedAnchorAccounts: trustedAccounts,
  });

  const closeTime = rippleDateToCloseTime(txObj?.date);
  log(`\n  On-chain tx checks:`);
  log(`    validated:           ${verdict.checks.validated ? "OK" : "FAIL"}`);
  log(`    TransactionResult:   ${verdict.checks.tesSUCCESS ? "tesSUCCESS" : `FAIL (${txObj?.meta?.TransactionResult})`}`);
  log(`    Account allowlisted: ${verdict.checks.account ? `OK (${txObj?.Account})` : `FAIL (${txObj?.Account})`}`);
  log(`    On-chain close-time: ${closeTime ? closeTime.toISOString() + " (trusted clock)" : "(unavailable — txObj.date absent)"}`);
  log(`\n  Root check:`);
  log(`    Local:  ${localRoot}`);
  log(`    Memo:   ${memo.r}`);
  log(`    ${verdict.checks.root ? "MATCH" : "MISMATCH"}`);
  log(`\n  Manifest hash check:`);
  log(`    Local:  ${localManifestHash}`);
  log(`    Memo:   ${memo.h}`);
  log(`    ${verdict.checks.manifestHash ? "MATCH" : "MISMATCH"}`);

  if (!verdict.ok) {
    error(`\n  Verification: FAIL — ${verdict.reason}\n`);
    return { ok: false, stage: "verdict", reason: verdict.reason, verdict, closeTime };
  }

  // 6. Chain link validation (informational, R28 via parseAnchorPartitionMeta).
  let prevAnchor = null;
  if (prevRoot) {
    log(`\n  Chain link: prev=${prevRoot.slice(0, 16)}...`);
    prevAnchor = findPrevAnchorEvent(events, prevRoot);
    if (prevAnchor) {
      log(`    Previous anchor found in ledger (${prevAnchor.timestamp})`);
    } else {
      log(`    Previous anchor not in local ledger (may be pre-genesis or pruned)`);
    }
  } else {
    log(`\n  Chain link: genesis (no prev)`);
  }

  log(`\n  Verification: PASS\n`);
  return { ok: true, verdict, localRoot, localManifestHash, leafCount: leaves.length, closeTime, prevAnchor };
}

async function main() {
  const xrpl = (await import("xrpl")).default;
  const args = process.argv.slice(2);
  const txIdx = args.indexOf("--tx");
  const txHash = txIdx !== -1 ? args[txIdx + 1] : null;
  if (!txHash) { console.error("Usage: verify-anchor.mjs --tx <txHash>"); process.exit(1); }

  let config;
  try { config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")); } catch (e) { console.error("Failed to read " + CONFIG_PATH + ": " + e.message); process.exit(1); }
  const WS_URL = process.env.XRPL_WS_URL || config.rippledUrl;
  const client = new xrpl.Client(WS_URL);
  const events = readEvents();

  const res = await verifyAnchorWithClient({
    txHash,
    config,
    wsUrl: WS_URL,
    events,
    manifestsDir: MANIFESTS_DIR,
    rootDir: ROOT,
    client,
  });
  if (!res.ok) process.exit(1);
}

// Only run main() when invoked as a script, not when imported by tests.
const INVOKED_AS_SCRIPT = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPathSafe(import.meta.url);
function fileURLToPathSafe(u) {
  try { return path.resolve(new URL(u).pathname.replace(/^\/([A-Za-z]:)/, "$1")); } catch { return ""; }
}
if (INVOKED_AS_SCRIPT) {
  main().catch(e => { console.error(e); process.exit(1); });
}
