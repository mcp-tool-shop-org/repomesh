// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// verify-anchor — Verify an XRPL anchor transaction from anywhere.
// Fetches the tx from XRPL, recomputes the Merkle root from ledger data.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { isRepoMeshCheckout } from "../mode.mjs";
import { fetchText, fetchJson } from "../http.mjs";
import {
  DEFAULT_LEDGER_URL, DEFAULT_ANCHOR_CONFIG_URL, DEFAULT_MANIFESTS_URL, resolveTrustedAnchorAccounts,
} from "../remote-defaults.mjs";
import { noteRippledBuild } from "../trusted-anchor-accounts.mjs";
import { canonicalize } from "./canonicalize.mjs";
import { merkleRootForAlgo, isSupportedMerkleAlgo } from "./merkle.mjs";
import { parseAnchorPartitionMeta } from "./anchor-notes.mjs";
import { parseStrictJson, isPathInside } from "./safe-json.mjs";
import { debug as debugLog } from "../log.mjs";

const TRUST_FETCH_OPTS = { manualRedirect: true };

function hexToString(hex) { return Buffer.from(hex, "hex").toString("utf8"); }
function sha256hex(str) { return crypto.createHash("sha256").update(str, "utf8").digest("hex"); }

// B-FP-02: one indentation style (pretty, 2-space) for every --json exit path.
function emitJson(obj) { console.log(JSON.stringify(obj, null, 2)); }

function parseJsonlLines(lines) {
  const results = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try { results.push(parseStrictJson(line)); }
    catch (e) { debugLog(`skipping malformed JSONL line: ${e.message}`); }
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

const HEX64_RE = /^[0-9a-fA-F]{64}$/;

function isHex64(h) {
  return typeof h === "string" && HEX64_RE.test(h);
}

function parseMemoRange(rg) {
  if (typeof rg !== "string" || !rg || rg === "0") return null;
  const parts = rg.split("..");
  if (parts.length !== 2) return null;
  const [first, last] = parts;
  if (!isHex64(first) || !isHex64(last)) return null;
  return [first, last];
}

function sliceByRangeAndCount(leaves, range, count) {
  if (!Array.isArray(range) || range.length !== 2 || !Number.isInteger(count) || count < 1) return null;
  const start = leaves.indexOf(range[0]);
  if (start === -1) return null;
  const slice = leaves.slice(start, start + count);
  if (slice.length !== count) return null;
  if (slice[slice.length - 1] !== range[1]) return null;
  return slice;
}

function sliceEventsByBounds(events, baseEvents, partitionId, bounds) {
  if (!bounds || typeof bounds !== "object") return baseEvents;
  const count = Number.isInteger(bounds.count) && bounds.count > 0 ? bounds.count : null;
  const range = Array.isArray(bounds.range) && bounds.range.length === 2 ? bounds.range : null;
  const isOpenEnded = partitionId === "all" || partitionId === "genesis" || partitionId.startsWith("since:");

  if (range && count) {
    const pickFrom = (pool) => {
      const startIdx = pool.findIndex((ev) => ev?.signature?.canonicalHash === range[0]);
      if (startIdx === -1) return null;
      const picked = [];
      let leafCount = 0;
      let lastHash = null;
      for (let i = startIdx; i < pool.length && leafCount < count; i++) {
        const ev = pool[i];
        picked.push(ev);
        const h = ev?.signature?.canonicalHash;
        if (isHex64(h)) {
          leafCount++;
          lastHash = h;
        }
      }
      if (leafCount === count && lastHash === range[1]) return picked;
      return null;
    };
    const fromBase = pickFrom(baseEvents);
    if (fromBase) return fromBase;
    if (isOpenEnded) {
      const fromAll = pickFrom(events);
      if (fromAll) return fromAll;
    }
    return baseEvents;
  }

  if (isOpenEnded && count) {
    const picked = [];
    let leafCount = 0;
    for (const ev of baseEvents) {
      if (leafCount >= count) break;
      picked.push(ev);
      if (isHex64(ev?.signature?.canonicalHash)) leafCount++;
    }
    if (leafCount === count) return picked;
  }
  return baseEvents;
}

export function partitionEvents(events, partitionId, bounds = null) {
  let base;
  if (partitionId === "all" || partitionId === "genesis") {
    base = events;
  } else if (partitionId.startsWith("since:")) {
    const sinceTs = partitionId.slice(6);
    const idx = events.findIndex(ev =>
      ev.type === "AttestationPublished" && ev.timestamp === sinceTs &&
      (ev.attestations || []).some(a => a.type === "ledger.anchor")
    );
    base = idx >= 0 ? events.slice(idx + 1) : events;
  } else {
    base = events.filter(ev => ev.timestamp?.startsWith(partitionId));
  }
  return bounds ? sliceEventsByBounds(events, base, partitionId, bounds) : base;
}

/**
 * Resolve the bounded leaf slice for a historical XRPL anchor memo.
 * Prefers committed manifest range+count (when the manifest matches the on-chain memo),
 * falls back to on-chain memo.rg+memo.c, and for legacy open-ended memos without range
 * bounds the historical prefix to memo.c leaves instead of slicing to the current ledger tail.
 */
export function resolveAnchorLeaves(events, memo, manifest = null) {
  const allLeaves = events.map(ev => ev?.signature?.canonicalHash).filter(isHex64);
  const partition = partitionEvents(events, memo.p);
  const partitionLeaves = partition.map(ev => ev?.signature?.canonicalHash).filter(isHex64);
  const isDatePartition =
    memo.p !== "all" && memo.p !== "genesis" && !memo.p.startsWith("since:");

  const manifestMatches =
    manifest &&
    typeof manifest === "object" &&
    Array.isArray(manifest.range) &&
    manifest.range.length === 2 &&
    Number.isInteger(manifest.count) &&
    manifest.count > 0 &&
    (manifest.manifestHash === memo.h || (manifest.root === memo.r && manifest.count === memo.c));

  if (manifestMatches) {
    const pool = isDatePartition ? partitionLeaves : allLeaves;
    const bounded = sliceByRangeAndCount(pool, manifest.range, manifest.count);
    if (bounded) {
      return {
        partition: partitionEvents(events, memo.p, { range: manifest.range, count: manifest.count }),
        leaves: bounded,
        boundSource: "manifest",
      };
    }
  }

  const memoRange = parseMemoRange(memo.rg);
  if (memoRange && Number.isInteger(memo.c) && memo.c > 0) {
    const boundedInPartition = sliceByRangeAndCount(partitionLeaves, memoRange, memo.c);
    if (boundedInPartition) {
      return {
        partition: partitionEvents(events, memo.p, { range: memoRange, count: memo.c }),
        leaves: boundedInPartition,
        boundSource: "memo-range",
      };
    }
    if (!isDatePartition) {
      const boundedInAll = sliceByRangeAndCount(allLeaves, memoRange, memo.c);
      if (boundedInAll) {
        return {
          partition: partitionEvents(events, memo.p, { range: memoRange, count: memo.c }),
          leaves: boundedInAll,
          boundSource: "memo-range",
        };
      }
    }
    // Explicit range did not match the ledger — fail closed via downstream count/root checks.
    return { partition, leaves: partitionLeaves, boundSource: "none" };
  }

  if (!isDatePartition && Number.isInteger(memo.c) && memo.c > 0 && partitionLeaves.length > memo.c) {
    return {
      partition: partitionEvents(events, memo.p, { count: memo.c }),
      leaves: partitionLeaves.slice(0, memo.c),
      boundSource: "memo-count",
    };
  }

  return { partition, leaves: partitionLeaves, boundSource: "partition" };
}

function manifestMatchesMemo(manifest, memo) {
  if (!manifest || typeof manifest !== "object") return false;
  if (!Array.isArray(manifest.range) || manifest.range.length !== 2) return false;
  if (!Number.isInteger(manifest.count) || manifest.count < 1) return false;
  return manifest.manifestHash === memo.h || (manifest.root === memo.r && manifest.count === memo.c);
}

async function loadMatchingCommittedManifest(events, memo, tx, opts) {
  const candidateRelPaths = [];
  for (const ev of events) {
    if (ev?.type !== "AttestationPublished") continue;
    if (!(ev.attestations || []).some(a => a?.type === "ledger.anchor")) continue;
    const meta = parseAnchorPartitionMeta(ev.notes);
    if (!meta) continue;
    const root = meta.merkleRoot || meta.root;
    const matchesEvent =
      (typeof tx === "string" && meta.txHash === tx) ||
      (typeof memo.h === "string" && meta.manifestHash === memo.h) ||
      (typeof memo.r === "string" && root === memo.r);
    if (matchesEvent && typeof meta.manifestPath === "string") {
      candidateRelPaths.push(meta.manifestPath);
    }
  }

  const safeId = String(memo.p || "").replace(/[^a-zA-Z0-9._-]/g, "-");
  if (safeId) candidateRelPaths.push(`anchor/xrpl/manifests/${safeId}.json`);

  const seen = new Set();
  for (const relPath of candidateRelPaths) {
    if (seen.has(relPath)) continue;
    seen.add(relPath);
    let manifest = null;
    if (opts.local) {
      const resolved = path.resolve(opts.root, relPath);
      if (!isPathInside(opts.root, resolved) || !fs.existsSync(resolved)) continue;
      try { manifest = parseStrictJson(fs.readFileSync(resolved, "utf8")); }
      catch (e) { debugLog(`manifest parse failed (${resolved}): ${e.message}`); continue; }
    } else {
      const file = relPath.split("/").pop();
      if (!file || /[\\/]|\.\./.test(file)) continue;
      const manifestsUrl = opts.manifestsUrl || DEFAULT_MANIFESTS_URL;
      try { manifest = await fetchJson(`${manifestsUrl}/${file}`, { ...TRUST_FETCH_OPTS, retries: 0 }); }
      catch (e) { debugLog(`remote manifest skipped (${file}): ${e.message}`); continue; }
    }
    if (manifestMatchesMemo(manifest, memo)) return manifest;
  }
  return null;
}

const WS_URLS = {
  testnet: "wss://s.altnet.rippletest.net:51233",
  mainnet: "wss://xrplcluster.com",
  devnet: "wss://s.devnet.rippletest.net:51233",
};

function resolveTrustedAccounts(config) {
  return resolveTrustedAnchorAccounts(config);
}

// Default client factory (real xrpl). Lazy import so tests that inject _clientFactory
// don't need the xrpl dependency loaded.
async function defaultClientFactory(wsUrl) {
  const xrpl = (await import("xrpl")).default;
  return new xrpl.Client(wsUrl);
}

// Convert an XRPL Ripple-epoch close-time (seconds since 2000-01-01T00:00:00Z) to a JS Date.
// Ripple epoch offset from the Unix epoch is 946684800 seconds (contract §5.2). Returns null
// when the field is missing/non-numeric so the caller can fall back to the offline ladder.
function rippleDateToCloseTime(rippleEpochSeconds) {
  if (typeof rippleEpochSeconds !== "number" || !Number.isFinite(rippleEpochSeconds)) return null;
  const d = new Date((rippleEpochSeconds + 946684800) * 1000);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Fetch + structurally validate an anchor tx from XRPL. Returns:
//   { ok, memo, account, validated, txResult, closeTime, reason }
// Enforces: tx.validated===true, meta.TransactionResult==='tesSUCCESS',
//           Account ∈ trustedAccounts. (ANC-001, ANC-002, CLI-008)
// closeTime (key-lifecycle rung-1, contract §5.2): the XRPL ledger close-time of the tx, derived
// from txData.date (Ripple epoch seconds). This is the only TRUSTWORTHY clock for a compromise
// decision — threaded out via verifyAnchorTx so the CLI online resolver can use it as 'xrpl'.
async function fetchAndValidateTx({ tx, wsUrl, trustedAccounts, clientFactory, ctx }) {
  const factory = clientFactory || defaultClientFactory;
  let txData;
  if (ctx?.xrplPool) {
    try {
      txData = await ctx.xrplPool.fetchTx(wsUrl, tx, factory);
    } catch (e) {
      const err = new Error(`Could not reach the XRPL ${wsUrl ? `endpoint (${wsUrl})` : "network"}. The anchor could not be verified on-chain. (${e.message})`);
      err.networkError = true;
      err.hint = "Check your network connection and retry. The XRPL endpoint may be temporarily unreachable; set --ws-url to a reachable node if the default is down.";
      throw err;
    }
  } else {
    let client;
    try {
      client = await factory(wsUrl);
      await client.connect();
      noteRippledBuild(client);
      const response = await client.request({ command: "tx", transaction: tx });
      txData = response.result;
    } catch (e) {
      // B-DEG-01: a connect/request failure means we could not reach XRPL — that is a transient
      // NETWORK condition, not a verdict. Surface it as a clean, recognizable network error with
      // recovery guidance (mirroring verify-release's network hint) instead of leaking a raw
      // rippled/websocket stack. networkError lets the caller print a friendly Hint.
      const err = new Error(`Could not reach the XRPL ${wsUrl ? `endpoint (${wsUrl})` : "network"}. The anchor could not be verified on-chain. (${e.message})`);
      err.networkError = true;
      err.hint = "Check your network connection and retry. The XRPL endpoint may be temporarily unreachable; set --ws-url to a reachable node if the default is down.";
      throw err;
    } finally {
      try { if (client) await client.disconnect(); } catch { /* ignore */ }
    }
  }

  // ANC-002: only an XRPL-validated (closed-ledger) tx counts.
  if (txData.validated !== true) {
    return { ok: false, reason: "transaction is not validated (not in a closed ledger)" };
  }
  // tesSUCCESS: a tx can be in a validated ledger but have failed.
  const txResult = txData.meta?.TransactionResult ?? txData.meta?.delivered_amount ?? txData.metaData?.TransactionResult;
  const resultCode = txData.meta?.TransactionResult ?? txData.metaData?.TransactionResult;
  if (resultCode !== "tesSUCCESS") {
    return { ok: false, reason: `transaction result is ${resultCode || "(unknown)"}, expected tesSUCCESS` };
  }
  // ANC-001: the submitting account must be a trusted anchor account.
  const account = txData.Account;
  if (!account || !trustedAccounts.has(account)) {
    return { ok: false, reason: `tx Account ${account || "(none)"} is not in the trusted anchor allowlist` };
  }

  const memos = txData.Memos || [];
  const anchorMemo = memos.find(m => {
    try { return hexToString(m.Memo?.MemoType || "") === "repomesh-anchor-v1"; }
    catch { return false; }
  });
  if (!anchorMemo) return { ok: false, reason: "no repomesh-anchor-v1 memo in tx" };

  let memo;
  try { memo = parseStrictJson(hexToString(anchorMemo.Memo.MemoData)); }
  catch (e) { return { ok: false, reason: `failed to parse memo data: ${e.message}` }; }

  // Validate memo shape (untrusted XRPL data).
  if (
    typeof memo !== "object" || memo === null ||
    typeof memo.p !== "string" || typeof memo.r !== "string" ||
    typeof memo.h !== "string" || typeof memo.c !== "number" ||
    (memo.n !== undefined && typeof memo.n !== "string") ||
    (memo.pv !== undefined && typeof memo.pv !== "string")
  ) {
    return { ok: false, reason: "invalid memo structure: missing or wrongly-typed fields" };
  }

  // closeTime (contract §5.2): the validated tx's ledger close-time, the trustworthy clock for
  // the key-lifecycle compromise gate. null when txData.date is absent/non-numeric.
  const closeTime = rippleDateToCloseTime(txData.date);

  return { ok: true, memo, account, validated: true, txResult, closeTime };
}

/**
 * Programmatic helper used by verify-release. Verifies an anchor tx on-chain and
 * (optionally) that its memo matches expected root/manifestHash/count. Returns
 * { ok, reason, account, memo, closeTime }.
 *
 * closeTime (contract §5.2 rung-1): the XRPL ledger close-time of the anchor tx, threaded out
 * so the key-lifecycle online resolver can use the trusted on-chain clock ('xrpl' source). It is
 * present on the success result only; offline / failed verification yields no closeTime.
 */
async function readLocalAnchorConfig(opts) {
  if (!opts?.local) return null;
  const root = opts.root || process.cwd();
  const key = `local::${path.resolve(root)}`;
  const cache = opts?.ctx?.anchorConfigCache;
  if (cache && cache.has(key)) return cache.get(key);
  const p = Promise.resolve().then(() => {
    try {
      const cfgPath = path.join(root, "anchor", "xrpl", "config.json");
      return parseStrictJson(fs.readFileSync(cfgPath, "utf8"));
    } catch (e) {
      debugLog(e.message);
      return null;
    }
  });
  if (cache) cache.set(key, p);
  return p;
}

export async function verifyAnchorTx({ tx, network, wsUrl, expect, opts, clientFactory, ctx }) {
  const resolvedWsUrl = wsUrl || WS_URLS[network] || WS_URLS.testnet;
  const activeCtx = ctx || opts?.ctx || null;
  // Load config to discover trusted accounts (with bundled fallback).
  const config = await readLocalAnchorConfig(opts);
  const trustedAccounts = resolveTrustedAccounts(config);

  const r = await fetchAndValidateTx({
    tx,
    wsUrl: resolvedWsUrl,
    trustedAccounts,
    clientFactory: clientFactory || opts?._clientFactory,
    ctx: activeCtx,
  });
  if (!r.ok) return r;

  // CLI-008: the on-chain memo must match the local manifest's root/hash/count.
  if (expect) {
    if (expect.r !== undefined && r.memo.r !== expect.r) return { ok: false, reason: "memo root does not match local manifest root" };
    if (expect.h !== undefined && r.memo.h !== expect.h) return { ok: false, reason: "memo manifestHash does not match local manifest" };
    if (expect.c !== undefined && r.memo.c !== expect.c) return { ok: false, reason: `memo count ${r.memo.c} != local count ${expect.c}` };
  }
  // closeTime: the trusted on-chain clock for the key-lifecycle rung-1 resolver (contract §5.2).
  return { ok: true, account: r.account, memo: r.memo, closeTime: r.closeTime ?? null };
}

// Walk the prev-root chain backwards through local anchors (CLI-007). Uses the unified
// parseAnchorPartitionMeta parser (SEAM-PARSE-001 / R28) so prose containing braces never
// breaks metadata extraction. Returns { verified, links, broken }.
function walkPrevChain(events, startPrevRoot) {
  const anchorsByRoot = new Map();
  for (const ev of events) {
    if (ev.type !== "AttestationPublished") continue;
    const meta = parseAnchorPartitionMeta(ev.notes);
    if (!meta) continue;
    const root = meta.merkleRoot || meta.root;
    if (typeof root === "string") anchorsByRoot.set(root, meta);
  }
  const links = [];
  let cursor = startPrevRoot;
  const seen = new Set();
  while (cursor && cursor !== "0") {
    if (seen.has(cursor)) return { verified: false, links, broken: cursor, reason: "cycle in prev chain" };
    seen.add(cursor);
    const meta = anchorsByRoot.get(cursor);
    if (!meta) return { verified: false, links, broken: cursor, reason: "prev anchor not found in local ledger" };
    links.push(cursor);
    cursor = meta.prev && meta.prev !== "0" ? meta.prev : null;
  }
  return { verified: true, links, broken: null };
}

export async function verifyAnchor({ tx, network, wsUrl, ledgerUrl, manifestsUrl, local: localArg, localDir, json, _clientFactory, ctx }) {
  const localString = typeof localArg === "string" && localArg.trim().length > 0 ? localArg : null;
  const explicitLocal = localArg === true || localString !== null || (localDir !== undefined && localDir !== null);
  const local = explicitLocal ? true : (localArg === false ? false : isRepoMeshCheckout());
  const root = explicitLocal ? (localDir || localString || process.cwd()) : process.cwd();
  const opts = { local, root, ledgerUrl, manifestsUrl, ctx };

  // Resolve WS URL + config (for trusted accounts).
  let resolvedWsUrl = wsUrl;
  let resolvedNetwork = network || "testnet";
  let config = null;
  if (local) {
    try {
      config = parseStrictJson(fs.readFileSync(path.join(root, "anchor", "xrpl", "config.json"), "utf8"));
      resolvedWsUrl = resolvedWsUrl || config.rippledUrl;
      resolvedNetwork = config.network || resolvedNetwork;
    } catch (e) { debugLog(e.message); }
  } else {
    try {
      config = await fetchJson(DEFAULT_ANCHOR_CONFIG_URL, TRUST_FETCH_OPTS);
      resolvedWsUrl = resolvedWsUrl || config.rippledUrl;
      resolvedNetwork = config.network || resolvedNetwork;
    } catch (e) { debugLog(e.message); }
  }
  if (!resolvedWsUrl) resolvedWsUrl = WS_URLS[resolvedNetwork] || WS_URLS.testnet;
  const trustedAccounts = resolveTrustedAccounts(config);

  if (!json) {
    console.log(`\nVerifying anchor: ${tx}`);
    console.log(`  Network: ${resolvedNetwork}`);
    console.log(`  XRPL:    ${resolvedWsUrl}`);
    console.log(`  Mode:    ${local ? "local (dev)" : "remote"}\n`);
  }

  // 1. Fetch + validate the tx (validated / tesSUCCESS / trusted Account).
  // B-DEG-01: a network/websocket failure is a transient OUTAGE, not a verdict. Catch it and
  // emit friendly recovery guidance (a Hint), never a raw rippled/websocket stack trace.
  let txr;
  try {
    txr = await fetchAndValidateTx({ tx, wsUrl: resolvedWsUrl, trustedAccounts, clientFactory: _clientFactory, ctx });
  } catch (e) {
    if (e.networkError) {
      // STGB-CLI-004: an XRPL outage/timeout/unreachable is a transient ENVIRONMENT condition, not
      // a trust verdict. Exit 2 (ERROR) — NOT 1 (which means a real anchor tamper/mismatch FAIL).
      // This mirrors verify-release, which classifies a load/network failure as ERROR -> exit 2.
      // Conflating an outage with tamper would make a CI gate red-flag a release on a flaky network.
      const hint = e.hint || "Check your network connection and retry, or set --ws-url to a reachable XRPL node.";
      if (json) { emitJson({ ok: false, error: e.message, hint }); }
      else {
        console.error(`  ${e.message}`);
        console.error(`  Hint: ${hint}`);
      }
      process.exit(2);
    }
    throw e;
  }
  if (!txr.ok) {
    if (json) { emitJson({ ok: false, error: txr.reason }); }
    else { console.error(`  ${txr.reason}`); }
    process.exit(1);
  }
  const memo = txr.memo;
  const prevRoot = memo.pv && memo.pv !== "0" ? memo.pv : null;

  if (!json) {
    console.log("  Memo decoded:");
    console.log(`    Account:      ${txr.account} (trusted)`);
    console.log(`    Partition:    ${memo.p}`);
    console.log(`    Root:         ${memo.r}`);
    console.log(`    ManifestHash: ${memo.h}`);
    console.log(`    Count:        ${memo.c}`);
    console.log(`    Prev:         ${prevRoot || "(genesis)"}`);
  }

  // 2. Load ledger and partition.
  const events = await loadEvents(opts);
  if (events.length === 0) {
    // STGB-CLI-004: an empty/unreachable ledger is an OPERATOR/ENVIRONMENT error (wrong URL, no
    // local clone) — exit 2, not 1. There is no anchor verdict to render: nothing was tampered,
    // we just have no local data to recompute against.
    if (json) { emitJson({ ok: false, error: "No ledger events", hint: "Verify the ledger URL, or run inside a RepoMesh checkout for local data." }); }
    else {
      console.error("\n  No ledger events found.");
      console.error("  Hint: Verify the ledger URL, or run inside a RepoMesh checkout for local data.");
    }
    process.exit(2);
  }

  const committedManifest = await loadMatchingCommittedManifest(events, memo, tx, opts);
  const { partition, leaves } = resolveAnchorLeaves(events, memo, committedManifest);

  if (!json) console.log(`\n  Local partition "${memo.p}": ${partition.length} events, ${leaves.length} leaves`);

  if (leaves.length === 0) {
    // STGB-CLI-004: a local clone that does not cover this anchor's partition is an OPERATOR
    // condition (partial/wrong clone), not tamper — exit 2. We cannot recompute, so there is no
    // trust verdict to assert; nothing here implies the anchor was forged.
    if (json) { emitJson({ ok: false, error: "No valid leaves", hint: `No canonical hashes found in partition "${memo.p}". Confirm the local ledger covers this anchor's partition.` }); }
    else {
      console.error("  No valid canonical hashes in partition.");
      console.error(`  Hint: Confirm the local ledger covers the anchor's partition "${memo.p}".`);
    }
    process.exit(2);
  }
  if (leaves.length !== memo.c) {
    if (json) { emitJson({ ok: false, error: `Count mismatch: local=${leaves.length}, anchor=${memo.c}`, hint: "Your local ledger partition has a different event count than the anchor pinned. Sync your ledger clone to the anchored state." }); }
    else { console.error(`  Event count mismatch: local=${leaves.length}, anchor=${memo.c}`); }
    process.exit(1);
  }

  // 3. Recompute Merkle root (algo-dispatched v1/v2).
  // B-FP-01: a future/unknown algo means THIS CLI can't recompute the root — that is an
  // "upgrade the CLI" situation, distinct from a root MISMATCH (which implies tampering).
  const manifestAlgo = memo.algo || "sha256-merkle-v1";
  if (!isSupportedMerkleAlgo(manifestAlgo)) {
    const error = `unsupported merkle algo ${manifestAlgo} — upgrade CLI`;
    const hint = `This anchor uses merkle algorithm '${manifestAlgo}', which this version of repomesh cannot recompute. Upgrade: npm install -g @mcptoolshop/repomesh@latest`;
    if (json) { emitJson({ ok: false, error, hint, algo: manifestAlgo, unsupportedAlgo: true }); }
    else {
      console.error(`\n  Root check: ${error}`);
      console.error(`  Hint: ${hint}`);
    }
    process.exit(1);
  }
  const localRoot = merkleRootForAlgo(leaves, manifestAlgo);
  const rootMatch = localRoot === memo.r;
  if (!json) {
    console.log(`\n  Root check (${manifestAlgo}):`);
    console.log(`    Local:  ${localRoot}`);
    console.log(`    Anchor: ${memo.r}`);
    console.log(`    ${rootMatch ? "MATCH" : "MISMATCH"}`);
  }
  if (!rootMatch) {
    if (json) { emitJson({ ok: false, error: "Root mismatch", local: localRoot, anchor: memo.r, hint: "The local ledger does not reproduce the anchored merkle root. The ledger may have been altered, or your clone is out of sync. Do not trust this anchor." }); }
    else { console.error("  Root MISMATCH"); }
    process.exit(1);
  }

  // 4. Recompute manifestHash.
  const localRange = [leaves[0], leaves[leaves.length - 1]];
  const manifestBase = {
    v: 1, algo: manifestAlgo, partitionId: memo.p,
    network: memo.n, prev: prevRoot, range: localRange,
    count: leaves.length, root: localRoot,
  };
  const localManifestHash = sha256hex(canonicalize(manifestBase));
  const mhMatch = localManifestHash === memo.h;
  if (!json) {
    console.log(`\n  Manifest hash check:`);
    console.log(`    Local:  ${localManifestHash}`);
    console.log(`    Anchor: ${memo.h}`);
    console.log(`    ${mhMatch ? "MATCH" : "MISMATCH"}`);
  }
  if (!mhMatch) {
    if (json) { emitJson({ ok: false, error: "ManifestHash mismatch", local: localManifestHash, anchor: memo.h, hint: "The recomputed manifest hash does not match the on-chain memo. The anchor metadata does not describe your local ledger; do not trust this anchor." }); }
    else { console.error("  ManifestHash MISMATCH"); }
    process.exit(1);
  }

  // 5. CLI-007: walk + VALIDATE the prev-root chain (not just print it).
  const chain = walkPrevChain(events, prevRoot);
  if (!json) {
    if (!prevRoot) {
      console.log(`\n  Chain link: genesis (no prev)`);
    } else if (chain.verified) {
      console.log(`\n  Chain link: VERIFIED (${chain.links.length} prior anchor(s) resolved back toward genesis)`);
    } else {
      console.log(`\n  Chain link: UNVERIFIED — ${chain.reason} (broken at ${chain.broken?.slice(0, 16)}...)`);
      console.log(`    Note: prev anchors may be pruned from a partial local clone; full continuity needs the complete ledger.`);
    }
  }

  const result = {
    ok: true, tx, network: resolvedNetwork, account: txr.account,
    partition: memo.p, root: localRoot, manifestHash: localManifestHash,
    count: leaves.length, prevRoot, algo: manifestAlgo,
    chainVerified: prevRoot ? chain.verified : true,
    ...(prevRoot && !chain.verified ? { chainReason: chain.reason } : {}),
  };

  if (json) { emitJson(result); }
  else { console.log(`\n  Verification: PASS\n`); }
}
