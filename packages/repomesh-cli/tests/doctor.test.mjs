// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R05 + R12 + R22 — Baseline and negative branch coverage for packages/repomesh-cli/src/doctor.mjs.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { doctor, runDoctorChecks } from "../src/doctor.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(HERE, "..", "src", "cli.mjs");

function makePublicPem() {
  const { publicKey } = crypto.generateKeyPairSync("ed25519");
  return publicKey.export({ type: "spki", format: "pem" }).toString().trim();
}

function writeHealthyRepo(dir, { repo = "acme/demo-app", profileId = "open-source", overridesPath = "repomesh.overrides.json" } = {}) {
  fs.writeFileSync(path.join(dir, "node.json"), JSON.stringify({
    id: repo,
    kind: "compute",
    description: "Demo tool",
    provides: ["demo.v1"],
    consumes: [],
    interfaces: [{ name: "demo-cli", version: "v1", schemaPath: "./schemas/demo.v1.json" }],
    invariants: { deterministicBuild: true, signedReleases: true, semver: true, changelog: true },
    maintainers: [{ name: "acme", keyId: "ci-demo-2026", publicKey: makePublicPem(), contact: "dev@example.com" }],
  }, null, 2));
  fs.writeFileSync(path.join(dir, "repomesh.profile.json"), JSON.stringify({
    profileId,
    profileVersion: "v1",
    overridesPath,
  }, null, 2));
  const resolvedOv = path.resolve(dir, overridesPath);
  if (resolvedOv.startsWith(path.resolve(dir) + path.sep)) {
    fs.mkdirSync(path.dirname(resolvedOv), { recursive: true });
    fs.writeFileSync(resolvedOv, JSON.stringify({ license: { allowlistAdd: ["ISC"] } }, null, 2));
  }
  const wfDir = path.join(dir, ".github", "workflows");
  fs.mkdirSync(wfDir, { recursive: true });
  fs.writeFileSync(path.join(wfDir, "repomesh-broadcast.yml"), 'env:\n  REPOMESH_KEY_ID: "ci-demo-2026"\n  REPOMESH_LEDGER_REPO: "mcp-tool-shop-org/repomesh"\n');
  fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules/\nrepomesh-keys/\n");
}

describe("doctor.mjs: fresh repo, healthy integration, and negative diagnostics", () => {
  it("detects a fresh repo (no node.json) in both JSON and human modes", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repomesh-doc-fresh-"));
    const origLog = console.log;
    let out = "";
    console.log = (m) => { out += String(m) + "\n"; };
    try {
      await doctor({ dir, json: true });
      assert.equal(JSON.parse(out.trim()).fresh, true);

      out = "";
      await doctor({ dir, json: false });
      assert.match(out, /No repomesh configuration found/);
    } finally {
      console.log = origLog;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("passes all 5 checks for a valid RepoMesh repo (human & JSON) including custom overridesPath", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repomesh-doc-ok-"));
    const origLog = console.log;
    let out = "";
    console.log = (m) => { out += String(m) + "\n"; };
    try {
      writeHealthyRepo(dir, { overridesPath: "config/overrides.json" });
      await doctor({ dir, repo: "acme/demo-app", json: true });
      const parsed = JSON.parse(out);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.checks.length, 5);
      assert.ok(parsed.checks.every((c) => c.ok));

      out = "";
      await doctor({ dir, repo: "acme/demo-app", json: false });
      assert.match(out, /All checks passed/);
    } finally {
      console.log = origLog;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("surfaces warnings for threshold-weakening overrides, missing workflow env vars, and missing public keys", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repomesh-doc-warn-"));
    try {
      writeHealthyRepo(dir, { profileId: "regulated" });
      fs.writeFileSync(path.join(dir, "repomesh.overrides.json"), JSON.stringify({
        license: { treatUnknownAs: "pass" },
        security: { failOnSeverities: ["critical"] },
      }, null, 2));
      fs.writeFileSync(path.join(dir, ".github", "workflows", "repomesh-broadcast.yml"), "name: minimal\n");
      const report = runDoctorChecks({ dir });
      assert.equal(report.ok, true);
      const ovCheck = report.checks.find((c) => c.name === "repomesh.overrides.json");
      assert.ok(ovCheck.warnings.some((w) => /license\.treatUnknownAs/.test(w)));
      assert.ok(ovCheck.warnings.some((w) => /security\.failOnSeverities/.test(w)));
      const wfCheck = report.checks.find((c) => c.name === "repomesh-broadcast.yml");
      assert.ok(wfCheck.warnings.some((w) => /REPOMESH_KEY_ID/.test(w)));
      assert.ok(wfCheck.warnings.some((w) => /REPOMESH_LEDGER_REPO/.test(w)));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails on schema errors, repo mismatch/traversal, traversal overridesPath, missing workflow, and missing .gitignore", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repomesh-doc-fail-"));
    try {
      writeHealthyRepo(dir);

      // Repo mismatch
      let rep = runDoctorChecks({ dir, repo: "other/repo" });
      assert.equal(rep.ok, false);
      assert.match(rep.checks.find((c) => c.name === "node.json").message, /does not match/);

      // Traversal --repo
      rep = runDoctorChecks({ dir, repo: "../escape" });
      assert.equal(rep.ok, false);
      assert.match(rep.checks.find((c) => c.name === "node.json").message, /Invalid --repo/);

      // Traversal overridesPath + missing workflow + .gitignore missing repomesh-keys/
      fs.writeFileSync(path.join(dir, "repomesh.profile.json"), JSON.stringify({
        profileId: "open-source", profileVersion: "v1", overridesPath: "../../outside.json",
      }));
      fs.rmSync(path.join(dir, ".github"), { recursive: true, force: true });
      fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n");
      rep = runDoctorChecks({ dir });
      assert.equal(rep.ok, false);
      assert.equal(rep.checks.find((c) => c.name === "repomesh.overrides.json").ok, false);
      assert.match(rep.checks.find((c) => c.name === "repomesh.overrides.json").message, /escapes/);
      assert.equal(rep.checks.find((c) => c.name === "repomesh-broadcast.yml").ok, false);
      assert.equal(rep.checks.find((c) => c.name === ".gitignore (repomesh-keys/)").ok, false);

      // Schema-invalid node.json, traversal profileId, schema-invalid overrides, missing .gitignore
      fs.writeFileSync(path.join(dir, "node.json"), JSON.stringify({ id: "bad" }));
      fs.writeFileSync(path.join(dir, "repomesh.profile.json"), JSON.stringify({ profileId: "../bad", profileVersion: "v1" }));
      fs.writeFileSync(path.join(dir, "repomesh.overrides.json"), JSON.stringify({ unknownKey: true }));
      fs.rmSync(path.join(dir, ".gitignore"));
      rep = runDoctorChecks({ dir });
      assert.equal(rep.ok, false);
      assert.equal(rep.checks.find((c) => c.name === "node.json").ok, false);
      assert.equal(rep.checks.find((c) => c.name === "repomesh.profile.json").ok, false);
      assert.equal(rep.checks.find((c) => c.name === "repomesh.overrides.json").ok, false);
      assert.equal(rep.checks.find((c) => c.name === ".gitignore (repomesh-keys/)").ok, false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("CLI `repomesh doctor` exits 0 when healthy and 1 when checks fail", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repomesh-doc-cli-"));
    try {
      writeHealthyRepo(dir);
      const okRun = spawnSync(process.execPath, [CLI_PATH, "doctor", "--dir", dir, "--repo", "acme/demo-app", "--json"], {
        encoding: "utf8",
      });
      assert.equal(okRun.status, 0, okRun.stderr);
      assert.equal(JSON.parse(okRun.stdout).ok, true);

      // Break .gitignore -> exit 1 in human mode
      fs.rmSync(path.join(dir, ".gitignore"));
      const badRun = spawnSync(process.execPath, [CLI_PATH, "doctor", "--dir", dir], { encoding: "utf8" });
      assert.equal(badRun.status, 1);
      assert.match(badRun.stdout, /Some checks failed/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
