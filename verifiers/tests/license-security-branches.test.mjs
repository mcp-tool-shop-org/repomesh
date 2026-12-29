// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Branch coverage suite for verify-license.mjs, verify-security.mjs, and verify-repro.mjs.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { mergeConfig, classifyLicenses, runOne as runLicense } from "../license/scripts/verify-license.mjs";
import { runOne as runSecurity } from "../security/scripts/verify-security.mjs";
import { hashDirectory } from "../repro/scripts/verify-repro.mjs";
import { parseArgs, writeJsonlLine, findNodeManifest } from "../lib/common.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERIFIERS_ROOT = path.resolve(HERE, "..");

function setupVerifierWorkspace(events) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-ver-br-"));
  fs.mkdirSync(path.join(dir, "ledger", "events"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "ledger", "events", "events.jsonl"),
    events.map((e) => JSON.stringify(e)).join("\n") + "\n",
    "utf8",
  );
  for (const kind of ["license", "security"]) {
    fs.mkdirSync(path.join(dir, "verifiers", kind), { recursive: true });
    fs.copyFileSync(
      path.join(VERIFIERS_ROOT, kind, "config.json"),
      path.join(dir, "verifiers", kind, "config.json"),
    );
  }
  return dir;
}

describe("verify-license.mjs branch coverage", () => {
  it("mergeConfig applies allowlistAdd, allowlistRemove, and rejects self-applied treatUnknownAs='pass'", () => {
    const base = { allowlist: ["MIT", "Apache-2.0"], treatUnknownAs: "warn" };
    const merged = mergeConfig(base, {
      allowlistAdd: ["ISC"],
      allowlistRemove: ["Apache-2.0"],
      treatUnknownAs: "fail",
    });
    assert.deepEqual(merged.allowlist, ["MIT", "ISC"]);
    assert.equal(merged.treatUnknownAs, "fail");

    const ignoredPass = mergeConfig(base, { treatUnknownAs: "pass" });
    assert.equal(ignoredPass.treatUnknownAs, "warn");
  });

  it("classifyLicenses covers pass, warn (missing/unknown), and fail (copyleft)", () => {
    const cfg = {
      allowlist: ["MIT", "ISC"],
      copyleftPrefixes: ["GPL-"],
      copyleftExact: ["AGPL-3.0-only"],
      treatUnknownAs: "warn",
    };

    const ok = classifyLicenses([{ name: "a", version: "1.0.0", licenses: ["MIT"] }], cfg);
    assert.equal(ok.result, "pass");
    assert.equal(ok.findings.allowed, 1);

    const missing = classifyLicenses([{ name: "b", version: "1.0.0", licenses: [] }], cfg);
    assert.equal(missing.result, "warn");
    assert.equal(missing.findings.unknownOrMissing.length, 1);

    const unknown = classifyLicenses([{ name: "c", version: "1.0.0", licenses: ["Custom-Prop"] }], cfg);
    assert.equal(unknown.result, "warn");

    const copyleft = classifyLicenses([{ name: "d", version: "1.0.0", licenses: ["GPL-3.0-only"] }], cfg);
    assert.equal(copyleft.result, "fail");
    assert.equal(copyleft.findings.copyleft.length, 1);
  });

  it("runOne covers invalid repo, no-sbom warn, already-attested skip, and bound SBOM pass/warn/fail", async () => {
    const sbomPass = JSON.stringify({
      bomFormat: "CycloneDX",
      components: [{ name: "a", version: "1.0.0", licenses: [{ license: { id: "MIT" } }] }],
    });
    const shaPass = crypto.createHash("sha256").update(sbomPass).digest("hex");

    const sbomFail = JSON.stringify({
      bomFormat: "CycloneDX",
      components: [{ name: "g", version: "1.0.0", licenses: [{ license: { id: "GPL-3.0-only" } }] }],
    });
    const shaFail = crypto.createHash("sha256").update(sbomFail).digest("hex");

    const sbomWarn = JSON.stringify({
      bomFormat: "CycloneDX",
      components: [{ name: "u", version: "1.0.0", licenses: [] }],
    });
    const shaWarn = crypto.createHash("sha256").update(sbomWarn).digest("hex");

    const events = [
      { type: "ReleasePublished", repo: "acme/no-sbom", version: "1.0.0", commit: "a".repeat(40), artifacts: [{ name: "a.tgz", sha256: shaPass }], attestations: [] },
      { type: "ReleasePublished", repo: "acme/pass", version: "1.0.0", commit: "a".repeat(40), artifacts: [{ name: "a.tgz", sha256: shaPass }], attestations: [{ type: "sbom", uri: "https://93.184.216.34/pass.json", sha256: shaPass }] },
      { type: "ReleasePublished", repo: "acme/fail", version: "1.0.0", commit: "a".repeat(40), artifacts: [{ name: "a.tgz", sha256: shaFail }], attestations: [{ type: "sbom", uri: "https://93.184.216.34/fail.json", sha256: shaFail }] },
      { type: "ReleasePublished", repo: "acme/warn", version: "1.0.0", commit: "a".repeat(40), artifacts: [{ name: "a.tgz", sha256: shaWarn }], attestations: [{ type: "sbom", uri: "https://93.184.216.34/warn.json", sha256: shaWarn }] },
      { type: "ReleasePublished", repo: "acme/done", version: "1.0.0", commit: "a".repeat(40), artifacts: [{ name: "a.tgz", sha256: shaPass }], attestations: [] },
      { type: "AttestationPublished", repo: "acme/done", version: "1.0.0", commit: "a".repeat(40), artifacts: [{ name: "a.tgz", sha256: shaPass }], attestations: [{ type: "license.audit", uri: "repomesh:attestor:license.audit:pass" }] },
    ];

    const dir = setupVerifierWorkspace(events);
    const origCwd = process.cwd();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      const body = u.includes("pass") ? sbomPass : u.includes("fail") ? sbomFail : sbomWarn;
      return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    };

    try {
      process.chdir(dir);
      await assert.rejects(() => runLicense({ repo: "bad repo!", version: "1.0.0" }), /Invalid repo format/);
      await assert.rejects(() => runLicense({ repo: "acme/missing", version: "1.0.0" }), /No ReleasePublished/);

      const skip = await runLicense({ repo: "acme/done", version: "1.0.0", sign: false });
      assert.equal(skip.skipped, true);

      const outFile = path.join(dir, "lic.jsonl");
      assert.equal((await runLicense({ repo: "acme/no-sbom", version: "1.0.0", sign: false, out: outFile })).result, "warn");
      assert.equal((await runLicense({ repo: "acme/pass", version: "1.0.0", sign: false, out: outFile })).result, "pass");
      assert.equal((await runLicense({ repo: "acme/fail", version: "1.0.0", sign: false, out: outFile })).result, "fail");
      assert.equal((await runLicense({ repo: "acme/warn", version: "1.0.0", sign: false, out: outFile })).result, "warn");
    } finally {
      process.chdir(origCwd);
      globalThis.fetch = origFetch;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("verify-security.mjs and verify-repro.mjs branch coverage", () => {
  it("verify-security covers no-sbom warn, zero-deps pass, and OSV pass", async () => {
    const emptySbom = JSON.stringify({ bomFormat: "CycloneDX", components: [] });
    const shaEmpty = crypto.createHash("sha256").update(emptySbom).digest("hex");
    const onePkgSbom = JSON.stringify({
      bomFormat: "CycloneDX",
      components: [{ name: "lodash", version: "4.17.21", purl: "pkg:npm/lodash@4.17.21" }],
    });
    const shaPkg = crypto.createHash("sha256").update(onePkgSbom).digest("hex");

    const events = [
      { type: "ReleasePublished", repo: "acme/no-sbom", version: "1.0.0", commit: "a".repeat(40), artifacts: [{ name: "a.tgz", sha256: shaEmpty }], attestations: [] },
      { type: "ReleasePublished", repo: "acme/zero", version: "1.0.0", commit: "a".repeat(40), artifacts: [{ name: "a.tgz", sha256: shaEmpty }], attestations: [{ type: "sbom", uri: "https://93.184.216.34/empty.json", sha256: shaEmpty }] },
      { type: "ReleasePublished", repo: "acme/clean", version: "1.0.0", commit: "a".repeat(40), artifacts: [{ name: "a.tgz", sha256: shaPkg }], attestations: [{ type: "sbom", uri: "https://93.184.216.34/pkg.json", sha256: shaPkg }] },
    ];
    const dir = setupVerifierWorkspace(events);
    const origCwd = process.cwd();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("api.osv.dev")) {
        return new Response(JSON.stringify({ vulns: [] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(u.includes("empty") ? emptySbom : onePkgSbom, {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    try {
      process.chdir(dir);
      const outFile = path.join(dir, "sec.jsonl");
      assert.equal((await runSecurity({ repo: "acme/no-sbom", version: "1.0.0", sign: false, out: outFile })).result, "warn");
      assert.equal((await runSecurity({ repo: "acme/zero", version: "1.0.0", sign: false, out: outFile })).result, "pass");
      assert.equal((await runSecurity({ repo: "acme/clean", version: "1.0.0", sign: false, out: outFile })).result, "pass");
    } finally {
      process.chdir(origCwd);
      globalThis.fetch = origFetch;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("verify-repro hashDirectory hashes files and returns empty map for missing dirs", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-repro-hash-"));
    try {
      fs.writeFileSync(path.join(dir, "a.tgz"), "hello", "utf8");
      const h = hashDirectory(dir, "sha256");
      assert.equal(h["a.tgz"], crypto.createHash("sha256").update("hello").digest("hex"));
      assert.deepEqual(hashDirectory(path.join(dir, "does-not-exist"), "sha256"), {});
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("common.mjs parseArgs, writeJsonlLine, and findNodeManifest cover positional, flag, and missing-node branches", () => {
    const parsed = parseArgs(["node", "script.mjs", "positional", "--repo", "acme/app", "--sign"]);
    assert.equal(parsed.repo, "acme/app");
    assert.equal(parsed.sign, true);
    assert.deepEqual(parsed._, ["positional"]);

    writeJsonlLine(null, { ignored: true });
    assert.throws(() => findNodeManifest("no-such-org/no-such-repo"), /Node manifest not found/);
  });
});
