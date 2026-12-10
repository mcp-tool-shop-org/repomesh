// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Regression guard for attestor-ci & anchor-xrpl PR manifest/index regeneration and verifier attribution:
// - `attestor-ci.yml` ("Append events to ledger via PR") must regenerate `anchor/xrpl/manifests/all.json`,
//   `registry/trust.json`, and `registry/verifiers.json` in the same commit as appended events so
//   `ledger-ci`'s drift guard (LEDGER-A-001) and `#7` build-trust regression gate stay green.
// - Each verifier step in `attestor-ci.yml` and `anchor-xrpl.yml` must sign with its own registered
//   `node.json` keyId so `registry/verifiers.json` records real `lastRun` timestamps instead of `null`.
// - Both ledger-writing workflows must share a non-cancelling concurrency group to prevent PR races.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildTrust } from "../../registry/scripts/build-trust.mjs";
import { buildVerifiers } from "../../registry/scripts/build-verifiers.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const REAL_LEDGER = path.join(REPO_ROOT, "ledger", "events", "events.jsonl");
const VALIDATOR = path.join(REPO_ROOT, "ledger", "scripts", "validate-ledger.mjs");

function resolveBashBinary() {
  if (process.platform === "win32") {
    for (const c of [
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
    ]) {
      if (fs.existsSync(c)) return c;
    }
  }
  return "bash";
}

const BASH_BIN = resolveBashBinary();
const toPosix = (p) => p.replace(/\\/g, "/");

function extractWorkflowStep(workflowRelPath, stepName) {
  const raw = fs.readFileSync(path.join(REPO_ROOT, workflowRelPath), "utf8");
  const lines = raw.split(/\r?\n/);
  let stepIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)-\s*name:\s*(.+?)\s*$/);
    if (m && m[2] === stepName) {
      stepIdx = i;
      break;
    }
  }
  assert.notEqual(stepIdx, -1, `${workflowRelPath} must contain step '${stepName}'`);

  const stepDashIndent = lines[stepIdx].match(/^(\s*)/)[1].length;
  const env = {};
  let inEnv = false;
  let envIndent = 0;
  let runIdx = -1;

  for (let i = stepIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;

    const indent = line.match(/^(\s*)/)[1].length;
    if (indent <= stepDashIndent) break;

    if (inEnv) {
      if (indent > envIndent) {
        const kv = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
        if (kv) env[kv[1]] = kv[2].trim();
        continue;
      }
      inEnv = false;
    }

    if (/^env:\s*$/.test(trimmed)) {
      inEnv = true;
      envIndent = indent;
      continue;
    }

    if (/^run:\s*\|\s*$/.test(trimmed)) {
      runIdx = i;
      break;
    }
  }
  assert.notEqual(runIdx, -1, `${workflowRelPath} step '${stepName}' must have a 'run: |' block`);

  const bodyLines = [];
  let baseIndent = null;
  for (let i = runIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") {
      bodyLines.push("");
      continue;
    }
    const indent = line.match(/^(\s*)/)[1].length;
    if (baseIndent === null) {
      baseIndent = indent;
    } else if (indent < baseIndent) {
      break;
    }
    bodyLines.push(line.slice(baseIndent));
  }
  return { env, run: bodyLines.join("\n") + "\n" };
}

function createOfflineAttestorFixture(tmpRoot) {
  const allLines = fs.readFileSync(REAL_LEDGER, "utf8").trim().split("\n").filter(Boolean);
  assert.ok(allLines.length >= 2, "live ledger must have at least 2 events");
  const baseLines = allLines.slice(0, -1);
  const appendedLine = allLines[allLines.length - 1];
  const appendedEvent = JSON.parse(appendedLine);

  const workDir = path.join(tmpRoot, "work");
  const bareDir = path.join(tmpRoot, "origin.git");
  const ciTmpDir = path.join(tmpRoot, "repomesh-ci");
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(ciTmpDir, { recursive: true });

  for (const rel of [
    "anchor/xrpl/config.json",
    "anchor/xrpl/scripts/compute-root.mjs",
    "anchor/xrpl/scripts/merkle.mjs",
    "ledger/scripts/canonicalize.mjs",
    "registry/scripts/build-trust.mjs",
    "registry/scripts/build-verifiers.mjs",
    "verifier.policy.json",
  ]) {
    const dest = path.join(workDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, rel), dest);
  }
  for (const relDir of ["ledger/nodes", "profiles", "schemas", "verifiers/lib"]) {
    fs.cpSync(path.join(REPO_ROOT, relDir), path.join(workDir, relDir), { recursive: true });
  }

  fs.mkdirSync(path.join(workDir, "ledger", "events"), { recursive: true });
  fs.writeFileSync(path.join(workDir, "ledger", "events", "events.jsonl"), baseLines.join("\n") + "\n", "utf8");

  for (const script of [
    ["anchor/xrpl/scripts/compute-root.mjs", "--all"],
    ["registry/scripts/build-trust.mjs"],
    ["registry/scripts/build-verifiers.mjs"],
  ]) {
    const res = spawnSync(process.execPath, script, { cwd: workDir, encoding: "utf8" });
    assert.equal(res.status, 0, `seed ${script.join(" ")} failed: ${res.stderr}`);
  }

  const git = (cwd, ...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

  git(workDir, "init", "-b", "main");
  git(workDir, "config", "user.name", "test-seed");
  git(workDir, "config", "user.email", "test-seed@example.invalid");
  git(workDir, "config", "core.autocrlf", "false");
  git(workDir, "add", "-A");
  git(workDir, "commit", "-m", "seed main");

  git(tmpRoot, "init", "--bare", bareDir);
  git(bareDir, "symbolic-ref", "HEAD", "refs/heads/main");
  git(workDir, "remote", "add", "origin", bareDir);
  git(workDir, "push", "-u", "origin", "main");

  fs.writeFileSync(path.join(ciTmpDir, "attestations.jsonl"), appendedLine + "\n", "utf8");

  return { appendedEvent, workDir, bareDir, ciTmpDir };
}

describe("attestor-ci & anchor-xrpl PR drift guard and verifier attribution", () => {
  it("attestor-ci Append events to ledger via PR regenerates all.json, trust.json, and verifiers.json", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rm-attestor-pr-"));
    try {
      const fx = createOfflineAttestorFixture(tmpRoot);
      const step = extractWorkflowStep(".github/workflows/attestor-ci.yml", "Append events to ledger via PR");

      const substituted = step.run
        .replaceAll("/tmp/repomesh-ci", toPosix(fx.ciTmpDir))
        .replaceAll("${{ github.repository }}", "mcp-tool-shop-org/repomesh")
        .replaceAll("${{ steps.check.outputs.attestations }}", "1")
        .replaceAll("${{ steps.check.outputs.license }}", "0")
        .replaceAll("${{ steps.check.outputs.security }}", "0")
        .replaceAll("${{ steps.check.outputs.repro }}", "0")
        .replaceAll("${{ steps.check.outputs.violations }}", "0");

      const preamble = [
        "set -euo pipefail",
        'REAL_GIT="$(command -v git)"',
        "git() {",
        '  if [ "${1:-}" = "remote" ] && [ "${2:-}" = "set-url" ] && [ "${3:-}" = "origin" ]; then',
        "    return 0",
        "  fi",
        '  "$REAL_GIT" "$@"',
        "}",
        "gh() {",
        '  if [ "${1:-}" = "pr" ] && [ "${2:-}" = "create" ]; then',
        '    echo "https://github.com/mcp-tool-shop-org/repomesh/pull/998"',
        "    return 0",
        "  fi",
        '  if [ "${1:-}" = "pr" ] && [ "${2:-}" = "merge" ]; then',
        "    return 0",
        "  fi",
        '  echo "unexpected gh invocation: $*" >&2',
        "  return 1",
        "}",
        "",
      ].join("\n");

      const scriptPath = path.join(tmpRoot, "run-attestor-append.sh");
      fs.writeFileSync(scriptPath, preamble + substituted, "utf8");

      const res = spawnSync(BASH_BIN, [toPosix(scriptPath)], {
        cwd: fx.workDir,
        env: { ...process.env, GH_TOKEN: "stub-token" },
        encoding: "utf8",
      });
      assert.equal(res.status, 0, `attestor append step failed (exit ${res.status}):\n${res.stderr}\n${res.stdout}`);

      const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
        cwd: fx.workDir,
        encoding: "utf8",
      }).trim();
      assert.match(branch, /^attestor\//, "must push on an attestor/* branch");

      const verifyDir = path.join(tmpRoot, "verify-pr");
      execFileSync("git", ["clone", "--branch", branch, fx.bareDir, verifyDir], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });

      const prEvents = fs
        .readFileSync(path.join(verifyDir, "ledger", "events", "events.jsonl"), "utf8")
        .trim()
        .split("\n")
        .filter(Boolean);
      const prManifest = JSON.parse(
        fs.readFileSync(path.join(verifyDir, "anchor", "xrpl", "manifests", "all.json"), "utf8"),
      );

      assert.equal(
        prManifest.count,
        prEvents.length,
        `attestor PR left all.json stale: pins count=${prManifest.count} vs ledger=${prEvents.length}`,
      );
      assert.equal(prManifest.algo, "sha256-merkle-v2");
      assert.equal(prManifest.range[1], fx.appendedEvent.signature.canonicalHash);

      const truncatedPath = path.join(tmpRoot, "truncated.jsonl");
      fs.writeFileSync(truncatedPath, prEvents.slice(0, -1).join("\n") + "\n", "utf8");
      const valRes = spawnSync(process.execPath, [VALIDATOR], {
        env: {
          ...process.env,
          HEAD_LEDGER: truncatedPath,
          BASE_LEDGER: "",
          REPOMESH_MANIFESTS_PATH: path.join(verifyDir, "anchor", "xrpl", "manifests"),
        },
        encoding: "utf8",
      });
      assert.notEqual(valRes.status, 0, "dropping the appended event must FAIL validate-ledger against PR manifests");
      assert.match((valRes.stdout || "") + (valRes.stderr || ""), /Immutability violation/);

      const expectedTrust = JSON.stringify(buildTrust({ root: verifyDir, write: false }), null, 2) + "\n";
      const actualTrust = fs.readFileSync(path.join(verifyDir, "registry", "trust.json"), "utf8").replace(/\r\n/g, "\n");
      assert.equal(actualTrust, expectedTrust, "attestor PR must regenerate registry/trust.json to match buildTrust()");

      const expectedVerifiers = JSON.stringify(buildVerifiers({ root: verifyDir, write: false }), null, 2) + "\n";
      const actualVerifiers = fs.readFileSync(path.join(verifyDir, "registry", "verifiers.json"), "utf8").replace(/\r\n/g, "\n");
      assert.equal(actualVerifiers, expectedVerifiers, "attestor PR must regenerate registry/verifiers.json");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("assigns each dedicated verifier and anchor workflow step its registered node.json keyId", () => {
    const expectations = [
      [".github/workflows/attestor-ci.yml", "Run attestor", "ci-repomesh-2026"],
      [".github/workflows/attestor-ci.yml", "Run license verifier", "ci-repomesh-license-verifier-2026"],
      [".github/workflows/attestor-ci.yml", "Run security verifier", "ci-repomesh-security-verifier-2026"],
      [".github/workflows/attestor-ci.yml", "Run reproducibility verifier", "ci-repomesh-repro-verifier-2026"],
      [".github/workflows/attestor-ci.yml", "Run policy checks", "ci-repomesh-2026"],
      [".github/workflows/anchor-xrpl.yml", "Emit anchor event", "ci-repomesh-xrpl-anchor-2026"],
    ];

    for (const [workflow, stepName, expectedKeyId] of expectations) {
      const step = extractWorkflowStep(workflow, stepName);
      assert.equal(
        step.env.REPOMESH_KEY_ID,
        expectedKeyId,
        `${workflow} step '${stepName}' must set REPOMESH_KEY_ID=${expectedKeyId}`,
      );
    }
  });

  it("serializes attestor-ci and anchor-xrpl in a shared non-cancelling concurrency group", () => {
    for (const rel of [".github/workflows/attestor-ci.yml", ".github/workflows/anchor-xrpl.yml"]) {
      const raw = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
      assert.match(raw, /group:\s*ledger-write-\$\{\{\s*github\.ref\s*\}\}/, `${rel} must share ledger-write concurrency group`);
      assert.match(raw, /cancel-in-progress:\s*false/, `${rel} must queue rather than cancel in-flight ledger writes`);
    }
    const anchorAppend = extractWorkflowStep(".github/workflows/anchor-xrpl.yml", "Append anchor event to ledger via PR");
    assert.match(anchorAppend.run, /build-trust\.mjs/, "anchor-xrpl must regenerate registry/trust.json");
    assert.match(anchorAppend.run, /build-verifiers\.mjs/, "anchor-xrpl must regenerate registry/verifiers.json");
  });
});
