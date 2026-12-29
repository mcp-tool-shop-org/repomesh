// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R12 (39b936c9) + R26 (5e869315) — Profile thresholds, safe overridesPath resolution,
// monotonic strictness on real override schema keys, verifier.policy.json profileOverrides,
// and strict repoId/profileId path traversal rejection.
// (build-trust.mjs R12 coverage lives in registry/tests/sec-r03-r12-trust-hardening.test.mjs.)

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  isValidRepoId,
  isValidProfileId,
  resolveNodeDir,
  resolveNodeFile,
  resolveProfileFile,
  resolveContainedPath,
  PathTraversalError,
} from "../lib/path-safety.mjs";
import {
  enforceProfileOverrideStrictness,
  resolveCheckPolicyForProfile,
  resolveOverridesFilePath,
  resolveEffectiveLicenseTreatUnknown,
  resolveEffectiveSecurityFailSeverities,
} from "../lib/profile-resolver.mjs";
import { loadValidatedOverrides, OverridesValidationError } from "../lib/load-overrides.mjs";
import { runOne as runLicenseOne } from "../license/scripts/verify-license.mjs";
import { runOne as runSecurityOne } from "../security/scripts/verify-security.mjs";
import { OsvCache } from "../lib/osv-cache.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const createdDirs = [];
after(() => {
  for (const d of createdDirs) fs.rmSync(d, { recursive: true, force: true });
});

describe("R26 path-safety — repoId, profileId, and containment guards", () => {
  it("rejects dot-only traversal segments in repoId and unallowlisted profileId", () => {
    for (const bad of ["../evil", "org/..", "./repo", "org/.", ".../repo", "org/...", "a/b/c", "", "noslash"]) {
      assert.equal(isValidRepoId(bad), false, `repoId "${bad}" must be rejected`);
      assert.throws(() => resolveNodeDir("/tmp/nodes", bad), PathTraversalError);
    }
    assert.equal(isValidRepoId("my-org/my.repo_1"), true);
    assert.equal(isValidRepoId(".github/workflows"), true);

    for (const badProf of ["../baseline", "custom", "strict", "gate", "BASELINE", "", "../etc/passwd"]) {
      assert.equal(isValidProfileId(badProf), false, `profileId "${badProf}" must be rejected`);
      assert.throws(() => resolveProfileFile("/tmp/profiles", badProf), PathTraversalError);
    }
    for (const okProf of ["baseline", "open-source", "regulated"]) {
      assert.equal(isValidProfileId(okProf), true);
    }
  });

  it("rejects escaping, absolute, backslash, and NUL paths in resolveContainedPath & resolveOverridesFilePath", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "rm-path-"));
    createdDirs.push(base);
    for (const badRel of ["../secret.json", "sub/../../secret.json", "/etc/passwd", "C:\\evil.json", "a\\b.json", "a\0b.json"]) {
      assert.throws(() => resolveContainedPath(base, badRel), PathTraversalError);
      assert.throws(
        () => resolveOverridesFilePath("org/repo", { overridesPath: badRel }, { nodesDir: base }),
        PathTraversalError
      );
    }
    const ok = resolveNodeFile(base, "org/repo", "custom/overrides.json");
    assert.ok(ok.startsWith(path.resolve(base, "org", "repo") + path.sep));
  });
});

describe("R12 profile-resolver & loadValidatedOverrides — overridesPath + monotonic strictness", () => {
  it("honors custom overridesPath inside node dir and rejects escaping overridesPath", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-r12-ov-"));
    createdDirs.push(dir);
    const nodeDir = path.join(dir, "org", "app");
    fs.mkdirSync(path.join(nodeDir, "custom"), { recursive: true });
    fs.writeFileSync(
      path.join(nodeDir, "repomesh.profile.json"),
      JSON.stringify({ profileId: "regulated", overridesPath: "custom/my.overrides.json" }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(nodeDir, "custom", "my.overrides.json"),
      JSON.stringify({
        license: { allowlistAdd: ["ISC"], treatUnknownAs: "warn" },
        security: { failOnSeverities: ["critical"] },
      }),
      "utf8"
    );

    const regulated = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "profiles", "regulated.json"), "utf8"));
    const loaded = loadValidatedOverrides("org/app", { baseDir: dir, profileDef: regulated });
    assert.deepEqual(loaded.license.allowlistAdd, ["ISC"]);
    assert.equal(loaded.license.treatUnknownAs, undefined, "regulated profile requires fail; weaker 'warn' override must be stripped");
    assert.deepEqual(
      [...loaded.security.failOnSeverities].sort(),
      ["critical", "high", "moderate"],
      "regulated profile requires critical+high+moderate; stripped severities must be restored"
    );

    // Escaping overridesPath fails closed with OverridesValidationError.
    fs.writeFileSync(
      path.join(nodeDir, "repomesh.profile.json"),
      JSON.stringify({ profileId: "regulated", overridesPath: "../../escape.json" }),
      "utf8"
    );
    assert.throws(
      () => loadValidatedOverrides("org/app", { baseDir: dir, profileDef: regulated }),
      OverridesValidationError
    );
  });

  it("enforces monotonic strictness directly and merges verifier.policy.json profileOverrides", () => {
    const regulated = {
      id: "regulated",
      thresholds: { licenseTreatUnknownAs: "fail", securityFailOn: ["critical", "high", "moderate"] },
    };
    const sanitized = enforceProfileOverrideStrictness(
      { license: { treatUnknownAs: "pass" }, security: { failOnSeverities: ["critical"] } },
      regulated
    );
    assert.equal(sanitized.license.treatUnknownAs, undefined);
    assert.deepEqual([...sanitized.security.failOnSeverities].sort(), ["critical", "high", "moderate"]);

    assert.equal(resolveEffectiveLicenseTreatUnknown("warn", regulated, { treatUnknownAs: "warn" }), "fail");
    assert.equal(resolveEffectiveLicenseTreatUnknown("warn", null, { treatUnknownAs: "fail" }), "fail");
    const sevs = resolveEffectiveSecurityFailSeverities("high", null, regulated);
    assert.ok(sevs.has("moderate") && sevs.has("high") && sevs.has("critical") && sevs.has("unknown"));

    const policy = {
      checks: { "security.scan": { mode: "open", quorum: 1, conflictPolicy: "fail-wins" } },
      profileOverrides: {
        regulated: { "security.scan": { quorum: 2, conflictPolicy: "quorum-pass" } },
      },
    };
    assert.equal(resolveCheckPolicyForProfile(policy, "security.scan", "baseline").quorum, 1);
    assert.equal(resolveCheckPolicyForProfile(policy, "security.scan", "regulated").quorum, 2);
  });
});

describe("R12 end-to-end — verify-license and verify-security honor profile thresholds & custom overridesPath", () => {
  it("verify-license fails on unknown license under regulated profile even when custom override asks for warn", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-r12-lic-"));
    createdDirs.push(dir);
    const repo = "r12-org/reg-app";
    const sbomRaw = Buffer.from(JSON.stringify({
      components: [{ name: "mystery-lib", version: "1.0.0", licenses: [{ license: { id: "PROPRIETARY-FOO" } }] }],
    }), "utf8");
    const sha256 = crypto.createHash("sha256").update(sbomRaw).digest("hex");

    const nodeDir = path.join(dir, "ledger", "nodes", "r12-org", "reg-app");
    fs.mkdirSync(path.join(nodeDir, "ov"), { recursive: true });
    fs.mkdirSync(path.join(dir, "ledger", "events"), { recursive: true });
    fs.mkdirSync(path.join(dir, "profiles"), { recursive: true });
    fs.mkdirSync(path.join(dir, "verifiers", "license"), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, "profiles", "regulated.json"), path.join(dir, "profiles", "regulated.json"));
    fs.copyFileSync(path.join(REPO_ROOT, "verifiers", "license", "config.json"), path.join(dir, "verifiers", "license", "config.json"));
    fs.writeFileSync(
      path.join(nodeDir, "repomesh.profile.json"),
      JSON.stringify({ profileId: "regulated", overridesPath: "ov/custom.json" }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(nodeDir, "ov", "custom.json"),
      JSON.stringify({ license: { treatUnknownAs: "warn" } }),
      "utf8"
    );
    fs.writeFileSync(path.join(dir, "ledger", "events", "events.jsonl"), JSON.stringify({
      type: "ReleasePublished",
      repo,
      version: "1.0.0",
      commit: "a".repeat(40),
      timestamp: "2026-06-01T00:00:00.000Z",
      artifacts: [],
      attestations: [{ type: "sbom", uri: "https://93.184.216.34/sbom.json", sha256 }],
      signature: { alg: "ed25519", keyId: "k1", value: "AA==", canonicalHash: "c".repeat(64) },
    }) + "\n", "utf8");

    const origCwd = process.cwd();
    process.chdir(dir);
    try {
      const r = await runLicenseOne({
        repo,
        version: "1.0.0",
        sign: false,
        fetchOpts: { fetchImpl: async () => new Response(sbomRaw, { status: 200 }), sleepImpl: async () => {} },
      });
      assert.equal(r.result, "fail", "regulated profile licenseTreatUnknownAs=fail must defeat base warn and weakening repo override");
    } finally {
      process.chdir(origCwd);
    }
  });

  it("verify-security fails on moderate CVE under regulated profile even when base threshold is high", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-r12-sec-"));
    createdDirs.push(dir);
    const repo = "r12-org/sec-app";
    const sbomRaw = Buffer.from(JSON.stringify({
      components: [{ name: "mod-lib", version: "1.0.0", purl: "pkg:npm/mod-lib@1.0.0" }],
    }), "utf8");
    const sha256 = crypto.createHash("sha256").update(sbomRaw).digest("hex");

    const nodeDir = path.join(dir, "ledger", "nodes", "r12-org", "sec-app");
    fs.mkdirSync(nodeDir, { recursive: true });
    fs.mkdirSync(path.join(dir, "ledger", "events"), { recursive: true });
    fs.mkdirSync(path.join(dir, "profiles"), { recursive: true });
    fs.mkdirSync(path.join(dir, "verifiers", "security"), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, "profiles", "regulated.json"), path.join(dir, "profiles", "regulated.json"));
    fs.writeFileSync(
      path.join(dir, "verifiers", "security", "config.json"),
      JSON.stringify({ severityThreshold: "high", failOnSeverities: ["critical", "high"], ignoreVulns: [] }),
      "utf8"
    );
    fs.writeFileSync(path.join(nodeDir, "repomesh.profile.json"), JSON.stringify({ profileId: "regulated" }), "utf8");
    fs.writeFileSync(path.join(dir, "ledger", "events", "events.jsonl"), JSON.stringify({
      type: "ReleasePublished",
      repo,
      version: "1.0.0",
      commit: "a".repeat(40),
      timestamp: "2026-06-01T00:00:00.000Z",
      artifacts: [],
      attestations: [{ type: "sbom", uri: "https://93.184.216.34/sbom.json", sha256 }],
      signature: { alg: "ed25519", keyId: "k1", value: "AA==", canonicalHash: "c".repeat(64) },
    }) + "\n", "utf8");

    const origCwd = process.cwd();
    process.chdir(dir);
    try {
      const r = await runSecurityOne({
        repo,
        version: "1.0.0",
        sign: false,
        fetchOpts: { fetchImpl: async () => new Response(sbomRaw, { status: 200 }), sleepImpl: async () => {} },
        osvOpts: {
          fetchImpl: async () => new Response(JSON.stringify({
            vulns: [{ id: "GHSA-mod-1", database_specific: { severity: "MODERATE" } }],
          }), { status: 200 }),
          cache: new OsvCache(),
        },
      });
      assert.equal(r.result, "fail", "regulated profile securityFailOn=['critical','high','moderate'] must fail on moderate CVE");
    } finally {
      process.chdir(origCwd);
    }
  });
});
