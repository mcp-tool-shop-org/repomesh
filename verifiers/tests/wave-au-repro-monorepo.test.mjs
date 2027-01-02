// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Wave AU (b75a15cc) — Reproducibility verifier workspace/pnpm monorepo support,
// per-repo repro overrides (repomesh.overrides.json), and recursive tarball scanning.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  normalizeRelativeSubdir,
  isBuildCommandAllowed,
  detectBuildPlan,
  buildDockerRunArgs,
  findPackedArtifacts,
  runOne,
} from "../repro/scripts/verify-repro.mjs";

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

function stageWorkspace({
  repo = "test-org/mono-app",
  version = "1.2.3",
  commit = COMMIT_40,
  artifacts,
  overrides = null,
  config = {
    dockerImage: PINNED_IMG,
    buildCommand: "npm ci && npm run build && npm pack",
    hashAlgorithm: "sha256",
    allowNonDeterministicExtensions: [".zip"],
  },
} = {}) {
  const dir = makeTmp("rm-wau-repro-");
  fs.mkdirSync(path.join(dir, "ledger", "events"), { recursive: true });
  fs.mkdirSync(path.join(dir, "verifiers", "repro"), { recursive: true });
  fs.writeFileSync(path.join(dir, "verifiers", "repro", "config.json"), JSON.stringify(config, null, 2), "utf8");

  if (overrides !== null) {
    const [org, repoName] = repo.split("/");
    const nodeDir = path.join(dir, "ledger", "nodes", org, repoName);
    fs.mkdirSync(nodeDir, { recursive: true });
    fs.writeFileSync(
      path.join(nodeDir, "repomesh.overrides.json"),
      typeof overrides === "string" ? overrides : JSON.stringify(overrides, null, 2),
      "utf8"
    );
  }

  const rel = {
    type: "ReleasePublished",
    repo,
    version,
    commit,
    timestamp: "2026-07-01T00:00:00.000Z",
    artifacts,
    attestations: [],
    signature: { alg: "ed25519", keyId: "k1", value: "AA==", canonicalHash: "c".repeat(64) },
  };
  fs.writeFileSync(path.join(dir, "ledger", "events", "events.jsonl"), JSON.stringify(rel) + "\n", "utf8");
  return { dir, repo, version };
}

describe("Wave AU b75a15cc — normalizeRelativeSubdir & workspace/pnpm command allowlist", () => {
  it("normalizes safe relative subdirectories and rejects traversal, absolute, and invalid paths", () => {
    assert.equal(normalizeRelativeSubdir("packages/repomesh-cli"), "packages/repomesh-cli");
    assert.equal(normalizeRelativeSubdir("./packages/cli///"), "packages/cli");
    assert.equal(normalizeRelativeSubdir("sub/dir_1.0"), "sub/dir_1.0");

    for (const bad of [
      "",
      "   ",
      null,
      undefined,
      ".",
      "..",
      "/",
      "/etc/passwd",
      "C:/windows",
      "packages\\cli",
      "../escape",
      "packages/../etc",
      "a//b",
      "pkg;rm",
      "a\0b",
    ]) {
      assert.equal(normalizeRelativeSubdir(bad), null, `expected null for ${JSON.stringify(bad)}`);
    }
  });

  it("allows npm, pnpm, and yarn workspace flags in isBuildCommandAllowed", () => {
    const allowed = [
      "npm ci && npm run build -w packages/repomesh-cli && npm pack -w packages/repomesh-cli",
      "npm ci && npm run build --workspace=@mcptoolshop/repomesh && npm pack --workspace @mcptoolshop/repomesh",
      "npm ci && npm run build --workspaces --if-present && npm pack --workspaces",
      "npm install && npm pack -ws",
      "pnpm install --frozen-lockfile && pnpm -r --if-present build && pnpm -r pack",
      "pnpm install --frozen-lockfile && pnpm --filter @mcptoolshop/attestia run build && pnpm --filter=@mcptoolshop/attestia pack",
      "pnpm install && pnpm -F ./packages/cli build && pnpm -C packages/cli pack",
      "pnpm install && pnpm --dir=packages/cli build && pnpm --dir packages/cli pack",
      "yarn install --frozen-lockfile && yarn workspace @org/pkg build && yarn workspace @org/pkg pack",
      "yarn install --frozen-lockfile && yarn workspace pkg run build && yarn pack",
      "yarn install && yarn workspaces run build && yarn pack",
    ];
    for (const cmd of allowed) {
      assert.equal(isBuildCommandAllowed(cmd), true, `expected allowlisted: ${cmd}`);
    }
  });

  it("rejects traversal targets, unknown flags, quotes, globs, and non-install --frozen-lockfile", () => {
    const disallowed = [
      "npm pack -w ../evil",
      "npm pack --workspace=../../etc",
      "npm pack -w",
      "npm ci --registry=https://evil.test",
      "pnpm --filter ../evil build",
      "pnpm --dir /etc pack",
      "pnpm --filter",
      "pnpm build --frozen-lockfile",
      "pnpm --evil-flag build",
      "yarn build --frozen-lockfile",
      "yarn workspace ../evil build",
      "yarn workspace pkg evil",
      "yarn workspaces evil",
      "npm pack -w 'packages/cli'",
      "npm pack -w packages/*",
      "npm pack -w packages/cli &&& npm pack",
    ];
    for (const cmd of disallowed) {
      assert.equal(isBuildCommandAllowed(cmd), false, `expected rejected: ${cmd}`);
    }
  });
});

describe("Wave AU b75a15cc — detectBuildPlan & buildDockerRunArgs", () => {
  it("auto-detects pnpm workspaces, single pnpm, npm workspaces, yarn workspaces, and honors overrides", () => {
    // 1. pnpm workspace with lockfile
    const pnpmWs = makeTmp("rm-wau-pnpmws-");
    fs.writeFileSync(path.join(pnpmWs, "pnpm-workspace.yaml"), "packages:\n  - 'packages/*'\n");
    fs.writeFileSync(path.join(pnpmWs, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    const planPnpmWs = detectBuildPlan(pnpmWs);
    assert.equal(planPnpmWs.source, "auto-pnpm-workspace");
    assert.equal(planPnpmWs.buildCommand, "pnpm install --frozen-lockfile && pnpm -r --if-present build && pnpm -r pack");
    assert.equal(isBuildCommandAllowed(planPnpmWs.buildCommand), true);

    // 2. pnpm workspace without lockfile
    const pnpmWsNoLock = makeTmp("rm-wau-pnpmws2-");
    fs.writeFileSync(path.join(pnpmWsNoLock, "pnpm-workspace.yaml"), "packages:\n  - 'packages/*'\n");
    const planPnpmNoLock = detectBuildPlan(pnpmWsNoLock);
    assert.equal(planPnpmNoLock.source, "auto-pnpm-workspace");
    assert.equal(planPnpmNoLock.buildCommand, "pnpm install && pnpm -r --if-present build && pnpm -r pack");

    // 3. single-package pnpm (with and without build script)
    const pnpmSingle = makeTmp("rm-wau-pnpm1-");
    fs.writeFileSync(path.join(pnpmSingle, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    fs.writeFileSync(path.join(pnpmSingle, "package.json"), JSON.stringify({ name: "a", scripts: { build: "tsc" } }));
    assert.equal(detectBuildPlan(pnpmSingle).buildCommand, "pnpm install --frozen-lockfile && pnpm run build && pnpm pack");
    fs.writeFileSync(path.join(pnpmSingle, "package.json"), JSON.stringify({ name: "a", scripts: {} }));
    assert.equal(detectBuildPlan(pnpmSingle).buildCommand, "pnpm install --frozen-lockfile && pnpm pack");

    // 4. npm workspaces (with and without lockfile)
    const npmWs = makeTmp("rm-wau-npmws-");
    fs.writeFileSync(path.join(npmWs, "package.json"), JSON.stringify({ private: true, workspaces: ["packages/*"] }));
    fs.writeFileSync(path.join(npmWs, "package-lock.json"), "{}");
    const planNpmWs = detectBuildPlan(npmWs);
    assert.equal(planNpmWs.source, "auto-npm-workspace");
    assert.equal(planNpmWs.buildCommand, "npm ci && npm run build --workspaces --if-present && npm pack --workspaces");
    assert.equal(isBuildCommandAllowed(planNpmWs.buildCommand), true);
    fs.unlinkSync(path.join(npmWs, "package-lock.json"));
    assert.equal(detectBuildPlan(npmWs).buildCommand, "npm install && npm run build --workspaces --if-present && npm pack --workspaces");

    // 5. yarn workspaces & single yarn
    const yarnDir = makeTmp("rm-wau-yarn-");
    fs.writeFileSync(path.join(yarnDir, "yarn.lock"), "");
    fs.writeFileSync(path.join(yarnDir, "package.json"), JSON.stringify({ workspaces: { packages: ["packages/*"] } }));
    assert.equal(detectBuildPlan(yarnDir).source, "auto-yarn-workspace");
    fs.writeFileSync(path.join(yarnDir, "package.json"), JSON.stringify({ name: "single" }));
    assert.equal(detectBuildPlan(yarnDir).source, "auto-yarn");

    // 6. Per-repo override takes precedence over auto-detect
    const planOverride = detectBuildPlan(pnpmWs, {
      reproOverride: {
        buildCommand: "npm ci && npm pack -w packages/cli",
        workdir: "packages/cli",
        artifactDirs: ["packages/cli"],
      },
    });
    assert.equal(planOverride.source, "override");
    assert.equal(planOverride.buildCommand, "npm ci && npm pack -w packages/cli");
    assert.equal(planOverride.workdir, "packages/cli");
    assert.deepEqual(planOverride.artifactDirs, ["packages/cli"]);

    // 7. Custom config command takes precedence over auto-detect
    const planCustomCfg = detectBuildPlan(pnpmWs, { configBuildCommand: "make build" });
    assert.equal(planCustomCfg.source, "config");
    assert.equal(planCustomCfg.buildCommand, "make build");
  });

  it("buildDockerRunArgs sets -w to /w/<workdir> when workdir is provided", () => {
    const argsDefault = buildDockerRunArgs({
      cloneDir: "/tmp/clone",
      dockerImage: PINNED_IMG,
      buildCommand: "npm pack",
    });
    assert.equal(argsDefault[argsDefault.indexOf("-w") + 1], "/w");

    const argsSub = buildDockerRunArgs({
      cloneDir: "/tmp/clone",
      dockerImage: PINNED_IMG,
      buildCommand: "npm pack",
      workdir: "./packages/repomesh-cli/",
    });
    assert.equal(argsSub[argsSub.indexOf("-w") + 1], "/w/packages/repomesh-cli");
  });
});

describe("Wave AU b75a15cc — findPackedArtifacts recursive & artifactDirs scanning", () => {
  it("discovers tarballs in workspace subdirectories while skipping node_modules and .git", () => {
    const root = makeTmp("rm-wau-scan-");
    fs.mkdirSync(path.join(root, "packages", "cli"), { recursive: true });
    fs.mkdirSync(path.join(root, "packages", "core"), { recursive: true });
    fs.mkdirSync(path.join(root, "node_modules", "dep"), { recursive: true });
    fs.mkdirSync(path.join(root, ".git", "objects"), { recursive: true });

    fs.writeFileSync(path.join(root, "packages", "cli", "cli-1.0.0.tgz"), "cli-bytes");
    fs.writeFileSync(path.join(root, "packages", "core", "core-1.0.0.tar.gz"), "core-bytes");
    fs.writeFileSync(path.join(root, "node_modules", "dep", "ignored.tgz"), "ignored");
    fs.writeFileSync(path.join(root, ".git", "objects", "ignored.tgz"), "ignored");

    const found = findPackedArtifacts(root);
    const names = found.map((f) => f.name).sort();
    assert.deepEqual(names, ["cli-1.0.0.tgz", "core-1.0.0.tar.gz"]);
    assert.ok(found.some((f) => f.relPath === "packages/cli/cli-1.0.0.tgz"));

    // Restricting via artifactDirs scans only root + listed dirs
    const restricted = findPackedArtifacts(root, { artifactDirs: ["packages/cli"] });
    assert.deepEqual(restricted.map((f) => f.name), ["cli-1.0.0.tgz"]);
  });

  it("rejects symlinked tarballs inside nested subdirectories", (t) => {
    const root = makeTmp("rm-wau-sym-");
    const secretFile = path.join(root, "secret.txt");
    fs.writeFileSync(secretFile, "secret");
    const sub = path.join(root, "packages", "cli");
    fs.mkdirSync(sub, { recursive: true });

    try {
      fs.symlinkSync(secretFile, path.join(sub, "evil.tgz"), "file");
    } catch (e) {
      if (e.code === "EPERM" || e.code === "EACCES") {
        t.skip("File symlinks require elevated privilege or Developer Mode on this Windows host");
        return;
      }
      throw e;
    }

    assert.throws(() => findPackedArtifacts(root), /symlinked artifact/i);
  });
});

describe("Wave AU b75a15cc — runOne offline DI end-to-end for monorepos and per-repo overrides", () => {
  it("passes on an npm workspace monorepo that packs its tarball in packages/repomesh-cli/", async () => {
    const tarball = Buffer.from("workspace-cli-tarball");
    const sha256 = crypto.createHash("sha256").update(tarball).digest("hex");
    const fx = stageWorkspace({
      repo: "mcp-tool-shop-org/repomesh",
      version: "1.2.3",
      artifacts: [{ name: "mcptoolshop-repomesh-1.2.3.tgz", sha256, uri: "https://example.com/pkg.tgz" }],
    });

    const capturedDockerCmds = [];
    const origCwd = process.cwd();
    process.chdir(fx.dir);
    try {
      const r = await runOne({
        repo: fx.repo,
        version: fx.version,
        sign: false,
        deps: {
          isDockerAvailable: () => true,
          execFileSync: (cmd, args) => {
            if (cmd === "git" && args[0] === "clone") {
              const cloneDir = args[args.length - 1];
              fs.mkdirSync(path.join(cloneDir, "packages", "repomesh-cli"), { recursive: true });
              fs.writeFileSync(
                path.join(cloneDir, "package.json"),
                JSON.stringify({ private: true, workspaces: ["packages/*"] })
              );
              fs.writeFileSync(path.join(cloneDir, "package-lock.json"), "{}");
              return "";
            }
            if (cmd === "git" && args.includes("rev-parse")) return `${COMMIT_40}\n`;
            if (cmd === "docker") {
              capturedDockerCmds.push(args[args.length - 1]);
              if (args.includes("--network=none")) {
                const cloneDir = args[args.indexOf("-v") + 1].replace(/:\/w$/, "");
                fs.writeFileSync(path.join(cloneDir, "packages", "repomesh-cli", "mcptoolshop-repomesh-1.2.3.tgz"), tarball);
              }
              return "";
            }
            throw new Error(`unexpected cmd: ${cmd}`);
          },
        },
      });
      assert.equal(r.result, "pass");
      assert.equal(r.details.buildSource, "auto-npm-workspace");
      assert.deepEqual(capturedDockerCmds, [
        "npm ci --ignore-scripts",
        "npm run build --workspaces --if-present && npm pack --workspaces",
      ]);
      assert.equal(r.details.matched, 1);
    } finally {
      process.chdir(origCwd);
    }
  });

  it("passes on a pnpm monorepo with multiple packed tarballs across subdirectories", async () => {
    const tarA = Buffer.from("pkg-a-bytes");
    const tarB = Buffer.from("pkg-b-bytes");
    const shaA = crypto.createHash("sha256").update(tarA).digest("hex");
    const shaB = crypto.createHash("sha256").update(tarB).digest("hex");
    const fx = stageWorkspace({
      repo: "mcp-tool-shop-org/attestia",
      version: "2.0.0",
      artifacts: [
        { name: "attestia-core-2.0.0.tgz", sha256: shaA, uri: "https://example.com/a.tgz" },
        { name: "attestia-cli-2.0.0.tgz", sha256: shaB, uri: "https://example.com/b.tgz" },
      ],
    });

    const origCwd = process.cwd();
    process.chdir(fx.dir);
    try {
      const r = await runOne({
        repo: fx.repo,
        version: fx.version,
        sign: false,
        deps: {
          isDockerAvailable: () => true,
          execFileSync: (cmd, args) => {
            if (cmd === "git" && args[0] === "clone") {
              const cloneDir = args[args.length - 1];
              fs.mkdirSync(path.join(cloneDir, "packages", "core"), { recursive: true });
              fs.mkdirSync(path.join(cloneDir, "packages", "cli"), { recursive: true });
              fs.writeFileSync(path.join(cloneDir, "pnpm-workspace.yaml"), "packages:\n  - 'packages/*'\n");
              fs.writeFileSync(path.join(cloneDir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
              return "";
            }
            if (cmd === "git" && args.includes("rev-parse")) return `${COMMIT_40}\n`;
            if (cmd === "docker") {
              const cloneDir = args[args.indexOf("-v") + 1].replace(/:\/w$/, "");
              fs.writeFileSync(path.join(cloneDir, "packages", "core", "attestia-core-2.0.0.tgz"), tarA);
              fs.writeFileSync(path.join(cloneDir, "packages", "cli", "attestia-cli-2.0.0.tgz"), tarB);
              return "";
            }
            throw new Error(`unexpected cmd: ${cmd}`);
          },
        },
      });
      assert.equal(r.result, "pass");
      assert.equal(r.details.buildSource, "auto-pnpm-workspace");
      assert.equal(r.details.matched, 2);
      assert.equal(r.details.rebuiltArtifacts, 2);
    } finally {
      process.chdir(origCwd);
    }
  });

  it("honors schema-validated per-repo repro overrides (buildCommand, workdir, artifactDirs) from repomesh.overrides.json", async () => {
    const tarball = Buffer.from("custom-override-tarball");
    const sha256 = crypto.createHash("sha256").update(tarball).digest("hex");
    const fx = stageWorkspace({
      repo: "mcp-tool-shop-org/cognate",
      version: "1.0.0",
      artifacts: [{ name: "cognate-1.0.0.tgz", sha256, uri: "https://example.com/cognate.tgz" }],
      overrides: {
        repro: {
          buildCommand: "pnpm install --frozen-lockfile && pnpm --filter @mcptoolshop/cognate build && pnpm --filter @mcptoolshop/cognate pack",
          workdir: "packages/cognate",
          artifactDirs: ["packages/cognate"],
        },
      },
    });

    let dockerWorkdir = "";
    let dockerCmd = "";
    const origCwd = process.cwd();
    process.chdir(fx.dir);
    try {
      const r = await runOne({
        repo: fx.repo,
        version: fx.version,
        sign: false,
        deps: {
          isDockerAvailable: () => true,
          execFileSync: (cmd, args) => {
            if (cmd === "git" && args[0] === "clone") {
              const cloneDir = args[args.length - 1];
              fs.mkdirSync(path.join(cloneDir, "packages", "cognate"), { recursive: true });
              return "";
            }
            if (cmd === "git" && args.includes("rev-parse")) return `${COMMIT_40}\n`;
            if (cmd === "docker") {
              dockerWorkdir = args[args.indexOf("-w") + 1];
              dockerCmd = args[args.length - 1];
              const cloneDir = args[args.indexOf("-v") + 1].replace(/:\/w$/, "");
              fs.writeFileSync(path.join(cloneDir, "packages", "cognate", "cognate-1.0.0.tgz"), tarball);
              return "";
            }
            throw new Error(`unexpected cmd: ${cmd}`);
          },
        },
      });
      assert.equal(r.result, "pass");
      assert.equal(r.details.buildSource, "override");
      assert.equal(r.details.workdir, "packages/cognate");
      assert.equal(dockerWorkdir, "/w/packages/cognate");
      assert.match(dockerCmd, /pnpm --filter @mcptoolshop\/cognate pack/);
    } finally {
      process.chdir(origCwd);
    }
  });

  it("returns unscored on invalid repomesh.overrides.json, unsafe workdir/artifactDirs, or disallowed override buildCommand", async () => {
    const artifacts = [{ name: "pkg-1.0.0.tgz", sha256: "b".repeat(64), uri: "https://example.com/pkg.tgz" }];

    // 1. Malformed overrides JSON
    const fxBadJson = stageWorkspace({ artifacts, overrides: "{not-json" });
    const origCwd = process.cwd();
    process.chdir(fxBadJson.dir);
    try {
      const r = await runOne({
        repo: fxBadJson.repo, version: fxBadJson.version, sign: false,
        deps: { isDockerAvailable: () => true },
      });
      assert.equal(r.result, "unscored");
      assert.equal(r.reason, "invalid-overrides");
    } finally {
      process.chdir(origCwd);
    }

    // 2. Traversal repro.workdir
    const fxBadWorkdir = stageWorkspace({
      artifacts,
      overrides: { repro: { workdir: "../../etc" } },
    });
    process.chdir(fxBadWorkdir.dir);
    try {
      const r = await runOne({
        repo: fxBadWorkdir.repo, version: fxBadWorkdir.version, sign: false,
        deps: { isDockerAvailable: () => true },
      });
      assert.equal(r.result, "unscored");
      assert.equal(r.reason, "invalid-repro-workdir");
    } finally {
      process.chdir(origCwd);
    }

    // 3. Traversal repro.artifactDirs
    const fxBadArtDirs = stageWorkspace({
      artifacts,
      overrides: { repro: { artifactDirs: ["packages/ok", "../escape"] } },
    });
    process.chdir(fxBadArtDirs.dir);
    try {
      const r = await runOne({
        repo: fxBadArtDirs.repo, version: fxBadArtDirs.version, sign: false,
        deps: { isDockerAvailable: () => true },
      });
      assert.equal(r.result, "unscored");
      assert.equal(r.reason, "invalid-repro-artifact-dirs");
    } finally {
      process.chdir(origCwd);
    }

    // 4. Disallowed repro.buildCommand
    const fxBadCmd = stageWorkspace({
      artifacts,
      overrides: { repro: { buildCommand: "npm run evil-script" } },
    });
    process.chdir(fxBadCmd.dir);
    try {
      const r = await runOne({
        repo: fxBadCmd.repo, version: fxBadCmd.version, sign: false,
        deps: { isDockerAvailable: () => true },
      });
      assert.equal(r.result, "unscored");
      assert.equal(r.reason, "build command not in allowlist");
    } finally {
      process.chdir(origCwd);
    }
  });
});
