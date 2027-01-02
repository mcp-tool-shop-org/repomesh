// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Branch coverage suite for CLI verification error paths (Insight 703470b8):
//   - verify-context.mjs: XRPL connection failure cleanup, failed RPC cache eviction, close() error tolerance
//   - verify-anchor.mjs: empty ledger, empty leaves, count mismatch, manifestHash mismatch,
//     human-mode error/PASS/prev-chain paths, pooled XRPL network error, and remote mode
//   - verify-all.mjs: missing inputs, malformed/empty manifests, missing trust.json,
//     all trust.json shapes, empty ledger, remote ledger error, and CLI error/warning wrappers.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { canonicalize } from "../src/verify/canonicalize.mjs";
import { merkleRootHex } from "../src/verify/merkle.mjs";
import { createVerifyContext, mapBounded } from "../src/verify/verify-context.mjs";
import { verifyAnchor } from "../src/verify/verify-anchor.mjs";
import { computeVerifyAllResult, verifyAll } from "../src/verify/verify-all.mjs";
import { BUNDLED_TRUSTED_ANCHOR_ACCOUNTS } from "../src/remote-defaults.mjs";

const TRUSTED = BUNDLED_TRUSTED_ANCHOR_ACCOUNTS[0];

function strToHex(s) {
  return Buffer.from(s, "utf8").toString("hex").toUpperCase();
}

function makeAnchorFixture(rootDir, opts = {}) {
  fs.mkdirSync(path.join(rootDir, "ledger", "events"), { recursive: true });
  fs.mkdirSync(path.join(rootDir, "registry"), { recursive: true });
  fs.mkdirSync(path.join(rootDir, "schemas"), { recursive: true });
  fs.mkdirSync(path.join(rootDir, "anchor", "xrpl"), { recursive: true });
  fs.writeFileSync(
    path.join(rootDir, "anchor", "xrpl", "config.json"),
    JSON.stringify({ network: "testnet", rippledUrl: "wss://fixture.xrpl.test", trustedAnchorAccounts: [TRUSTED] }),
    "utf8",
  );

  const leaf = crypto.createHash("sha256").update(opts.leafSeed || "leaf-1").digest("hex");
  const ev = {
    type: "ReleasePublished",
    repo: "org/app",
    version: "1.0.0",
    commit: "abcdef0",
    timestamp: opts.timestamp || "2026-06-01T00:00:00Z",
    artifacts: [{ name: "a", sha256: "a".repeat(64), uri: "x" }],
    attestations: [],
    signature: { alg: "ed25519", keyId: "k", value: "AA==", canonicalHash: leaf },
  };
  const extraEvents = opts.extraEvents || [];
  const allEvents = opts.emptyLedger ? [] : [ev, ...extraEvents];
  if (!opts.omitLedgerFile) {
    fs.writeFileSync(
      path.join(rootDir, "ledger", "events", "events.jsonl"),
      allEvents.map((e) => JSON.stringify(e)).join("\n") + (allEvents.length ? "\n" : ""),
      "utf8",
    );
  }

  const root = merkleRootHex([leaf]);
  const prev = opts.prev ?? null;
  const manifestBase = {
    v: 1,
    algo: "sha256-merkle-v1",
    partitionId: opts.partitionId || "all",
    network: "testnet",
    prev,
    range: [leaf, leaf],
    count: 1,
    root,
  };
  const manifestHash = crypto.createHash("sha256").update(canonicalize(manifestBase), "utf8").digest("hex");
  const memo = {
    v: 1,
    p: opts.partitionId || "all",
    n: "testnet",
    r: opts.memoRoot || root,
    h: opts.memoManifestHash || manifestHash,
    c: opts.memoCount ?? 1,
    pv: prev || "0",
    rg: "0",
    algo: opts.memoAlgo || "sha256-merkle-v1",
  };
  const fakeTxResult = {
    Account: opts.account || TRUSTED,
    validated: opts.validated ?? true,
    meta: { TransactionResult: opts.txResult || "tesSUCCESS" },
    Memos: [{ Memo: { MemoType: strToHex("repomesh-anchor-v1"), MemoData: strToHex(JSON.stringify(memo)) } }],
  };
  return { leaf, root, manifestHash, memo, fakeTxResult, allEvents };
}

async function captureVerifyAnchor(args, cwd) {
  const origExit = process.exit;
  const origCwd = process.cwd;
  const origLog = console.log;
  const origErr = console.error;
  let exitCode = null;
  let out = "";
  let err = "";
  process.exit = (c) => { exitCode = c; throw new Error("__EXIT__"); };
  if (cwd) process.cwd = () => cwd;
  console.log = (m) => { out += `${typeof m === "string" ? m : JSON.stringify(m)}\n`; };
  console.error = (m) => { err += `${typeof m === "string" ? m : JSON.stringify(m)}\n`; };
  try {
    await verifyAnchor(args);
  } catch (e) {
    if (e.message !== "__EXIT__") throw e;
  } finally {
    process.exit = origExit;
    process.cwd = origCwd;
    console.log = origLog;
    console.error = origErr;
  }
  let parsed = null;
  const blobs = out.match(/\{[\s\S]*\}/g);
  if (blobs) {
    try { parsed = JSON.parse(blobs[blobs.length - 1]); } catch {}
  }
  return { exitCode, out, err, parsed };
}

async function captureVerifyAll(args) {
  const origExit = process.exit;
  const origLog = console.log;
  const origErr = console.error;
  let exitCode = null;
  let out = "";
  let err = "";
  process.exit = (c) => { exitCode = c; throw new Error("__EXIT__"); };
  console.log = (m) => { out += `${typeof m === "string" ? m : JSON.stringify(m)}\n`; };
  console.error = (m) => { err += `${typeof m === "string" ? m : JSON.stringify(m)}\n`; };
  try {
    await verifyAll(args);
  } catch (e) {
    if (e.message !== "__EXIT__") throw e;
  } finally {
    process.exit = origExit;
    console.log = origLog;
    console.error = origErr;
  }
  return { exitCode, out, err };
}

describe("verify-context.mjs: XRPL failure cleanup, RPC cache eviction, and close() resilience", () => {
  it("handles non-array / invalid concurrency in mapBounded and createVerifyContext", async () => {
    assert.deepEqual(await mapBounded(null, 2, async (x) => x), []);
    assert.deepEqual(await mapBounded([1, 2, 3], 0, async (x) => x * 2), [2, 4, 6]);
    assert.deepEqual(await mapBounded([1, 2], -5, async (x) => x + 1), [2, 3]);

    const ctxCustom = createVerifyContext({ concurrency: 2 });
    assert.equal(ctxCustom.concurrency, 2);
    const ctxDefault = createVerifyContext({ concurrency: 0 });
    assert.equal(ctxDefault.concurrency, 6);
  });

  it("evicts failed connect from pool, disconnects partial client (swallowing disconnect errors), and allows retry", async () => {
    let connectAttempt = 0;
    let disconnectAttempts = 0;
    const factory = () => ({
      async connect() {
        connectAttempt++;
        if (connectAttempt === 1) throw new Error("handshake timeout");
      },
      async request() {
        return { result: { ok: true } };
      },
      async disconnect() {
        disconnectAttempts++;
        if (disconnectAttempts === 1) throw new Error("disconnect boom");
      },
    });

    const ctx = createVerifyContext({ clientFactory: factory });
    await assert.rejects(() => ctx.xrplPool.getClient("wss://flaky.test"), /handshake timeout/);
    assert.equal(disconnectAttempts, 1, "failed connect must still attempt client.disconnect()");

    // Second attempt must NOT hit a poisoned cache entry and must succeed
    const client = await ctx.xrplPool.getClient("wss://flaky.test");
    assert.ok(client);
    assert.equal(ctx.stats.xrplConnects, 2);

    await ctx.close();
    assert.equal(disconnectAttempts, 2);
  });

  it("evicts failed tx RPC lookup from txCache so a subsequent call retries and succeeds", async () => {
    let reqAttempt = 0;
    const factory = () => ({
      async connect() {},
      async disconnect() {},
      async request() {
        reqAttempt++;
        if (reqAttempt === 1) throw new Error("rippled busy");
        return { result: { validated: true, hash: "TX1" } };
      },
    });

    const ctx = createVerifyContext({ clientFactory: factory });
    try {
      await assert.rejects(() => ctx.xrplPool.fetchTx("wss://rpc.test", "TX1"), /rippled busy/);
      const ok = await ctx.xrplPool.fetchTx("wss://rpc.test", "TX1");
      assert.deepEqual(ok, { validated: true, hash: "TX1" });
      assert.equal(ctx.stats.xrplTxRequests, 2);
    } finally {
      await ctx.close();
    }
  });

  it("close() settles rejected pending connects and swallows disconnect errors cleanly", async () => {
    let rejectConnect;
    const slowFailFactory = () => ({
      connect() {
        return new Promise((_, reject) => { rejectConnect = reject; });
      },
      async disconnect() { throw new Error("close fail"); },
    });
    const okBadCloseFactory = () => ({
      async connect() {},
      async disconnect() { throw new Error("teardown fail"); },
    });

    const ctx = createVerifyContext();
    const pendingFail = ctx.xrplPool.getClient("wss://pending-fail.test", slowFailFactory).catch(() => {});
    await ctx.xrplPool.getClient("wss://bad-close.test", okBadCloseFactory);

    rejectConnect(new Error("aborted"));
    await pendingFail;
    await ctx.close();
  });
});

describe("verify-anchor.mjs: empty ledger, manifestHash mismatch, human paths, prev-chain, and remote mode", () => {
  it("exits 2 on empty ledger and empty partition leaves in both --json and human modes", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-va-empty-"));
    try {
      const { fakeTxResult } = makeAnchorFixture(tmpDir, { emptyLedger: true });
      const clientFactory = () => ({
        async connect() {},
        async disconnect() {},
        async request() { return { result: fakeTxResult }; },
      });

      const jEmpty = await captureVerifyAnchor({ tx: "T".repeat(64), json: true, _clientFactory: clientFactory }, tmpDir);
      assert.equal(jEmpty.exitCode, 2);
      assert.equal(jEmpty.parsed?.error, "No ledger events");

      const hEmpty = await captureVerifyAnchor({ tx: "T".repeat(64), json: false, _clientFactory: clientFactory }, tmpDir);
      assert.equal(hEmpty.exitCode, 2);
      assert.match(hEmpty.err, /No ledger events found/);

      // Non-empty ledger, but date partition matches zero leaves
      const { fakeTxResult: txNoLeaves } = makeAnchorFixture(tmpDir, { partitionId: "2099-12" });
      const noLeavesFactory = () => ({
        async connect() {},
        async disconnect() {},
        async request() { return { result: txNoLeaves }; },
      });

      const jZero = await captureVerifyAnchor({ tx: "T".repeat(64), json: true, _clientFactory: noLeavesFactory }, tmpDir);
      assert.equal(jZero.exitCode, 2);
      assert.equal(jZero.parsed?.error, "No valid leaves");

      const hZero = await captureVerifyAnchor({ tx: "T".repeat(64), json: false, _clientFactory: noLeavesFactory }, tmpDir);
      assert.equal(hZero.exitCode, 2);
      assert.match(hZero.err, /No valid canonical hashes in partition/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("exits 1 on count mismatch, manifestHash mismatch, root mismatch, unsupported algo, and untrusted account (json + human)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-va-mismatch-"));
    try {
      const makeFactory = (txRes) => () => ({
        async connect() {},
        async disconnect() {},
        async request() { return { result: txRes }; },
      });

      // Count mismatch (json + human)
      const { fakeTxResult: txCount } = makeAnchorFixture(tmpDir, { memoCount: 5 });
      const jCount = await captureVerifyAnchor({ tx: "T".repeat(64), json: true, _clientFactory: makeFactory(txCount) }, tmpDir);
      assert.equal(jCount.exitCode, 1);
      assert.match(jCount.parsed?.error || "", /Count mismatch/);
      const hCount = await captureVerifyAnchor({ tx: "T".repeat(64), json: false, _clientFactory: makeFactory(txCount) }, tmpDir);
      assert.equal(hCount.exitCode, 1);
      assert.match(hCount.err, /Event count mismatch/);

      // ManifestHash mismatch (root & count match, h does not) in json + human
      const { fakeTxResult: txMh } = makeAnchorFixture(tmpDir, { memoManifestHash: "d".repeat(64) });
      const jMh = await captureVerifyAnchor({ tx: "T".repeat(64), json: true, _clientFactory: makeFactory(txMh) }, tmpDir);
      assert.equal(jMh.exitCode, 1);
      assert.equal(jMh.parsed?.error, "ManifestHash mismatch");
      const hMh = await captureVerifyAnchor({ tx: "T".repeat(64), json: false, _clientFactory: makeFactory(txMh) }, tmpDir);
      assert.equal(hMh.exitCode, 1);
      assert.match(hMh.err, /ManifestHash MISMATCH/);

      // Root mismatch in human mode
      const { fakeTxResult: txRoot } = makeAnchorFixture(tmpDir, { memoRoot: "e".repeat(64) });
      const hRoot = await captureVerifyAnchor({ tx: "T".repeat(64), json: false, _clientFactory: makeFactory(txRoot) }, tmpDir);
      assert.equal(hRoot.exitCode, 1);
      assert.match(hRoot.err, /Root MISMATCH/);

      // Unsupported algo in human mode
      const { fakeTxResult: txAlgo } = makeAnchorFixture(tmpDir, { memoAlgo: "sha256-merkle-v99" });
      const hAlgo = await captureVerifyAnchor({ tx: "T".repeat(64), json: false, _clientFactory: makeFactory(txAlgo) }, tmpDir);
      assert.equal(hAlgo.exitCode, 1);
      assert.match(hAlgo.err, /unsupported merkle algo/);

      // Untrusted account in human mode
      const { fakeTxResult: txUntrusted } = makeAnchorFixture(tmpDir, { account: "rUntrusted000000000000000000000" });
      const hUntrusted = await captureVerifyAnchor({ tx: "T".repeat(64), json: false, _clientFactory: makeFactory(txUntrusted) }, tmpDir);
      assert.equal(hUntrusted.exitCode, 1);
      assert.match(hUntrusted.err, /not in the trusted anchor allowlist/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles pooled ctx XRPL network error and human-mode prev-chain (genesis, verified, broken, cycle)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-va-chain-"));
    try {
      // Pooled ctx network error -> exit 2
      makeAnchorFixture(tmpDir);
      const failCtx = createVerifyContext({
        clientFactory: () => ({
          async connect() { throw new Error("socket hang up"); },
          async disconnect() {},
        }),
      });
      const rPoolErr = await captureVerifyAnchor({ tx: "T".repeat(64), json: true, ctx: failCtx }, tmpDir);
      assert.equal(rPoolErr.exitCode, 2);
      assert.match(rPoolErr.parsed?.error || "", /Could not reach the XRPL/);
      await failCtx.close();

      // Genesis PASS in human mode
      const { fakeTxResult: txGenesis } = makeAnchorFixture(tmpDir);
      const hGenesis = await captureVerifyAnchor({
        tx: "T".repeat(64),
        json: false,
        _clientFactory: () => ({ async connect() {}, async disconnect() {}, async request() { return { result: txGenesis }; } }),
      }, tmpDir);
      assert.equal(hGenesis.exitCode, null);
      assert.match(hGenesis.out, /Chain link: genesis/);
      assert.match(hGenesis.out, /Verification: PASS/);

      // Verified prev chain in human mode
      const prevRoot = "1".repeat(64);
      const priorAnchorEv = {
        type: "AttestationPublished",
        repo: "mcp-tool-shop-org/repomesh",
        version: "0.0.0-prev",
        commit: "0000000",
        timestamp: "2026-05-01T00:00:00Z",
        attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:PRIOR" }],
        notes: `ledger.anchor: pass\n${JSON.stringify({ merkleRoot: prevRoot, prev: null })}`,
      };
      const { fakeTxResult: txVerifiedChain } = makeAnchorFixture(tmpDir, {
        prev: prevRoot,
        extraEvents: [priorAnchorEv],
      });
      const hChainOk = await captureVerifyAnchor({
        tx: "T".repeat(64),
        json: false,
        _clientFactory: () => ({ async connect() {}, async disconnect() {}, async request() { return { result: txVerifiedChain }; } }),
      }, tmpDir);
      assert.equal(hChainOk.exitCode, null);
      assert.match(hChainOk.out, /Chain link: VERIFIED \(1 prior anchor/);

      // Broken prev chain in human mode
      const { fakeTxResult: txBroken } = makeAnchorFixture(tmpDir, { prev: "2".repeat(64) });
      const hBroken = await captureVerifyAnchor({
        tx: "T".repeat(64),
        json: false,
        _clientFactory: () => ({ async connect() {}, async disconnect() {}, async request() { return { result: txBroken }; } }),
      }, tmpDir);
      assert.equal(hBroken.exitCode, null);
      assert.match(hBroken.out, /Chain link: UNVERIFIED — prev anchor not found/);

      // Cyclic prev chain in human mode
      const cycA = "3".repeat(64);
      const cycB = "4".repeat(64);
      const cycEvs = [
        {
          type: "AttestationPublished",
          timestamp: "2026-05-01T00:00:00Z",
          attestations: [{ type: "ledger.anchor" }],
          notes: `anchor\n${JSON.stringify({ merkleRoot: cycA, prev: cycB })}`,
        },
        {
          type: "AttestationPublished",
          timestamp: "2026-05-02T00:00:00Z",
          attestations: [{ type: "ledger.anchor" }],
          notes: `anchor\n${JSON.stringify({ merkleRoot: cycB, prev: cycA })}`,
        },
      ];
      const { fakeTxResult: txCyc } = makeAnchorFixture(tmpDir, { prev: cycA, extraEvents: cycEvs });
      const hCyc = await captureVerifyAnchor({
        tx: "T".repeat(64),
        json: false,
        _clientFactory: () => ({ async connect() {}, async disconnect() {}, async request() { return { result: txCyc }; } }),
      }, tmpDir);
      assert.equal(hCyc.exitCode, null);
      assert.match(hCyc.out, /cycle in prev chain/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("verifies anchor in remote mode (local: false) with mocked fetch", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-va-remote-"));
    const origFetch = globalThis.fetch;
    try {
      const { fakeTxResult, allEvents } = makeAnchorFixture(tmpDir);
      const ledgerText = allEvents.map((e) => JSON.stringify(e)).join("\n") + "\n";

      globalThis.fetch = async (url) => {
        const u = String(url);
        const headers = new Headers({ "content-type": "application/json" });
        if (u.includes("events.jsonl")) {
          return { ok: true, status: 200, headers, text: async () => ledgerText };
        }
        if (u.includes("config.json")) {
          return {
            ok: true,
            status: 200,
            headers,
            text: async () => JSON.stringify({ network: "testnet", rippledUrl: "wss://remote.xrpl.test", trustedAnchorAccounts: [TRUSTED] }),
          };
        }
        return { ok: false, status: 404, headers, text: async () => "not found" };
      };

      const res = await captureVerifyAnchor({
        tx: "T".repeat(64),
        local: false,
        ledgerUrl: "https://fixture.repomesh.test/events.jsonl",
        manifestsUrl: "https://fixture.repomesh.test/manifests",
        json: true,
        _clientFactory: () => ({
          async connect() {},
          async disconnect() {},
          async request() { return { result: fakeTxResult }; },
        }),
      });
      assert.equal(res.exitCode, null);
      assert.equal(res.parsed?.ok, true);
    } finally {
      globalThis.fetch = origFetch;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("verify-all.mjs: error paths, manifest/registry shapes, empty ledger, and CLI wrapper", () => {
  it("returns ERROR on missing inputs, empty/malformed manifests, missing trust.json, and empty ledger", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-vall-err-"));
    try {
      // No input source
      const rNoInput = await computeVerifyAllResult({});
      assert.equal(rNoInput.status, "ERROR");
      assert.equal(rNoInput.exitCode, 2);
      assert.match(rNoInput.error, /requires --manifest/);

      // Empty releases array
      const rEmptyArr = await computeVerifyAllResult({ releases: [], local: tmpDir });
      assert.equal(rEmptyArr.status, "ERROR");
      assert.match(rEmptyArr.error, /no releases to verify/);

      // Malformed newline manifest (no @)
      const badLineManifest = path.join(tmpDir, "bad-line.txt");
      fs.writeFileSync(badLineManifest, "org/repo-without-version\n", "utf8");
      const rBadLine = await computeVerifyAllResult({ manifest: badLineManifest, local: tmpDir });
      assert.equal(rBadLine.status, "ERROR");
      assert.match(rBadLine.error, /org\/repo@version/);

      // Malformed JSON manifest
      const badJsonManifest = path.join(tmpDir, "bad-json.json");
      fs.writeFileSync(badJsonManifest, "[not-valid-json", "utf8");
      const rBadJson = await computeVerifyAllResult({ manifest: badJsonManifest, local: tmpDir });
      assert.equal(rBadJson.status, "ERROR");

      // Missing registry/trust.json under local dir
      const rNoTrust = await computeVerifyAllResult({ fromRegistry: true, local: tmpDir });
      assert.equal(rNoTrust.status, "ERROR");
      assert.match(rNoTrust.error, /trust\.json not found/);

      // Empty ledger (missing events.jsonl) + onLedgerLoad hook
      let ledgerLoadCalls = 0;
      const rEmptyLedger = await computeVerifyAllResult({
        releases: [{ repo: "org/a", version: "1.0.0" }],
        local: tmpDir,
        onLedgerLoad: () => { ledgerLoadCalls++; },
      });
      assert.equal(rEmptyLedger.status, "ERROR");
      assert.equal(rEmptyLedger.error, "No ledger events found.");
      assert.equal(ledgerLoadCalls, 1);

      // Empty preloadedEvents
      const rEmptyPre = await computeVerifyAllResult({
        releases: [{ repo: "org/a", version: "1.0.0" }],
        local: tmpDir,
        preloadedEvents: [],
      });
      assert.equal(rEmptyPre.status, "ERROR");
      assert.equal(rEmptyPre.error, "No ledger events found.");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("extracts releases from trust.json .releases[] and .repos{} shapes and surfaces remote ledger errors", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-vall-shapes-"));
    const origFetch = globalThis.fetch;
    try {
      fs.mkdirSync(path.join(tmpDir, "registry"), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, "ledger", "events"), { recursive: true });
      // Write one non-matching event + one malformed JSONL line so loadEventsOnce returns 1 event
      fs.writeFileSync(
        path.join(tmpDir, "ledger", "events", "events.jsonl"),
        `${JSON.stringify({ type: "ReleasePublished", repo: "org/other", version: "0.1.0" })}\n{bad-json\n`,
        "utf8",
      );

      // Shape 2: { releases: [{ repo, version }] }
      fs.writeFileSync(
        path.join(tmpDir, "registry", "trust.json"),
        JSON.stringify({ releases: [{ repo: "org/a", version: "1.0.0" }] }),
        "utf8",
      );
      const rShape2 = await computeVerifyAllResult({ fromRegistry: true, local: tmpDir });
      assert.equal(rShape2.releases.length, 1);
      assert.equal(rShape2.releases[0].repo, "org/a");

      // Shape 3: { repos: { ... } } with string versions, object versions, and single version
      fs.writeFileSync(
        path.join(tmpDir, "registry", "trust.json"),
        JSON.stringify({
          repos: {
            "org/arr": { releases: ["1.0.0", { version: "1.1.0" }] },
            "org/single": { releases: true, version: "2.0.0" },
          },
        }),
        "utf8",
      );
      const rShape3 = await computeVerifyAllResult({ fromRegistry: true, local: tmpDir });
      assert.equal(rShape3.releases.length, 3);

      // Remote ledger load failure
      globalThis.fetch = async () => { throw new Error("ECONNRESET"); };
      const rRemoteErr = await computeVerifyAllResult({
        releases: [{ repo: "org/a", version: "1.0.0" }],
        local: false,
        ledgerUrl: "https://fixture.repomesh.test/events.jsonl",
      });
      assert.equal(rRemoteErr.status, "ERROR");
      assert.match(rRemoteErr.error, /ledger load failed:/);
    } finally {
      globalThis.fetch = origFetch;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("verifyAll CLI wrapper formats batch.error in text and json modes", async () => {
    const rText = await captureVerifyAll({ format: "text" });
    assert.equal(rText.exitCode, 2);
    assert.match(rText.err, /Error: verify-all requires/);

    const rJson = await captureVerifyAll({ json: true });
    assert.equal(rJson.exitCode, 2);
    const parsed = JSON.parse(rJson.out);
    assert.equal(parsed.ok, false);
    assert.match(parsed.error, /verify-all requires/);
  });
});
