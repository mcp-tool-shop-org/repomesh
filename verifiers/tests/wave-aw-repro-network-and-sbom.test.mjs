// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Wave AW (355e4234 + 329ffa9b) — Reproducibility container network isolation (--network=none)
// and broadcast workflow SBOM no-fabrication guards (100% offline).

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { buildDockerRunArgs, splitFetchAndHermeticSteps, runOne } from "../repro/scripts/verify-repro.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const PINNED_IMG = "node:22-bookworm@sha256:" + "a".repeat(64);
const COMMIT_40 = "0123456789abcdef0123456789abcdef01234567";

const createdDirs = [];
after(() => {
  for (const d of createdDirs) fs.rmSync(d, { recursive: true, force: true });
});

function makeTmp(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  createdDirs.push(dir);
  return dir;
}

function resolveBashBinary() {
  if (process.platform === "win32") {
    for (const candidate of [
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
    ]) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return "bash";
}

const BASH_BIN = resolveBashBinary();
const toPosix = (p) => p.replace(/\\/g, "/");

function extractStepRun(workflowRelPath, stepName) {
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

  const stepIndent = lines[stepIdx].match(/^(\s*)/)[1].length;
  let runIdx = -1;
  for (let i = stepIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const indent = line.match(/^(\s*)/)[1].length;
    if (indent <= stepIndent) break;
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
  return bodyLines.join("\n") + "\n";
}

describe("Wave AW 355e4234 — repro verifier two-phase fetch + hermetic network isolation", () => {
  it("buildDockerRunArgs defaults to --network=none before image, and omits it when network='bridge'", () => {
    for (const workdir of [null, "packages/repomesh-cli"]) {
      const args = buildDockerRunArgs({
        cloneDir: "/tmp/clone",
        dockerImage: PINNED_IMG,
        buildCommand: "npm run build && npm pack",
        workdir,
      });
      const netIdx = args.indexOf("--network=none");
      const imgIdx = args.indexOf(PINNED_IMG);
      assert.notEqual(netIdx, -1, "docker run args must default to --network=none");
      assert.ok(netIdx < imgIdx, "--network=none must appear before the docker image argument");
    }

    const bridgeArgs = buildDockerRunArgs({
      cloneDir: "/tmp/clone",
      dockerImage: PINNED_IMG,
      buildCommand: "npm ci --ignore-scripts",
      network: "bridge",
    });
    assert.equal(bridgeArgs.includes("--network=none"), false, "network='bridge' must omit --network=none");
    assert.ok(bridgeArgs.includes("--cap-drop=ALL"), "fetch phase still keeps container hardening flags");
  });

  it("splitFetchAndHermeticSteps splits leading install steps with --ignore-scripts and keeps single-phase commands intact", () => {
    assert.deepEqual(
      splitFetchAndHermeticSteps("npm ci && npm run build && npm pack"),
      {
        fetchCommand: "npm ci --ignore-scripts",
        hermeticCommand: "npm run build && npm pack",
      },
    );

    assert.deepEqual(
      splitFetchAndHermeticSteps("pnpm install --frozen-lockfile && pnpm -r build"),
      {
        fetchCommand: "pnpm install --frozen-lockfile --ignore-scripts",
        hermeticCommand: "pnpm -r build",
      },
    );

    assert.deepEqual(
      splitFetchAndHermeticSteps("yarn install --frozen-lockfile && yarn build"),
      {
        fetchCommand: "yarn install --frozen-lockfile --ignore-scripts",
        hermeticCommand: "yarn build",
      },
    );

    // Already has --ignore-scripts -> do not duplicate the flag.
    assert.deepEqual(
      splitFetchAndHermeticSteps("npm ci --ignore-scripts && npm pack"),
      {
        fetchCommand: "npm ci --ignore-scripts",
        hermeticCommand: "npm pack",
      },
    );

    // Single-phase commands (no leading install, or only install) -> fetchCommand is null.
    for (const single of ["make build", "npm pack", "npm run build && npm pack", "npm ci"]) {
      assert.deepEqual(
        splitFetchAndHermeticSteps(single),
        { fetchCommand: null, hermeticCommand: single },
      );
    }
  });

  it("runOne offline DI executes Phase 1 (--ignore-scripts, no --network=none) then Phase 2 (--network=none) for npm ci && npm run build && npm pack", async () => {
    const dir = makeTmp("rm-waw-net-");
    const tarball = Buffer.from("isolated-repro-tarball");
    const expectedHash = crypto.createHash("sha256").update(tarball).digest("hex");

    fs.mkdirSync(path.join(dir, "ledger", "events"), { recursive: true });
    fs.mkdirSync(path.join(dir, "verifiers", "repro"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "verifiers", "repro", "config.json"),
      JSON.stringify({
        dockerImage: PINNED_IMG,
        buildCommand: "npm ci && npm run build && npm pack",
        hashAlgorithm: "sha256",
        allowNonDeterministicExtensions: [".zip"],
      }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(dir, "ledger", "events", "events.jsonl"),
      JSON.stringify({
        type: "ReleasePublished",
        repo: "test-org/net-isolated",
        version: "1.0.0",
        commit: COMMIT_40,
        timestamp: "2027-01-02T00:00:00.000Z",
        artifacts: [{ name: "pkg-1.0.0.tgz", sha256: expectedHash, uri: "https://example.com/pkg.tgz" }],
        attestations: [],
        signature: { alg: "ed25519", keyId: "k1", value: "AA==", canonicalHash: "c".repeat(64) },
      }) + "\n",
      "utf8",
    );

    const dockerCalls = [];
    const origCwd = process.cwd();
    process.chdir(dir);
    try {
      const r = await runOne({
        repo: "test-org/net-isolated",
        version: "1.0.0",
        sign: false,
        deps: {
          isDockerAvailable: () => true,
          execFileSync: (cmd, args) => {
            if (cmd === "git" && args[0] === "clone") {
              fs.mkdirSync(args[args.length - 1], { recursive: true });
              return "";
            }
            if (cmd === "git" && args.includes("rev-parse")) {
              return `${COMMIT_40}\n`;
            }
            if (cmd === "docker") {
              dockerCalls.push(args);
              if (args.includes("--network=none")) {
                const cloneDir = args[args.indexOf("-v") + 1].replace(/:\/w$/, "");
                fs.writeFileSync(path.join(cloneDir, "pkg-1.0.0.tgz"), tarball);
              }
              return "";
            }
            throw new Error(`unexpected command: ${cmd}`);
          },
        },
      });
      assert.equal(r.result, "pass");
      assert.equal(dockerCalls.length, 2, "must run Phase 1 (fetch) + Phase 2 (hermetic build)");
      // Phase 1: bridged fetch with --ignore-scripts
      assert.equal(dockerCalls[0].includes("--network=none"), false);
      assert.equal(dockerCalls[0][dockerCalls[0].length - 1], "npm ci --ignore-scripts");
      // Phase 2: strict --network=none on untrusted build + pack
      assert.equal(dockerCalls[1].includes("--network=none"), true);
      assert.equal(dockerCalls[1][dockerCalls[1].length - 1], "npm run build && npm pack");
    } finally {
      process.chdir(origCwd);
    }
  });

  it("runOne offline DI executes single-phase --network=none for make build", async () => {
    const dir = makeTmp("rm-waw-make-");
    const tarball = Buffer.from("make-repro-tarball");
    const expectedHash = crypto.createHash("sha256").update(tarball).digest("hex");

    fs.mkdirSync(path.join(dir, "ledger", "events"), { recursive: true });
    fs.mkdirSync(path.join(dir, "verifiers", "repro"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "verifiers", "repro", "config.json"),
      JSON.stringify({
        dockerImage: PINNED_IMG,
        buildCommand: "make build",
        hashAlgorithm: "sha256",
        allowNonDeterministicExtensions: [".zip"],
      }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(dir, "ledger", "events", "events.jsonl"),
      JSON.stringify({
        type: "ReleasePublished",
        repo: "test-org/make-isolated",
        version: "1.0.0",
        commit: COMMIT_40,
        timestamp: "2027-01-02T00:00:00.000Z",
        artifacts: [{ name: "pkg-1.0.0.tgz", sha256: expectedHash, uri: "https://example.com/pkg.tgz" }],
        attestations: [],
        signature: { alg: "ed25519", keyId: "k1", value: "AA==", canonicalHash: "c".repeat(64) },
      }) + "\n",
      "utf8",
    );

    const dockerCalls = [];
    const origCwd = process.cwd();
    process.chdir(dir);
    try {
      const r = await runOne({
        repo: "test-org/make-isolated",
        version: "1.0.0",
        sign: false,
        deps: {
          isDockerAvailable: () => true,
          execFileSync: (cmd, args) => {
            if (cmd === "git" && args[0] === "clone") {
              fs.mkdirSync(args[args.length - 1], { recursive: true });
              return "";
            }
            if (cmd === "git" && args.includes("rev-parse")) {
              return `${COMMIT_40}\n`;
            }
            if (cmd === "docker") {
              dockerCalls.push(args);
              const cloneDir = args[args.indexOf("-v") + 1].replace(/:\/w$/, "");
              fs.writeFileSync(path.join(cloneDir, "pkg-1.0.0.tgz"), tarball);
              return "";
            }
            throw new Error(`unexpected command: ${cmd}`);
          },
        },
      });
      assert.equal(r.result, "pass");
      assert.equal(dockerCalls.length, 1, "single-phase command must invoke docker once");
      assert.equal(dockerCalls[0].includes("--network=none"), true);
      assert.equal(dockerCalls[0][dockerCalls[0].length - 1], "make build");
    } finally {
      process.chdir(origCwd);
    }
  });
});

describe("Wave AW 329ffa9b — broadcast workflows never fabricate empty SBOMs on failure", () => {
  const SBOM_FILES = [
    ".github/workflows/repomesh-broadcast.yml",
    "templates/repomesh-broadcast.yml",
    "packages/repomesh-cli/templates/repomesh-broadcast.yml",
    "packages/repomesh-cli/src/init.mjs",
    "tools/init-node.mjs",
  ];

  it("no broadcast workflow or init template contains the synthetic empty CycloneDX fallback", () => {
    for (const rel of SBOM_FILES) {
      const content = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
      assert.doesNotMatch(
        content,
        /"components"\s*:\s*\[\s*\]/,
        `${rel} must not fabricate a synthetic empty CycloneDX SBOM`,
      );
      assert.doesNotMatch(
        content,
        /echo\s+['"][^'"]*CycloneDX/,
        `${rel} must not echo a synthetic CycloneDX SBOM on failure`,
      );
    }

    const rootTpl = fs.readFileSync(path.join(REPO_ROOT, "templates", "repomesh-broadcast.yml"), "utf8");
    const pkgTpl = fs.readFileSync(
      path.join(REPO_ROOT, "packages", "repomesh-cli", "templates", "repomesh-broadcast.yml"),
      "utf8",
    );
    assert.equal(pkgTpl, rootTpl, "packages/repomesh-cli/templates/repomesh-broadcast.yml must stay byte-identical");

    const selfWf = fs.readFileSync(path.join(REPO_ROOT, ".github", "workflows", "repomesh-broadcast.yml"), "utf8");
    assert.match(
      selfWf,
      /npm sbom -w @mcptoolshop\/repomesh --sbom-format cyclonedx/,
      "RepoMesh's own broadcast workflow must target the @mcptoolshop/repomesh workspace package for SBOM",
    );
  });

  it(".github/workflows/repomesh-broadcast.yml Generate SBOM omits sbom.json on failure and hashes real SBOM on success", () => {
    const rawRun = extractStepRun(".github/workflows/repomesh-broadcast.yml", "Generate SBOM");

    // Case 1: npm sbom fails after emitting partial garbage -> sbom.json and sbom-hash.txt MUST NOT exist.
    const tmpFail = makeTmp("rm-waw-sbom-fail-");
    const scriptFail = path.join(tmpFail, "run-fail.sh");
    const rewrittenFail = rawRun.replaceAll("/tmp/repomesh", toPosix(tmpFail));
    fs.writeFileSync(
      scriptFail,
      [
        "set -euo pipefail",
        "npm() {",
        '  echo "partial-corrupt-output"',
        "  return 1",
        "}",
        rewrittenFail,
      ].join("\n"),
      "utf8",
    );
    const resFail = spawnSync(BASH_BIN, [toPosix(scriptFail)], { cwd: tmpFail, encoding: "utf8" });
    assert.equal(resFail.status, 0, resFail.stderr);
    assert.equal(fs.existsSync(path.join(tmpFail, "sbom.json")), false, "sbom.json must not exist when npm sbom fails");
    assert.equal(fs.existsSync(path.join(tmpFail, "sbom-hash.txt")), false, "sbom-hash.txt must not exist when npm sbom fails");
    assert.match(resFail.stderr, /::warning::.*omitting SBOM/i);

    // Case 2: npm sbom succeeds -> writes sbom.json and exact sha256 to sbom-hash.txt.
    const tmpOk = makeTmp("rm-waw-sbom-ok-");
    const sampleSbom = '{"bomFormat":"CycloneDX","specVersion":"1.5","components":[{"name":"commander","version":"12.0.0"}]}';
    const scriptOk = path.join(tmpOk, "run-ok.sh");
    const rewrittenOk = rawRun.replaceAll("/tmp/repomesh", toPosix(tmpOk));
    fs.writeFileSync(
      scriptOk,
      [
        "set -euo pipefail",
        "npm() {",
        '  if [ "$*" = "sbom -w @mcptoolshop/repomesh --sbom-format cyclonedx" ]; then',
        `    printf '%s\\n' '${sampleSbom}'`,
        "    return 0",
        "  fi",
        "  return 2",
        "}",
        rewrittenOk,
      ].join("\n"),
      "utf8",
    );
    const resOk = spawnSync(BASH_BIN, [toPosix(scriptOk)], { cwd: tmpOk, encoding: "utf8" });
    assert.equal(resOk.status, 0, resOk.stderr);
    const writtenSbom = fs.readFileSync(path.join(tmpOk, "sbom.json"));
    const expectedSha = crypto.createHash("sha256").update(writtenSbom).digest("hex");
    const actualSha = fs.readFileSync(path.join(tmpOk, "sbom-hash.txt"), "utf8").trim();
    assert.equal(actualSha, expectedSha);
  });

  it("templates/repomesh-broadcast.yml Generate SBOM tries --workspaces fallback before omitting SBOM on failure", () => {
    const rawRun = extractStepRun("templates/repomesh-broadcast.yml", "Generate SBOM");

    // Case 1: root npm sbom fails, --workspaces succeeds -> writes real workspace SBOM.
    const tmpWs = makeTmp("rm-waw-tpl-ws-");
    const wsSbom = '{"bomFormat":"CycloneDX","specVersion":"1.5","components":[{"name":"ajv","version":"8.17.1"}]}';
    const scriptWs = path.join(tmpWs, "run-ws.sh");
    fs.writeFileSync(
      scriptWs,
      [
        "set -euo pipefail",
        "npm() {",
        '  if [ "$*" = "sbom --workspaces --sbom-format cyclonedx" ]; then',
        `    printf '%s\\n' '${wsSbom}'`,
        "    return 0",
        "  fi",
        "  return 1",
        "}",
        rawRun.replaceAll("/tmp/repomesh", toPosix(tmpWs)),
      ].join("\n"),
      "utf8",
    );
    const resWs = spawnSync(BASH_BIN, [toPosix(scriptWs)], { cwd: tmpWs, encoding: "utf8" });
    assert.equal(resWs.status, 0, resWs.stderr);
    assert.equal(fs.existsSync(path.join(tmpWs, "sbom.json")), true);
    const expectedSha = crypto.createHash("sha256").update(fs.readFileSync(path.join(tmpWs, "sbom.json"))).digest("hex");
    assert.equal(fs.readFileSync(path.join(tmpWs, "sbom-hash.txt"), "utf8").trim(), expectedSha);

    // Case 2: both root and --workspaces fail (e.g. pnpm monorepo) -> omits sbom.json cleanly.
    const tmpPnpm = makeTmp("rm-waw-tpl-pnpm-");
    const scriptPnpm = path.join(tmpPnpm, "run-pnpm.sh");
    fs.writeFileSync(
      scriptPnpm,
      [
        "set -euo pipefail",
        "npm() {",
        "  return 1",
        "}",
        rawRun.replaceAll("/tmp/repomesh", toPosix(tmpPnpm)),
      ].join("\n"),
      "utf8",
    );
    const resPnpm = spawnSync(BASH_BIN, [toPosix(scriptPnpm)], { cwd: tmpPnpm, encoding: "utf8" });
    assert.equal(resPnpm.status, 0, resPnpm.stderr);
    assert.equal(fs.existsSync(path.join(tmpPnpm, "sbom.json")), false, "must not fabricate sbom.json when both npm sbom forms fail");
    assert.equal(fs.existsSync(path.join(tmpPnpm, "sbom-hash.txt")), false);
    assert.match(resPnpm.stderr, /::warning::.*omitting SBOM/i);
  });
});
