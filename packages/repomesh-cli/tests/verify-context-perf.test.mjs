// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R08 + R21 — Shared per-run VerifyContext, bounded parallel fetches, in-flight promise
// coalescing, hoisted ledger immutability + per-node key-window cache, and pooled XRPL client
// with deterministic teardown in finally.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalize } from "../src/verify/canonicalize.mjs";
import { merkleRootHex } from "../src/verify/merkle.mjs";
import { createVerifyContext, mapBounded } from "../src/verify/verify-context.mjs";
import { computeVerifyResult } from "../src/verify/verify-release.mjs";
import { computeVerifyAllResult } from "../src/verify/verify-all.mjs";
import { verifyAnchorTx } from "../src/verify/verify-anchor.mjs";
import { BUNDLED_TRUSTED_ANCHOR_ACCOUNTS } from "../src/remote-defaults.mjs";

const TRUSTED_XRPL = BUNDLED_TRUSTED_ANCHOR_ACCOUNTS[0];
const ANCHOR_NODE = "mcp-tool-shop-org/repomesh-xrpl-anchor";
const SEC_NODE = "mcp-tool-shop-org/repomesh-security-verifier";

function makeKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return { privateKey, publicPem: publicKey.export({ type: "spki", format: "pem" }).toString() };
}

function signEvent(body, keyId, privateKey) {
  const ev = { ...body };
  delete ev.signature;
  const canonHash = crypto.createHash("sha256").update(canonicalize(ev), "utf8").digest("hex");
  const value = crypto.sign(null, Buffer.from(canonHash, "hex"), privateKey).toString("base64");
  return { ...ev, signature: { alg: "ed25519", keyId, value, canonicalHash: canonHash } };
}

function strToHex(s) {
  return Buffer.from(s, "utf8").toString("hex").toUpperCase();
}

function buildMultiReleaseFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repomesh-ctx-perf-"));
  fs.mkdirSync(path.join(root, "ledger", "events"), { recursive: true });
  fs.mkdirSync(path.join(root, "registry"), { recursive: true });
  fs.mkdirSync(path.join(root, "schemas"), { recursive: true });
  fs.mkdirSync(path.join(root, "anchor", "xrpl", "manifests"), { recursive: true });

  const appA = makeKeypair();
  const appB = makeKeypair();
  const sec = makeKeypair();
  const anc = makeKeypair();

  const writeNode = (id, kind, keyId, publicPem, profileId) => {
    const [org, repo] = id.split("/");
    const dir = path.join(root, "ledger", "nodes", org, repo);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "node.json"), JSON.stringify({
      id, kind, provides: [], consumes: [], interfaces: [], invariants: {},
      maintainers: [{ name: org, keyId, publicKey: publicPem, contact: "x@example.com" }],
    }, null, 2));
    if (profileId) {
      fs.writeFileSync(path.join(dir, "repomesh.profile.json"), JSON.stringify({ profileId, profileVersion: "v1" }, null, 2));
    }
  };

  writeNode("org/app-a", "compute", "ci-a-2026", appA.publicPem, "baseline");
  writeNode("org/app-b", "compute", "ci-b-2026", appB.publicPem, "baseline");
  writeNode(SEC_NODE, "attestor", "ci-sec-2026", sec.publicPem);
  writeNode(ANCHOR_NODE, "attestor", "ci-anc-2026", anc.publicPem);

  const relA1 = signEvent({
    type: "ReleasePublished", repo: "org/app-a", version: "1.0.0", commit: "aaaa111",
    timestamp: "2026-06-01T00:00:00Z", artifacts: [{ name: "a", sha256: "a".repeat(64), uri: "x" }], attestations: [],
  }, "ci-a-2026", appA.privateKey);

  const relA2 = signEvent({
    type: "ReleasePublished", repo: "org/app-a", version: "1.1.0", commit: "aaaa222",
    timestamp: "2026-06-02T00:00:00Z", artifacts: [{ name: "a2", sha256: "b".repeat(64), uri: "x" }], attestations: [],
  }, "ci-a-2026", appA.privateKey);

  const relB1 = signEvent({
    type: "ReleasePublished", repo: "org/app-b", version: "2.0.0", commit: "bbbb111",
    timestamp: "2026-06-03T00:00:00Z", artifacts: [{ name: "b", sha256: "c".repeat(64), uri: "x" }], attestations: [],
  }, "ci-b-2026", appB.privateKey);

  const attA1 = signEvent({
    type: "AttestationPublished", repo: "org/app-a", version: "1.0.0", commit: "aaaa111",
    timestamp: "2026-06-01T01:00:00Z", artifacts: [{ name: "att", sha256: "d".repeat(64), uri: "x" }],
    attestations: [{ type: "security.scan", uri: "x" }], notes: "security.scan: pass",
  }, "ci-sec-2026", sec.privateKey);

  const attA2 = signEvent({
    type: "AttestationPublished", repo: "org/app-a", version: "1.1.0", commit: "aaaa222",
    timestamp: "2026-06-02T01:00:00Z", artifacts: [{ name: "att", sha256: "e".repeat(64), uri: "x" }],
    attestations: [{ type: "security.scan", uri: "x" }], notes: "security.scan: pass",
  }, "ci-sec-2026", sec.privateKey);

  const attB1 = signEvent({
    type: "AttestationPublished", repo: "org/app-b", version: "2.0.0", commit: "bbbb111",
    timestamp: "2026-06-03T01:00:00Z", artifacts: [{ name: "att", sha256: "f".repeat(64), uri: "x" }],
    attestations: [{ type: "security.scan", uri: "x" }], notes: "security.scan: pass",
  }, "ci-sec-2026", sec.privateKey);

  const preAnchor = [relA1, relA2, relB1, attA1, attA2, attB1];
  const leaves = preAnchor.map((e) => e.signature.canonicalHash);
  const merkleRoot = merkleRootHex(leaves);
  const manifestBase = {
    v: 1, algo: "sha256-merkle-v1", partitionId: "genesis", network: "testnet",
    prev: null, range: [leaves[0], leaves[leaves.length - 1]], count: leaves.length, root: merkleRoot,
  };
  const manifestHash = crypto.createHash("sha256").update(canonicalize(manifestBase), "utf8").digest("hex");
  const manifest = { ...manifestBase, manifestHash };
  const manifestRel = "anchor/xrpl/manifests/genesis.json";
  fs.writeFileSync(path.join(root, manifestRel), JSON.stringify(manifest, null, 2));

  const txHash = "A".repeat(64);
  const anchorEv = signEvent({
    type: "AttestationPublished", repo: ANCHOR_NODE, version: "0.0.0-anchor", commit: "0000000",
    timestamp: "2026-06-04T00:00:00Z", artifacts: [{ name: "anchor.json", sha256: manifestHash, uri: "x" }],
    attestations: [{ type: "ledger.anchor", uri: `xrpl:tx:${txHash}` }],
    notes: `ledger.anchor: pass\n${JSON.stringify({ txHash, network: "testnet", manifestPath: manifestRel, merkleRoot, manifestHash, range: manifestBase.range })}`,
  }, "ci-anc-2026", anc.privateKey);

  const events = [...preAnchor, anchorEv];
  fs.writeFileSync(
    path.join(root, "ledger", "events", "events.jsonl"),
    events.map((e) => JSON.stringify(e)).join("\n") + "\n",
  );
  fs.writeFileSync(
    path.join(root, "anchor", "xrpl", "config.json"),
    JSON.stringify({ network: "testnet", rippledUrl: "wss://fixture.xrpl.test", trustedAnchorAccounts: [TRUSTED_XRPL] }),
  );

  const memo = {
    v: 1, p: "genesis", n: "testnet", r: merkleRoot, h: manifestHash, c: leaves.length,
    pv: "0", rg: `${leaves[0]}..${leaves[leaves.length - 1]}`, algo: "sha256-merkle-v1",
  };
  const xrplTxResult = {
    Account: TRUSTED_XRPL,
    validated: true,
    date: Math.floor(Date.parse("2026-06-04T00:00:00Z") / 1000) - 946684800,
    meta: { TransactionResult: "tesSUCCESS" },
    Memos: [{ Memo: { MemoType: strToHex("repomesh-anchor-v1"), MemoData: strToHex(JSON.stringify(memo)) } }],
  };

  return { root, events, manifest, txHash, xrplTxResult };
}

describe("R08 + R21: mapBounded concurrency guard", () => {
  it("preserves order while enforcing the concurrency ceiling", async () => {
    let active = 0;
    let peak = 0;
    const inputs = [1, 2, 3, 4, 5, 6, 7, 8];
    const results = await mapBounded(inputs, 3, async (x) => {
      active++;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active--;
      return x * 10;
    });
    assert.deepEqual(results, [10, 20, 30, 40, 50, 60, 70, 80]);
    assert.ok(peak <= 3, `expected peak concurrency <= 3, saw ${peak}`);
    assert.deepEqual(await mapBounded([], 3, async (x) => x), []);
  });
});

describe("R21: hoisted immutability + per-node key-window cache + manifest cache across verify-all", () => {
  it("computes checkLedgerImmutability once, loads manifest once, and derives key windows once per nodeId", async () => {
    const { root } = buildMultiReleaseFixture();
    const prevOffline = process.env.REPOMESH_FORCE_OFFLINE;
    process.env.REPOMESH_FORCE_OFFLINE = "1";
    const ctx = createVerifyContext();
    try {
      const batch = await computeVerifyAllResult({
        releases: [
          { repo: "org/app-a", version: "1.0.0" },
          { repo: "org/app-a", version: "1.1.0" },
          { repo: "org/app-b", version: "2.0.0" },
        ],
        local: root,
        anchored: true,
        anchoredOrLocal: true,
        ctx,
      });
      assert.equal(batch.overall, "PASS");
      assert.equal(batch.exitCode, 0);
      assert.equal(batch.releases.length, 3);
      assert.equal(ctx.stats.immutabilityChecks, 1, "checkLedgerImmutability must be hoisted & cached once per batch");
      assert.equal(ctx.stats.manifestFetches, 1, "anchor manifest must be loaded once across all releases & signatures");
      // 3 distinct signing nodes: org/app-a (2 releases -> 1 derivation), org/app-b (1), sec verifier (3 atts -> 1)
      assert.equal(ctx.stats.keyWindowDerivations, 3, "key-window constraints must be cached per nodeId");
    } finally {
      await ctx.close();
      if (prevOffline === undefined) delete process.env.REPOMESH_FORCE_OFFLINE;
      else process.env.REPOMESH_FORCE_OFFLINE = prevOffline;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("R08: remote manifest/node caching, promise coalescing, and pooled XRPL client teardown", () => {
  it("coalesces concurrent manifest/node fetches and pools XRPL client with deterministic teardown", async () => {
    const { root, events, manifest, txHash, xrplTxResult } = buildMultiReleaseFixture();
    const origFetch = globalThis.fetch;
    const origCwd = process.cwd;
    const prevOffline = process.env.REPOMESH_FORCE_OFFLINE;
    delete process.env.REPOMESH_FORCE_OFFLINE;

    const emptyCwd = fs.mkdtempSync(path.join(os.tmpdir(), "repomesh-empty-cwd-"));
    process.cwd = () => emptyCwd;

    const fetchCounts = new Map();
    const LEDGER_URL = "https://fixture.repomesh.test/ledger/events/events.jsonl";
    const NODES_URL = "https://fixture.repomesh.test/ledger/nodes";
    const MANIFESTS_URL = "https://fixture.repomesh.test/anchor/xrpl/manifests";
    const POLICY_URL = "https://fixture.repomesh.test/verifier.policy.json";

    globalThis.fetch = async (url) => {
      const u = String(url);
      fetchCounts.set(u, (fetchCounts.get(u) || 0) + 1);
      // Yield a microtask so concurrent callers overlap and test in-flight coalescing.
      await Promise.resolve();
      const headers = new Headers({ "content-type": "application/json" });
      if (u === LEDGER_URL) {
        return { ok: true, status: 200, headers, text: async () => events.map((e) => JSON.stringify(e)).join("\n") + "\n" };
      }
      if (u === `${MANIFESTS_URL}/genesis.json`) {
        return { ok: true, status: 200, headers, text: async () => JSON.stringify(manifest) };
      }
      if (u === POLICY_URL) {
        return { ok: false, status: 404, headers, text: async () => "nf" };
      }
      if (u.startsWith(`${NODES_URL}/`) && u.endsWith("/node.json")) {
        const repoId = u.slice(`${NODES_URL}/`.length, -"/node.json".length);
        const [o, r] = repoId.split("/");
        const p = path.join(root, "ledger", "nodes", o, r, "node.json");
        if (!fs.existsSync(p)) {
          throw Object.assign(new Error(`HTTP 404: ${u}`), { nonRetryable: true });
        }
        return { ok: true, status: 200, headers, text: async () => fs.readFileSync(p, "utf8") };
      }
      throw Object.assign(new Error(`HTTP 404: ${u}`), { nonRetryable: true });
    };

    let connectCount = 0;
    let requestCount = 0;
    let disconnectCount = 0;
    const clientFactory = () => ({
      buildVersion: "3.4.0",
      async connect() { connectCount++; await Promise.resolve(); },
      async request() { requestCount++; await Promise.resolve(); return { result: xrplTxResult }; },
      async disconnect() { disconnectCount++; },
    });

    const ctx = createVerifyContext({ clientFactory });
    try {
      // Run two release verifications CONCURRENTLY sharing the same VerifyContext
      const [r1, r2] = await Promise.all([
        computeVerifyResult({
          repo: "org/app-a",
          version: "1.0.0",
          anchored: true,
          local: false,
          ledgerUrl: LEDGER_URL,
          nodesUrl: NODES_URL,
          manifestsUrl: MANIFESTS_URL,
          preloadedEvents: events,
          ctx,
          _clientFactory: clientFactory,
        }),
        computeVerifyResult({
          repo: "org/app-a",
          version: "1.1.0",
          anchored: true,
          local: false,
          ledgerUrl: LEDGER_URL,
          nodesUrl: NODES_URL,
          manifestsUrl: MANIFESTS_URL,
          preloadedEvents: events,
          ctx,
          _clientFactory: clientFactory,
        }),
      ]);

      assert.equal(r1.status, "PASS");
      assert.equal(r2.status, "PASS");
      assert.equal(r1.result.anchor?.xrplVerified, true);
      assert.equal(r2.result.anchor?.xrplVerified, true);

      // In-flight promise coalescing + caching: manifest fetched ONCE, org/app-a node fetched ONCE!
      assert.equal(fetchCounts.get(`${MANIFESTS_URL}/genesis.json`), 1, "manifest must be fetched once across concurrent checks");
      assert.equal(fetchCounts.get(`${NODES_URL}/org/app-a/node.json`), 1, "org/app-a node.json must be fetched once");
      assert.equal(fetchCounts.get(`${NODES_URL}/${SEC_NODE}/node.json`), 1, "security verifier node.json must be fetched once");

      // Pooled XRPL client: connected ONCE, tx RPC sent ONCE across both releases + all closeTime lookups!
      assert.equal(connectCount, 1, "XRPL client must connect only once per endpoint");
      assert.equal(requestCount, 1, "identical validated tx lookup must be cached across checks");
      assert.equal(disconnectCount, 0, "pooled client remains open until ctx.close()");

      // Direct verifyAnchorTx reusing the same ctx also hits the cache
      const direct = await verifyAnchorTx({ tx: txHash, network: "testnet", ctx, clientFactory });
      assert.equal(direct.ok, true);
      assert.equal(connectCount, 1);
      assert.equal(requestCount, 1);
    } finally {
      await ctx.close();
      globalThis.fetch = origFetch;
      process.cwd = origCwd;
      if (prevOffline !== undefined) process.env.REPOMESH_FORCE_OFFLINE = prevOffline;
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(emptyCwd, { recursive: true, force: true });
    }

    // Deterministic teardown verified after finally
    assert.equal(disconnectCount, 1, "ctx.close() must disconnect pooled XRPL client deterministically");
  });

  it("computeVerifyAllResult automatically closes its internal XRPL pool in finally even on errors", async () => {
    const { root, events, xrplTxResult } = buildMultiReleaseFixture();
    let connectCount = 0;
    let disconnectCount = 0;
    const prevOffline = process.env.REPOMESH_FORCE_OFFLINE;
    delete process.env.REPOMESH_FORCE_OFFLINE;

    const clientFactory = () => ({
      async connect() { connectCount++; },
      async request() { return { result: xrplTxResult }; },
      async disconnect() { disconnectCount++; },
    });

    try {
      const batch = await computeVerifyAllResult({
        releases: [
          { repo: "org/app-a", version: "1.0.0" },
          { repo: "org/missing", version: "9.9.9" },
        ],
        local: root,
        anchored: true,
        preloadedEvents: events,
        _clientFactory: clientFactory,
      });
      assert.equal(batch.overall, "ERROR");
      assert.equal(connectCount, 1);
      assert.equal(disconnectCount, 1, "owned internal context must disconnect pooled XRPL client in finally");
    } finally {
      if (prevOffline !== undefined) process.env.REPOMESH_FORCE_OFFLINE = prevOffline;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
