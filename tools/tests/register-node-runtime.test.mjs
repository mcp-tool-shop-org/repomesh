// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Offline runtime and error-path tests for tools/register-node.mjs
// (CLI validation, invalid JSON exits, gh fallback, retryExec backoff, clone/PR timeouts & errors).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { registerNode } from "../register-node.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const REGISTER_SCRIPT = path.join(HERE, "..", "register-node.mjs");

function withSilencedConsole(fn) {
  const origLog = console.log;
  const origErr = console.error;
  const logs = [];
  const errs = [];
  console.log = (...a) => logs.push(a.join(" "));
  console.error = (...a) => errs.push(a.join(" "));
  try {
    const result = fn({ logs, errs });
    return { result, logs, errs };
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
}

describe("tools/register-node.mjs CLI validation and JSON error exits", () => {
  it("exits 1 with Usage when --repo or --node-json is missing", () => {
    const res = spawnSync(process.execPath, [REGISTER_SCRIPT, "--repo", "acme/app"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /Usage: node register-node\.mjs/);
  });

  it("stages node, profile, and overrides via CLI --no-pr and exits 1 on malformed JSON inputs", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-reg-cli-"));
    try {
      const nodePath = path.join(tmpDir, "node.json");
      const profilePath = path.join(tmpDir, "profile.json");
      const overridesPath = path.join(tmpDir, "overrides.json");
      const stageDir = path.join(tmpDir, "stage");
      fs.mkdirSync(stageDir, { recursive: true });

      fs.writeFileSync(nodePath, JSON.stringify({ id: "acme/cli-app", kind: "compute", provides: ["app.v1"] }), "utf8");
      fs.writeFileSync(profilePath, JSON.stringify({ profileId: "open-source" }), "utf8");
      fs.writeFileSync(overridesPath, JSON.stringify({ allow: [] }), "utf8");

      const okRes = spawnSync(
        process.execPath,
        [
          REGISTER_SCRIPT,
          "--repo", "acme/cli-app",
          "--node-json", nodePath,
          "--profile-json", profilePath,
          "--overrides-json", overridesPath,
          "--target-dir", stageDir,
          "--no-pr",
        ],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      assert.equal(okRes.status, 0, okRes.stderr);
      assert.match(okRes.stdout, /Manual registration steps/);
      assert.ok(fs.existsSync(path.join(stageDir, "ledger", "nodes", "acme", "cli-app", "node.json")));

      // Corrupt node.json
      const badNode = path.join(tmpDir, "bad-node.json");
      fs.writeFileSync(badNode, "{not-json", "utf8");
      const rBadNode = spawnSync(
        process.execPath,
        [REGISTER_SCRIPT, "--repo", "acme/cli-app", "--node-json", badNode, "--no-pr"],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      assert.equal(rBadNode.status, 1);
      assert.match(rBadNode.stderr, /Invalid JSON in/);

      // Corrupt profile.json
      const badProfile = path.join(tmpDir, "bad-profile.json");
      fs.writeFileSync(badProfile, "{not-json", "utf8");
      const rBadProf = spawnSync(
        process.execPath,
        [REGISTER_SCRIPT, "--repo", "acme/cli-app", "--node-json", nodePath, "--profile-json", badProfile, "--no-pr"],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      assert.equal(rBadProf.status, 1);
      assert.match(rBadProf.stderr, /Invalid JSON in/);

      // Corrupt overrides.json
      const badOverrides = path.join(tmpDir, "bad-overrides.json");
      fs.writeFileSync(badOverrides, "{not-json", "utf8");
      const rBadOvr = spawnSync(
        process.execPath,
        [REGISTER_SCRIPT, "--repo", "acme/cli-app", "--node-json", nodePath, "--overrides-json", badOverrides, "--no-pr"],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      assert.equal(rBadOvr.status, 1);
      assert.match(rBadOvr.stderr, /Invalid JSON in/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("tools/register-node.mjs PR automation, retry, and timeout error paths (injected _deps)", () => {
  it("falls back to manual mode when gh auth status fails even without --no-pr", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-reg-nogh-"));
    try {
      const nodePath = path.join(tmpDir, "node.json");
      fs.writeFileSync(nodePath, JSON.stringify({ id: "acme/fallback", kind: "compute" }), "utf8");

      const { result } = withSilencedConsole(() =>
        registerNode({
          repoId: "acme/fallback",
          nodeJsonPath: nodePath,
          noPr: false,
          targetDir: tmpDir,
          _deps: {
            execFileSync: () => Buffer.from("git version 2.45.0"),
            execSync: () => { throw new Error("gh not logged in"); },
            sleepSync: () => {},
          },
        }),
      );
      assert.equal(result.pr, null);
      assert.ok(result.localPath);
      assert.ok(fs.existsSync(path.join(tmpDir, "ledger", "nodes", "acme", "fallback", "node.json")));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("exits 1 when git prerequisite check fails", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-reg-nogit-"));
    const origExit = process.exit;
    let exitCode = null;
    process.exit = (c) => { exitCode = c; throw new Error("__EXIT__"); };
    try {
      const nodePath = path.join(tmpDir, "node.json");
      fs.writeFileSync(nodePath, JSON.stringify({ id: "acme/nogit", kind: "compute" }), "utf8");

      withSilencedConsole(() => {
        try {
          registerNode({
            repoId: "acme/nogit",
            nodeJsonPath: nodePath,
            noPr: true,
            targetDir: tmpDir,
            _deps: {
              execFileSync: () => { throw new Error("ENOENT git"); },
              execSync: () => Buffer.from(""),
              sleepSync: () => {},
            },
          });
        } catch (e) {
          if (e.message !== "__EXIT__") throw e;
        }
      });
      assert.equal(exitCode, 1);
    } finally {
      process.exit = origExit;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("completes PR automation with retry backoff, pre-existing tmpDir cleanup, and unsafe kind sanitization", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-reg-pr-ok-"));
    try {
      const nodePath = path.join(tmpDir, "node.json");
      const profilePath = path.join(tmpDir, "profile.json");
      const overridesPath = path.join(tmpDir, "overrides.json");
      fs.writeFileSync(nodePath, JSON.stringify({ id: "acme/pr-app", kind: "bad kind!", provides: ["a.v1"] }), "utf8");
      fs.writeFileSync(profilePath, JSON.stringify({ profileId: "regulated" }), "utf8");
      fs.writeFileSync(overridesPath, JSON.stringify({ x: 1 }), "utf8");

      // Pre-seed stale .repomesh-tmp to cover pre-clone removal branch
      const staleTmp = path.join(tmpDir, ".repomesh-tmp");
      fs.mkdirSync(staleTmp, { recursive: true });
      fs.writeFileSync(path.join(staleTmp, "stale.txt"), "old", "utf8");

      const calls = [];
      const sleeps = [];
      let cloneAttempts = 0;

      const { result } = withSilencedConsole(() =>
        registerNode({
          repoId: "acme/pr-app",
          nodeJsonPath: nodePath,
          profileJsonPath: profilePath,
          overridesJsonPath: overridesPath,
          noPr: false,
          targetDir: tmpDir,
          _deps: {
            execSync: () => Buffer.from("Logged in"),
            sleepSync: (ms) => { sleeps.push(ms); },
            execFileSync: (cmd, args) => {
              calls.push([cmd, ...args]);
              if (cmd === "gh" && args[0] === "repo" && args[1] === "clone") {
                cloneAttempts++;
                if (cloneAttempts === 1) throw new Error("transient TLS reset");
                fs.mkdirSync(args[3], { recursive: true });
                return Buffer.from("");
              }
              if (cmd === "gh" && args[0] === "pr" && args[1] === "create") {
                return "https://github.com/mcp-tool-shop-org/repomesh/pull/999\n";
              }
              return Buffer.from("");
            },
          },
        }),
      );

      assert.equal(result.pr, "https://github.com/mcp-tool-shop-org/repomesh/pull/999");
      assert.equal(result.localPath, null);
      assert.deepEqual(sleeps, [2000]);
      assert.equal(fs.existsSync(staleTmp), false, ".repomesh-tmp must be cleaned up after PR creation");

      const commitCall = calls.find((c) => c[0] === "git" && c[1] === "commit");
      assert.ok(commitCall, "git commit must be invoked");
      assert.equal(commitCall[3], "register: acme/pr-app as unknown node");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles gh repo clone timeout and non-timeout clone failures cleanly", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-reg-clone-err-"));
    try {
      const nodePath = path.join(tmpDir, "node.json");
      fs.writeFileSync(nodePath, JSON.stringify({ id: "acme/clone-fail", kind: "compute" }), "utf8");

      const timeoutErr = Object.assign(new Error("ETIMEDOUT"), { killed: true, signal: "SIGTERM" });
      const { result: rTimeout } = withSilencedConsole(() =>
        registerNode({
          repoId: "acme/clone-fail",
          nodeJsonPath: nodePath,
          noPr: false,
          targetDir: tmpDir,
          _deps: {
            execSync: () => Buffer.from("Logged in"),
            sleepSync: () => {},
            execFileSync: (cmd, args) => {
              if (cmd === "gh" && args[0] === "repo") throw timeoutErr;
              return Buffer.from("");
            },
          },
        }),
      );
      assert.equal(rTimeout.pr, null);
      assert.equal(rTimeout.error, "clone timeout");

      const { result: rOther } = withSilencedConsole(() =>
        registerNode({
          repoId: "acme/clone-fail",
          nodeJsonPath: nodePath,
          noPr: false,
          targetDir: tmpDir,
          _deps: {
            execSync: () => Buffer.from("Logged in"),
            sleepSync: () => {},
            execFileSync: (cmd, args) => {
              if (cmd === "gh" && args[0] === "repo") throw new Error("network down");
              return Buffer.from("");
            },
          },
        }),
      );
      assert.equal(rOther.pr, null);
      assert.equal(rOther.error, "network down");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles gh pr create timeout and non-timeout failure and cleans up tmpDir", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-reg-pr-err-"));
    try {
      const nodePath = path.join(tmpDir, "node.json");
      fs.writeFileSync(nodePath, JSON.stringify({ id: "acme/pr-fail", kind: "compute" }), "utf8");

      const makeExec = (prErr) => (cmd, args) => {
        if (cmd === "gh" && args[0] === "repo" && args[1] === "clone") {
          fs.mkdirSync(args[3], { recursive: true });
          return Buffer.from("");
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "create") {
          throw prErr;
        }
        return Buffer.from("");
      };

      const prTimeout = Object.assign(new Error("killed"), { signal: "SIGTERM" });
      const { result: rTimeout, errs: timeoutErrs } = withSilencedConsole(() =>
        registerNode({
          repoId: "acme/pr-fail",
          nodeJsonPath: nodePath,
          noPr: false,
          targetDir: tmpDir,
          _deps: {
            execSync: () => Buffer.from("Logged in"),
            sleepSync: () => {},
            execFileSync: makeExec(prTimeout),
          },
        }),
      );
      assert.equal(rTimeout.pr, null);
      assert.equal(rTimeout.error, "gh pr create timed out after 30s");
      assert.match(timeoutErrs.join("\n"), /hint: check network connectivity/);
      assert.equal(fs.existsSync(path.join(tmpDir, ".repomesh-tmp")), false);

      const { result: rOther } = withSilencedConsole(() =>
        registerNode({
          repoId: "acme/pr-fail",
          nodeJsonPath: nodePath,
          noPr: false,
          targetDir: tmpDir,
          _deps: {
            execSync: () => Buffer.from("Logged in"),
            sleepSync: () => {},
            execFileSync: makeExec(new Error("rate limited")),
          },
        }),
      );
      assert.equal(rOther.pr, null);
      assert.equal(rOther.error, "rate limited");
      assert.equal(fs.existsSync(path.join(tmpDir, ".repomesh-tmp")), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
