// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// FC5 — verify-all: batch-verify many releases against ONE ledger load.
//
//   repomesh verify-all (--manifest <file> | --from-registry)
//
// --manifest: a JSON array of {repo,version} (or a newline list of "org/repo@version").
// --from-registry: every release listed in registry/trust.json.
//
// Programmatic library entry: `computeVerifyAllResult(args)` returns a structured batch
// verdict WITHOUT calling `process.exit()` or writing to stdout/stderr. `verifyAll(args)`
// is the thin CLI wrapper that formats output and exits with `batch.exitCode`.
//
// Discipline: load the ledger EXACTLY ONCE, hoist local ledger immutability + policy +
// shared per-run VerifyContext (node/manifest/key-window caches + pooled XRPL client), and
// reuse computeVerifyResult() per release with deterministic teardown in finally.
import fs from "node:fs";
import path from "node:path";
import { fetchText } from "../http.mjs";
import { DEFAULT_LEDGER_URL, DEFAULT_TRUST_URL, preloadVerifierPolicy } from "../remote-defaults.mjs";
import { parseStrictJson } from "./safe-json.mjs";
import { computeVerifyResult, checkLedgerImmutability, resolveLocalTarget } from "./verify-release.mjs";
import { createVerifyContext } from "./verify-context.mjs";
import {
  EXIT, exitCodeForStatus, normalizeFailOn, normalizeFormat,
  buildSarif, buildMarkdownBatch,
} from "./format.mjs";

const TRUST_FETCH_OPTS = { manualRedirect: true };

// Status precedence: ERROR is worst (a row couldn't even be evaluated), then FAIL, then
// UNVERIFIED, then PASS. The aggregate status is the worst row's status; the aggregate EXIT
// is derived from that aggregate status under --fail-on (so --fail-on=fail relaxes UNVERIFIED).
const STATUS_RANK = { PASS: 0, UNVERIFIED: 1, FAIL: 2, ERROR: 3 };
function worstStatus(statuses) {
  let worst = "PASS";
  for (const s of statuses) {
    if ((STATUS_RANK[s] ?? 3) > (STATUS_RANK[worst] ?? 0)) worst = s;
  }
  return worst;
}

function parseJsonlLines(lines) {
  const out = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try { out.push(parseStrictJson(line)); } catch { /* skip malformed */ }
  }
  return out;
}

// Load the ledger events ONCE for the entire batch (local file or remote fetch).
async function loadEventsOnce({ useLocal, root, ledgerUrl }) {
  if (useLocal) {
    const p = path.join(root, "ledger", "events", "events.jsonl");
    if (!fs.existsSync(p)) return [];
    return parseJsonlLines(fs.readFileSync(p, "utf8").split("\n"));
  }
  const url = ledgerUrl || DEFAULT_LEDGER_URL;
  const text = await fetchText(url, TRUST_FETCH_OPTS);
  return parseJsonlLines(text.split("\n"));
}

// Parse a --manifest file: either a JSON array of {repo,version} or a newline list of org/repo@version.
function parseManifest(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    const arr = parseStrictJson(trimmed);
    if (!Array.isArray(arr)) throw new Error("manifest must be a JSON array of {repo,version}");
    return arr.map(x => ({ repo: x.repo, version: x.version }));
  }
  // newline list
  const items = [];
  for (const line of trimmed.split("\n")) {
    const l = line.trim();
    if (!l || l.startsWith("#")) continue;
    const at = l.lastIndexOf("@");
    if (at <= 0) throw new Error(`manifest line not in 'org/repo@version' form: ${l}`);
    items.push({ repo: l.slice(0, at), version: l.slice(at + 1) });
  }
  return items;
}

// Resolve the release list (repo,version) from programmatic `releases`, `--manifest`, or `--from-registry`.
async function resolveReleaseList(args, { useLocal, root }) {
  if (Array.isArray(args.releases)) {
    return args.releases
      .filter((x) => x && typeof x.repo === "string" && typeof x.version === "string")
      .map((x) => ({ repo: x.repo, version: x.version }));
  }
  if (args.manifest) {
    const raw = fs.readFileSync(args.manifest, "utf8");
    return parseManifest(raw);
  }
  // --from-registry: read trust.json (local or remote) and extract release coordinates.
  let trust;
  if (useLocal) {
    const p = path.join(root, "registry", "trust.json");
    if (!fs.existsSync(p)) throw new Error(`registry/trust.json not found under ${root}`);
    trust = parseStrictJson(fs.readFileSync(p, "utf8"));
  } else {
    const url = args.trustUrl || DEFAULT_TRUST_URL;
    trust = parseStrictJson(await fetchText(url, TRUST_FETCH_OPTS));
  }
  return extractReleasesFromTrust(trust);
}

// trust.json may take several shapes. Support, in order:
//   1. a TOP-LEVEL array of release records [{repo,version,...}]  (the shape build-trust.mjs emits today)
//   2. a .releases[] array of {repo,version}                      (forward-compatible / FC9 query shape)
//   3. a per-repo map { repos: { "org/repo": { releases|versions|version } } }
function extractReleasesFromTrust(trust) {
  if (Array.isArray(trust)) {
    return trust.map(r => ({ repo: r.repo, version: r.version })).filter(r => r.repo && r.version);
  }
  if (Array.isArray(trust?.releases)) {
    return trust.releases.map(r => ({ repo: r.repo, version: r.version })).filter(r => r.repo && r.version);
  }
  const out = [];
  const repos = trust?.repos || {};
  for (const [repo, info] of Object.entries(repos)) {
    const versions = info?.releases || info?.versions || [];
    if (Array.isArray(versions)) {
      for (const v of versions) out.push({ repo, version: typeof v === "string" ? v : v.version });
    } else if (info?.version) {
      out.push({ repo, version: info.version });
    }
  }
  return out.filter(r => r.repo && r.version);
}

function emitText(rows, overall, failOn) {
  for (const row of rows) {
    const status = row?.gate?.status || (row?.ok ? "PASS" : (row?.error ? "ERROR" : "FAIL"));
    const first = (row?.gate?.failures || [])[0];
    const reason = status === "PASS" ? "ok" : (first?.reason || row?.error || "—");
    console.log(`  ${status.padEnd(11)} ${row.repo}@${row.version}${status === "PASS" ? "" : ` — ${reason}`}`);
  }
  console.log(`\n  verify-all: ${overall} (${rows.length} release${rows.length === 1 ? "" : "s"}, --fail-on=${failOn})`);
}

/**
 * Non-exiting programmatic batch verification engine (R08 / R09 / R21).
 *
 * Loads the ledger ONCE, hoists local immutability + policy checks into a single shared
 * VerifyContext (node/manifest/key-window caches + pooled XRPL WebSocket client), evaluates
 * every release via `computeVerifyResult`, and returns `{ ok, overall, status, exitCode,
 * failOn, releases, error? }` without calling `process.exit()` or writing to stdout/stderr.
 */
export async function computeVerifyAllResult(args = {}) {
  const failOn = normalizeFailOn(args.failOn);
  const errResult = (error) => ({
    ok: false,
    overall: "ERROR",
    status: "ERROR",
    exitCode: EXIT.ERROR,
    failOn,
    releases: [],
    error,
  });

  if (!Array.isArray(args.releases) && !args.manifest && !args.fromRegistry) {
    return errResult("verify-all requires --manifest <file>, --from-registry, or a releases array");
  }

  const { useLocal, root } = resolveLocalTarget({ local: args.local, localDir: args.localDir });

  let releaseList;
  try {
    releaseList = await resolveReleaseList(args, { useLocal, root });
  } catch (e) {
    return errResult(e.message);
  }

  if (!releaseList || releaseList.length === 0) {
    return errResult("no releases to verify (empty manifest/registry).");
  }

  let events;
  if (Array.isArray(args.preloadedEvents)) {
    events = args.preloadedEvents;
  } else {
    try {
      events = await loadEventsOnce({ useLocal, root, ledgerUrl: args.ledgerUrl });
    } catch (e) {
      return errResult(`ledger load failed: ${e.message}`);
    }
  }
  if (typeof args.onLedgerLoad === "function") args.onLedgerLoad(); // test hook: assert single load

  if (events.length === 0) {
    return errResult("No ledger events found.");
  }

  const ownsCtx = !args.ctx;
  const activeCtx = args.ctx || createVerifyContext();
  const sharedOpts = {
    local: useLocal,
    root,
    ledgerUrl: args.ledgerUrl,
    nodesUrl: args.nodesUrl,
    manifestsUrl: args.manifestsUrl,
    policyUrl: args.policyUrl,
    ctx: activeCtx,
  };

  try {
    // Hoist local ledger immutability + policy resolution ONCE for the entire batch (R21/R08).
    if (useLocal) {
      checkLedgerImmutability(events, sharedOpts);
    }
    await preloadVerifierPolicy(sharedOpts);

    const rows = [];
    const statuses = [];
    for (const { repo, version } of releaseList) {
      const { result, status } = await computeVerifyResult({
        repo,
        version,
        anchored: args.anchored,
        anchoredOrLocal: args.anchoredOrLocal,
        local: useLocal,
        localDir: useLocal ? root : undefined,
        ledgerUrl: args.ledgerUrl,
        nodesUrl: args.nodesUrl,
        manifestsUrl: args.manifestsUrl,
        policyUrl: args.policyUrl,
        failOn,
        human: false, // batch rows never print progressive text
        preloadedEvents: events,
        ctx: activeCtx,
        _clientFactory: args._clientFactory,
      });
      // Ensure a gate.status is present even on ERROR rows (release-not-found etc.) for aggregation.
      if (!result.gate) {
        result.gate = {
          status,
          failures: result.error ? [{ check: "release", reason: result.error, hint: result.hint || "" }] : [],
        };
      }
      rows.push(result);
      statuses.push(status);
    }

    const overall = worstStatus(statuses);
    const exitCode = exitCodeForStatus(overall, failOn);
    return {
      ok: overall === "PASS",
      overall,
      status: overall,
      exitCode,
      failOn,
      releases: rows,
    };
  } finally {
    if (ownsCtx) await activeCtx.close();
  }
}

export async function verifyAll(args = {}) {
  const format = normalizeFormat({ format: args.format, json: args.json });
  const human = format === "text";

  const batch = await computeVerifyAllResult(args);

  if (batch.error) {
    if (human) console.error(`Error: ${batch.error}`);
    else console.log(JSON.stringify({ ok: false, error: batch.error }, null, 2));
    process.exit(batch.exitCode);
  }

  // Single emit path per --format.
  if (format === "json") {
    console.log(JSON.stringify({ ok: batch.ok, overall: batch.overall, failOn: batch.failOn, releases: batch.releases }, null, 2));
  } else if (format === "sarif") {
    console.log(JSON.stringify(buildSarif(batch.releases), null, 2)); // merged single run (FC5)
  } else if (format === "markdown") {
    console.log(buildMarkdownBatch(batch.releases, batch.overall));
  } else {
    emitText(batch.releases, batch.overall, batch.failOn);
    if (batch.overall === "UNVERIFIED" && batch.failOn === "fail") {
      console.error("Warning: worst status is UNVERIFIED but --fail-on=fail treats the batch as success (exit 0).");
    }
  }

  process.exit(batch.exitCode);
}
