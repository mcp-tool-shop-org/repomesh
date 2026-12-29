#!/usr/bin/env node
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh Pages Generator — Builds static HTML site from registry artifacts.
// Output: pages/out/

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// FT-O-002: the machine-readable network STATUS endpoint. Wired into this build so a single
// `node pages/build-pages.mjs` also emits pages/out/status.json (then copied to site/public by
// pages-ci). buildStatus is the pure core; writeStatus reads the on-disk sources and writes the file.
import { writeStatus } from "./build-status.mjs";
import { explorerTxUri } from "../anchor/xrpl/scripts/explorer.mjs";

const ROOT = process.env.REPOMESH_ROOT ? path.resolve(process.env.REPOMESH_ROOT) : path.resolve(import.meta.dirname, "..");
const REGISTRY_DIR = path.join(ROOT, "registry");
const OUT_DIR = process.env.REPOMESH_PAGES_OUT_DIR ? path.resolve(process.env.REPOMESH_PAGES_OUT_DIR) : path.join(import.meta.dirname, "out");
const ASSETS_DIR = path.join(import.meta.dirname, "assets");

// Base path for GitHub Pages (matches repo name)
const BASE = "/repomesh";

// FC2 canonical command: the public verify path is `npx @mcptoolshop/repomesh ...` —
// NEVER a `git clone` + `node tools/repomesh.mjs`. All copy-blocks the Pages emit (home
// hero, per-repo, per-version) use this single source so the documented contract can't drift.
const NPX_PKG = "npx @mcptoolshop/repomesh";

// Public site origin for absolute links (badge → landing). The badges in README link here.
const SITE_ORIGIN = "https://mcp-tool-shop-org.github.io/repomesh";

// SB-PAGES-01: a value is the WRONG SHAPE when it parses as valid JSON but its top-level
// type doesn't match what the generator expects (e.g. a truncated/half-written artifact
// that lands as `null`, `{}` where an array is wanted, or `[]` where an object is wanted).
// Returning such a value would crash the build downstream (`.map`/`.filter`/`for…of` on a
// non-iterable, property access on null). We compare the loaded value's coarse type to the
// fallback's and reject mismatches — turning a truncated write into a clean defaults-and-warn
// instead of a build crash.
function shapeMatches(value, fallback) {
  if (value === null || value === undefined) return false;
  const wantArray = Array.isArray(fallback);
  const gotArray = Array.isArray(value);
  if (wantArray !== gotArray) return false;
  if (!wantArray && typeof value !== "object") return false; // fallback is an object; value must be too
  return true;
}

// Safe JSON loader — returns fallback on missing file, parse error, OR wrong top-level
// shape (B-1, B-6, SB-PAGES-01).
function safeLoadJSON(filePath, fallback, label) {
  if (!fs.existsSync(filePath)) {
    console.error(`[pages] Warning: ${label} not found at ${filePath}, using defaults`);
    return fallback;
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    console.error(`[pages] Warning: Failed to parse ${label} at ${filePath}: ${err.message}. Using defaults.`);
    return fallback;
  }
  if (!shapeMatches(parsed, fallback)) {
    console.error(`[pages] Warning: ${label} at ${filePath} has the wrong shape ` +
      `(expected ${Array.isArray(fallback) ? "array" : "object"}, got ${parsed === null ? "null" : (Array.isArray(parsed) ? "array" : typeof parsed)}). ` +
      `Possibly a truncated write — using defaults.`);
    return fallback;
  }
  return parsed;
}

// --- Helpers ---

function scoreClass(score) {
  if (score >= 80) return "score-green";
  if (score >= 50) return "score-yellow";
  return "score-red";
}

export function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function shortHash(h) {
  return h ? h.slice(0, 12) + "..." : "—";
}

// Stage D (ANC-B02 display legibility): a partition whose `txHash` is null is NOT "local" —
// it means the partition's Merkle root has been computed and committed, but the on-chain
// XRPL transaction has not been recorded yet. Render that state as a human-readable
// "not yet anchored" rather than a bare null / blank / misleading "local" token. When a
// txHash IS present, show the truncated on-chain tx id.
function anchorTxText(txHash, len = 12) {
  return txHash ? esc(txHash.slice(0, len)) + "..." : "not yet anchored on-chain";
}
function anchorTxBadge(txHash) {
  return txHash
    ? `<span class="score score-green" title="On-chain XRPL transaction recorded">On-chain</span>`
    : `<span class="score score-neutral" title="Merkle root committed locally; awaiting the next XRPL anchor cycle">Not yet anchored</span>`;
}

// STGB-SP-001 (Stage C honesty fix) — the trust substrate must not overstate its own trust.
// A release moves through THREE honest anchor states, and they must never collapse into a
// single green "Anchored on XRPL" badge:
//   "anchored" — the mapped partition record exists AND carries a real, non-null on-chain
//                txHash. ONLY this state earns the green "Anchored on XRPL" badge.
//   "pending"  — the partition record exists (the Merkle root is committed) but txHash is
//                null: the anchor has NOT landed on-chain yet. This is the state that was
//                falsely shown as green before — it is a distinct, honest "Pending anchor".
//   "none"     — there is no partition record for this release at all.
// Previously "anchored" was computed from partition MEMBERSHIP alone (`!!rec`), decoupled
// from whether the anchor actually landed on-chain — which advertised finality that did not
// exist. The /anchors page already reported these honestly as "Not yet anchored"; this makes
// the dashboard agree with it.
export function releaseAnchorState(rec) {
  if (!rec) return "none";
  return rec.txHash ? "anchored" : "pending";
}

// One source of truth for the release-level anchor badge across home, /repos, the repo page,
// and the health hero. Green "Anchored on XRPL" is reserved for a real on-chain tx; "pending"
// and "none" render an honest, visually distinct non-green state.
export function anchorStateBadge(state) {
  if (state === "anchored") {
    return `<span class="score score-green" title="Included in a partition recorded on-chain on XRPL">Anchored on XRPL</span>`;
  }
  if (state === "pending") {
    return `<span class="score score-pending" title="Merkle root committed; the partition has not been anchored on XRPL yet (awaiting the next anchor cycle)">Pending anchor</span>`;
  }
  return `<span class="score score-neutral" title="Not yet included in an anchored partition">Not anchored</span>`;
}

// Compact badge variant for the /repos table cell (shorter labels for a dense column).
function anchorStateCellBadge(state) {
  if (state === "anchored") {
    return `<span class="score score-green" title="Included in a partition recorded on-chain on XRPL">Anchored</span>`;
  }
  if (state === "pending") {
    return `<span class="score score-pending" title="Merkle root committed; not yet anchored on XRPL">Pending</span>`;
  }
  return `<span class="score score-neutral" title="Not yet anchored on XRPL">Not yet</span>`;
}

export function copyBlock(cmd, contextLabel = "command") {
  const safeLabel = esc(contextLabel);
  return `<div class="copy-wrap"><button type="button" class="copy-btn" aria-label="Copy ${safeLabel}">Copy</button><pre tabindex="0" role="region" aria-label="${safeLabel}">${esc(cmd)}</pre></div>`;
}

function renderBreadcrumbs(breadcrumbs) {
  if (!breadcrumbs) return "";
  if (Array.isArray(breadcrumbs) && breadcrumbs.length > 0) {
    const items = breadcrumbs.map((crumb, idx) => {
      const isLast = idx === breadcrumbs.length - 1;
      if (!isLast && crumb.href) {
        return `<li><a href="${esc(crumb.href)}">${esc(crumb.label)}</a></li>`;
      }
      return `<li${isLast ? ' aria-current="page"' : ""}>${esc(crumb.label)}</li>`;
    }).join("");
    return `<nav aria-label="Breadcrumb" class="breadcrumb-nav"><ol class="breadcrumb">${items}</ol></nav>`;
  }
  return `<nav aria-label="Breadcrumb" class="breadcrumb-nav">${breadcrumbs}</nav>`;
}

export function layout(title, body, breadcrumbs, activeNav = "") {
  const bc = renderBreadcrumbs(breadcrumbs);
  const navItems = [
    { key: "home", href: `${BASE}/`, label: "Home" },
    { key: "repos", href: `${BASE}/repos/`, label: "Browse" },
    { key: "anchors", href: `${BASE}/anchors/`, label: "Anchors" },
    { key: "health", href: `${BASE}/health/`, label: "Dashboard" },
    { key: "github", href: "https://github.com/mcp-tool-shop-org/repomesh", label: "GitHub" },
    { key: "docs", href: `${BASE}/docs/verification.html`, label: "Docs" },
  ];
  const navLinks = navItems
    .map((item) => `    <a href="${item.href}"${item.key === activeNav ? ' aria-current="page"' : ""}>${item.label}</a>`)
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} — RepoMesh</title>
<link rel="stylesheet" href="${BASE}/assets/style.css">
</head>
<body>
<a class="skip-link" href="#main-content">Skip to main content</a>
<div class="container">
<header>
  <h1>RepoMesh</h1>
  <p>Syntropic repo network — public trust index</p>
  <nav aria-label="Primary">
${navLinks}
  </nav>
</header>
${bc}
<main id="main-content" tabindex="-1">
${body}
<div id="live-status" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
</main>
<footer>Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a></footer>
</div>
<script src="${BASE}/assets/main.js"></script>
</body>
</html>`;
}

// ============================================================================
// PURE RENDER FUNCTIONS (exported, side-effect-free, unit-tested)
// These read trust verdicts; they NEVER mutate them. Stage A invariant: every
// ledger-derived string flows through esc() before it lands in HTML.
// ============================================================================

// FC2 — the one canonical verify command. Pure string; no clone, no node form.
export function npxVerifyCommand(repo, version, anchored) {
  return `${NPX_PKG} verify-release --repo ${repo} --version ${version}${anchored ? " --anchored" : ""}`;
}

// A release is "anchored" iff anchors.releaseAnchors has a record for repo@version.
function anchorRecordFor(anchors, repo, version) {
  const key = `${repo}@${version}`;
  return anchors?.releaseAnchors?.[key] ?? null;
}

// FC9 — forward-compat row shape. ONE object per (repo,version). This is the exact
// data the future query API (#17) reuses: plain JSON, stable keys, no derived markup.
// Columns the contract names: repo, integrity, assurance, anchored, last release.
export function buildRepoRows(trust, anchors) {
  const rows = [];
  for (const e of Array.isArray(trust) ? trust : []) {
    const rec = anchorRecordFor(anchors, e.repo, e.version);
    const anchorState = releaseAnchorState(rec);
    rows.push({
      repo: e.repo,
      version: e.version,
      integrity: e.integrityScore ?? 0,
      assurance: e.assuranceScore ?? 0,
      // STGB-SP-001: `anchored` now means ON-CHAIN anchored (record present AND real txHash) —
      // NOT mere partition membership. `anchorState` carries the three-state distinction so a
      // "pending" anchor (root committed, txHash null) is never advertised as on-chain finality.
      anchored: anchorState === "anchored",
      anchorState,
      verdict: e.verdict ?? "UNVERIFIED",
      timestamp: e.timestamp ?? null,
      commit: e.commit ?? null,
      // forward-compat: a stable canonical link the query API + clients can dereference.
      href: e.repo && e.version ? `${BASE}/repos/${e.repo}/${encodeURIComponent(e.version)}/` : null,
      txHash: rec?.txHash ?? null,
    });
  }
  return rows;
}

// Verdict → score class. UNVERIFIED/DISPUTED/FAIL read red; PARTIAL yellow; VERIFIED green.
// (Display only — does not influence the verdict.)
function verdictClass(verdict) {
  const v = String(verdict || "").toUpperCase();
  if (v === "VERIFIED" || v === "PASS") return "score-green";
  if (v === "PARTIAL") return "score-yellow";
  return "score-red"; // UNVERIFIED, DISPUTED, FAIL, unknown
}

// FC9 — /repos browse page body. Server-renders the full table (works with JS disabled)
// AND embeds the row data as a JSON island so the vanilla-JS search/filter/sort can operate
// client-side with no framework. esc() guards every ledger-derived cell.
export function renderReposIndex(rows) {
  const safeRows = Array.isArray(rows) ? rows : [];

  // Server-rendered <tbody>. Each <tr> carries data-* attributes the client JS reads for
  // filtering/sorting without re-parsing cell text.
  const bodyRows = safeRows.map((r) => {
    const [org, name] = String(r.repo || "").split("/");
    const repoHref = org && name ? `${BASE}/repos/${esc(org)}/${esc(name)}/` : "#";
    const verHref = r.href ? esc(r.href) : repoHref;
    return `<tr class="repo-row"
  data-repo="${esc(r.repo)}"
  data-version="${esc(r.version)}"
  data-integrity="${esc(r.integrity)}"
  data-assurance="${esc(r.assurance)}"
  data-anchored="${r.anchored ? "1" : "0"}"
  data-anchor-state="${esc(r.anchorState || (r.anchored ? "anchored" : "none"))}"
  data-verdict="${esc(r.verdict)}"
  data-timestamp="${esc(r.timestamp)}">
  <td><a href="${repoHref}">${esc(r.repo)}</a></td>
  <td><a href="${verHref}">${esc(r.version)}</a></td>
  <td><span class="score ${verdictClass(r.verdict)}" title="Trust verdict">${esc(r.verdict)}</span></td>
  <td><span class="score ${scoreClass(r.integrity)}">${esc(r.integrity)}/100</span></td>
  <td><span class="score ${scoreClass(r.assurance)}">${esc(r.assurance)}/100</span></td>
  <td>${anchorStateCellBadge(r.anchorState || (r.anchored ? "anchored" : "none"))}</td>
  <td class="card-meta">${esc(r.timestamp)}</td>
</tr>`;
  }).join("\n");

  // Forward-compat JSON island. The client JS reads this; a future query API (#17) can
  // serve the SAME array. esc() is NOT applied to the JSON text itself — JSON.stringify
  // produces a safe string, and we additionally neutralize the only HTML-breaking sequence
  // ("</") so the data can't terminate the <script> element early (XSS via JSON island).
  const dataJson = JSON.stringify(safeRows).replace(/</g, "\\u003c");

  const html = `<h2>Trust Index — Browse Repos</h2>
<p style="color:var(--text-muted);margin-bottom:1rem">Every release tracked by the network, with its trust verdict, integrity &amp; assurance scores, and anchor status. Search, filter, and sort below — the table works with JavaScript disabled.</p>

<div class="browse-controls">
  <input type="search" id="repo-search" placeholder="Search repo or version…" aria-label="Search repos">
  <label class="browse-filter">Anchored:
    <select id="repo-filter-anchored" data-filter="anchored">
      <option value="">all</option>
      <option value="1">anchored</option>
      <option value="0">not yet</option>
    </select>
  </label>
  <label class="browse-filter">Verdict:
    <select id="repo-filter-verdict" data-filter="verdict">
      <option value="">all</option>
      <option value="VERIFIED">VERIFIED</option>
      <option value="PARTIAL">PARTIAL</option>
      <option value="UNVERIFIED">UNVERIFIED</option>
      <option value="DISPUTED">DISPUTED</option>
    </select>
  </label>
</div>

<div class="table-scroll" tabindex="0" role="region" aria-label="Tracked repository releases">
<table id="repos-table">
  <caption class="sr-only">Tracked repository releases with trust verdicts, integrity scores, assurance scores, anchor status, and release dates</caption>
  <thead>
    <tr>
      <th scope="col" data-sort="repo" data-type="text"><button type="button" class="sort-btn">Repo<span class="sort-indicator" aria-hidden="true"></span></button></th>
      <th scope="col" data-sort="version" data-type="text"><button type="button" class="sort-btn">Version<span class="sort-indicator" aria-hidden="true"></span></button></th>
      <th scope="col" data-sort="verdict" data-type="text"><button type="button" class="sort-btn">Verdict<span class="sort-indicator" aria-hidden="true"></span></button></th>
      <th scope="col" data-sort="integrity" data-type="num"><button type="button" class="sort-btn">Integrity<span class="sort-indicator" aria-hidden="true"></span></button></th>
      <th scope="col" data-sort="assurance" data-type="num"><button type="button" class="sort-btn">Assurance<span class="sort-indicator" aria-hidden="true"></span></button></th>
      <th scope="col" data-sort="anchored" data-type="num"><button type="button" class="sort-btn">Anchored<span class="sort-indicator" aria-hidden="true"></span></button></th>
      <th scope="col" data-sort="timestamp" data-type="text"><button type="button" class="sort-btn">Last Release<span class="sort-indicator" aria-hidden="true"></span></button></th>
    </tr>
  </thead>
  <tbody id="repos-tbody">
${bodyRows || `<tr><td colspan="7" class="card-meta">No releases tracked yet.</td></tr>`}
  </tbody>
</table>
</div>
<p id="repos-empty" class="card-meta" hidden>No repos match your search.</p>

<script type="application/json" id="repos-data">${dataJson}</script>`;

  return html;
}

// FC10 — plain-language proof chain: signature → attestations → anchor → XRPL tx.
// Returns an ordered array of {title, detail, status, txLink}. ALL strings are esc()'d at
// render time (callers must esc); here we keep raw data + build the (safe) tx URL only when
// a real txHash exists — we never fabricate a link (FC7 honesty doctrine).
export function buildProofChain(entry, anchorRec) {
  const atts = Array.isArray(entry?.attestations) ? entry.attestations : [];
  const sig = atts.find((a) => a.kind === "signature.chain");
  const nonSig = atts.filter((a) => a.kind !== "signature.chain");

  const steps = [];

  // 1. Signature — who signed this release, and did it verify against the allowlisted key.
  steps.push({
    title: "1. Signature",
    detail: sig
      ? sig.reason || `Signature ${sig.result}.`
      : "No signature.chain attestation on this release.",
    status: sig ? sig.result : "missing",
    txLink: null,
  });

  // 2. Attestations — the independent checks (SBOM, provenance, license, security) and what
  // each one concluded. Plain-language: each is a separate, named claim about the release.
  const attDetail = nonSig.length
    ? nonSig.map((a) => `${a.kind}: ${a.result}${a.reason ? " — " + a.reason : ""}`).join("\n")
    : "No additional attestations recorded.";
  const attStatus = nonSig.some((a) => a.result === "fail")
    ? "fail"
    : nonSig.some((a) => a.result === "warn")
      ? "warn"
      : nonSig.length ? "pass" : "missing";
  steps.push({
    title: "2. Attestations",
    detail: attDetail,
    status: attStatus,
    txLink: null,
    items: nonSig.map((a) => ({ kind: a.kind, result: a.result, reason: a.reason || "" })),
  });

  // 3. Anchor / XRPL — the Merkle root that includes this release, and (only if recorded) the
  // on-chain transaction. txHash null is reported honestly as "not yet anchored on-chain".
  const tx = anchorRec?.txHash || null;
  const anchorDetail = !anchorRec
    ? "This release is not yet included in an anchored partition."
    : tx
      ? `Included in partition ${anchorRec.partitionId} (Merkle root ${String(anchorRec.root || "").slice(0, 16)}…), recorded on XRPL.`
      : `Included in partition ${anchorRec.partitionId} (Merkle root ${String(anchorRec.root || "").slice(0, 16)}…). Root committed; not yet anchored on-chain (awaiting the next XRPL anchor cycle).`;
  steps.push({
    title: "3. Anchor (XRPL)",
    detail: anchorDetail,
    status: tx ? "pass" : anchorRec ? "pending" : "missing",
    // Build the explorer URL ONLY for a real txHash. encodeURIComponent guards the path
    // segment; the caller still esc()'s the rendered href text.
    txLink: tx ? explorerTxUri(anchorRec?.network || "testnet", tx) : null,
    txHash: tx,
    root: anchorRec?.root || null,
    partitionId: anchorRec?.partitionId || null,
  });

  return steps;
}

// Map a proof-chain step status to a score class for the badge.
function stepStatusClass(status) {
  if (status === "pass") return "score-green";
  if (status === "warn" || status === "pending") return "score-yellow";
  return "score-red"; // fail / missing
}

// FC10 — per-version deep page body: the human "what this proves" landing a README badge
// click resolves to. Renders the verdict, the proof chain, and the copy-paste npx command.
// esc() on EVERY ledger-derived string (Stage A invariant).
export function renderVersionPage({ entry, org, name, anchorRec }) {
  const repo = entry.repo;
  const version = entry.version;
  // STGB-SP-002: --anchored is only truthful when the partition actually landed on-chain
  // (real txHash). A pending record (txHash null) must NOT suggest --anchored.
  const anchored = releaseAnchorState(anchorRec) === "anchored";
  const chain = buildProofChain(entry, anchorRec);

  let body = `<h2>${esc(repo)} <span style="color:var(--text-muted)">@</span> ${esc(version)}</h2>`;

  // Verdict banner — surfaced verbatim from trust.json, never recomputed here.
  body += `<div class="card">
  <div class="badge-row">
    <span class="score ${verdictClass(entry.verdict)}" style="font-size:1rem">${esc(entry.verdict)}</span>
    <span class="score ${scoreClass(entry.integrityScore)}">Integrity ${esc(entry.integrityScore)}/100</span>
    <span class="score ${scoreClass(entry.assuranceScore)}">Assurance ${esc(entry.assuranceScore)}/100</span>
  </div>
  ${entry.trustSummary ? `<div class="card-meta" style="margin-top:0.5rem">${esc(entry.trustSummary)}</div>` : ""}
  <div class="card-meta" style="margin-top:0.35rem">${esc(entry.timestamp)} &middot; commit ${esc(String(entry.commit || "").slice(0, 12))}</div>
</div>`;

  // What this proves — the plain-language chain.
  body += `<h3>What this proves</h3>`;
  body += `<p style="color:var(--text-muted);margin-bottom:0.75rem">This release was checked along a chain of independent steps. Each step below is a separate, verifiable claim — you can re-run the whole chain yourself with the command at the bottom.</p>`;
  body += `<div class="proof-chain">`;
  for (const step of chain) {
    body += `<div class="proof-step">
  <div class="proof-step-head">
    <span class="score ${stepStatusClass(step.status)}">${esc(step.status)}</span>
    <strong>${esc(step.title)}</strong>
  </div>
  <div class="proof-step-detail">${esc(step.detail)}</div>`;
    // Attestation sub-rows (legible, escaped).
    if (Array.isArray(step.items) && step.items.length) {
      const tableLabel = `Attestation checks for ${repo}@${version}`;
      body += `<div class="table-scroll" tabindex="0" role="region" aria-label="${esc(tableLabel)}"><table><caption class="sr-only">${esc(tableLabel)}</caption><thead><tr><th scope="col">Check</th><th scope="col">Result</th><th scope="col">Reason</th></tr></thead><tbody>`;
      for (const it of step.items) {
        const cls = it.result === "pass" ? "score-green" : it.result === "warn" ? "score-yellow" : "score-red";
        body += `<tr><td>${esc(it.kind)}</td><td><span class="score ${cls}">${esc(it.result)}</span></td><td class="card-meta">${esc(it.reason)}</td></tr>`;
      }
      body += `</tbody></table></div>`;
    }
    // XRPL tx deep link — ONLY when a real txHash exists.
    if (step.txLink) {
      body += `<div style="margin-top:0.5rem"><a href="${esc(step.txLink)}" rel="noopener noreferrer">View on XRPL explorer →</a> <span class="hash">tx ${esc(String(step.txHash).slice(0, 24))}…</span></div>`;
    }
    if (step.root) {
      body += `<div class="hash" style="margin-top:0.35rem">Merkle root: ${esc(step.root)}</div>`;
    }
    body += `</div>`;
  }
  body += `</div>`;

  // Verify it yourself — FC2 npx command.
  body += `<h3>Verify it yourself</h3>`;
  body += `<p style="color:var(--text-muted);margin-bottom:0.5rem">No clone required. Run:</p>`;
  body += copyBlock(npxVerifyCommand(repo, version, anchored), `verify command for ${repo}@${version}`);

  // Back link to the repo page.
  body += `<p style="margin-top:1rem"><a href="${BASE}/repos/${esc(org)}/${esc(name)}/">← All ${esc(repo)} releases</a></p>`;

  return body;
}

// Trust ring SVG — module-scope so the exported renderHealthHero (called by the test suite)
// can use it. (Previously declared inside the side-effecting main block, where it would not
// exist during an import-only run.)
export function trustRingSvg(label, score, color, size = 120) {
  const s = Number.isFinite(score) ? score : 0;
  const r = (size - 8) / 2;
  const c = size / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (s / 100) * circ;
  return `<svg class="trust-ring" role="img" aria-label="${esc(label)} score: ${esc(s)} out of 100" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="var(--border)" stroke-width="6"/>
  <circle class="ring-fill" cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${color}" stroke-width="6"
    stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${circ.toFixed(1)}"
    stroke-linecap="round" transform="rotate(-90 ${c} ${c})"
    style="--ring-target:${offset.toFixed(1)}"/>
  <text x="${c}" y="${c - 6}" text-anchor="middle" fill="var(--text)" font-size="22" font-weight="700" aria-hidden="true">${esc(s)}</text>
  <text x="${c}" y="${c + 14}" text-anchor="middle" fill="var(--text-muted)" font-size="11" aria-hidden="true">${esc(label)}</text>
</svg>`;
}

// STGB-SP-005/006 + STGB-SP-001 — the home "Latest Verified Releases" card. Pure & exported so
// the honesty rules (verdict badge legible, anchor state honest, trust-negative states visible)
// are unit-tested. Every ledger-derived string flows through esc().
//   SP-005: each card carries a verdict badge so PARTIAL / VERIFIED / DISPUTED is legible.
//   SP-006: a DISPUTED release (or one carrying disputes / policyViolations) surfaces those
//           trust-negative facts instead of rendering a misleading all-clear card.
//   SP-001: the anchor badge is the honest three-state badge (no false "Anchored on XRPL").
export function renderLatestReleaseCard(entry, anchors) {
  const [org, name] = String(entry.repo || "").split("/");
  const rec = anchorRecordFor(anchors, entry.repo, entry.version);
  const anchorState = releaseAnchorState(rec);
  const repoHref = org && name ? `${BASE}/repos/${esc(org)}/${esc(name)}/` : "#";

  // Trust-negative facts (SP-006): a verdict of DISPUTED, an explicit `disputed` flag, recorded
  // disputes, or policy violations. Any of these means the card must NOT read as a clean pass.
  const disputes = Array.isArray(entry.disputes) ? entry.disputes : [];
  const policyViolations = Array.isArray(entry.policyViolations) ? entry.policyViolations : [];
  const isDisputed = String(entry.verdict || "").toUpperCase() === "DISPUTED"
    || entry.disputed === true || disputes.length > 0 || policyViolations.length > 0;

  let card = `<div class="card${isDisputed ? " card-disputed" : ""}">
  <div class="card-title"><a href="${repoHref}">${esc(entry.repo)}</a> @ ${esc(entry.version)}</div>
  <div class="card-meta">${esc(entry.timestamp)} &middot; commit ${esc(String(entry.commit || "").slice(0, 7))}</div>
  <div class="badge-row" style="margin-top:0.5rem">
    <span class="score ${verdictClass(entry.verdict)}" title="Trust verdict">${esc(entry.verdict || "UNVERIFIED")}</span>
    <span class="score ${scoreClass(entry.integrityScore)}">Integrity ${esc(entry.integrityScore ?? 0)}/100</span>
    <span class="score ${scoreClass(entry.assuranceScore)}">Assurance ${esc(entry.assuranceScore ?? 0)}/100</span>
    ${anchorStateBadge(anchorState)}
  </div>`;

  // SP-006: render the trust-negative detail so a human sees WHY trust is withheld.
  if (isDisputed) {
    const reasons = [];
    for (const d of disputes) {
      reasons.push(`Dispute: ${esc(d.reason || d.detail || "flagged by a network participant")}${d.by ? ` (by ${esc(d.by)})` : ""}`);
    }
    for (const pv of policyViolations) {
      reasons.push(`Policy violation: ${esc(pv.policy || pv.id || "policy")}${pv.detail ? ` — ${esc(pv.detail)}` : ""}`);
    }
    if (reasons.length === 0) reasons.push("This release is disputed.");
    card += `<div class="card-meta" style="margin-top:0.5rem;color:var(--red)">${reasons.map((r) => `<div>⚠ ${r}</div>`).join("")}</div>`;
  }

  card += `</div>`;
  return card;
}

// STGB-SP-001 + STGB-SP-002 — the health dashboard hero. Pure & exported. Takes the
// metrics.latestRelease object, which now carries an `anchorState` (anchored | pending | none).
//   SP-001: the anchored badge reflects the honest three-state — green "Anchored on XRPL" only
//           for a real on-chain tx; otherwise "Pending anchor" / "Not anchored".
//   SP-002: the copy-paste command is the canonical npx form, and --anchored is suggested ONLY
//           when the release is truly on-chain anchored.
export function renderHealthHero(latestRelease) {
  if (!latestRelease) return "";
  const lr = latestRelease;
  const integrity = lr.integrity ?? 0;
  const assurance = lr.assurance ?? 0;
  // Back-compat: prefer the explicit anchorState; fall back to the legacy `anchored` boolean.
  const anchorState = lr.anchorState || (lr.anchored ? "anchored" : "none");
  const onChain = anchorState === "anchored";
  const intColor = integrity >= 80 ? "var(--green)" : integrity >= 50 ? "var(--yellow)" : "var(--red)";
  const assColor = assurance >= 80 ? "var(--green)" : assurance >= 50 ? "var(--yellow)" : "var(--red)";

  return `<div class="dash-hero">
  <div class="hero-rings">
    ${trustRingSvg("Integrity", integrity, intColor)}
    ${trustRingSvg("Assurance", assurance, assColor)}
  </div>
  <div class="hero-meta">
    <div class="hero-title">${esc(lr.repo)}@${esc(lr.version)}</div>
    <div class="card-meta">${esc(lr.timestamp)} &middot; commit ${esc(String(lr.commit || "").slice(0, 7))}</div>
    <div class="badge-row" style="margin-top:0.5rem">
      <span class="score ${scoreClass(integrity)}">Integrity ${esc(integrity)}/100</span>
      <span class="score ${scoreClass(assurance)}">Assurance ${esc(assurance)}/100</span>
      ${anchorStateBadge(anchorState)}
    </div>
    <div class="card-meta" style="margin-top:0.35rem">Integrity = is this release authentic? &middot; Assurance = is it safe? (license + vulnerability scans)</div>
    <div class="hero-cta">
      ${copyBlock(npxVerifyCommand(lr.repo, lr.version, onChain), `verify command for ${lr.repo}@${lr.version}`)}
    </div>
  </div>
</div>`;
}

// Inline markdown formatting applied AFTER esc() so untrusted HTML can never execute.
function formatInlineMarkdown(text) {
  const codeSpans = [];
  let out = esc(text).replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSpans.length;
    codeSpans.push(`<code>${code}</code>`);
    return `\uE000CODE${idx}\uE001`;
  });
  // Safe links: allow relative, hash, http, and https only (never javascript:)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    if (/^(?:https?:\/\/|\/|\.\.?\/|#)/i.test(href)) {
      return `<a href="${href}">${label}</a>`;
    }
    return label;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  out = out.replace(/\b_([^_\n]+)_\b/g, "<em>$1</em>");
  out = out.replace(/\uE000CODE(\d+)\uE001/g, (_, i) => codeSpans[Number(i)]);
  return out;
}

function splitMarkdownTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

// Semantic markdown-to-HTML renderer for docs/verification.md (pure & exported for unit tests).
// Guarantees:
//   - Zero orphan <li> tags (every list wrapped in <ul>...</ul>)
//   - Proper heading hierarchy under page <h1>: # -> h2, ## -> h3, ### -> h4, #### -> h5
//   - GFM pipe tables emitted inside .table-scroll with <caption>, <thead>, <th scope="col">, <tbody>
//   - Code blocks emitted with keyboard-focusable <pre tabindex="0" role="region" aria-label="...">
export function renderMarkdownDoc(md) {
  const lines = String(md ?? "").replace(/\r\n/g, "\n").split("\n");
  let html = "";
  let inCode = false;
  let codeLang = "";
  let codeLines = [];
  let listItems = [];
  let quoteLines = [];
  let paraLines = [];
  let codeCount = 0;

  function flushParagraph() {
    if (paraLines.length === 0) return;
    html += `<p>${formatInlineMarkdown(paraLines.join(" "))}</p>\n`;
    paraLines = [];
  }

  function flushList() {
    if (listItems.length === 0) return;
    html += "<ul>\n" + listItems.map((item) => `  <li>${formatInlineMarkdown(item)}</li>`).join("\n") + "\n</ul>\n";
    listItems = [];
  }

  function flushQuote() {
    if (quoteLines.length === 0) return;
    html += `<blockquote><p>${formatInlineMarkdown(quoteLines.join(" "))}</p></blockquote>\n`;
    quoteLines = [];
  }

  function flushBlocks() {
    flushParagraph();
    flushList();
    flushQuote();
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.trimStart().startsWith("```")) {
      if (!inCode) {
        flushBlocks();
        inCode = true;
        codeLang = line.trimStart().slice(3).trim();
        codeLines = [];
      } else {
        codeCount += 1;
        const label = codeLang ? `${codeLang} code example ${codeCount}` : `Code example ${codeCount}`;
        html += `<pre tabindex="0" role="region" aria-label="${esc(label)}"><code>${esc(codeLines.join("\n"))}</code></pre>\n`;
        inCode = false;
        codeLang = "";
        codeLines = [];
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (trimmed === "") {
      flushBlocks();
      continue;
    }

    // Headings (# -> h2 .. ##### -> h6 because site header uses h1)
    const headingMatch = line.match(/^(#{1,5})\s+(.*)$/);
    if (headingMatch) {
      flushBlocks();
      const level = Math.min(headingMatch[1].length + 1, 6);
      const rawHeading = headingMatch[2].trim();
      const slug = rawHeading
        .toLowerCase()
        .replace(/[`*_~]/g, "")
        .replace(/[^a-z0-9\s-]/g, "")
        .trim()
        .replace(/\s+/g, "-");
      const idAttr = slug ? ` id="${esc(slug)}"` : "";
      html += `<h${level}${idAttr}>${formatInlineMarkdown(rawHeading)}</h${level}>\n`;
      continue;
    }

    // GFM pipe tables: header row + separator row
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      flushBlocks();
      const headers = splitMarkdownTableRow(line);
      i += 1; // skip separator row
      const rows = [];
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith("|")) {
        i += 1;
        rows.push(splitMarkdownTableRow(lines[i]));
      }
      const label = headers.length > 0 ? `Reference table: ${headers.join(", ")}` : "Reference table";
      html += `<div class="table-scroll" tabindex="0" role="region" aria-label="${esc(label)}"><table>`;
      html += `<caption class="sr-only">${esc(label)}</caption>`;
      html += `<thead><tr>${headers.map((h) => `<th scope="col">${formatInlineMarkdown(h)}</th>`).join("")}</tr></thead>`;
      html += `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${formatInlineMarkdown(c)}</td>`).join("")}</tr>`).join("")}</tbody>`;
      html += `</table></div>\n`;
      continue;
    }

    // Blockquotes
    if (line.startsWith(">")) {
      flushParagraph();
      flushList();
      const content = line.replace(/^>\s?/, "").trim();
      if (content) quoteLines.push(content);
      continue;
    }

    // Unordered list items + wrapped indented continuation lines
    if (line.startsWith("- ")) {
      flushParagraph();
      flushQuote();
      listItems.push(line.slice(2).trim());
      continue;
    }
    if (listItems.length > 0 && /^\s{2,}/.test(line)) {
      listItems[listItems.length - 1] += " " + trimmed;
      continue;
    }

    // Default: paragraph line
    flushList();
    flushQuote();
    paraLines.push(trimmed);
  }

  if (inCode) {
    codeCount += 1;
    const label = codeLang ? `${codeLang} code example ${codeCount}` : `Code example ${codeCount}`;
    html += `<pre tabindex="0" role="region" aria-label="${esc(label)}"><code>${esc(codeLines.join("\n"))}</code></pre>\n`;
  }
  flushBlocks();
  return html;
}

function shortPartitionLabel(partitionId) {
  const id = String(partitionId || "");
  if (id.startsWith("since:")) return id.slice(6, 16);
  return id;
}

// ============================================================================
// SIDE-EFFECTING BUILD — runs only when invoked directly (node build-pages.mjs).
// When imported (e.g. by the test suite) this whole block is skipped: no disk
// reads/writes happen and the pure render functions above are exercised in isolation.
// ============================================================================
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {

// Load data
console.error("[pages] Loading registry artifacts...");
const nodes = safeLoadJSON(path.join(REGISTRY_DIR, "nodes.json"), [], "nodes.json");
const trust = safeLoadJSON(path.join(REGISTRY_DIR, "trust.json"), [], "trust.json");
const verifiers = safeLoadJSON(path.join(REGISTRY_DIR, "verifiers.json"), { verifiers: [] }, "verifiers.json");
const anchors = safeLoadJSON(path.join(REGISTRY_DIR, "anchors.json"), { partitions: [], releaseAnchors: {} }, "anchors.json");
const metrics = safeLoadJSON(path.join(REGISTRY_DIR, "metrics.json"), { history: [], current: {}, deltas: {}, latestRelease: null }, "metrics.json");
const timeline = safeLoadJSON(path.join(REGISTRY_DIR, "timeline.json"), { events: [] }, "timeline.json");

// SB-PAGES-01: even when the top-level shape is right, a partially-written object can be
// missing the nested arrays the page iterates over. Coerce them to safe defaults so an
// `{}` anchors.json (top-level object, but no `.partitions`) can't crash `[...partitions]`
// / `for…of` later. (No behavior change when the artifacts are well-formed.)
if (!Array.isArray(anchors.partitions)) anchors.partitions = [];
if (anchors.releaseAnchors == null || typeof anchors.releaseAnchors !== "object") anchors.releaseAnchors = {};
if (!Array.isArray(verifiers.verifiers)) verifiers.verifiers = [];
if (!Array.isArray(metrics.history)) metrics.history = [];
if (!Array.isArray(timeline.events)) timeline.events = [];

// --- Build output dir --- (B-2: progress logging)
console.error("[pages] Building output directory...");
fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

// Copy assets
const outAssets = path.join(OUT_DIR, "assets");
fs.mkdirSync(outAssets, { recursive: true });
for (const f of fs.readdirSync(ASSETS_DIR)) {
  fs.copyFileSync(path.join(ASSETS_DIR, f), path.join(outAssets, f));
}

// .nojekyll
fs.writeFileSync(path.join(OUT_DIR, ".nojekyll"), "", "utf8");

// --- Home page --- (B-2)
console.error("[pages] Building home page...");
let homeBody = "";

// FC9: hero CTA → the /repos browse page (was a 404 before this build wave).
homeBody += `<div class="hero-cta-row">
  <a class="cta-primary" href="${BASE}/repos/">Browse Trust Index →</a>
  <a class="cta-secondary" href="${BASE}/health/">Network Dashboard</a>
</div>`;

// Latest releases
homeBody += `<h2>Latest Verified Releases</h2>`;
const byRepo = {};
for (const entry of trust) {
  if (!byRepo[entry.repo] || new Date(entry.timestamp) > new Date(byRepo[entry.repo].timestamp)) {
    byRepo[entry.repo] = entry;
  }
}
for (const [, entry] of Object.entries(byRepo)) {
  // STGB-SP-001/005/006: one pure, honest card per repo — verdict badge legible, anchor state
  // honest (no false "Anchored on XRPL"), and DISPUTED / policy-violation states surfaced.
  homeBody += renderLatestReleaseCard(entry, anchors);
}

// Verifier status
homeBody += `<h2>Verifiers</h2>`;
for (const v of verifiers.verifiers) {
  const checks = v.checks.length > 0 ? v.checks.map(c => `<span class="tag">${esc(c)}</span>`).join("") : '<span class="tag">anchor</span>';
  homeBody += `<div class="card">
  <div class="card-title">${esc(v.id)}</div>
  <div class="card-meta">${esc(v.description)}</div>
  <div style="margin-top:0.25rem">${checks}</div>
  <div class="card-meta">Last run: ${esc(v.lastRun || "never")}</div>
</div>`;
}

// Latest anchors (top 3)
homeBody += `<h2>Latest Anchors</h2>`;
const sortedPartitions = [...anchors.partitions].reverse();
for (const p of sortedPartitions.slice(0, 3)) {
  homeBody += `<div class="card">
  <div class="card-title">Partition: ${esc(p.partitionId)}</div>
  <div class="card-meta">Network: ${esc(p.network)} &middot; Events: ${p.count} &middot; ${anchorTxBadge(p.txHash)} ${p.txHash ? `<span class="hash" style="display:inline">TX ${anchorTxText(p.txHash, 16)}</span>` : ""}</div>
  <div class="hash">Root: ${esc(p.root)}</div>
  <div class="hash">ManifestHash: ${esc(p.manifestHash)}</div>
</div>`;
}
homeBody += `<p style="margin-top:0.5rem"><a href="${BASE}/anchors/">View full anchor chain &rarr;</a></p>`;

fs.writeFileSync(path.join(OUT_DIR, "index.html"), layout("Home", homeBody, null, "home"), "utf8");

// --- Anchors page --- (B-2)
console.error("[pages] Building anchor page...");
let anchorsBody = `<h2>Anchor Chain</h2>
<p style="color:var(--text-muted);margin-bottom:1rem">Each anchor binds a ledger partition's Merkle root to the XRP Ledger. Anchors form a linked list via the <code>prev</code> field.</p>`;

anchorsBody += `<div class="table-scroll" tabindex="0" role="region" aria-label="XRPL anchor chain partitions"><table>
<caption class="sr-only">XRPL anchor chain partitions</caption>
<thead><tr><th scope="col">Partition</th><th scope="col">Count</th><th scope="col">Root</th><th scope="col">ManifestHash</th><th scope="col">Prev</th><th scope="col">XRPL Anchor</th></tr></thead>
<tbody>`;
for (const p of anchors.partitions) {
  // Stage D: show an explicit "On-chain / Not yet anchored" badge instead of a bare
  // "local" token so an operator can tell a recorded anchor from a pending one at a glance.
  anchorsBody += `<tr>
  <td>${esc(p.partitionId)}</td>
  <td>${p.count}</td>
  <td class="hash">${shortHash(p.root)}</td>
  <td class="hash">${shortHash(p.manifestHash)}</td>
  <td class="hash">${shortHash(p.prev)}</td>
  <td>${anchorTxBadge(p.txHash)}${p.txHash ? `<br><a href="${esc(explorerTxUri(p.network || "testnet", p.txHash))}" rel="noopener noreferrer"><span class="hash">${anchorTxText(p.txHash, 12)}</span></a>` : ""}</td>
</tr>`;
}
anchorsBody += `</tbody></table></div>`;

anchorsBody += `<h3>Verify an Anchor</h3>`;
anchorsBody += copyBlock(`git clone https://github.com/mcp-tool-shop-org/repomesh.git && cd repomesh\nnode anchor/xrpl/scripts/verify-anchor.mjs --tx <TX_HASH>`, "anchor verification command");

const anchorsDir = path.join(OUT_DIR, "anchors");
fs.mkdirSync(anchorsDir, { recursive: true });
fs.writeFileSync(
  path.join(anchorsDir, "index.html"),
  layout("Anchors", anchorsBody, [{ label: "Home", href: `${BASE}/` }, { label: "Anchors" }], "anchors"),
  "utf8",
);

// --- Dashboard (Health) page --- (B-2)
console.error("[pages] Building health dashboard...");

function sparklineSvg(history, key, label, w = 80, h = 24) {
  const vals = history.map(s => s[key] ?? 0);
  if (vals.length < 2) return "";
  const max = Math.max(...vals, 1);
  const min = Math.min(...vals, 0);
  const range = max - min || 1;
  const pts = vals.map((v, i) =>
    `${(i / (vals.length - 1)) * w},${h - ((v - min) / range) * (h - 4) - 2}`
  ).join(" ");
  const trendLabel = `${label} trend: ${vals[0]} to ${vals[vals.length - 1]}`;
  return `<svg class="sparkline" role="img" aria-label="${esc(trendLabel)}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="1.5"/></svg>`;
}

function deltaLabel(d) {
  if (d > 0) return `<span class="delta delta-up">+${d}</span>`;
  if (d < 0) return `<span class="delta delta-down">${d}</span>`;
  return `<span class="delta">&mdash;</span>`;
}

const cur = metrics.current || {};
const del = metrics.deltas || {};
const hist = metrics.history || [];
const latestRelease = metrics.latestRelease;

// STGB-SP-001 (Stage C honesty): the subtitle is conditional on real on-chain anchoring.
// Claiming the network is "cryptographically anchored on XRPL" while every partition's txHash
// is null overstates trust. State the honest aggregate: only claim XRPL anchoring when at
// least one partition has actually landed on-chain; otherwise say roots are committed and
// pending the next anchor cycle.
const anyOnChain = (anchors.partitions || []).some((p) => p && p.txHash);
let healthBody = `<h2>Network Dashboard</h2>
<div class="dash-subtitle">Updated on every push. ${anyOnChain
  ? "Cryptographically anchored on XRPL."
  : "Merkle roots committed; XRPL anchoring pending the next anchor cycle."}</div>`;

// Hero: Latest Release with trust rings.
// STGB-SP-001: derive the honest anchor state from the anchors registry directly (record
// present AND real txHash) rather than trusting a possibly-stale metrics.latestRelease.anchored
// boolean — the hero must never advertise on-chain finality that does not exist.
if (latestRelease) {
  const heroRec = anchors.releaseAnchors?.[`${latestRelease.repo}@${latestRelease.version}`] ?? null;
  const heroAnchorState = releaseAnchorState(heroRec);
  healthBody += renderHealthHero({ ...latestRelease, anchorState: heroAnchorState });
}

// Stat Cards
const statDefs = [
  { label: "Nodes", value: cur.nodes ?? 0, delta: del.nodes, key: "nodes" },
  { label: "Repos", value: cur.repos ?? 0, delta: del.repos, key: "repos" },
  { label: "Releases", value: cur.releases ?? 0, delta: del.releases, key: "releases" },
  { label: "Verifiers", value: cur.verifiers ?? 0, delta: del.verifiers, key: "verifiers" },
  { label: "Partitions", value: cur.partitions ?? 0, delta: del.partitions, key: "partitions" },
  { label: "Anchored", value: cur.anchored ?? 0, delta: del.anchored, key: "anchored" },
  { label: "Avg Integrity", value: cur.avgIntegrity ?? 0, delta: del.avgIntegrity, key: "avgIntegrity" },
  { label: "Avg Assurance", value: cur.avgAssurance ?? 0, delta: del.avgAssurance, key: "avgAssurance" },
];

healthBody += `<div class="stat-grid">`;
for (const s of statDefs) {
  healthBody += `<div class="stat-card">
  <div class="stat-label">${s.label}</div>
  <div class="stat-value">${s.value}</div>
  <div class="stat-footer">${deltaLabel(s.delta)}${sparklineSvg(hist, s.key, s.label)}</div>
</div>`;
}
healthBody += `</div>`;

// Timeline Strip
const timelineEvents = timeline.events || [];
if (timelineEvents.length > 0) {
  healthBody += `<h3 style="margin-top:2rem">Network Timeline</h3>`;
  healthBody += `<div class="timeline-strip">`;
  for (let idx = 0; idx < timelineEvents.length; idx++) {
    const ev = timelineEvents[idx];
    const pillClass = ev.type === "anchor" ? "pill-anchor" : "pill-release";
    const shortLabel = ev.type === "anchor"
      ? `Anchor ${shortPartitionLabel(ev.partitionId)}`
      : `${(ev.repo || "").split("/")[1] || ev.repo || "?"}@${ev.version}`;
    const pillId = ev.type === "anchor"
      ? `anchor-${ev.partitionId || idx}-${idx}`
      : `release-${ev.repo || "unknown"}@${ev.version || idx}-${idx}`;
    const ariaLabel = ev.type === "anchor"
      ? `${shortLabel} (partition ${ev.partitionId || idx}) details`
      : `${shortLabel} (${ev.repo || "release"}) details`;
    const detail = ev.type === "anchor"
      ? `data-detail="Partition: ${esc(ev.partitionId)}&#10;Root: ${esc(ev.root)}&#10;ManifestHash: ${esc(ev.manifestHash)}&#10;Events: ${esc(ev.count)}&#10;XRPL anchor: ${ev.txHash ? esc(ev.txHash.slice(0, 16)) + "..." : "not yet anchored on-chain"}&#10;Network: ${esc(ev.network)}"`
      : `data-detail="Repo: ${esc(ev.repo)}&#10;Version: ${esc(ev.version)}&#10;Commit: ${esc(ev.commit?.slice(0, 12))}&#10;Integrity: ${esc(ev.integrity)}/100&#10;Assurance: ${esc(ev.assurance)}/100&#10;Anchored: ${ev.anchored ? "Yes" : "No"}"`;
    healthBody += `<button type="button" class="timeline-pill ${pillClass}" data-pill-id="${esc(pillId)}" aria-expanded="false" aria-controls="timeline-detail" aria-label="${esc(ariaLabel)}" ${detail}><span class="pill-dot" aria-hidden="true"></span>${esc(shortLabel)}</button>`;
  }
  healthBody += `</div>`;
  healthBody += `<div id="timeline-detail" class="timeline-detail" hidden></div>`;
}

// Explore Tiles
healthBody += `<h3 style="margin-top:2rem">Explore</h3>`;
healthBody += `<div class="explore-grid">
  <a class="explore-tile" href="${BASE}/repos/">
    <div class="tile-icon" aria-hidden="true">T</div>
    <div class="tile-label">Trust Index</div>
    <div class="tile-desc">Browse all repos and trust scores</div>
  </a>
  <a class="explore-tile" href="${BASE}/anchors/">
    <div class="tile-icon" aria-hidden="true">A</div>
    <div class="tile-label">Anchor Explorer</div>
    <div class="tile-desc">Full anchor chain and XRPL verification</div>
  </a>
  <a class="explore-tile" href="${BASE}/docs/verification.html">
    <div class="tile-icon" aria-hidden="true">D</div>
    <div class="tile-label">Docs</div>
    <div class="tile-desc">Verification guide and CLI reference</div>
  </a>
  <a class="explore-tile" href="https://github.com/mcp-tool-shop-org/repomesh">
    <div class="tile-icon" aria-hidden="true">G</div>
    <div class="tile-label">GitHub</div>
    <div class="tile-desc">Source code, issues, and contributions</div>
  </a>
</div>`;

// Verifier Status (compact grid)
healthBody += `<h3 style="margin-top:2rem">Verifier Status</h3>`;
healthBody += `<div class="verifier-grid">`;
for (const v of verifiers.verifiers) {
  const lastRun = v.lastRun ? new Date(v.lastRun) : null;
  const ageHours = lastRun ? Math.round((Date.now() - lastRun.getTime()) / (1000 * 60 * 60)) : null;
  let status, statusClass;
  if (!lastRun) { status = "Never"; statusClass = "score-red"; }
  else if (ageHours <= 24) { status = `${ageHours}h ago`; statusClass = "score-green"; }
  else if (ageHours <= 168) { status = `${Math.round(ageHours / 24)}d ago`; statusClass = "score-yellow"; }
  else { status = `${Math.round(ageHours / 24)}d ago`; statusClass = "score-red"; }
  const checks = v.checks.length > 0 ? v.checks.map(c => `<span class="tag">${esc(c)}</span>`).join("") : '<span class="tag">anchor</span>';
  healthBody += `<div class="verifier-card">
  <div class="card-title" style="font-size:0.85rem">${esc(v.id.split("/").pop())}</div>
  <div style="margin:0.25rem 0">${checks}</div>
  <span class="score ${statusClass}" style="font-size:0.75rem">${status}</span>
</div>`;
}
healthBody += `</div>`;

// Pending Attestations
const pending = trust.filter(e => e.missingChecks && e.missingChecks.length > 0);
if (pending.length > 0) {
  healthBody += `<h3 style="margin-top:2rem">Pending Attestations</h3>`;
  for (const e of pending) {
    healthBody += `<div class="card" style="padding:0.5rem 0.75rem">
  <span style="font-weight:600;font-size:0.85rem">${esc(e.repo)}@${esc(e.version)}</span>
  ${e.missingChecks.map(c => `<span class="tag tag-danger">${esc(c)}</span>`).join("")}
</div>`;
  }
} else {
  healthBody += `<div style="margin-top:1rem;color:var(--green);font-size:0.85rem">All releases have complete attestations.</div>`;
}

const healthDir = path.join(OUT_DIR, "health");
fs.mkdirSync(healthDir, { recursive: true });
fs.writeFileSync(
  path.join(healthDir, "index.html"),
  layout("Network Dashboard", healthBody, [{ label: "Home", href: `${BASE}/` }, { label: "Dashboard" }], "health"),
  "utf8",
);

// --- Repo pages --- (B-2)
console.error(`[pages] Building ${nodes.length} repo page(s)...`);
for (const node of nodes) {
  const [org, name] = node.id.split("/");
  const repoDir = path.join(OUT_DIR, "repos", org, name);
  fs.mkdirSync(repoDir, { recursive: true });

  let body = "";
  body += `<h2>${esc(node.id)}</h2>`;
  body += `<div class="card">
  <div class="card-meta">Kind: <strong>${esc(node.kind)}</strong></div>
  <div class="card-meta">${esc(node.description)}</div>
  <div style="margin-top:0.5rem">${(node.provides || []).map(c => `<span class="tag">${esc(c)}</span>`).join("")}</div>
  ${(node.tags || []).length > 0 ? `<div style="margin-top:0.25rem">${node.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
</div>`;

  // Releases for this repo
  const repoReleases = trust.filter(e => e.repo === node.id);
  if (repoReleases.length > 0) {
    body += `<h3>Releases</h3>`;
    for (const entry of repoReleases) {
      const anchorKey = `${entry.repo}@${entry.version}`;
      // STGB-SP-001: honest three-state badge — green "Anchored on XRPL" only for a real
      // on-chain txHash; a committed-but-not-on-chain record reads "Pending anchor".
      const anchorLabel = anchorStateBadge(releaseAnchorState(anchors.releaseAnchors?.[anchorKey] ?? null));

      // FC10: each release links to its per-version deep "what this proves" page.
      const verHref = `${BASE}/repos/${esc(org)}/${esc(name)}/${esc(encodeURIComponent(entry.version))}/`;
      body += `<div class="card">
  <div class="card-title"><a href="${verHref}">v${esc(entry.version)}</a> <span class="score ${verdictClass(entry.verdict)}" style="font-size:0.75rem">${esc(entry.verdict)}</span></div>
  <div class="card-meta">${esc(entry.timestamp)} &middot; commit ${esc(entry.commit?.slice(0, 7))}</div>
  <div class="badge-row" style="margin-top:0.5rem">
    <span class="score ${scoreClass(entry.integrityScore)}">Integrity ${entry.integrityScore}/100</span>
    <span class="score ${scoreClass(entry.assuranceScore)}">Assurance ${entry.assuranceScore}/100</span>
    ${anchorLabel}
  </div>`;

      // Attestation breakdown
      if (entry.attestations.length > 0) {
        const tableLabel = `Attestations for ${entry.repo}@${entry.version}`;
        body += `<div class="table-scroll" tabindex="0" role="region" aria-label="${esc(tableLabel)}"><table><caption class="sr-only">${esc(tableLabel)}</caption><thead><tr><th scope="col">Check</th><th scope="col">Result</th></tr></thead><tbody>`;
        for (const att of entry.attestations) {
          const cls = att.result === "pass" ? "score-green" : att.result === "warn" ? "score-yellow" : "score-red";
          body += `<tr><td>${esc(att.kind)}</td><td><span class="score ${cls}">${esc(att.result)}</span></td></tr>`;
        }
        body += `</tbody></table></div>`;
      }

      body += `<div style="margin-top:0.5rem"><a href="${verHref}">What does v${esc(entry.version)} prove? →</a></div>`;
      body += `</div>`;

      // FC10: emit the per-version deep page.
      const verAnchorRec = anchors.releaseAnchors?.[`${entry.repo}@${entry.version}`] ?? null;
      const verDir = path.join(repoDir, encodeURIComponent(entry.version));
      fs.mkdirSync(verDir, { recursive: true });
      const verBody = renderVersionPage({ entry, org, name, anchorRec: verAnchorRec });
      const verCrumb = [
        { label: "Home", href: `${BASE}/` },
        { label: "Browse", href: `${BASE}/repos/` },
        { label: node.id, href: `${BASE}/repos/${org}/${name}/` },
        { label: entry.version },
      ];
      fs.writeFileSync(path.join(verDir, "index.html"), layout(`${node.id}@${entry.version}`, verBody, verCrumb), "utf8");
    }

    // Verify commands
    const latest = repoReleases[0];
    const latestAnchorKey = `${latest.repo}@${latest.version}`;
    // STGB-SP-002: only suggest --anchored when the release is truly on-chain (real txHash),
    // never from bare partition membership.
    const latestAnchored = releaseAnchorState(anchors.releaseAnchors?.[latestAnchorKey] ?? null) === "anchored";

    body += `<h3>Verify</h3>`;
    // FC2: npx form, no clone, no `node tools/repomesh.mjs`.
    body += copyBlock(npxVerifyCommand(node.id, latest.version, latestAnchored), `verify command for ${node.id}@${latest.version}`);

    // Badge embed — FC10: a badge click lands on the per-VERSION "what this proves" page.
    const badgeBase = `https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/${org}/${name}`;
    const latestVerLanding = `${SITE_ORIGIN}/repos/${org}/${name}/${encodeURIComponent(latest.version)}/`;
    body += `<h3>Badges</h3>`;
    body += `<p class="card-meta">Each badge links to the latest release's proof page.</p>`;
    body += `<div class="badge-row">
  <a href="${esc(latestVerLanding)}"><img src="${esc(badgeBase)}/integrity.svg" alt="${esc(node.id)} v${esc(latest.version)} Integrity badge — view release proof"></a>
  <a href="${esc(latestVerLanding)}"><img src="${esc(badgeBase)}/assurance.svg" alt="${esc(node.id)} v${esc(latest.version)} Assurance badge — view release proof"></a>
  <a href="${esc(latestVerLanding)}"><img src="${esc(badgeBase)}/anchored.svg" alt="${esc(node.id)} v${esc(latest.version)} Anchored status badge — view release proof"></a>
</div>`;
    body += copyBlock(`[![Integrity](${badgeBase}/integrity.svg)](${latestVerLanding})\n[![Assurance](${badgeBase}/assurance.svg)](${latestVerLanding})\n[![Anchored](${badgeBase}/anchored.svg)](${latestVerLanding})`, `badge markdown for ${node.id}`);
  }

  fs.writeFileSync(
    path.join(repoDir, "index.html"),
    layout(node.id, body, [{ label: "Home", href: `${BASE}/` }, { label: "Browse", href: `${BASE}/repos/` }, { label: node.id }]),
    "utf8",
  );
}

// --- /repos browse page (FC9) --- (B-2)
console.error("[pages] Building /repos browse index...");
const reposIndexBody = renderReposIndex(buildRepoRows(trust, anchors));
const reposDir = path.join(OUT_DIR, "repos");
fs.mkdirSync(reposDir, { recursive: true });
fs.writeFileSync(
  path.join(reposDir, "index.html"),
  layout("Browse Trust Index", reposIndexBody, [{ label: "Home", href: `${BASE}/` }, { label: "Browse" }], "repos"),
  "utf8",
);

// --- Docs page (verification) --- (B-2)
console.error("[pages] Building docs page...");
const docsDir = path.join(OUT_DIR, "docs");
fs.mkdirSync(docsDir, { recursive: true });
const verDocSrc = path.join(ROOT, "docs", "verification.md");
if (fs.existsSync(verDocSrc)) {
  const md = fs.readFileSync(verDocSrc, "utf8");
  const html = renderMarkdownDoc(md);
  fs.writeFileSync(
    path.join(docsDir, "verification.html"),
    layout("Verification", html, [{ label: "Home", href: `${BASE}/` }, { label: "Docs" }], "docs"),
    "utf8",
  );
}

// --- Network STATUS endpoint (FT-O-002) --- (B-2)
// Emit pages/out/status.json so external systems can poll repomesh's health (a frozen ledger /
// stale anchor is otherwise invisible outside Actions logs). writeStatus reads the registry +
// ledger sources itself and writes into OUT_DIR; one timestamp threads through for determinism.
console.error("[pages] Building status endpoint...");
try {
  writeStatus({ outDir: OUT_DIR, now: new Date().toISOString() });
} catch (err) {
  // Fail-safe: a status build problem must not break the whole pages build.
  console.error(`[pages] Warning: status endpoint build failed: ${err.message}`);
}

console.log(`Pages built: ${fs.readdirSync(OUT_DIR).length} top-level entries.`);
console.log(`  Home: index.html`);
console.log(`  Browse: repos/index.html`);
console.log(`  Anchors: anchors/index.html`);
console.log(`  Repos: ${nodes.length} repo page(s) + per-version proof pages`);

} // end if (isMain)
