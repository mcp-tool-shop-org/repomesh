// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R01 (ddcef496) + R26 (5e869315) — Wire build-registry subcommand in tools/repomesh.mjs and
// enforce strict repoId/profileId path traversal guards in tools/register-node.mjs and tools/init-node.mjs.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { registerNode } from "../register-node.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const REPOMESH_BIN = path.join(REPO_ROOT, "tools", "repomesh.mjs");

const createdDirs = [];
after(() => {
  for (const d of createdDirs) fs.rmSync(d, { recursive: true, force: true });
});

describe("R01 tools/repomesh.mjs build-registry subcommand", () => {
  it("--help documents build-registry subcommand", () => {
    const res = spawnSync(process.execPath, [REPOMESH_BIN, "--help"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(res.status, 0);
    assert.match(res.stdout, /build-registry/);
  });

  it("executes build-registry cleanly against the live ledger nodes", () => {
    const res = spawnSync(process.execPath, [REPOMESH_BIN, "build-registry"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(res.status, 0, `build-registry failed:\n${res.stdout}\n${res.stderr}`);
    assert.match(res.stdout, /Registry built: \d+ node\(s\)/);
  });
});

describe("R26 tools path traversal hardening", () => {
  it("registerNode rejects dot-only traversal repoId and ledgerRepo before reading files", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-reg-trav-"));
    createdDirs.push(tmpDir);
    const nodeJsonPath = path.join(tmpDir, "node.json");
    fs.writeFileSync(nodeJsonPath, JSON.stringify({ id: "org/app" }), "utf8");

    for (const badRepo of ["../evil", "org/..", "./app", "org/.", ".../app", "a/b/c"]) {
      assert.throws(
        () => registerNode({ repoId: badRepo, nodeJsonPath, noPr: true, targetDir: tmpDir }),
        /Invalid repoId/i,
        `registerNode must reject repoId "${badRepo}"`
      );
    }

    assert.throws(
      () => registerNode({ repoId: "org/app", nodeJsonPath, ledgerRepo: "../evil", noPr: true, targetDir: tmpDir }),
      /Invalid ledgerRepo/i
    );
  });

  it("init-node rejects traversal repoId and unallowlisted profileId", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-init-trav-"));
    createdDirs.push(tmpDir);

    const badRepoRes = spawnSync(
      process.execPath,
      [REPOMESH_BIN, "init", "--repo", "../evil", "--no-pr", "--target-dir", tmpDir, "--json"],
      { cwd: REPO_ROOT, encoding: "utf8" }
    );
    assert.notEqual(badRepoRes.status, 0, "init must reject ../evil repoId");

    const badProfRes = spawnSync(
      process.execPath,
      [REPOMESH_BIN, "init", "--repo", "demo-org/demo-repo", "--profile", "../evil", "--no-pr", "--target-dir", tmpDir, "--json"],
      { cwd: REPO_ROOT, encoding: "utf8" }
    );
    assert.notEqual(badProfRes.status, 0, "init must reject traversal profileId");
  });
});
