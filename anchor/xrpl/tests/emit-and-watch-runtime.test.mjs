// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Runtime coverage tests for anchor/xrpl/scripts/emit-anchor-event.mjs and
// anchor/xrpl/scripts/watch.mjs (100% offline — zero live XRPL or network).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  fetchJson,
  normalizeReleaseTag,
  readBuildVersion,
  runWatch,
} from "../scripts/watch.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");
const EMIT_SCRIPT = path.join(HERE, "..", "scripts", "emit-anchor-event.mjs");

function makeAnchorFixtures(overrides = {}) {
  const root = "a".repeat(64);
  const manifestHash = "b".repeat(64);
  const partitionId = "since:2026-06-01T00:00:00.000Z";
  const anchorResult = {
    ok: true,
    txHash: "F".repeat(64),
    network: "mainnet",
    walletAddress: "rJmh6kBzcaAPdiQNMCxS3i548fn95ByN8W",
    partitionId,
    root,
    manifestHash,
    close_time_iso: "2026-06-02T00:00:00.000Z",
    ledger_index: 98765432,
    ...(overrides.result || {}),
  };
  const partitionRoot = {
    partitionId,
    partitionStart: "2026-06-01T00:00:00.000Z",
    partitionEnd: "2026-06-02T00:00:00.000Z",
    eventCount: 5,
    root,
    manifestHash,
    manifestPath: "anchor/xrpl/manifests/since-2026-06-01.json",
    algo: "sha256-merkle-v2",
    prev: "c".repeat(64),
    range: ["1".repeat(64), "2".repeat(64)],
    ...(overrides.rootData || {}),
  };
  return { anchorResult, partitionRoot };
}

function runEmitCli(anchorDir, extraArgs = [], envOverrides = {}) {
  const env = { ...process.env, ...envOverrides };
  if (!("REPOMESH_SIGNING_KEY" in envOverrides)) {
    delete env.REPOMESH_SIGNING_KEY;
  }
  return spawnSync(
    process.execPath,
    [EMIT_SCRIPT, "--anchor-dir", anchorDir, ...extraArgs],
    { cwd: REPO_ROOT, encoding: "utf8", env },
  );
}

describe("emit-anchor-event.mjs runtime CLI paths", () => {
  it("exits 1 when anchor-result.json or partition-root.json is missing", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-emit-missing-"));
    try {
      const r1 = runEmitCli(tmpDir);
      assert.equal(r1.status, 1);
      assert.match(r1.stderr, /Failed to read anchor-result\.json/);

      const { anchorResult } = makeAnchorFixtures();
      fs.writeFileSync(path.join(tmpDir, "anchor-result.json"), JSON.stringify(anchorResult), "utf8");
      const r2 = runEmitCli(tmpDir);
      assert.equal(r2.status, 1);
      assert.match(r2.stderr, /Failed to read partition-root\.json/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("exits 1 when anchor-result.json has ok=false or disagrees with partition-root.json", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-emit-bad-"));
    try {
      const { anchorResult, partitionRoot } = makeAnchorFixtures({
        result: { ok: false },
      });
      fs.writeFileSync(path.join(tmpDir, "anchor-result.json"), JSON.stringify(anchorResult), "utf8");
      fs.writeFileSync(path.join(tmpDir, "partition-root.json"), JSON.stringify(partitionRoot), "utf8");

      const rNotOk = runEmitCli(tmpDir);
      assert.equal(rNotOk.status, 1);
      assert.match(rNotOk.stderr, /Anchor tx failed/);

      // ok=true but root mismatch
      fs.writeFileSync(
        path.join(tmpDir, "anchor-result.json"),
        JSON.stringify({ ...anchorResult, ok: true, root: "9".repeat(64) }),
        "utf8",
      );
      const rMismatch = runEmitCli(tmpDir);
      assert.equal(rMismatch.status, 1);
      assert.match(rMismatch.stderr, /Refusing to emit/);
      assert.match(rMismatch.stderr, /Merkle root mismatch/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("emits an unsigned event to stdout and --output with mainnet explorer URI and close-time", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-emit-unsigned-"));
    try {
      const { anchorResult, partitionRoot } = makeAnchorFixtures();
      fs.writeFileSync(path.join(tmpDir, "anchor-result.json"), JSON.stringify(anchorResult), "utf8");
      fs.writeFileSync(path.join(tmpDir, "partition-root.json"), JSON.stringify(partitionRoot), "utf8");

      const outPath = path.join(tmpDir, "events.jsonl");
      const rOut = runEmitCli(tmpDir, ["--output", outPath]);
      assert.equal(rOut.status, 0, rOut.stderr);
      assert.match(rOut.stdout, /Anchor event emitted: partition=/);
      assert.match(rOut.stdout, /https:\/\/livenet\.xrpl\.org\/transactions\//);
      assert.match(rOut.stdout, /On-chain close-time: 2026-06-02T00:00:00\.000Z/);
      assert.match(rOut.stdout, /Written to:/);

      const lines = fs.readFileSync(outPath, "utf8").trim().split("\n");
      assert.equal(lines.length, 1);
      const ev = JSON.parse(lines[0]);
      assert.equal(ev.type, "AttestationPublished");
      assert.equal(ev.attestations[0].type, "ledger.anchor");
      assert.equal(ev.artifacts[0].uri, `https://livenet.xrpl.org/transactions/${anchorResult.txHash}`);

      // Also test without --output and without close_time_iso
      const noClose = { ...anchorResult };
      delete noClose.close_time_iso;
      delete noClose.ledger_index;
      fs.writeFileSync(path.join(tmpDir, "anchor-result.json"), JSON.stringify(noClose), "utf8");
      const rNoOut = runEmitCli(tmpDir);
      assert.equal(rNoOut.status, 0, rNoOut.stderr);
      assert.doesNotMatch(rNoOut.stdout, /On-chain close-time:/);
      assert.doesNotMatch(rNoOut.stdout, /Written to:/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("signs an anchor event with --sign --signing-key and wraps malformed PEM failures cleanly", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-emit-sign-"));
    try {
      const { anchorResult, partitionRoot } = makeAnchorFixtures();
      fs.writeFileSync(path.join(tmpDir, "anchor-result.json"), JSON.stringify(anchorResult), "utf8");
      fs.writeFileSync(path.join(tmpDir, "partition-root.json"), JSON.stringify(partitionRoot), "utf8");

      const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
      const keyPath = path.join(tmpDir, "anchor.pem");
      fs.writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }), "utf8");
      const outPath = path.join(tmpDir, "signed.jsonl");

      const rSigned = runEmitCli(
        tmpDir,
        ["--sign", "--signing-key", keyPath, "--output", outPath],
        { REPOMESH_KEY_ID: "ci-anchor-test-2026" },
      );
      assert.equal(rSigned.status, 0, rSigned.stderr);
      const ev = JSON.parse(fs.readFileSync(outPath, "utf8").trim());
      assert.equal(ev.signature.keyId, "ci-anchor-test-2026");
      assert.match(ev.signature.canonicalHash, /^[0-9a-f]{64}$/);
      const verified = crypto.verify(
        null,
        Buffer.from(ev.signature.canonicalHash, "hex"),
        publicKey,
        Buffer.from(ev.signature.value, "base64"),
      );
      assert.equal(verified, true, "emitted anchor event signature must verify");

      // Malformed PEM must surface structured STGB-ANCHOR-003 message and exit 1
      const badKeyPath = path.join(tmpDir, "bad.pem");
      fs.writeFileSync(badKeyPath, "NOT A VALID PEM KEY", "utf8");
      const rBad = runEmitCli(tmpDir, ["--sign", "--signing-key", badKeyPath]);
      assert.equal(rBad.status, 1);
      assert.match(rBad.stderr, /failed to sign anchor event:/);
      assert.match(rBad.stderr, /Check the signing key/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("watch.mjs offline runtime paths (fetchJson, readBuildVersion, runWatch)", () => {
  it("normalizeReleaseTag handles null, undefined, plain, and v-prefixed tags", () => {
    assert.equal(normalizeReleaseTag(null), "");
    assert.equal(normalizeReleaseTag(undefined), "");
    assert.equal(normalizeReleaseTag("3.4.0"), "3.4.0");
    assert.equal(normalizeReleaseTag("v3.5.0"), "3.5.0");
  });

  it("fetchJson returns parsed JSON on 200 and throws status error on non-OK response", async () => {
    const okData = await fetchJson("https://example.test/ok", async () => ({
      ok: true,
      status: 200,
      json: async () => ({ tag_name: "v3.4.0" }),
    }));
    assert.deepEqual(okData, { tag_name: "v3.4.0" });

    await assert.rejects(
      () => fetchJson("https://example.test/fail", async () => ({ ok: false, status: 503 })),
      /https:\/\/example\.test\/fail returned 503/,
    );
  });

  it("readBuildVersion returns buildVersion, handles null buildVersion, connect errors, and disconnect errors", async () => {
    let disconnected = 0;
    const ok = await readBuildVersion("wss://fixture.test", async () => ({
      buildVersion: "3.4.0",
      async connect() {},
      async disconnect() { disconnected++; },
    }));
    assert.deepEqual(ok, { buildVersion: "3.4.0", error: null });
    assert.equal(disconnected, 1);

    const noVer = await readBuildVersion("wss://fixture.test", async () => ({
      async connect() {},
      async disconnect() {},
    }));
    assert.deepEqual(noVer, { buildVersion: null, error: null });

    const errRes = await readBuildVersion("wss://fixture.test", async () => ({
      async connect() { throw new Error("ECONNREFUSED"); },
      async disconnect() { throw new Error("already closed"); },
    }));
    assert.deepEqual(errRes, { buildVersion: null, error: "ECONNREFUSED" });
  });

  it("runWatch reports clean baseline match, drift, malformed amendment payloads, and fetch errors", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-watch-run-"));
    try {
      const baselinePath = path.join(tmpDir, "watch-baseline.json");
      const configPath = path.join(tmpDir, "config.json");
      fs.writeFileSync(baselinePath, JSON.stringify({
        rippledLatest: "3.4.0",
        warnFloor: "3.4.0",
        batchEnabled: false,
        sponsorEnabled: false,
      }), "utf8");
      fs.writeFileSync(configPath, JSON.stringify({
        rippledUrl: "wss://fixture.xrpl.test",
      }), "utf8");

      const makeFetch = ({ tag = "v3.4.0", batch = false, sponsor = false } = {}) => async (url) => {
        if (url.includes("releases/latest")) return { ok: true, status: 200, json: async () => ({ tag_name: tag }) };
        if (url.includes("BatchV1_1")) return { ok: true, status: 200, json: async () => ({ enabled: batch }) };
        if (url.includes("Sponsor")) return { ok: true, status: 200, json: async () => ({ enabled: sponsor }) };
        return { ok: false, status: 404 };
      };
      const makeClient = (buildVersion) => async () => ({
        buildVersion,
        async connect() {},
        async disconnect() {},
      });

      // Clean match
      const clean = await runWatch({
        baselinePath,
        configPath,
        fetchImpl: makeFetch(),
        clientFactory: makeClient("3.4.0"),
      });
      assert.equal(clean.changed, false);
      assert.deepEqual(clean.reasons, []);
      assert.equal(clean.buildWarning, null);
      assert.equal(clean.live.wsUrl, "wss://fixture.xrpl.test");

      // Drift on all 3 axes + below floor buildWarning + wsUrl override
      const drifted = await runWatch({
        baselinePath,
        configPath,
        wsUrl: "wss://override.xrpl.test",
        fetchImpl: makeFetch({ tag: "v3.6.0", batch: true, sponsor: true }),
        clientFactory: makeClient("3.2.0"),
      });
      assert.equal(drifted.changed, true);
      assert.equal(drifted.reasons.length, 3);
      assert.match(drifted.buildWarning, /below the RepoMesh floor/);
      assert.equal(drifted.live.wsUrl, "wss://override.xrpl.test");

      // Malformed amendment payload (non-boolean enabled)
      await assert.rejects(
        () => runWatch({
          baselinePath,
          configPath,
          fetchImpl: makeFetch({ batch: "yes" }),
          clientFactory: makeClient("3.4.0"),
        }),
        /amendment payload did not include an enabled boolean/,
      );

      // Network / HTTP failure propagation
      await assert.rejects(
        () => runWatch({
          baselinePath,
          configPath,
          fetchImpl: async () => ({ ok: false, status: 502 }),
          clientFactory: makeClient("3.4.0"),
        }),
        /returned 502/,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
