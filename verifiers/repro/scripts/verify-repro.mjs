#!/usr/bin/env node
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh Reproducibility Verifier — Rebuilds release artifacts in a hardened container and
// compares hashes against committed release artifacts (R13 / SEC-004 / STGB-VER-006).
//
// Usage:
//   node verify-repro.mjs --repo org/repo --version 1.2.3
//   node verify-repro.mjs --scan-new
//   node verify-repro.mjs --scan-new --sign --output /tmp/repro.jsonl

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { execSync, execFileSync } from "node:child_process";
import {
  readEvents,
  findReleaseEvent,
  hasAttestationEvent,
  buildAttestationEvent,
  parseArgs,
  signEvent,
  writeJsonlLine,
  loadSigningKeyFromEnvOrFile
} from "../../lib/common.mjs";
import { isValidRepoId, resolveContainedPath } from "../../lib/path-safety.mjs";
import { loadValidatedOverrides } from "../../lib/load-overrides.mjs";

const SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?$/;
const COMMIT_HEX_RE = /^[0-9a-fA-F]{7,40}$/;
const FULL_COMMIT_HEX_RE = /^[0-9a-f]{40}$/;
const PINNED_DOCKER_IMAGE_RE = /^[^\s@]+@sha256:[0-9a-f]{64}$/;
const SAFE_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const DEFAULT_NPM_BUILD_COMMAND = "npm ci && npm run build && npm pack";
const SKIP_SCAN_DIRS = new Set([
  "node_modules",
  ".git",
  ".pnpm-store",
  ".yarn",
  ".cache",
  "coverage",
]);

function loadConfig() {
  const p = path.join(process.cwd(), "verifiers/repro/config.json");
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

// Validate a relative subdirectory path inside the cloned repository (for repro.workdir and
// repro.artifactDirs). Rejects absolute paths, NUL bytes, backslashes, and dot traversal.
export function normalizeRelativeSubdir(raw) {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  if (s.length === 0 || s.length > 256) return null;
  if (s.includes("\0") || s.includes("\\")) return null;
  if (s.startsWith("/") || /^[A-Za-z]:/.test(s)) return null;
  while (s.startsWith("./")) s = s.slice(2);
  while (s.endsWith("/")) s = s.slice(0, -1);
  if (s.length === 0) return null;
  const parts = s.split("/");
  for (const part of parts) {
    if (part.length === 0 || part === "." || part === "..") return null;
    if (!SAFE_SEGMENT_RE.test(part)) return null;
  }
  return parts.join("/");
}

// Validate a workspace package name (e.g. "@mcptoolshop/repomesh") or relative workspace path
// (e.g. "packages/repomesh-cli" or "./packages/repomesh-cli") for SEC-004 command allowlisting.
function isSafeWorkspaceTarget(tok) {
  if (typeof tok !== "string" || tok.length === 0 || tok.length > 128) return false;
  if (tok.includes("\0") || tok.includes("\\")) return false;
  const s = tok.startsWith("./") ? tok.slice(2) : tok;
  if (s.length === 0 || s.startsWith("-") || s.startsWith("/") || s.endsWith("/")) return false;
  const parts = s.split("/");
  for (let i = 0; i < parts.length; i++) {
    let seg = parts[i];
    if (i === 0 && seg.startsWith("@")) {
      seg = seg.slice(1);
    }
    if (seg.length === 0 || seg === "." || seg === "..") return false;
    if (!SAFE_SEGMENT_RE.test(seg)) return false;
  }
  return true;
}

function isAllowedNpmStep(tokens) {
  const pos = [];
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === "-ws" || tok === "--workspaces" || tok === "--if-present") continue;
    if (tok === "-w" || tok === "--workspace") {
      if (i + 1 >= tokens.length || !isSafeWorkspaceTarget(tokens[i + 1])) return false;
      i++;
      continue;
    }
    if (tok.startsWith("--workspace=")) {
      if (!isSafeWorkspaceTarget(tok.slice("--workspace=".length))) return false;
      continue;
    }
    if (tok.startsWith("-")) return false;
    pos.push(tok);
  }
  const cmd = pos.join(" ");
  return cmd === "ci" || cmd === "install" || cmd === "run build" || cmd === "pack";
}

function isAllowedPnpmStep(tokens) {
  const pos = [];
  let hasFrozenLockfile = false;
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === "-r" || tok === "--recursive" || tok === "--if-present") continue;
    if (tok === "--frozen-lockfile") {
      hasFrozenLockfile = true;
      continue;
    }
    if (tok === "-F" || tok === "--filter" || tok === "-C" || tok === "--dir") {
      if (i + 1 >= tokens.length || !isSafeWorkspaceTarget(tokens[i + 1])) return false;
      i++;
      continue;
    }
    if (tok.startsWith("--filter=")) {
      if (!isSafeWorkspaceTarget(tok.slice("--filter=".length))) return false;
      continue;
    }
    if (tok.startsWith("--dir=")) {
      if (!isSafeWorkspaceTarget(tok.slice("--dir=".length))) return false;
      continue;
    }
    if (tok.startsWith("-")) return false;
    pos.push(tok);
  }
  const cmd = pos.join(" ");
  if (hasFrozenLockfile && cmd !== "install") return false;
  return cmd === "install" || cmd === "build" || cmd === "run build" || cmd === "pack";
}

function isAllowedYarnStep(tokens) {
  const pos = [];
  let hasFrozenLockfile = false;
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === "--frozen-lockfile") {
      hasFrozenLockfile = true;
      continue;
    }
    if (tok.startsWith("-")) return false;
    pos.push(tok);
  }
  if (pos.length === 0) return false;
  if (hasFrozenLockfile) return pos.length === 1 && pos[0] === "install";
  if (pos[0] === "workspace") {
    if (pos.length < 3 || !isSafeWorkspaceTarget(pos[1])) return false;
    const sub = pos.slice(2).join(" ");
    return sub === "build" || sub === "run build" || sub === "pack";
  }
  if (pos[0] === "workspaces") {
    return pos.slice(1).join(" ") === "run build";
  }
  const cmd = pos.join(" ");
  return cmd === "install" || cmd === "build" || cmd === "run build" || cmd === "pack";
}

function isAllowedBuildStep(step) {
  const tokens = step.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  const bin = tokens[0];
  if (bin === "make") {
    const cmd = tokens.join(" ");
    return cmd === "make" || cmd === "make build" || cmd === "make all";
  }
  if (bin === "npm") return isAllowedNpmStep(tokens);
  if (bin === "pnpm") return isAllowedPnpmStep(tokens);
  if (bin === "yarn") return isAllowedYarnStep(tokens);
  return false;
}

// SEC-004: token-parse the buildCommand against an allowed verb + workspace-flag set.
export function isBuildCommandAllowed(buildCommand) {
  if (typeof buildCommand !== "string" || buildCommand.trim() === "") return false;
  // Reject any shell metacharacter, quote, glob, or expansion beyond the "&&" step separator.
  if (/[;|`$<>(){}[\]*?~!\n\r&'"\\]/.test(buildCommand.replace(/&&/g, ""))) return false;
  const steps = buildCommand.split("&&").map(s => s.trim()).filter(Boolean);
  if (steps.length === 0) return false;
  return steps.every(isAllowedBuildStep);
}

// Detect workspace/pnpm/yarn monorepo layout in a cloned repo when no per-repo override or
// custom config buildCommand is set. Keeps single-package npm repos on the default root contract.
export function detectBuildPlan(cloneDir, { configBuildCommand = DEFAULT_NPM_BUILD_COMMAND, reproOverride = null } = {}) {
  const workdir = reproOverride?.workdir ? normalizeRelativeSubdir(reproOverride.workdir) : null;
  const artifactDirs = Array.isArray(reproOverride?.artifactDirs)
    ? reproOverride.artifactDirs.map(normalizeRelativeSubdir).filter(Boolean)
    : [];

  if (reproOverride?.buildCommand) {
    return {
      buildCommand: reproOverride.buildCommand,
      workdir,
      artifactDirs,
      source: "override",
    };
  }

  const normalizedCfg = typeof configBuildCommand === "string"
    ? configBuildCommand.trim().replace(/\s+/g, " ")
    : "";
  if (normalizedCfg !== DEFAULT_NPM_BUILD_COMMAND) {
    return {
      buildCommand: configBuildCommand,
      workdir,
      artifactDirs,
      source: "config",
    };
  }

  const inspectDir = workdir ? resolveContainedPath(cloneDir, ...workdir.split("/")) : cloneDir;
  const hasPnpmWorkspace = fs.existsSync(path.join(inspectDir, "pnpm-workspace.yaml"));
  const hasPnpmLock = fs.existsSync(path.join(inspectDir, "pnpm-lock.yaml"));
  const hasYarnLock = fs.existsSync(path.join(inspectDir, "yarn.lock"));
  const hasNpmLock = fs.existsSync(path.join(inspectDir, "package-lock.json"));

  let pkg = null;
  const pkgPath = path.join(inspectDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    } catch { /* fall back to default contract */ }
  }

  const hasWorkspaces = Boolean(
    pkg && (Array.isArray(pkg.workspaces) || Array.isArray(pkg.workspaces?.packages))
  );

  if (hasPnpmWorkspace) {
    const installStep = hasPnpmLock ? "pnpm install --frozen-lockfile" : "pnpm install";
    return {
      buildCommand: `${installStep} && pnpm -r --if-present build && pnpm -r pack`,
      workdir,
      artifactDirs,
      source: "auto-pnpm-workspace",
    };
  }

  if (hasPnpmLock) {
    const hasBuildScript = Boolean(pkg?.scripts?.build);
    return {
      buildCommand: hasBuildScript
        ? "pnpm install --frozen-lockfile && pnpm run build && pnpm pack"
        : "pnpm install --frozen-lockfile && pnpm pack",
      workdir,
      artifactDirs,
      source: "auto-pnpm",
    };
  }

  if (hasYarnLock && !hasNpmLock) {
    return {
      buildCommand: hasWorkspaces
        ? "yarn install --frozen-lockfile && yarn workspaces run build && yarn pack"
        : "yarn install --frozen-lockfile && yarn build && yarn pack",
      workdir,
      artifactDirs,
      source: hasWorkspaces ? "auto-yarn-workspace" : "auto-yarn",
    };
  }

  if (hasWorkspaces) {
    const installStep = hasNpmLock ? "npm ci" : "npm install";
    return {
      buildCommand: `${installStep} && npm run build --workspaces --if-present && npm pack --workspaces`,
      workdir,
      artifactDirs,
      source: "auto-npm-workspace",
    };
  }

  return {
    buildCommand: configBuildCommand,
    workdir,
    artifactDirs,
    source: "config",
  };
}

// R13/R32: require a digest-pinned container image (`image@sha256:<64hex>`).
export function isPinnedDockerImage(image) {
  return typeof image === "string" && PINNED_DOCKER_IMAGE_RE.test(image.trim());
}

// R13: verify the checked-out Git commit matches the release's attested commit SHA.
// A full 40-char attested commit requires exact equality; a 7..39-char attested prefix
// must match the checked-out 40-char commit prefix. Anything else fails closed.
export function isCommitMatching(attestedCommit, checkedOutCommit) {
  if (typeof attestedCommit !== "string" || !COMMIT_HEX_RE.test(attestedCommit)) return false;
  if (typeof checkedOutCommit !== "string") return false;
  const actual = checkedOutCommit.trim().toLowerCase();
  if (!FULL_COMMIT_HEX_RE.test(actual)) return false;
  const expected = attestedCommit.trim().toLowerCase();
  if (expected.length === 40) return actual === expected;
  return actual.startsWith(expected);
}

function isPackageInstallStep(step) {
  const tokens = step.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return false;
  const bin = tokens[0];
  if (bin !== "npm" && bin !== "pnpm" && bin !== "yarn") return false;
  const pos = [];
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (
      (bin === "npm" && (tok === "-w" || tok === "--workspace")) ||
      (bin === "pnpm" && (tok === "-F" || tok === "--filter" || tok === "-C" || tok === "--dir"))
    ) {
      i++;
      continue;
    }
    if (tok.startsWith("-")) continue;
    pos.push(tok);
  }
  const cmd = pos.join(" ");
  if (bin === "npm") return cmd === "ci" || cmd === "install";
  return cmd === "install";
}

// 355e4234: split a build command into a Phase 1 dependency-fetch step (with --ignore-scripts
// so zero untrusted lifecycle scripts execute while online) and a Phase 2 hermetic build/pack
// step executed under --network=none. Single-phase commands (no leading install step, or only
// install steps) stay single-phase under --network=none.
export function splitFetchAndHermeticSteps(buildCommand) {
  if (typeof buildCommand !== "string") {
    return { fetchCommand: null, hermeticCommand: buildCommand };
  }
  const steps = buildCommand.split("&&").map(s => s.trim()).filter(Boolean);
  if (steps.length === 0) {
    return { fetchCommand: null, hermeticCommand: buildCommand };
  }
  let splitIdx = 0;
  while (splitIdx < steps.length && isPackageInstallStep(steps[splitIdx])) {
    splitIdx++;
  }
  if (splitIdx === 0 || splitIdx === steps.length) {
    return { fetchCommand: null, hermeticCommand: buildCommand };
  }
  const fetchSteps = steps.slice(0, splitIdx).map(step => {
    const tokens = step.split(/\s+/).filter(Boolean);
    return tokens.includes("--ignore-scripts") ? step : `${step} --ignore-scripts`;
  });
  return {
    fetchCommand: fetchSteps.join(" && "),
    hermeticCommand: steps.slice(splitIdx).join(" && "),
  };
}

// R13: hardened Docker invocation — non-root user, network isolation (--network=none by default),
// dropped capabilities, no-new-privileges, read-only rootfs, bounded tmpfs, pids/memory/cpu
// limits, isolated IPC, digest-pinned image.
export function buildDockerRunArgs({ cloneDir, dockerImage, buildCommand, workdir = null, network = "none" }) {
  const normalizedWorkdir = workdir ? normalizeRelativeSubdir(workdir) : null;
  const containerWorkdir = normalizedWorkdir ? `/w/${normalizedWorkdir}` : "/w";
  return [
    "run", "--rm",
    ...(network === "none" ? ["--network=none"] : []),
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    "--pids-limit=256",
    "--memory=2g",
    "--cpus=2",
    "--ipc=none",
    "--read-only",
    "--tmpfs", "/tmp:rw,noexec,nosuid,size=512m",
    "--tmpfs", "/home/node:rw,nosuid,size=512m",
    "-e", "HOME=/home/node",
    "-e", "npm_config_cache=/home/node/.npm",
    "--user", "node",
    "-v", `${cloneDir}:/w`,
    "-w", containerWorkdir,
    dockerImage,
    "sh", "-c", buildCommand,
  ];
}

function isDockerAvailable() {
  try {
    execSync("docker --version", { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

class ReproSecurityFailure extends Error {
  constructor(message, reasonCode, details = {}) {
    super(message);
    this.name = "ReproSecurityFailure";
    this.securityFail = true;
    this.reasonCode = reasonCode;
    this.details = details;
  }
}

// R13: hash a regular file without following symlinks and verifying containment within workDir.
function hashFileSafe(filePath, algorithm, workDir = null) {
  const lst = fs.lstatSync(filePath);
  if (lst.isSymbolicLink() || !lst.isFile()) {
    throw new ReproSecurityFailure(
      `Refusing to hash non-regular or symlinked artifact: ${path.basename(filePath)}`,
      "symlink-artifact-rejected",
      { artifact: path.basename(filePath) }
    );
  }
  if (workDir) {
    const realWork = fs.realpathSync(workDir);
    const realFile = fs.realpathSync(filePath);
    const prefix = realWork.endsWith(path.sep) ? realWork : realWork + path.sep;
    if (!realFile.startsWith(prefix)) {
      throw new ReproSecurityFailure(
        `Refusing to hash artifact escaping build directory: ${path.basename(filePath)}`,
        "symlink-artifact-rejected",
        { artifact: path.basename(filePath) }
      );
    }
  }
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(filePath, flags);
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile()) {
      throw new ReproSecurityFailure(
        `Refusing to hash non-regular file descriptor: ${path.basename(filePath)}`,
        "symlink-artifact-rejected",
        { artifact: path.basename(filePath) }
      );
    }
    const data = fs.readFileSync(fd);
    return crypto.createHash(algorithm).update(data).digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}

export function hashDirectory(dirPath, algorithm, _extensions) {
  const hashes = {};
  if (!fs.existsSync(dirPath)) return hashes;

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isFile()) {
      hashes[entry.name] = hashFileSafe(fullPath, algorithm, dirPath);
    }
  }
  return hashes;
}

// R13: reject container-created symlinks masquerading as packed release artifacts so the host
// verifier can never be tricked into hashing an arbitrary host file. Scans both the top-level
// workspace and nested package subdirectories (up to maxDepth, skipping node_modules/.git) so
// workspace and pnpm monorepo tarballs are discovered safely.
export function findPackedArtifacts(workDir, { maxDepth = 4, artifactDirs = null } = {}) {
  const files = [];
  const seenPaths = new Set();
  const realWork = fs.realpathSync(workDir);
  const prefix = realWork.endsWith(path.sep) ? realWork : realWork + path.sep;

  function scanDir(dirPath, depth, recursive) {
    if (!fs.existsSync(dirPath)) return;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const name = entry.name;
      const fullPath = path.join(dirPath, name);
      const isArchiveName = name.endsWith(".tgz") || name.endsWith(".tar.gz");
      const lst = fs.lstatSync(fullPath);

      if (entry.isSymbolicLink() || lst.isSymbolicLink()) {
        if (isArchiveName) {
          throw new ReproSecurityFailure(
            `Container produced symlinked artifact "${name}"; refusing to follow host symlinks`,
            "symlink-artifact-rejected",
            { artifact: name }
          );
        }
        // Never recurse into symlinked directories.
        continue;
      }

      if (lst.isDirectory()) {
        if (recursive && depth < maxDepth && !SKIP_SCAN_DIRS.has(name)) {
          scanDir(fullPath, depth + 1, true);
        }
        continue;
      }

      if (!isArchiveName || !lst.isFile()) continue;
      const realFile = fs.realpathSync(fullPath);
      if (!realFile.startsWith(prefix)) {
        throw new ReproSecurityFailure(
          `Artifact "${name}" resolves outside build workspace`,
          "symlink-artifact-rejected",
          { artifact: name }
        );
      }
      if (seenPaths.has(realFile)) continue;
      seenPaths.add(realFile);
      const relPath = path.relative(realWork, realFile).split(path.sep).join("/");
      files.push({ name, path: fullPath, relPath });
    }
  }

  if (Array.isArray(artifactDirs) && artifactDirs.length > 0) {
    scanDir(workDir, 0, false);
    for (const relDir of artifactDirs) {
      const normalized = normalizeRelativeSubdir(relDir);
      if (!normalized) continue;
      const targetDir = resolveContainedPath(workDir, ...normalized.split("/"));
      if (!fs.existsSync(targetDir)) continue;
      const lst = fs.lstatSync(targetDir);
      if (lst.isSymbolicLink() || !lst.isDirectory()) continue;
      const realSub = fs.realpathSync(targetDir);
      if (realSub !== realWork && !realSub.startsWith(prefix)) continue;
      scanDir(targetDir, 1, false);
    }
  } else {
    scanDir(workDir, 0, true);
  }

  return files;
}

async function runOne({ repo, version, sign, keyId, signingKeyPath, out, deps = {} }) {
  const execFile = deps.execFileSync || execFileSync;
  const checkDocker = deps.isDockerAvailable || isDockerAvailable;
  const readConfig = deps.loadConfig || loadConfig;
  const readReproOverrides = deps.loadReproOverrides || ((r) => loadValidatedOverrides(r)?.repro || null);

  if (!isValidRepoId(repo)) {
    throw new Error(`Invalid repo format: ${repo} (expected org/repo without dot-only segments)`);
  }
  if (typeof version !== "string" || !SEMVER_RE.test(version)) {
    throw new Error(`Invalid version format: ${version} (expected semver)`);
  }

  const events = readEvents();
  const rel = findReleaseEvent(events, repo, version);
  if (!rel) throw new Error(`No ReleasePublished found for ${repo}@${version}`);

  if (hasAttestationEvent(events, repo, version, "repro.build") && String(sign) !== "force") {
    return { skipped: true, reason: "already attested (repro.build)" };
  }

  // STGB-VER-006: can't-run cases are NON-SCORING ('unscored') with distinct machine-readable reasons.
  const releaseArtifacts = rel.artifacts || [];
  if (releaseArtifacts.length === 0) {
    const reason = "no-artifact-hashes";
    const hint = "Publish the release with artifact hashes (artifacts[].sha256) so a rebuild can be compared; with nothing to compare, repro is non-scoring.";
    const ev0 = buildAttestationEvent({
      repo,
      version,
      commit: rel.commit,
      artifacts: releaseArtifacts,
      attestations: [{ type: "repro.build", uri: "repomesh:attestor:repro.build:unscored" }],
      notes: `repro.build: unscored \u2014 no artifact hashes to compare in ReleasePublished event.\n${JSON.stringify({ reason, hint })}`
    });
    const signed = sign ? signEvent(ev0, loadSigningKeyFromEnvOrFile({ filePath: signingKeyPath }), keyId) : ev0;
    if (out) writeJsonlLine(out, signed);
    console.log(`  \u26A0\uFE0F repro.build: no artifact hashes to compare (non-scoring)`);
    return { result: "unscored", reason, hint };
  }

  if (!checkDocker()) {
    const reason = "docker-unavailable";
    const hint = "Install/start Docker on the verifier host (or run the verifier where Docker is available); without a container we cannot rebuild, so repro is non-scoring.";
    const ev0 = buildAttestationEvent({
      repo,
      version,
      commit: rel.commit,
      artifacts: releaseArtifacts,
      attestations: [{ type: "repro.build", uri: "repomesh:attestor:repro.build:unscored" }],
      notes: `repro.build: unscored \u2014 Docker not available; cannot rebuild artifacts for comparison.\n${JSON.stringify({ reason, hint })}`
    });
    const signed = sign ? signEvent(ev0, loadSigningKeyFromEnvOrFile({ filePath: signingKeyPath }), keyId) : ev0;
    if (out) writeJsonlLine(out, signed);
    console.log(`  \u26A0\uFE0F repro.build: Docker not available, skipping rebuild (non-scoring)`);
    return { result: "unscored", reason, hint };
  }

  const cfg = readConfig();
  const nonDetExts = new Set(cfg.allowNonDeterministicExtensions || []);
  const algo = cfg.hashAlgorithm || "sha256";

  // R13/R32: fail closed if the configured container image is not pinned to an immutable sha256 digest.
  if (!isPinnedDockerImage(cfg.dockerImage)) {
    const reason = "unpinned-docker-image";
    const hint = "Pin verifiers/repro/config.json dockerImage to an immutable image@sha256:<digest> before running reproducible builds.";
    const ev0 = buildAttestationEvent({
      repo, version, commit: rel.commit,
      artifacts: releaseArtifacts,
      attestations: [{ type: "repro.build", uri: "repomesh:attestor:repro.build:unscored" }],
      notes: `repro.build: unscored \u2014 dockerImage must be digest-pinned (@sha256:...): ${String(cfg.dockerImage)}\n${JSON.stringify({ reason, hint })}`
    });
    const signed = sign ? signEvent(ev0, loadSigningKeyFromEnvOrFile({ filePath: signingKeyPath }), keyId) : ev0;
    if (out) writeJsonlLine(out, signed);
    console.log(`  \u26A0\uFE0F repro.build: dockerImage is not digest-pinned (non-scoring): ${cfg.dockerImage}`);
    return { result: "unscored", reason, hint };
  }

  // Load optional per-repo repro override from repomesh.overrides.json (SEC-003 validated).
  let reproOverride = null;
  try {
    reproOverride = readReproOverrides(repo);
  } catch (overrideErr) {
    const reason = "invalid-overrides";
    const hint = "Fix schema validation errors in the repository's repomesh.overrides.json before re-running repro.build.";
    const ev0 = buildAttestationEvent({
      repo, version, commit: rel.commit,
      artifacts: releaseArtifacts,
      attestations: [{ type: "repro.build", uri: "repomesh:attestor:repro.build:unscored" }],
      notes: `repro.build: unscored \u2014 invalid repomesh.overrides.json: ${String(overrideErr.message || overrideErr).slice(0, 200)}\n${JSON.stringify({ reason, hint })}`
    });
    const signed = sign ? signEvent(ev0, loadSigningKeyFromEnvOrFile({ filePath: signingKeyPath }), keyId) : ev0;
    if (out) writeJsonlLine(out, signed);
    console.log(`  \u26A0\uFE0F repro.build: invalid repomesh.overrides.json (non-scoring): ${overrideErr.message}`);
    return { result: "unscored", reason, hint };
  }

  if (reproOverride?.workdir !== undefined && !normalizeRelativeSubdir(reproOverride.workdir)) {
    const reason = "invalid-repro-workdir";
    const hint = "repro.workdir must be a safe relative subdirectory inside the repository (no leading slash or '..').";
    const ev0 = buildAttestationEvent({
      repo, version, commit: rel.commit,
      artifacts: releaseArtifacts,
      attestations: [{ type: "repro.build", uri: "repomesh:attestor:repro.build:unscored" }],
      notes: `repro.build: unscored \u2014 invalid repro.workdir override: ${String(reproOverride.workdir)}\n${JSON.stringify({ reason, hint })}`
    });
    const signed = sign ? signEvent(ev0, loadSigningKeyFromEnvOrFile({ filePath: signingKeyPath }), keyId) : ev0;
    if (out) writeJsonlLine(out, signed);
    return { result: "unscored", reason, hint };
  }

  if (
    Array.isArray(reproOverride?.artifactDirs) &&
    reproOverride.artifactDirs.some((d) => !normalizeRelativeSubdir(d))
  ) {
    const reason = "invalid-repro-artifact-dirs";
    const hint = "Every entry in repro.artifactDirs must be a safe relative subdirectory inside the repository.";
    const ev0 = buildAttestationEvent({
      repo, version, commit: rel.commit,
      artifacts: releaseArtifacts,
      attestations: [{ type: "repro.build", uri: "repomesh:attestor:repro.build:unscored" }],
      notes: `repro.build: unscored \u2014 invalid repro.artifactDirs override\n${JSON.stringify({ reason, hint })}`
    });
    const signed = sign ? signEvent(ev0, loadSigningKeyFromEnvOrFile({ filePath: signingKeyPath }), keyId) : ev0;
    if (out) writeJsonlLine(out, signed);
    return { result: "unscored", reason, hint };
  }

  // SEC-004: validate the configured/overridden buildCommand against the allowed verb set BEFORE doing any work.
  const initialBuildCommand = reproOverride?.buildCommand || cfg.buildCommand;
  if (!isBuildCommandAllowed(initialBuildCommand)) {
    const ev0 = buildAttestationEvent({
      repo, version, commit: rel.commit,
      artifacts: releaseArtifacts,
      attestations: [{ type: "repro.build", uri: "repomesh:attestor:repro.build:unscored" }],
      notes: `repro.build: unscored \u2014 buildCommand not in allowlist: ${initialBuildCommand}`
    });
    const signed = sign ? signEvent(ev0, loadSigningKeyFromEnvOrFile({ filePath: signingKeyPath }), keyId) : ev0;
    if (out) writeJsonlLine(out, signed);
    console.log(`  \u26A0\uFE0F repro.build: buildCommand not in allowlist (non-scoring): ${initialBuildCommand}`);
    return { result: "unscored", reason: "build command not in allowlist" };
  }

  // R13: require a valid attested commit SHA on the release event so tag-to-commit binding is enforceable.
  if (typeof rel.commit !== "string" || !COMMIT_HEX_RE.test(rel.commit)) {
    const reason = "invalid-release-commit";
    const hint = "ReleasePublished must carry a valid 7-40 hex commit SHA so the checked-out tag can be bound to the attested commit.";
    const ev0 = buildAttestationEvent({
      repo, version, commit: rel.commit || "",
      artifacts: releaseArtifacts,
      attestations: [{ type: "repro.build", uri: "repomesh:attestor:repro.build:unscored" }],
      notes: `repro.build: unscored \u2014 invalid or missing commit SHA on ReleasePublished.\n${JSON.stringify({ reason, hint })}`
    });
    const signed = sign ? signEvent(ev0, loadSigningKeyFromEnvOrFile({ filePath: signingKeyPath }), keyId) : ev0;
    if (out) writeJsonlLine(out, signed);
    return { result: "unscored", reason, hint };
  }

  // Create temp dir and clone the repo at the release tag.
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "repro-"));
  const cloneDir = path.join(tmpBase, "source");

  let result = "fail";
  let reason = "";
  let details = {};

  try {
    // Clone at tag with symlinks disabled in Git checkout and `--` option terminator.
    console.error(`[repro] Cloning repository ${repo}@v${version}...`);
    try {
      execFile("git", [
        "clone", "--depth", "1", "-c", "core.symlinks=false",
        "--branch", `v${version}`,
        "--",
        `https://github.com/${repo}.git`,
        cloneDir,
      ], { stdio: "pipe", timeout: 120000 });
    } catch (cloneErr) {
      const e = new Error(`git clone failed for ${repo}@v${version}: ${String(cloneErr.message || cloneErr).slice(0, 300)}`);
      e.nonScoring = true;
      throw e;
    }

    // R13: enforce commit/tag binding BEFORE executing untrusted build commands.
    // A moved Git tag pointing to a different commit than rel.commit FAILS CLOSED immediately.
    let checkedOutCommit;
    try {
      checkedOutCommit = String(
        execFile("git", ["-C", cloneDir, "rev-parse", "HEAD"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 30000,
        })
      ).trim().toLowerCase();
    } catch (revErr) {
      const e = new Error(`git rev-parse HEAD failed for ${repo}@v${version}: ${String(revErr.message || revErr).slice(0, 300)}`);
      e.nonScoring = true;
      throw e;
    }

    if (!isCommitMatching(rel.commit, checkedOutCommit)) {
      throw new ReproSecurityFailure(
        `Tag v${version} resolved to commit ${checkedOutCommit}, which does not match attested commit ${rel.commit}`,
        "commit-tag-mismatch",
        {
          expectedCommit: rel.commit,
          actualCommit: checkedOutCommit,
          hint: "Git tag does not point to the attested release commit (possible moved tag); refusing to certify reproducibility.",
        }
      );
    }

    // Resolve effective build plan (per-repo override, workspace/pnpm auto-detect, or default config).
    const buildPlan = detectBuildPlan(cloneDir, {
      configBuildCommand: cfg.buildCommand,
      reproOverride,
    });
    if (!isBuildCommandAllowed(buildPlan.buildCommand)) {
      throw new ReproSecurityFailure(
        `Resolved buildCommand not in allowlist: ${buildPlan.buildCommand}`,
        "disallowed-build-command",
        { buildCommand: buildPlan.buildCommand }
      );
    }

    // Run build in hardened Docker container(s) (R13 / R-F-003 / 355e4234):
    // Phase 1 (if leading install steps exist): fetch dependencies with --ignore-scripts under
    // bridged networking so zero untrusted lifecycle scripts execute while online.
    // Phase 2: run untrusted build/pack steps under strict --network=none isolation.
    const { fetchCommand, hermeticCommand } = splitFetchAndHermeticSteps(buildPlan.buildCommand);
    console.error(`[repro] Building in hardened Docker image ${cfg.dockerImage} (${buildPlan.source})...`);
    try {
      if (fetchCommand) {
        const fetchArgs = buildDockerRunArgs({
          cloneDir,
          dockerImage: cfg.dockerImage,
          buildCommand: fetchCommand,
          workdir: buildPlan.workdir,
          network: "bridge",
        });
        execFile("docker", fetchArgs, { stdio: "pipe", timeout: 600000 });
      }
      const hermeticArgs = buildDockerRunArgs({
        cloneDir,
        dockerImage: cfg.dockerImage,
        buildCommand: hermeticCommand,
        workdir: buildPlan.workdir,
        network: "none",
      });
      execFile("docker", hermeticArgs, { stdio: "pipe", timeout: 600000 });
    } catch (dockerErr) {
      const e = new Error(`Docker build failed for ${repo}@v${version} in ${cfg.dockerImage}: ${String(dockerErr.message || dockerErr).slice(0, 300)}`);
      e.nonScoring = true;
      throw e;
    }

    // Find rebuilt artifacts across workspace/package subdirectories (rejects container-created symlinks!).
    const scanArtifactDirs = buildPlan.artifactDirs.length > 0
      ? (buildPlan.workdir && !buildPlan.artifactDirs.includes(buildPlan.workdir)
          ? [...buildPlan.artifactDirs, buildPlan.workdir]
          : buildPlan.artifactDirs)
      : null;
    const rebuiltArtifacts = findPackedArtifacts(cloneDir, { artifactDirs: scanArtifactDirs });
    const rebuiltHashes = {};
    const rebuiltByRelPath = {};
    for (const art of rebuiltArtifacts) {
      const digest = hashFileSafe(art.path, algo, cloneDir);
      rebuiltHashes[art.name] = digest;
      if (art.relPath) rebuiltByRelPath[art.relPath] = digest;
    }

    // Compare hashes
    let matched = 0;
    let mismatched = 0;
    let skippedNonDet = 0;
    let notFound = 0;
    const comparisons = [];

    for (const relArt of releaseArtifacts) {
      const ext = path.extname(relArt.name);
      if (nonDetExts.has(ext)) {
        skippedNonDet++;
        comparisons.push({ name: relArt.name, status: "skipped-non-deterministic" });
        continue;
      }

      const rebuiltHash = rebuiltByRelPath[relArt.name] || rebuiltHashes[relArt.name] || rebuiltHashes[path.basename(relArt.name)];
      if (!rebuiltHash) {
        // Try matching by extension pattern (e.g. the .tgz from npm pack); in multi-package
        // monorepos prefer an exact hash match among packed .tgz files before falling back.
        const tgzRebuilt =
          Object.entries(rebuiltHashes).find(([k, h]) => k.endsWith(".tgz") && h === relArt.sha256) ||
          Object.entries(rebuiltHashes).find(([k]) => k.endsWith(".tgz"));
        if (relArt.name.endsWith(".tgz") && tgzRebuilt) {
          if (tgzRebuilt[1] === relArt.sha256) {
            matched++;
            comparisons.push({ name: relArt.name, status: "match", rebuiltAs: tgzRebuilt[0] });
          } else {
            mismatched++;
            comparisons.push({
              name: relArt.name, status: "mismatch",
              expected: relArt.sha256, actual: tgzRebuilt[1], rebuiltAs: tgzRebuilt[0]
            });
          }
        } else {
          notFound++;
          comparisons.push({ name: relArt.name, status: "not-found-in-rebuild" });
        }
      } else {
        if (rebuiltHash === relArt.sha256) {
          matched++;
          comparisons.push({ name: relArt.name, status: "match" });
        } else {
          mismatched++;
          comparisons.push({
            name: relArt.name, status: "mismatch",
            expected: relArt.sha256, actual: rebuiltHash
          });
        }
      }
    }

    details = {
      commitVerified: checkedOutCommit,
      buildSource: buildPlan.source,
      buildCommand: buildPlan.buildCommand,
      ...(buildPlan.workdir ? { workdir: buildPlan.workdir } : {}),
      totalReleaseArtifacts: releaseArtifacts.length,
      rebuiltArtifacts: rebuiltArtifacts.length,
      matched,
      mismatched,
      skippedNonDet,
      notFound,
      comparisons: comparisons.slice(0, 10)
    };

    if (mismatched > 0) {
      result = "fail";
      details.reasonCode = "hash-mismatch";
      details.hint = "A deterministic artifact rebuilt to a different hash \u2014 the published artifact is NOT reproducible from source; investigate the build before trusting it.";
      reason = `${mismatched} artifact(s) have mismatched hashes`;
    } else if (notFound > 0 || skippedNonDet > 0) {
      result = "warn";
      details.reasonCode = "partial-comparison";
      details.hint = `${notFound} artifact(s) were not produced by the rebuild and ${skippedNonDet} were skipped as non-deterministic; everything that COULD be compared matched. Reduce non-deterministic outputs or align the build to compare them all.`;
      reason = `${matched} matched, ${notFound} not found, ${skippedNonDet} non-deterministic (skipped)`;
    } else {
      result = "pass";
      details.reasonCode = "all-match";
      reason = `All ${matched} artifact hash(es) match the rebuild`;
    }
  } catch (err) {
    if (err?.securityFail) {
      // R13: security invariant violation (moved Git tag or container-created symlink) -> FAIL CLOSED.
      result = "fail";
      reason = String(err.message || err).slice(0, 250);
      details = {
        reasonCode: err.reasonCode,
        ...(err.details || {}),
        hint: err.details?.hint || "Reproducibility security invariant violated; refusing to certify.",
      };
    } else {
      // SEC-004 + STGB-VER-006: build/clone failure -> non-scoring 'unscored'.
      result = "unscored";
      const reasonCode = err.nonScoring ? "build-or-clone-failed" : "rebuild-error";
      reason = `Build/clone failed: ${String(err.message || err).slice(0, 200)}`;
      details = {
        reasonCode,
        hint: "The rebuild could not complete (clone, container build, or comparison errored), so reproducibility is unconfirmed and non-scoring; fix the build/host and re-run.",
        error: String(err.message || err).slice(0, 500),
      };
    }
  } finally {
    // Clean up temp dir
    try {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    } catch { /* best effort cleanup */ }
  }

  const detailsJson = JSON.stringify(details);

  const ev = buildAttestationEvent({
    repo,
    version,
    commit: rel.commit,
    artifacts: releaseArtifacts,
    attestations: [{ type: "repro.build", uri: `repomesh:attestor:repro.build:${result}` }],
    notes: `repro.build: ${result} \u2014 ${reason}\n${detailsJson}`
  });

  const signed = sign ? signEvent(ev, loadSigningKeyFromEnvOrFile({ filePath: signingKeyPath }), keyId) : ev;
  if (out) writeJsonlLine(out, signed);
  const icon = result === "pass" ? "\u2705" : (result === "warn" || result === "unscored") ? "\u26A0\uFE0F" : "\u274C";
  console.log(`  ${icon} repro.build: ${reason}`);
  return { result, details };
}

async function scanNew({ sign, keyId, signingKeyPath, out }) {
  const events = readEvents();
  const releases = events.filter(e => e?.type === "ReleasePublished");
  const targets = [];

  for (const rel of releases) {
    if (!hasAttestationEvent(events, rel.repo, rel.version, "repro.build")) {
      targets.push({ repo: rel.repo, version: rel.version });
    }
  }

  if (targets.length === 0) {
    console.log("No releases missing repro.build attestation.");
    return { scanned: 0, results: [] };
  }

  console.log(`Found ${targets.length} release(s) to verify.\n`);
  const results = [];
  for (const t of targets) {
    console.log(`Verifying: ${t.repo}@${t.version}`);
    results.push(await runOne({ ...t, sign, keyId, signingKeyPath, out }));
  }
  return { scanned: targets.length, results };
}

export { runOne, hashFileSafe, scanNew };

// --- main (only when invoked directly, not when imported by tests) ---
function main() {
  const args = parseArgs(process.argv);
  const repo = args.repo;
  const version = args.version;
  const scanNewFlag = args["scan-new"];
  const out = args.output || null;
  const sign = Boolean(args.sign);
  const keyId = args.keyId || process.env.REPOMESH_KEY_ID || "ci-repomesh-2026";
  const signingKeyPath = args["signing-key"] || null;

  if (scanNewFlag) {
    scanNew({ sign, keyId, signingKeyPath, out })
      .then(r => {
        console.log(`\n${r.scanned} release(s) verified.`);
        if (out) console.log(`Output written to ${out}`);
      })
      .catch(e => { console.error(e); process.exit(1); });
  } else {
    if (!repo || !version) {
      console.error("Usage:");
      console.error("  node verify-repro.mjs --repo <org/repo> --version <semver>");
      console.error("  node verify-repro.mjs --scan-new [--sign --output <path>]");
      process.exit(2);
    }
    runOne({ repo, version, sign, keyId, signingKeyPath, out })
      .then(r => console.log(JSON.stringify(r, null, 2)))
      .catch(e => { console.error(e); process.exit(1); });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
