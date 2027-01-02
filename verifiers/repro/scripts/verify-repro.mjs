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
import { isValidRepoId } from "../../lib/path-safety.mjs";

const SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?$/;
const COMMIT_HEX_RE = /^[0-9a-fA-F]{7,40}$/;
const FULL_COMMIT_HEX_RE = /^[0-9a-f]{40}$/;
const PINNED_DOCKER_IMAGE_RE = /^[^\s@]+@sha256:[0-9a-f]{64}$/;

function loadConfig() {
  const p = path.join(process.cwd(), "verifiers/repro/config.json");
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

// SEC-004: token-parse the buildCommand against an allowed verb set.
const ALLOWED_BUILD_STEPS = new Set([
  "npm run build", "npm ci", "npm install", "npm pack",
  "make", "make build", "make all",
  "yarn build", "yarn install", "yarn pack",
  "pnpm build", "pnpm install", "pnpm pack", "pnpm run build",
]);

export function isBuildCommandAllowed(buildCommand) {
  if (typeof buildCommand !== "string" || buildCommand.trim() === "") return false;
  // Reject any shell metacharacter beyond the "&&" step separator.
  if (/[;|`$<>(){}\n\r&]/.test(buildCommand.replace(/&&/g, ""))) return false;
  const steps = buildCommand.split("&&").map(s => s.trim()).filter(Boolean);
  if (steps.length === 0) return false;
  return steps.every(step => ALLOWED_BUILD_STEPS.has(step.replace(/\s+/g, " ")));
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

// R13: hardened Docker invocation — non-root user, dropped capabilities, no-new-privileges,
// read-only rootfs, bounded tmpfs, pids/memory/cpu limits, isolated IPC, digest-pinned image.
export function buildDockerRunArgs({ cloneDir, dockerImage, buildCommand }) {
  return [
    "run", "--rm",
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
    "-w", "/w",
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
// verifier can never be tricked into hashing an arbitrary host file.
export function findPackedArtifacts(workDir) {
  const files = [];
  const realWork = fs.realpathSync(workDir);
  const prefix = realWork.endsWith(path.sep) ? realWork : realWork + path.sep;
  const entries = fs.readdirSync(workDir, { withFileTypes: true });
  for (const entry of entries) {
    const name = entry.name;
    if (!name.endsWith(".tgz") && !name.endsWith(".tar.gz")) continue;
    const fullPath = path.join(workDir, name);
    const lst = fs.lstatSync(fullPath);
    if (entry.isSymbolicLink() || lst.isSymbolicLink()) {
      throw new ReproSecurityFailure(
        `Container produced symlinked artifact "${name}"; refusing to follow host symlinks`,
        "symlink-artifact-rejected",
        { artifact: name }
      );
    }
    if (!lst.isFile()) continue;
    const realFile = fs.realpathSync(fullPath);
    if (!realFile.startsWith(prefix)) {
      throw new ReproSecurityFailure(
        `Artifact "${name}" resolves outside build workspace`,
        "symlink-artifact-rejected",
        { artifact: name }
      );
    }
    files.push({ name, path: fullPath });
  }
  return files;
}

async function runOne({ repo, version, sign, keyId, signingKeyPath, out, deps = {} }) {
  const execFile = deps.execFileSync || execFileSync;
  const checkDocker = deps.isDockerAvailable || isDockerAvailable;
  const readConfig = deps.loadConfig || loadConfig;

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

  // SEC-004: validate the buildCommand against the allowed verb set BEFORE doing any work.
  if (!isBuildCommandAllowed(cfg.buildCommand)) {
    const ev0 = buildAttestationEvent({
      repo, version, commit: rel.commit,
      artifacts: releaseArtifacts,
      attestations: [{ type: "repro.build", uri: "repomesh:attestor:repro.build:unscored" }],
      notes: `repro.build: unscored \u2014 buildCommand not in allowlist: ${cfg.buildCommand}`
    });
    const signed = sign ? signEvent(ev0, loadSigningKeyFromEnvOrFile({ filePath: signingKeyPath }), keyId) : ev0;
    if (out) writeJsonlLine(out, signed);
    console.log(`  \u26A0\uFE0F repro.build: buildCommand not in allowlist (non-scoring): ${cfg.buildCommand}`);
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

    // Run build in a hardened Docker container (R13 / R-F-003).
    console.error(`[repro] Building in hardened Docker image ${cfg.dockerImage}...`);
    const dockerArgs = buildDockerRunArgs({
      cloneDir,
      dockerImage: cfg.dockerImage,
      buildCommand: cfg.buildCommand,
    });
    try {
      execFile("docker", dockerArgs, { stdio: "pipe", timeout: 600000 });
    } catch (dockerErr) {
      const e = new Error(`Docker build failed for ${repo}@v${version} in ${cfg.dockerImage}: ${String(dockerErr.message || dockerErr).slice(0, 300)}`);
      e.nonScoring = true;
      throw e;
    }

    // Find rebuilt artifacts (rejects any container-created symlink escaping onto the host!).
    const rebuiltArtifacts = findPackedArtifacts(cloneDir);
    const rebuiltHashes = {};
    for (const art of rebuiltArtifacts) {
      rebuiltHashes[art.name] = hashFileSafe(art.path, algo, cloneDir);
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

      const rebuiltHash = rebuiltHashes[relArt.name];
      if (!rebuiltHash) {
        // Try matching by extension pattern (e.g. the .tgz from npm pack)
        const tgzRebuilt = Object.entries(rebuiltHashes).find(([k]) => k.endsWith(".tgz"));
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
