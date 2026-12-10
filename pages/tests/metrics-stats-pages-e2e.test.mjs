// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// End-to-end coverage test for build-badges, build-snippets, build-metrics, build-stats, and build-pages
// invoking the real scripts in-place with REPOMESH_ROOT + REPOMESH_PAGES_OUT_DIR pointed at a temp copy
// so V8 coverage attributes directly to the real repo files without touching committed artifacts.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");

function makeIsolatedDataCopy(tmpDir) {
  for (const rel of ["registry", "ledger", "profiles", "schemas", "anchor/xrpl/manifests"]) {
    const src = path.join(REPO_ROOT, rel);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(tmpDir, rel), { recursive: true });
    }
  }
  fs.copyFileSync(
    path.join(REPO_ROOT, "verifier.policy.json"),
    path.join(tmpDir, "verifier.policy.json"),
  );
  fs.mkdirSync(path.join(tmpDir, "site", "src"), { recursive: true });
}

describe("Pages & registry end-to-end build pipeline (real scripts against isolated temp root)", () => {
  it("runs build-badges, build-snippets, build-metrics, build-stats, and build-pages cleanly", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-pages-e2e-"));
    const pagesOut = path.join(tmpDir, "pages-out");
    try {
      makeIsolatedDataCopy(tmpDir);
      const env = {
        ...process.env,
        REPOMESH_ROOT: tmpDir,
        REPOMESH_PAGES_OUT_DIR: pagesOut,
      };

      for (const script of [
        "registry/scripts/build-badges.mjs",
        "registry/scripts/build-snippets.mjs",
        "pages/build-metrics.mjs",
        "pages/build-metrics.mjs",
        "pages/build-stats.mjs",
        "pages/build-pages.mjs",
      ]) {
        const res = spawnSync(process.execPath, [path.join(REPO_ROOT, script)], {
          cwd: REPO_ROOT,
          env,
          encoding: "utf8",
        });
        assert.equal(res.status, 0, `${script} failed (exit ${res.status}):\n${res.stderr}\n${res.stdout}`);
      }

      // Also exercise fresh-start metrics (no prior metrics.json) + empty trust/anchors fallback
      const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-pages-empty-"));
      try {
        fs.mkdirSync(path.join(emptyDir, "registry"), { recursive: true });
        fs.mkdirSync(path.join(emptyDir, "site", "src"), { recursive: true });
        const emptyEnv = {
          ...process.env,
          REPOMESH_ROOT: emptyDir,
          REPOMESH_PAGES_OUT_DIR: path.join(emptyDir, "pages-out"),
        };
        for (const script of ["pages/build-metrics.mjs", "pages/build-stats.mjs", "pages/build-pages.mjs"]) {
          const res = spawnSync(process.execPath, [path.join(REPO_ROOT, script)], {
            cwd: REPO_ROOT,
            env: emptyEnv,
            encoding: "utf8",
          });
          assert.equal(res.status, 0, `empty ${script} failed: ${res.stderr}`);
        }
      } finally {
        fs.rmSync(emptyDir, { recursive: true, force: true });
      }

      assert.ok(fs.existsSync(path.join(tmpDir, "registry", "metrics.json")));
      assert.ok(fs.existsSync(path.join(tmpDir, "site", "src", "stats.json")));
      assert.ok(fs.existsSync(path.join(pagesOut, "index.html")));
      assert.ok(fs.existsSync(path.join(pagesOut, "repos", "index.html")));
      assert.ok(fs.existsSync(path.join(pagesOut, "status.json")));
      assert.ok(fs.existsSync(path.join(tmpDir, "registry", "badges", "mcp-tool-shop-org", "repomesh", "integrity.svg")));
      assert.ok(fs.existsSync(path.join(tmpDir, "registry", "snippets", "mcp-tool-shop-org", "repomesh.md")));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
