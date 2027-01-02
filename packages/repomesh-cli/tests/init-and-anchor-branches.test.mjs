// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Branch coverage tests for CLI init (--second-key, profiles, JSON/human output, error exits),
// mode.mjs checkout guard, and anchor watch/emit helpers.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  init,
  deriveKeygenAdvisory,
  normalizeCapability,
  normalizeDefaultKeyId,
  validateNodeJson,
} from "../src/init.mjs";
import { runDoctorChecks } from "../src/doctor.mjs";
import { verifyAnchorTx } from "../src/verify/verify-anchor.mjs";
import { BUNDLED_TRUSTED_ANCHOR_ACCOUNTS } from "../src/remote-defaults.mjs";
import { watchDiff } from "../../../anchor/xrpl/scripts/watch.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");
const CLI_ENTRY = path.join(REPO_ROOT, "packages", "repomesh-cli", "src", "cli.mjs");

describe("CLI init.mjs single-key, --second-key, profiles, and error branches", () => {
  it("runs init in human and json modes with single key and --second-key, and re-runs idempotently", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-cli-init-"));
    const origLog = console.log;
    const origErr = console.error;
    const logs = [];
    console.log = (m) => logs.push(String(m));
    console.error = () => {};
    try {
      const target1 = path.join(tmpDir, "repo-human");
      fs.mkdirSync(target1, { recursive: true });
      await init({
        repo: "acme/demo-app",
        profile: "open-source",
        dir: target1,
        noPr: true,
        json: false,
      });
      assert.ok(fs.existsSync(path.join(target1, "node.json")));
      assert.ok(fs.existsSync(path.join(target1, "repomesh.profile.json")));
      assert.ok(fs.existsSync(path.join(target1, "repomesh.overrides.json")));
      assert.ok(fs.existsSync(path.join(target1, ".github", "workflows", "repomesh-broadcast.yml")));

      // Re-run on existing directory (exercises existing node.json + existing key + existing workflow branches)
      await init({
        repo: "acme/demo-app",
        profile: "regulated",
        dir: target1,
        secondKey: true,
        secondKeyId: "ci-demo-app-backup",
        noPr: true,
        json: true,
      });
      const updatedNode = JSON.parse(fs.readFileSync(path.join(target1, "node.json"), "utf8"));
      assert.ok(updatedNode.maintainers.length >= 2);
      assert.equal(deriveKeygenAdvisory(updatedNode).advise, false);

      // Fresh dir with --second-key and --json
      const target2 = path.join(tmpDir, "repo-dual");
      fs.mkdirSync(target2, { recursive: true });
      await init({
        repo: "acme/dual-key",
        profile: "baseline",
        dir: target2,
        secondKey: true,
        noPr: true,
        json: true,
      });
      const dualNode = JSON.parse(fs.readFileSync(path.join(target2, "node.json"), "utf8"));
      assert.equal(dualNode.maintainers.length, 2);
    } finally {
      console.log = origLog;
      console.error = origErr;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("exits non-zero on invalid --repo format or invalid --profile via CLI", () => {
    const badRepo = spawnSync(process.execPath, [CLI_ENTRY, "init", "--repo", "not-a-slug"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.notEqual(badRepo.status, 0);

    const badProfile = spawnSync(
      process.execPath,
      [CLI_ENTRY, "init", "--repo", "acme/app", "--profile", "invalid-prof"],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    assert.notEqual(badProfile.status, 0);
  });

  it("deriveKeygenAdvisory flags 0/1 active keys and ignores revoked keys", () => {
    assert.equal(deriveKeygenAdvisory(null).advise, true);
    assert.equal(
      deriveKeygenAdvisory({
        maintainers: [
          { keyId: "k1" },
          { keyId: "k2", revokedAt: "2026-06-01T00:00:00Z" },
        ],
      }).activeKeyCount,
      1,
    );
  });

  it("07739cd1: generates schema-valid node.json passing doctor for mixed-case and digit-leading repo names", async () => {
    assert.equal(normalizeCapability("MyCoolApp", 1), "mycoolapp.v1");
    assert.equal(normalizeCapability("123Service", 1), "node-123service.v1");
    assert.equal(normalizeCapability("___", 2), "node.v2");
    assert.equal(normalizeDefaultKeyId("MyCoolApp", 2027), "ci-mycoolapp-2027");
    assert.equal(normalizeDefaultKeyId("123Service", 2027), "ci-123service-2027");

    assert.notEqual(validateNodeJson({ id: "acme/app", description: "" }), null);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-cli-init-schema-"));
    const origLog = console.log;
    const origErr = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      for (const repo of ["Acme/MyCoolApp", "Acme/123Service"]) {
        const dir = path.join(tmpDir, repo.replace("/", "_"));
        fs.mkdirSync(dir, { recursive: true });
        await init({ repo, profile: "open-source", dir, noPr: true, json: true });
        const node = JSON.parse(fs.readFileSync(path.join(dir, "node.json"), "utf8"));
        assert.ok(node.description.length > 0, `${repo}: description must be non-empty`);
        assert.equal(validateNodeJson(node), null, `${repo}: generated node.json must pass schema validation`);
        const report = runDoctorChecks({ dir, repo });
        assert.equal(report.ok, true, `${repo}: repomesh doctor must pass on initialized repo: ${JSON.stringify(report.checks)}`);
      }
    } finally {
      console.log = origLog;
      console.error = origErr;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("07739cd1: rejects invalid --key-id via CLI without writing node.json", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-cli-bad-keyid-"));
    try {
      const res = spawnSync(
        process.execPath,
        [CLI_ENTRY, "init", "--repo", "acme/app", "--dir", tmpDir, "--key-id", "INVALID_UPPER", "--no-pr"],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      assert.notEqual(res.status, 0);
      assert.equal(fs.existsSync(path.join(tmpDir, "node.json")), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("[e6db880c] writes primary private.pem with owner-only mode 0600 and keysDir with mode 0700", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-cli-init-perms-"));
    const origLog = console.log;
    const origErr = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      await init({ repo: "acme/perm-app", profile: "open-source", dir: tmpDir, noPr: true, json: true });
      const keysDir = path.join(tmpDir, "repomesh-keys", "acme-perm-app");
      const privPath = path.join(keysDir, "private.pem");
      assert.ok(fs.existsSync(privPath));
      if (process.platform !== "win32") {
        assert.equal(fs.statSync(privPath).mode & 0o777, 0o600, "primary private.pem must be mode 0600");
        assert.equal(fs.statSync(keysDir).mode & 0o777, 0o700, "keysDir must be mode 0700");
      }
      const initSrc = fs.readFileSync(path.join(REPO_ROOT, "packages", "repomesh-cli", "src", "init.mjs"), "utf8");
      assert.match(initSrc, /writeFileSync\(privatePath,\s*privatePem,\s*\{\s*encoding:\s*"utf8",\s*mode:\s*0o600\s*\}\)/);
      assert.match(initSrc, /mkdirSync\(keysDir,\s*\{\s*recursive:\s*true,\s*mode:\s*0o700\s*\}\)/);
    } finally {
      console.log = origLog;
      console.error = origErr;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("watch.mjs all drift branches (rippled, BatchV1_1, Sponsor)", () => {
  it("reports Sponsor enabled drift in addition to rippled and BatchV1_1", () => {
    const diff = watchDiff(
      { rippledLatest: "3.4.0", warnFloor: "3.4.0", batchEnabled: false, sponsorEnabled: false },
      { rippledLatest: "3.5.0", batchEnabled: true, sponsorEnabled: true, buildVersion: "3.5.0" },
    );
    assert.equal(diff.reasons.length, 3);
    assert.equal(diff.buildWarning, null);
  });
});

describe("CLI verifyAnchorTx mocked-XRPL branch coverage", () => {
  const TRUSTED_ACCT = BUNDLED_TRUSTED_ANCHOR_ACCOUNTS[0];
  const hex = (s) => Buffer.from(s, "utf8").toString("hex");
  const mockClientFor = (result) => async () => ({
    connect: async () => {},
    disconnect: async () => {},
    request: async () => ({ result }),
  });

  it("rejects unvalidated tx, non-tesSUCCESS, untrusted account, missing/malformed memo, and memo expectation mismatches", async () => {
    const validMemoObj = { p: "genesis", r: "a".repeat(64), h: "b".repeat(64), c: 8, a: "sha256-merkle-v2" };
    const memoEntry = { Memo: { MemoType: hex("repomesh-anchor-v1"), MemoData: hex(JSON.stringify(validMemoObj)) } };

    // unvalidated
    let r = await verifyAnchorTx({
      tx: "TX1",
      network: "testnet",
      clientFactory: mockClientFor({ validated: false, Account: TRUSTED_ACCT }),
    });
    assert.equal(r.ok, false);
    assert.match(r.reason, /not validated/);

    // non-tesSUCCESS
    r = await verifyAnchorTx({
      tx: "TX2",
      network: "testnet",
      clientFactory: mockClientFor({ validated: true, meta: { TransactionResult: "tecUNFUNDED" }, Account: TRUSTED_ACCT }),
    });
    assert.equal(r.ok, false);
    assert.match(r.reason, /tecUNFUNDED/);

    // untrusted account
    r = await verifyAnchorTx({
      tx: "TX3",
      network: "testnet",
      clientFactory: mockClientFor({ validated: true, meta: { TransactionResult: "tesSUCCESS" }, Account: "rUntrusted123" }),
    });
    assert.equal(r.ok, false);
    assert.match(r.reason, /not in the trusted/);

    // missing memo
    r = await verifyAnchorTx({
      tx: "TX4",
      network: "testnet",
      clientFactory: mockClientFor({ validated: true, meta: { TransactionResult: "tesSUCCESS" }, Account: TRUSTED_ACCT, Memos: [] }),
    });
    assert.equal(r.ok, false);
    assert.match(r.reason, /no repomesh-anchor-v1 memo/);

    // malformed memo JSON
    r = await verifyAnchorTx({
      tx: "TX5",
      network: "testnet",
      clientFactory: mockClientFor({
        validated: true,
        meta: { TransactionResult: "tesSUCCESS" },
        Account: TRUSTED_ACCT,
        Memos: [{ Memo: { MemoType: hex("repomesh-anchor-v1"), MemoData: hex("{bad") } }],
      }),
    });
    assert.equal(r.ok, false);
    assert.match(r.reason, /failed to parse memo/);

    // invalid memo structure
    r = await verifyAnchorTx({
      tx: "TX6",
      network: "testnet",
      clientFactory: mockClientFor({
        validated: true,
        meta: { TransactionResult: "tesSUCCESS" },
        Account: TRUSTED_ACCT,
        Memos: [{ Memo: { MemoType: hex("repomesh-anchor-v1"), MemoData: hex(JSON.stringify({ p: 123 })) } }],
      }),
    });
    assert.equal(r.ok, false);
    assert.match(r.reason, /invalid memo structure/);

    // valid tx + expect mismatches + expect match with closeTime
    const okTx = {
      validated: true,
      meta: { TransactionResult: "tesSUCCESS" },
      Account: TRUSTED_ACCT,
      date: 800000000,
      Memos: [memoEntry],
    };
    assert.equal((await verifyAnchorTx({ tx: "TX7", network: "testnet", expect: { r: "0".repeat(64) }, clientFactory: mockClientFor(okTx) })).ok, false);
    assert.equal((await verifyAnchorTx({ tx: "TX7", network: "testnet", expect: { h: "0".repeat(64) }, clientFactory: mockClientFor(okTx) })).ok, false);
    assert.equal((await verifyAnchorTx({ tx: "TX7", network: "testnet", expect: { c: 999 }, clientFactory: mockClientFor(okTx) })).ok, false);

    const pass = await verifyAnchorTx({
      tx: "TX7",
      network: "testnet",
      opts: { local: true, root: REPO_ROOT },
      expect: { r: validMemoObj.r, h: validMemoObj.h, c: 8 },
      clientFactory: mockClientFor(okTx),
    });
    assert.equal(pass.ok, true);
    assert.ok(pass.closeTime instanceof Date);

    // network error surfaces clean networkError flag
    await assert.rejects(
      () =>
        verifyAnchorTx({
          tx: "TX8",
          network: "testnet",
          clientFactory: async () => ({
            connect: async () => { throw new Error("ECONNREFUSED"); },
            disconnect: async () => {},
          }),
        }),
      (err) => err.networkError === true && Boolean(err.hint),
    );
  });
});
