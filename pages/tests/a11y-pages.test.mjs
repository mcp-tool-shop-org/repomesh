// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Accessibility, WCAG 2.2 AA contrast math, mobile reflow, landmark, HTML/SVG semantics,
// and keyboard-scrollability regressions across pages/ and site/ styles.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  layout,
  copyBlock,
  renderReposIndex,
  buildRepoRows,
  renderVersionPage,
  renderHealthHero,
  trustRingSvg,
  renderMarkdownDoc,
} from "../build-pages.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const STYLE_CSS = fs.readFileSync(path.join(REPO_ROOT, "pages", "assets", "style.css"), "utf8");
const STARLIGHT_CSS = fs.readFileSync(
  path.join(REPO_ROOT, "site", "src", "styles", "starlight-custom.css"),
  "utf8",
);
const SITE_GLOBAL_CSS = fs.readFileSync(
  path.join(REPO_ROOT, "site", "src", "styles", "global.css"),
  "utf8",
);

// --- WCAG 2.2 relative luminance & contrast ratio helpers ---
function parseHex(hex) {
  const clean = hex.trim().replace(/^#/, "");
  const full = clean.length === 3
    ? clean.split("").map((c) => c + c).join("")
    : clean;
  assert.match(full, /^[0-9a-f]{6}$/i, `Invalid hex color: ${hex}`);
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function blendRgba(rgba, baseRgb) {
  const [r, g, b, a] = rgba;
  return [
    Math.round(a * r + (1 - a) * baseRgb[0]),
    Math.round(a * g + (1 - a) * baseRgb[1]),
    Math.round(a * b + (1 - a) * baseRgb[2]),
  ];
}

function relativeLuminance([r, g, b]) {
  const lin = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(rgb1, rgb2) {
  const l1 = relativeLuminance(rgb1);
  const l2 = relativeLuminance(rgb2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractCssVars(cssText) {
  const vars = {};
  for (const m of cssText.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g)) {
    vars[m[1]] = m[2];
  }
  return vars;
}

function extractRuleRgba(cssText, selectorRe) {
  const m = cssText.match(selectorRe);
  assert.ok(m, `Expected CSS rule matching ${selectorRe}`);
  const rgba = m[1].match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/);
  assert.ok(rgba, `Expected rgba() in rule matching ${selectorRe}`);
  return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
}

function listHtmlFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listHtmlFiles(full));
    else if (entry.name.endsWith(".html")) out.push(full);
  }
  return out;
}

// Linear-time text extractor for test assertions (avoids regex HTML stripping).
function extractTextContent(html) {
  const lower = html.toLowerCase();
  let out = "";
  let inTag = false;
  for (let i = 0; i < html.length; i++) {
    if (!inTag && html[i] === "<") {
      if (lower.startsWith("<script", i)) {
        const end = lower.indexOf("</script>", i);
        if (end === -1) break;
        i = end + "</script>".length - 1;
        continue;
      }
      if (lower.startsWith("<style", i)) {
        const end = lower.indexOf("</style>", i);
        if (end === -1) break;
        i = end + "</style>".length - 1;
        continue;
      }
      inTag = true;
      continue;
    }
    if (inTag) {
      if (html[i] === ">") inTag = false;
      continue;
    }
    out += html[i];
  }
  return out.trim();
}

// Linear-time structural check ensuring every <li> appears inside <ul> or <ol>.
function hasOrphanListItem(html) {
  const lower = html.toLowerCase();
  let listDepth = 0;
  let i = 0;
  while (i < lower.length) {
    const lt = lower.indexOf("<", i);
    if (lt === -1) break;
    const gt = lower.indexOf(">", lt + 1);
    if (gt === -1) break;
    const tag = lower.slice(lt + 1, gt).trim();
    if (/^(?:ul|ol)(?:\s|$|\/)/.test(tag)) listDepth += 1;
    else if (/^\/(?:ul|ol)(?:\s|$)/.test(tag)) listDepth = Math.max(0, listDepth - 1);
    else if (/^li(?:\s|$|\/)/.test(tag) && listDepth === 0) return true;
    i = gt + 1;
  }
  return false;
}

// ========================= R10: Color contrast & links =========================
describe("R10 — pages/assets/style.css WCAG 2.2 AA contrast & link distinguishability", () => {
  const vars = extractCssVars(STYLE_CSS);
  const bg = parseHex(vars["--bg"]);
  const surface = parseHex(vars["--surface"]);

  it("meets >= 4.5:1 text contrast for all foreground tokens on --bg and --surface", () => {
    for (const token of ["--text", "--text-muted", "--accent", "--green", "--yellow", "--red"]) {
      const fg = parseHex(vars[token]);
      const onBg = contrastRatio(fg, bg);
      const onSurface = contrastRatio(fg, surface);
      assert.ok(onBg >= 4.5, `${token} (${vars[token]}) on --bg (${vars["--bg"]}) = ${onBg.toFixed(2)}:1 < 4.5:1`);
      assert.ok(onSurface >= 4.5, `${token} (${vars[token]}) on --surface (${vars["--surface"]}) = ${onSurface.toFixed(2)}:1 < 4.5:1`);
    }
  });

  it("meets >= 4.5:1 text contrast on all badge pill backgrounds over --surface", () => {
    const badges = [
      { cls: ".score-green", fg: "--green", re: /\.score-green\s*\{([^}]+)\}/ },
      { cls: ".score-yellow", fg: "--yellow", re: /\.score-yellow\s*\{([^}]+)\}/ },
      { cls: ".score-red", fg: "--red", re: /\.score-red\s*\{([^}]+)\}/ },
      { cls: ".score-pending", fg: "--yellow", re: /\.score-pending\s*\{([^}]+)\}/ },
      { cls: ".score-neutral", fg: "--text-muted", re: /\.score-neutral\s*\{([^}]+)\}/ },
      { cls: ".tag", fg: "--accent", re: /\.tag\s*\{([^}]+)\}/ },
      { cls: ".tag-danger", fg: "--red", re: /\.tag-danger\s*\{([^}]+)\}/ },
    ];
    for (const b of badges) {
      const blended = blendRgba(extractRuleRgba(STYLE_CSS, b.re), surface);
      const ratio = contrastRatio(parseHex(vars[b.fg]), blended);
      assert.ok(ratio >= 4.5, `${b.cls} contrast ${ratio.toFixed(2)}:1 < 4.5:1`);
    }
  });

  it("meets >= 4.5:1 for primary CTA button and skip-link text on --accent", () => {
    const ratio = contrastRatio(parseHex("#04101f"), parseHex(vars["--accent"]));
    assert.ok(ratio >= 4.5, `CTA/skip-link contrast ${ratio.toFixed(2)}:1 < 4.5:1`);
  });

  it("meets >= 3.0:1 WCAG 2.2 AA non-text contrast for interactive --control-border", () => {
    assert.ok(vars["--control-border"], "--control-border token must be defined");
    const borderRgb = parseHex(vars["--control-border"]);
    const onBg = contrastRatio(borderRgb, bg);
    const onSurface = contrastRatio(borderRgb, surface);
    assert.ok(onBg >= 3.0, `--control-border on --bg = ${onBg.toFixed(2)}:1 < 3.0:1`);
    assert.ok(onSurface >= 3.0, `--control-border on --surface = ${onSurface.toFixed(2)}:1 < 3.0:1`);
  });

  it("underlines inline links by default and preserves #repo-search:focus-visible outline", () => {
    assert.match(STYLE_CSS, /^a\s*\{[^}]*text-decoration:\s*underline/m, "links underlined by default");
    const focusVisibleIdx = STYLE_CSS.indexOf("#repo-search:focus-visible");
    const focusOutlineNoneIdx = STYLE_CSS.indexOf("#repo-search:focus { outline: none;");
    assert.ok(focusVisibleIdx > 0, "#repo-search:focus-visible rule exists");
    assert.equal(focusOutlineNoneIdx, -1, "legacy #repo-search:focus { outline: none; } cascade bug must be removed");
  });
});

// ======================= R06/R16/R34: site/ CSS checks ========================
describe("R06/R16/R34 — site/ light-mode contrast, mobile reflow, and forced-colors guards", () => {
  it("scopes Starlight dark overrides strictly away from light mode and defines AA light tokens", () => {
    assert.match(STARLIGHT_CSS, /:root:not\(\[data-theme='light'\]\)/, "dark tokens scoped away from light mode");
    assert.match(STARLIGHT_CSS, /html:not\(\[data-theme='light'\]\)/, "dark html background scoped away from light mode");
    const lightBlock = STARLIGHT_CSS.match(/:root\[data-theme='light'\][^{]*\{([^}]+)\}/);
    assert.ok(lightBlock, "explicit :root[data-theme='light'] block defined");
    const lightVars = extractCssVars(lightBlock[1]);
    const white = parseHex("#ffffff");
    const lightNavBg = parseHex("#f6f7f9");
    const lightThBg = parseHex("#edeff3");
    assert.ok(
      contrastRatio(parseHex(lightVars["--sl-color-text-accent"]), white) >= 4.5,
      "light text-accent on white >= 4.5:1",
    );
    assert.ok(
      contrastRatio(parseHex(lightVars["--sl-color-accent-high"]), lightThBg) >= 4.5,
      "light accent-high on table header >= 4.5:1",
    );
    assert.ok(
      contrastRatio(parseHex(lightVars["--sl-color-accent-high"]), lightNavBg) >= 4.5,
      "light accent-high on nav >= 4.5:1",
    );
    assert.ok(
      contrastRatio(parseHex(lightVars["--sl-color-text-invert"]), parseHex(lightVars["--sl-color-bg-accent"])) >= 4.5,
      "light text-invert on bg-accent >= 4.5:1",
    );
  });

  it("includes mobile reflow guards and forced-colors rules in site/src/styles/global.css", () => {
    assert.match(SITE_GLOBAL_CSS, /\.grid\s*>\s*\*\s*\{[^}]*min-width:\s*0/s);
    assert.match(SITE_GLOBAL_CSS, /header\s*\{[^}]*flex-wrap:\s*wrap/s);
    assert.match(SITE_GLOBAL_CSS, /div:has\(>\s*table\)\s*\{[^}]*overflow-x:\s*auto/s);
    assert.match(SITE_GLOBAL_CSS, /main\s+pre\s*\{[^}]*overflow-x:\s*auto/s);
    assert.match(SITE_GLOBAL_CSS, /@media\s*\(forced-colors:\s*active\)/);
  });
});

// ================= R11/R29/R30/R31/R33: Pure renderer checks ==================
describe("R11/R29/R30/R31/R33 — pages/build-pages.mjs pure accessibility invariants", () => {
  it("layout() emits skip-link, primary nav with aria-current, semantic breadcrumbs, main landmark, and live region", () => {
    const html = layout(
      "Anchors",
      "<h2>Anchor Chain</h2>",
      [{ label: "Home", href: "/repomesh/" }, { label: "Anchors" }],
      "anchors",
    );
    assert.match(html, /<a class="skip-link" href="#main-content">Skip to main content<\/a>/);
    assert.match(html, /<nav aria-label="Primary">/);
    assert.match(html, /href="\/repomesh\/anchors\/" aria-current="page">Anchors<\/a>/);
    assert.match(html, /<nav aria-label="Breadcrumb" class="breadcrumb-nav"><ol class="breadcrumb">/);
    assert.match(html, /<li aria-current="page">Anchors<\/li>/);
    assert.match(html, /<main id="main-content" tabindex="-1">/);
    assert.match(html, /id="live-status"[^>]*aria-live="polite"/);
  });

  it("renderReposIndex() preserves native <th scope=col> columnheaders with inner <button> inside .table-scroll", () => {
    const rows = buildRepoRows(
      [{ repo: "org/a", version: "1.0.0", integrityScore: 100, assuranceScore: 80, verdict: "VERIFIED", timestamp: "2026-01-01T00:00:00Z" }],
      { partitions: [], releaseAnchors: {} },
    );
    const html = renderReposIndex(rows);
    assert.match(html, /<div class="table-scroll" tabindex="0" role="region" aria-label="[^"]+">/);
    assert.match(html, /<caption class="sr-only">/);
    assert.match(html, /<th scope="col" data-sort="repo" data-type="text"><button type="button" class="sort-btn">/);
    assert.doesNotMatch(html, /<th[^>]*role="button"/, "<th> must never override columnheader with role=button");
  });

  it("copyBlock() emits contextual copy button labels and keyboard-focusable <pre>", () => {
    const html = copyBlock("npx @mcptoolshop/repomesh verify-release", "verify command for org/a@1.0.0");
    assert.match(html, /<button type="button" class="copy-btn" aria-label="Copy verify command for org\/a@1\.0\.0">Copy<\/button>/);
    assert.match(html, /<pre tabindex="0" role="region" aria-label="verify command for org\/a@1\.0\.0">/);
  });

  it("trustRingSvg() and renderHealthHero() give SVG rings accessible names", () => {
    const svg = trustRingSvg("Integrity", 95, "var(--green)");
    assert.match(svg, /<svg[^>]*role="img"[^>]*aria-label="Integrity score: 95 out of 100"/);
    const hero = renderHealthHero({
      repo: "org/a",
      version: "1.0.0",
      integrity: 100,
      assurance: 80,
      timestamp: "2026-01-01T00:00:00Z",
      commit: "abcdef123456",
      anchorState: "anchored",
    });
    assert.match(hero, /aria-label="Integrity score: 100 out of 100"/);
    assert.match(hero, /aria-label="Assurance score: 80 out of 100"/);
  });

  it("renderMarkdownDoc() emits 0 orphan <li> tags, valid heading levels, semantic tables, and focusable <pre>", () => {
    const realMd = fs.readFileSync(path.join(REPO_ROOT, "docs", "verification.md"), "utf8");
    const html = renderMarkdownDoc(realMd);
    assert.equal(hasOrphanListItem(html), false, "no orphan <li> tags outside <ul>");
    assert.match(html, /<ul>\s*<li>/, "markdown bullets wrapped in <ul>");
    assert.match(html, /<h4[^>]*>Layer 1: Release Events<\/h4>/, "### renders as <h4> (not flattened)");
    assert.match(html, /<h5[^>]*>Merkle algorithm versions/, "#### renders as <h5>");
    assert.match(html, /<h3 id="using-the-github-action">Using the GitHub Action<\/h3>/, "heading anchor ids emitted");
    assert.match(html, /<div class="table-scroll" tabindex="0" role="region" aria-label="[^"]+"><table><caption class="sr-only">[^<]+<\/caption><thead><tr><th scope="col">/);
    assert.match(html, /<pre tabindex="0" role="region" aria-label="[^"]+"><code>/);
    // XSS check
    const evil = renderMarkdownDoc("# Hi <script>x()</script>\n\n- [bad](javascript:alert(1))");
    assert.doesNotMatch(evil, /<script>x\(\)<\/script>/);
    assert.doesNotMatch(evil, /javascript:/i);
  });

  it("renderVersionPage() wraps attestation tables in .table-scroll with thead/th[scope=col]/caption", () => {
    const html = renderVersionPage({
      entry: {
        repo: "org/a",
        version: "1.0.0",
        commit: "abcdef123456",
        timestamp: "2026-01-01T00:00:00Z",
        integrityScore: 100,
        assuranceScore: 100,
        verdict: "VERIFIED",
        attestations: [
          { kind: "signature.chain", result: "pass", reason: "ok" },
          { kind: "sbom.present", result: "pass", reason: "ok" },
        ],
      },
      org: "org",
      name: "a",
      anchorRec: null,
    });
    assert.match(html, /<div class="table-scroll" tabindex="0" role="region" aria-label="Attestation checks for org\/a@1\.0\.0">/);
    assert.match(html, /<thead><tr><th scope="col">Check<\/th><th scope="col">Result<\/th><th scope="col">Reason<\/th><\/tr><\/thead>/);
  });
});

// ================= Real-boundary generated pages audit ========================
describe("Real-boundary audit across all generated pages/out/*.html files", () => {
  it("builds all pages and verifies landmarks, headings, lists, tables, pre, SVGs, and buttons", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-pages-a11y-"));
    const pagesOut = path.join(tmpDir, "pages-out");
    try {
      for (const rel of ["registry", "ledger", "profiles", "schemas", "docs", "anchor/xrpl/manifests"]) {
        const src = path.join(REPO_ROOT, rel);
        if (fs.existsSync(src)) fs.cpSync(src, path.join(tmpDir, rel), { recursive: true });
      }
      fs.copyFileSync(path.join(REPO_ROOT, "verifier.policy.json"), path.join(tmpDir, "verifier.policy.json"));
      const env = { ...process.env, REPOMESH_ROOT: tmpDir, REPOMESH_PAGES_OUT_DIR: pagesOut };
      for (const script of ["pages/build-metrics.mjs", "pages/build-timeline.mjs", "pages/build-pages.mjs"]) {
        const res = spawnSync(process.execPath, [path.join(REPO_ROOT, script)], {
          cwd: REPO_ROOT,
          env,
          encoding: "utf8",
        });
        assert.equal(res.status, 0, `${script} failed:\n${res.stderr}`);
      }

      const htmlFiles = listHtmlFiles(pagesOut);
      assert.ok(htmlFiles.length >= 10, `expected generated pages, found ${htmlFiles.length}`);

      for (const file of htmlFiles) {
        const rel = path.relative(pagesOut, file);
        const html = fs.readFileSync(file, "utf8");

        // R31: skip-link, main landmark, primary nav, live region
        assert.match(html, /<a class="skip-link" href="#main-content">/, `${rel}: missing skip-link`);
        assert.match(html, /<main id="main-content" tabindex="-1">/, `${rel}: missing main landmark`);
        assert.match(html, /<nav aria-label="Primary">/, `${rel}: missing Primary nav`);
        assert.match(html, /id="live-status"[^>]*aria-live="polite"/, `${rel}: missing polite live region`);
        if (rel !== "index.html") {
          assert.match(html, /<nav aria-label="Breadcrumb" class="breadcrumb-nav">/, `${rel}: missing Breadcrumb nav`);
        }

        // R30: zero orphan <li> tags
        assert.equal(hasOrphanListItem(html), false, `${rel}: orphan <li> tag found`);

        // R30: no skipped heading levels
        const levels = [...html.matchAll(/<h([1-6])\b/gi)].map((m) => Number(m[1]));
        assert.ok(levels.length >= 2 && levels[0] === 1, `${rel}: expected h1 first, got ${levels}`);
        for (let i = 1; i < levels.length; i++) {
          assert.ok(
            levels[i] <= levels[i - 1] + 1,
            `${rel}: skipped heading level h${levels[i - 1]} -> h${levels[i]} (sequence: ${levels.join(",")})`,
          );
        }

        // R11/R30/R33: every <table> has thead, th[scope="col"], caption, and sits in .table-scroll
        const tables = html.match(/<table\b[\s\S]*?<\/table>/g) || [];
        const scrollWrappers = html.match(/<div class="table-scroll" tabindex="0" role="region" aria-label="[^"]+">/g) || [];
        assert.equal(scrollWrappers.length, tables.length, `${rel}: every table must have a .table-scroll wrapper`);
        for (const t of tables) {
          assert.match(t, /<thead>/, `${rel}: table missing <thead>`);
          assert.match(t, /<th\b[^>]*scope="col"/, `${rel}: table missing <th scope="col">`);
          assert.match(t, /<caption\b/, `${rel}: table missing <caption>`);
          assert.doesNotMatch(t, /<th\b[^>]*role="button"/, `${rel}: <th> must not have role="button"`);
        }

        // R33: every <pre> has tabindex="0", role="region", aria-label
        for (const preMatch of html.matchAll(/<pre\b([^>]*)>/g)) {
          const attrs = preMatch[1];
          assert.match(attrs, /tabindex="0"/, `${rel}: <pre> missing tabindex="0"`);
          assert.match(attrs, /role="region"/, `${rel}: <pre> missing role="region"`);
          assert.match(attrs, /aria-label="[^"]+"/, `${rel}: <pre> missing aria-label`);
        }

        // R30: every <svg> has role="img" + aria-label or aria-hidden="true"
        for (const svgMatch of html.matchAll(/<svg\b([^>]*)>/g)) {
          const attrs = svgMatch[1];
          const ok = (/role="img"/.test(attrs) && /aria-label="[^"]+"/.test(attrs)) || /aria-hidden="true"/.test(attrs);
          assert.ok(ok, `${rel}: <svg> lacks accessible name or aria-hidden: ${attrs}`);
        }

        // R29: unique button accessible names on each page and explicit type="button"
        const seenBtnNames = new Set();
        for (const btnMatch of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
          const attrs = btnMatch[1];
          const innerText = extractTextContent(btnMatch[2]);
          assert.match(attrs, /type="button"/, `${rel}: <button> missing type="button"`);
          const ariaMatch = attrs.match(/aria-label="([^"]+)"/);
          const accName = (ariaMatch ? ariaMatch[1] : innerText).trim();
          assert.ok(accName.length > 0, `${rel}: button has empty accessible name`);
          assert.ok(!seenBtnNames.has(accName), `${rel}: duplicate button accessible name "${accName}"`);
          seenBtnNames.add(accName);
          if (attrs.includes("timeline-pill")) {
            assert.match(attrs, /aria-expanded="false"/, `${rel}: timeline pill missing aria-expanded="false"`);
          }
        }
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
