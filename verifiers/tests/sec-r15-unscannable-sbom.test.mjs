// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R15 (0cf34256) — Security verifier must NOT emit `pass` when SBOM components are dropped as unscannable.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  purlToOsvPackage,
  classifySbomComponents,
  runOne,
} from "../security/scripts/verify-security.mjs";
import { OsvCache } from "../lib/osv-cache.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const createdDirs = [];
after(() => {
  for (const d of createdDirs) fs.rmSync(d, { recursive: true, force: true });
});

function stageSecurityWorkspace(sbomObj, repo = "test-org/r15-pkg", version = "1.0.0") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-r15-"));
  createdDirs.push(dir);
  const raw = Buffer.from(JSON.stringify(sbomObj), "utf8");
  const sha256 = crypto.createHash("sha256").update(raw).digest("hex");

  fs.mkdirSync(path.join(dir, "ledger", "events"), { recursive: true });
  fs.mkdirSync(path.join(dir, "ledger", "nodes", ...repo.split("/")), { recursive: true });
  fs.mkdirSync(path.join(dir, "verifiers", "security"), { recursive: true });
  fs.copyFileSync(
    path.join(REPO_ROOT, "verifiers", "security", "config.json"),
    path.join(dir, "verifiers", "security", "config.json")
  );
  const rel = {
    type: "ReleasePublished",
    repo,
    version,
    commit: "a".repeat(40),
    timestamp: "2026-06-01T00:00:00.000Z",
    artifacts: [{ name: "pkg.tgz", sha256: "b".repeat(64), uri: "https://93.184.216.34/pkg.tgz" }],
    attestations: [{ type: "sbom", uri: "https://93.184.216.34/sbom.json", sha256 }],
    signature: { alg: "ed25519", keyId: "k1", value: "AA==", canonicalHash: "c".repeat(64) },
  };
  fs.writeFileSync(path.join(dir, "ledger", "events", "events.jsonl"), JSON.stringify(rel) + "\n", "utf8");

  const fetchOpts = {
    fetchImpl: async () => new Response(raw, { status: 200, headers: { "content-type": "application/json" } }),
    sleepImpl: async () => {},
  };
  return { dir, repo, version, fetchOpts };
}

describe("R15 purlToOsvPackage & classifySbomComponents", () => {
  it("parses valid npm PURLs (including scoped packages and qualifiers) and rejects malformed/non-npm PURLs", () => {
    assert.deepEqual(purlToOsvPackage("pkg:npm/lodash@4.17.21"), {
      ecosystem: "npm", name: "lodash", version: "4.17.21",
    });
    assert.deepEqual(purlToOsvPackage("pkg:npm/%40scope/pkg@1.2.3?vcs_url=git"), {
      ecosystem: "npm", name: "@scope/pkg", version: "1.2.3",
    });
    assert.equal(purlToOsvPackage("pkg:pypi/requests@2.31.0"), null);
    assert.equal(purlToOsvPackage("pkg:npm/%ZZ@1.0.0"), null);
    assert.equal(purlToOsvPackage("pkg:npm/no-version"), null);
    assert.equal(purlToOsvPackage(""), null);
  });

  it("tracks dropped components with distinct reasons", () => {
    const { queryable, unscannable } = classifySbomComponents([
      { name: "lodash", version: "4.17.21", purl: "pkg:npm/lodash@4.17.21" },
      { name: "requests", version: "2.31.0", purl: "pkg:pypi/requests@2.31.0" },
      { name: "no-purl", version: "1.0.0" },
      { name: "bad-enc", version: "1.0.0", purl: "pkg:npm/%ZZ@1.0.0" },
    ]);
    assert.equal(queryable.length, 1);
    assert.equal(unscannable.length, 3);
    assert.deepEqual(
      unscannable.map((u) => u.reason),
      ["unsupported-purl-ecosystem", "missing-purl", "malformed-purl"]
    );
  });
});

describe("R15 verify-security runOne — unscannable components never pass", () => {
  it("allows zero-dependency pass ONLY when components array is genuinely empty", async () => {
    const { dir, repo, version, fetchOpts } = stageSecurityWorkspace({ components: [] });
    const origCwd = process.cwd();
    process.chdir(dir);
    try {
      const r = await runOne({ repo, version, sign: false, fetchOpts });
      assert.equal(r.result, "pass");
      assert.equal(r.reason, "no deps");
    } finally {
      process.chdir(origCwd);
    }
  });

  it("downgrades all-PyPI or missing-PURL SBOM to unscored (never pass)", async () => {
    const { dir, repo, version, fetchOpts } = stageSecurityWorkspace({
      components: [
        { name: "requests", version: "2.31.0", purl: "pkg:pypi/requests@2.31.0" },
        { name: "mystery", version: "0.1.0" },
      ],
    });
    const outPath = path.join(dir, "out.jsonl");
    const origCwd = process.cwd();
    process.chdir(dir);
    try {
      const r = await runOne({ repo, version, sign: false, out: outPath, fetchOpts });
      assert.equal(r.result, "unscored");
      assert.equal(r.reason, "unscannable sbom components");
      assert.equal(r.unscannable.length, 2);
      const ev = JSON.parse(fs.readFileSync(outPath, "utf8").trim());
      assert.equal(ev.attestations[0].uri, "repomesh:attestor:security.scan:unscored");
    } finally {
      process.chdir(origCwd);
    }
  });

  it("downgrades mixed clean npm + PyPI SBOM to unscored (incomplete scan)", async () => {
    const { dir, repo, version, fetchOpts } = stageSecurityWorkspace({
      components: [
        { name: "lodash", version: "4.17.21", purl: "pkg:npm/lodash@4.17.21" },
        { name: "requests", version: "2.31.0", purl: "pkg:pypi/requests@2.31.0" },
      ],
    });
    const origCwd = process.cwd();
    process.chdir(dir);
    try {
      const r = await runOne({
        repo,
        version,
        sign: false,
        fetchOpts,
        osvOpts: {
          fetchImpl: async () => new Response(JSON.stringify({ vulns: [] }), { status: 200 }),
          cache: new OsvCache(),
        },
      });
      assert.equal(r.result, "unscored", "partial scan with dropped PyPI component must be unscored");
      assert.equal(r.unscannable.length, 1);
      assert.match(r.reason, /unscannable/);
    } finally {
      process.chdir(origCwd);
    }
  });

  it("keeps real critical CVE as fail even when unscannable components are also present", async () => {
    const { dir, repo, version, fetchOpts } = stageSecurityWorkspace({
      components: [
        { name: "evil-pkg", version: "1.0.0", purl: "pkg:npm/evil-pkg@1.0.0" },
        { name: "requests", version: "2.31.0", purl: "pkg:pypi/requests@2.31.0" },
      ],
    });
    const origCwd = process.cwd();
    process.chdir(dir);
    try {
      const r = await runOne({
        repo,
        version,
        sign: false,
        fetchOpts,
        osvOpts: {
          fetchImpl: async () => new Response(JSON.stringify({
            vulns: [{ id: "GHSA-crit-0001", database_specific: { severity: "CRITICAL" } }],
          }), { status: 200 }),
          cache: new OsvCache(),
        },
      });
      assert.equal(r.result, "fail", "real critical vuln must not be hidden by unscannable components");
      assert.equal(r.unscannable.length, 1);
      assert.match(r.reason, /ADDITIONALLY 1 SBOM component\(s\) were unscannable/);
    } finally {
      process.chdir(origCwd);
    }
  });
});
