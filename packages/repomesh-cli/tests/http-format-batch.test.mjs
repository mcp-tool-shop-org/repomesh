// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Coverage-ratchet suite for CLI HTTP guards, formatters (SARIF/Markdown/exitCode),
// logging/mode helpers, and verify-all batch verification.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { fetchText, fetchJson } from "../src/http.mjs";
import {
  EXIT,
  exitCodeForStatus,
  normalizeFailOn,
  normalizeFormat,
  buildSarif,
  buildMarkdown,
  buildMarkdownBatch,
} from "../src/verify/format.mjs";
import { stripAnsi, deEmoji, clean, log, verbose, debug } from "../src/log.mjs";
import { isRepoMeshCheckout } from "../src/mode.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");
const CLI_ENTRY = path.join(REPO_ROOT, "packages", "repomesh-cli", "src", "cli.mjs");

async function withLocalServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

describe("CLI http.mjs security guards and retries", () => {
  it("refuses plaintext non-loopback http:// and unsupported schemes before any network call", async () => {
    await assert.rejects(
      () => fetchText("http://example.com/ledger.jsonl"),
      /Refusing to fetch trust data over plaintext/,
    );
    await assert.rejects(
      () => fetchText("ftp://example.com/ledger.jsonl"),
      /Unsupported URL scheme/,
    );
    await assert.rejects(
      () => fetchText("not-a-valid-url"),
      /Malformed URL/,
    );
  });

  it("fetches JSON over loopback http:// and enforces manualRedirect, content-type, and maxBytes caps", async () => {
    await withLocalServer((req, res) => {
      if (req.url === "/ok") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url === "/bad-json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{not-json");
        return;
      }
      if (req.url === "/redirect") {
        res.writeHead(302, { location: "https://evil.example/payload" });
        res.end();
        return;
      }
      if (req.url === "/bad-ct") {
        res.writeHead(200, { "content-type": "application/pdf" });
        res.end("%PDF-1.4");
        return;
      }
      if (req.url === "/huge-cl") {
        res.writeHead(200, { "content-type": "text/plain", "content-length": "999999" });
        res.end("x".repeat(64));
        return;
      }
      if (req.url === "/huge-stream") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.write("a".repeat(200));
        res.end("b".repeat(200));
        return;
      }
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("missing");
    }, async (base) => {
      const parsed = await fetchJson(`${base}/ok`, { manualRedirect: true });
      assert.deepEqual(parsed, { ok: true });

      await assert.rejects(() => fetchJson(`${base}/bad-json`), /Invalid JSON/);
      await assert.rejects(() => fetchText(`${base}/redirect`, { manualRedirect: true }), /Refusing to follow redirect/);
      await assert.rejects(() => fetchText(`${base}/bad-ct`), /Unexpected content-type/);
      await assert.rejects(() => fetchText(`${base}/huge-cl`, { maxBytes: 128 }), /too large/);
      await assert.rejects(() => fetchText(`${base}/huge-stream`, { maxBytes: 100 }), /exceeds size cap/);
    });
  });
});

describe("CLI format.mjs tri-state exit codes, SARIF, and Markdown", () => {
  it("maps every tri-state status and --fail-on mode deterministically", () => {
    assert.equal(exitCodeForStatus("PASS", "unverified"), EXIT.PASS);
    assert.equal(exitCodeForStatus("FAIL", "fail"), EXIT.FAIL);
    assert.equal(exitCodeForStatus("ERROR", "fail"), EXIT.ERROR);
    assert.equal(exitCodeForStatus("UNVERIFIED", "unverified"), EXIT.UNVERIFIED);
    assert.equal(exitCodeForStatus("UNVERIFIED", "fail"), EXIT.PASS);
    assert.equal(exitCodeForStatus("UNKNOWN_STATUS"), EXIT.ERROR);

    assert.equal(normalizeFailOn("FAIL"), "fail");
    assert.equal(normalizeFailOn("anything"), "unverified");
    assert.equal(normalizeFormat({ format: "sarif", json: true }), "json");
    assert.equal(normalizeFormat({ format: "markdown" }), "markdown");
    assert.equal(normalizeFormat({ format: "invalid" }), "text");
  });

  it("renders SARIF 2.1.0 and Markdown tables for single and batch results", () => {
    const passRow = { repo: "org/a", version: "1.0.0", ok: true, gate: { status: "PASS", failures: [] } };
    const failRow = {
      repo: "org/b",
      version: "2.0.0",
      ok: false,
      gate: {
        status: "FAIL",
        failures: [{ check: "signature.chain", reason: "bad | sig\nline2", hint: "rotate key" }],
      },
    };
    const unvRow = {
      repo: "org/c",
      version: "0.1.0",
      ok: false,
      gate: {
        status: "UNVERIFIED",
        failures: [{ check: "ledger.anchor", reason: "pending anchor", hint: "wait for anchor" }],
      },
    };

    const sarif = buildSarif([passRow, failRow, unvRow]);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, 2);
    assert.equal(sarif.runs[0].results[0].level, "error");
    assert.equal(sarif.runs[0].results[1].level, "warning");

    const mdPass = buildMarkdown(passRow);
    assert.match(mdPass, /all checks satisfied/);

    const mdNoGate = buildMarkdown({ ok: false });
    assert.match(mdNoGate, /release — \*\*FAIL\*\*/);
    const mdNoGateOk = buildMarkdown({ ok: true });
    assert.match(mdNoGateOk, /all checks satisfied/);
    const sarifMinimal = buildSarif({ ok: false, gate: { failures: [{}] } });
    assert.equal(sarifMinimal.runs[0].results[0].ruleId, "verification");

    const mdFail = buildMarkdown(failRow);
    assert.match(mdFail, /bad \\\| sig line2/);

    const batchMd = buildMarkdownBatch(
      [passRow, failRow, unvRow, { repo: "org/d", version: "0.0.1", ok: false, error: "missing" }],
      "FAIL",
    );
    assert.match(batchMd, /RepoMesh verify-all — \*\*FAIL\*\*/);
    assert.match(batchMd, /org\/a@1\.0\.0/);
    assert.match(batchMd, /org\/b@2\.0\.0/);
    assert.match(batchMd, /org\/c@0\.1\.0/);
    assert.match(batchMd, /missing/);
  });
});

describe("CLI log.mjs and mode.mjs helpers", () => {
  it("strips ANSI codes, maps emoji under NO_COLOR, and detects checkout mode", () => {
    assert.equal(stripAnsi("\x1b[32mhello\x1b[0m"), "hello");
    assert.equal(deEmoji("\u2705 ok \u274c bad \u26a0 warn \u2192 next"), "[OK] ok [FAIL] bad [WARN] warn -> next");

    const prevNoColor = process.env.NO_COLOR;
    process.env.NO_COLOR = "1";
    try {
      assert.equal(clean("\x1b[31m\u274c fail\x1b[0m"), "[FAIL] fail");
      log("quiet-safe");
      verbose("verbose-safe");
      debug("debug-safe");
    } finally {
      if (prevNoColor === undefined) delete process.env.NO_COLOR;
      else process.env.NO_COLOR = prevNoColor;
    }

    assert.equal(isRepoMeshCheckout(REPO_ROOT), true);
    assert.equal(isRepoMeshCheckout(os.tmpdir()), false);
  });
});

describe("CLI verify-all batch execution against local ledger", () => {
  it("verifies a newline manifest and --from-registry in text, json, sarif, and markdown formats", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-verify-all-"));
    try {
      const manifestPath = path.join(tmpDir, "releases.txt");
      fs.writeFileSync(
        manifestPath,
        "# comment line\nmcp-tool-shop-org/shipcheck@1.0.4\nmcp-tool-shop-org/repomesh@2.5.3\n",
        "utf8",
      );

      for (const fmt of ["text", "json", "sarif", "markdown"]) {
        const res = spawnSync(
          process.execPath,
          [CLI_ENTRY, "verify-all", "--manifest", manifestPath, "--local", REPO_ROOT, "--format", fmt, "--fail-on", "fail"],
          { cwd: REPO_ROOT, encoding: "utf8" },
        );
        assert.equal(res.status, 0, `verify-all (${fmt}) exited ${res.status}: ${res.stderr}`);
        if (fmt === "json") {
          const parsed = JSON.parse(res.stdout);
          assert.equal(parsed.releases.length, 2);
        } else if (fmt === "sarif") {
          const parsed = JSON.parse(res.stdout);
          assert.equal(parsed.version, "2.1.0");
        } else if (fmt === "markdown") {
          assert.match(res.stdout, /RepoMesh verify-all/);
        } else {
          assert.match(res.stdout, /verify-all:/);
        }
      }

      // JSON array manifest + --from-registry
      const jsonManifest = path.join(tmpDir, "releases.json");
      fs.writeFileSync(
        jsonManifest,
        JSON.stringify([{ repo: "mcp-tool-shop-org/shipcheck", version: "1.0.4" }]),
        "utf8",
      );
      const fromJson = spawnSync(
        process.execPath,
        [CLI_ENTRY, "verify-all", "--manifest", jsonManifest, "--local", REPO_ROOT, "--json", "--fail-on", "fail"],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      assert.equal(fromJson.status, 0, fromJson.stderr);

      const fromReg = spawnSync(
        process.execPath,
        [CLI_ENTRY, "verify-all", "--from-registry", "--local", REPO_ROOT, "--json", "--fail-on", "fail"],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      // Registry includes historical shipcheck@1.0.3 (sbom.present=fail), so overall exits 0 or 1
      assert.ok(fromReg.status === 0 || fromReg.status === 1, `unexpected exit ${fromReg.status}: ${fromReg.stderr}`);
      const regParsed = JSON.parse(fromReg.stdout);
      assert.ok(Array.isArray(regParsed.releases) && regParsed.releases.length > 0);

      // Missing both --manifest and --from-registry exits 2
      const missingArgs = spawnSync(
        process.execPath,
        [CLI_ENTRY, "verify-all", "--local", REPO_ROOT],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      assert.equal(missingArgs.status, 2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
