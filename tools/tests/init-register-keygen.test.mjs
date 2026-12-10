// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Branch coverage suite for tools/register-node.mjs and tools/repomesh.mjs CLI dispatch.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { registerNode } from "../register-node.mjs";
import { initNode } from "../init-node.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");

describe("tools/register-node.mjs and tools/repomesh.mjs coverage", () => {
  it("registerNode writes isolated ledger/nodes snapshot in --no-pr mode and rejects bad repo/ledger ids", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-tools-reg-"));
    try {
      const nodePath = path.join(tmpDir, "node.json");
      const profilePath = path.join(tmpDir, "repomesh.profile.json");
      const overridesPath = path.join(tmpDir, "repomesh.overrides.json");
      fs.writeFileSync(
        nodePath,
        JSON.stringify({ id: "acme/sample", kind: "compute", maintainers: [] }, null, 2),
        "utf8",
      );
      fs.writeFileSync(profilePath, JSON.stringify({ profileId: "open-source" }), "utf8");
      fs.writeFileSync(overridesPath, JSON.stringify({}), "utf8");

      assert.throws(
        () => registerNode({ repoId: "bad slug!", nodeJsonPath: nodePath, noPr: true, targetDir: tmpDir }),
        /Invalid repoId/,
      );
      assert.throws(
        () =>
          registerNode({
            repoId: "acme/sample",
            nodeJsonPath: nodePath,
            ledgerRepo: "bad ledger!",
            noPr: true,
            targetDir: tmpDir,
          }),
        /Invalid ledgerRepo/,
      );

      registerNode({
        repoId: "acme/sample",
        nodeJsonPath: nodePath,
        profileJsonPath: profilePath,
        overridesJsonPath: overridesPath,
        noPr: true,
        targetDir: tmpDir,
      });
      assert.ok(fs.existsSync(path.join(tmpDir, "ledger", "nodes", "acme", "sample", "node.json")));
      assert.ok(fs.existsSync(path.join(tmpDir, "ledger", "nodes", "acme", "sample", "repomesh.profile.json")));
      assert.ok(fs.existsSync(path.join(tmpDir, "ledger", "nodes", "acme", "sample", "repomesh.overrides.json")));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("tools/repomesh.mjs prints help and rejects unknown subcommands cleanly", () => {
    const help = spawnSync(process.execPath, [path.join(REPO_ROOT, "tools", "repomesh.mjs"), "--help"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /RepoMesh CLI/);

    const unknown = spawnSync(process.execPath, [path.join(REPO_ROOT, "tools", "repomesh.mjs"), "no-such-cmd"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.notEqual(unknown.status, 0);
  });

  it("initNode scaffolds node.json, profile, overrides, and broadcast workflow in --no-pr mode (pre-seeded keys)", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-tools-init-"));
    const origLog = console.log;
    const origErr = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      // Pre-seed keypair so initNode does not depend on external openssl binary in CI/Windows
      const keysDir = path.join(tmpDir, "repomesh-keys", "acme-demo-tool");
      fs.mkdirSync(keysDir, { recursive: true });
      fs.writeFileSync(path.join(keysDir, "private.pem"), "-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----\n", "utf8");
      fs.writeFileSync(
        path.join(keysDir, "public.pem"),
        "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAauffIokii3uu7oOQvkFXemEROPhBjnez/DEyir25J7w=\n-----END PUBLIC KEY-----\n",
        "utf8",
      );

      initNode({
        repo: "acme/demo-tool",
        profile: "open-source",
        targetDir: tmpDir,
        noPr: true,
        json: true,
      });
      assert.ok(fs.existsSync(path.join(tmpDir, "node.json")));
      assert.ok(fs.existsSync(path.join(tmpDir, "repomesh.profile.json")));
      assert.ok(fs.existsSync(path.join(tmpDir, ".github", "workflows", "repomesh-broadcast.yml")));

      // Re-run on existing node.json with a second keyId
      initNode({
        repo: "acme/demo-tool",
        profile: "regulated",
        targetDir: tmpDir,
        keyId: "ci-demo-tool-backup",
        noPr: true,
        json: false,
      });
      const node = JSON.parse(fs.readFileSync(path.join(tmpDir, "node.json"), "utf8"));
      assert.equal(node.maintainers.length, 2);
    } finally {
      console.log = origLog;
      console.error = origErr;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
