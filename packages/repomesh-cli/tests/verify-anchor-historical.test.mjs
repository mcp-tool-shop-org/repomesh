// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R18 + R28 — Historical XRPL anchor partition bounding & unified anchor-note parsing.
//
// Proves that standalone XRPL anchor verification in packages/repomesh-cli/src/verify/verify-anchor.mjs
// bounds historical leaf slices (genesis, all, since:<ts>) by committed manifest range/count and
// on-chain memo range/count instead of slicing to the current end of the ledger — so appending the
// anchor's own attestation event and later releases never breaks verification of historical anchors.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalize } from "../src/verify/canonicalize.mjs";
import { merkleRootForAlgo } from "../src/verify/merkle.mjs";
import { verifyAnchor, resolveAnchorLeaves, partitionEvents } from "../src/verify/verify-anchor.mjs";
import { BUNDLED_TRUSTED_ANCHOR_ACCOUNTS } from "../src/remote-defaults.mjs";

const TRUSTED = BUNDLED_TRUSTED_ANCHOR_ACCOUNTS[0];

function strToHex(s) {
  return Buffer.from(s, "utf8").toString("hex").toUpperCase();
}

function makeEvent(label, ts) {
  const leaf = crypto.createHash("sha256").update(label).digest("hex");
  return {
    type: "ReleasePublished",
    repo: "org/app",
    version: label,
    commit: "abcdef0",
    timestamp: ts,
    artifacts: [{ name: `${label}.tgz`, sha256: "a".repeat(64), uri: "https://example.com/a" }],
    attestations: [],
    signature: { alg: "ed25519", keyId: "k1", value: "AA==", canonicalHash: leaf },
  };
}

function buildAnchorArtifacts({ partitionId, leaves, prev = null, algo = "sha256-merkle-v2", includeMemoRange = true }) {
  const root = merkleRootForAlgo(leaves, algo);
  const range = [leaves[0], leaves[leaves.length - 1]];
  const manifestBase = {
    v: 1, algo, partitionId, network: "testnet", prev, range, count: leaves.length, root,
  };
  const manifestHash = crypto.createHash("sha256").update(canonicalize(manifestBase), "utf8").digest("hex");
  const manifest = { ...manifestBase, manifestHash };
  const memo = {
    v: 1,
    p: partitionId,
    n: "testnet",
    r: root,
    h: manifestHash,
    c: leaves.length,
    pv: prev || "0",
    rg: includeMemoRange ? `${range[0]}..${range[1]}` : "0",
    algo,
  };
  const fakeTxResult = {
    Account: TRUSTED,
    validated: true,
    meta: { TransactionResult: "tesSUCCESS" },
    Memos: [{ Memo: { MemoType: strToHex("repomesh-anchor-v1"), MemoData: strToHex(JSON.stringify(memo)) } }],
  };
  return { manifest, memo, fakeTxResult, root, manifestHash, range };
}

async function runVerifyAnchorInRoot(root, args, fakeTxResult) {
  const origExit = process.exit;
  const origCwd = process.cwd;
  const origLog = console.log;
  const origErr = console.error;
  let exitCode = null;
  let out = "";
  process.exit = (c) => { exitCode = c; throw new Error("__EXIT__"); };
  process.cwd = () => root;
  console.log = (m) => { out += (typeof m === "string" ? m : JSON.stringify(m)) + "\n"; };
  console.error = () => {};
  const clientFactory = () => ({
    async connect() {},
    async disconnect() {},
    async request() { return { result: fakeTxResult }; },
  });
  try {
    await verifyAnchor({ json: true, _clientFactory: clientFactory, ...args });
  } catch (e) {
    if (e.message !== "__EXIT__") throw e;
  } finally {
    process.exit = origExit;
    process.cwd = origCwd;
    console.log = origLog;
    console.error = origErr;
  }
  const blobs = out.match(/\{[\s\S]*\}/g);
  return { exitCode, result: blobs ? JSON.parse(blobs[blobs.length - 1]) : null };
}

function setupCheckout() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repomesh-hist-anchor-"));
  fs.mkdirSync(path.join(root, "ledger", "events"), { recursive: true });
  fs.mkdirSync(path.join(root, "registry"), { recursive: true });
  fs.mkdirSync(path.join(root, "schemas"), { recursive: true });
  fs.mkdirSync(path.join(root, "anchor", "xrpl", "manifests"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "anchor", "xrpl", "config.json"),
    JSON.stringify({ network: "testnet", rippledUrl: "wss://example", trustedAnchorAccounts: [TRUSTED] }),
  );
  return root;
}

describe("R18: historical XRPL anchor partition bounding", () => {
  it("genesis partition still passes after appending the anchor event and later releases (manifest + memo bounds)", async () => {
    const root = setupCheckout();
    try {
      const e1 = makeEvent("1.0.0", "2026-01-01T00:00:00Z");
      const e2 = makeEvent("1.1.0", "2026-01-02T00:00:00Z");
      const genesisLeaves = [e1.signature.canonicalHash, e2.signature.canonicalHash];
      const { manifest, fakeTxResult, root: anchorRoot, manifestHash } = buildAnchorArtifacts({
        partitionId: "genesis",
        leaves: genesisLeaves,
      });

      fs.writeFileSync(path.join(root, "anchor", "xrpl", "manifests", "genesis.json"), JSON.stringify(manifest, null, 2));

      // Append the anchor's own AttestationPublished event AND two newer events after it!
      const anchorEvent = {
        type: "AttestationPublished",
        repo: "mcp-tool-shop-org/repomesh-xrpl-anchor",
        version: "0.0.0-genesis",
        commit: "0000000",
        timestamp: "2026-01-03T00:00:00Z",
        attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:TX_GENESIS" }],
        notes: `Anchored genesis with {prose brace}\n${JSON.stringify({ txHash: "TX_GENESIS", merkleRoot: anchorRoot, manifestHash, manifestPath: "anchor/xrpl/manifests/genesis.json", prev: null })}`,
        signature: { alg: "ed25519", keyId: "k", value: "AA==", canonicalHash: crypto.createHash("sha256").update("anchor-ev").digest("hex") },
      };
      const e3 = makeEvent("2.0.0", "2026-01-04T00:00:00Z");
      const e4 = makeEvent("2.1.0", "2026-01-05T00:00:00Z");
      fs.writeFileSync(
        path.join(root, "ledger", "events", "events.jsonl"),
        [e1, e2, anchorEvent, e3, e4].map((e) => JSON.stringify(e)).join("\n") + "\n",
      );

      // 1. With committed genesis.json manifest present
      const r1 = await runVerifyAnchorInRoot(root, { tx: "TX_GENESIS", network: "testnet" }, fakeTxResult);
      assert.equal(r1.result?.ok, true, `historical genesis anchor must still pass; got ${JSON.stringify(r1.result)}`);
      assert.equal(r1.result?.count, 2);
      assert.equal(r1.exitCode, null);

      // 2. Without committed manifest on disk: falls back cleanly to on-chain memo.rg + memo.c bounds
      fs.rmSync(path.join(root, "anchor", "xrpl", "manifests", "genesis.json"));
      const r2 = await runVerifyAnchorInRoot(root, { tx: "TX_GENESIS", network: "testnet" }, fakeTxResult);
      assert.equal(r2.result?.ok, true, `historical genesis anchor must pass via memo.rg/memo.c fallback; got ${JSON.stringify(r2.result)}`);
      assert.equal(r2.result?.count, 2);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("since:<ts> historical partition passes after later events & validates prev chain even with `{` in prose (R18 + R28)", async () => {
    const root = setupCheckout();
    try {
      const e1 = makeEvent("1.0.0", "2026-01-01T00:00:00Z");
      const genesisRoot = merkleRootForAlgo([e1.signature.canonicalHash], "sha256-merkle-v2");
      const genesisAnchor = {
        type: "AttestationPublished",
        repo: "mcp-tool-shop-org/repomesh-xrpl-anchor",
        version: "0.0.0-genesis",
        commit: "0000000",
        timestamp: "2026-01-02T00:00:00Z",
        attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:TX1" }],
        // Prose contains literal `{` and `}` to verify walkPrevChain uses parseAnchorPartitionMeta (R28)
        notes: `Historical note {not json}\n${JSON.stringify({ merkleRoot: genesisRoot, prev: null, manifestPath: "anchor/xrpl/manifests/genesis.json" })}`,
        signature: { alg: "ed25519", keyId: "k", value: "AA==", canonicalHash: crypto.createHash("sha256").update("anc-1").digest("hex") },
      };
      const e2 = makeEvent("1.1.0", "2026-01-03T00:00:00Z");
      const e3 = makeEvent("1.2.0", "2026-01-04T00:00:00Z");
      const sinceLeaves = [e2.signature.canonicalHash, e3.signature.canonicalHash];
      const { fakeTxResult, root: sinceRoot, manifestHash } = buildAnchorArtifacts({
        partitionId: "since:2026-01-02T00:00:00Z",
        leaves: sinceLeaves,
        prev: genesisRoot,
      });
      const sinceAnchor = {
        type: "AttestationPublished",
        repo: "mcp-tool-shop-org/repomesh-xrpl-anchor",
        version: "0.0.0-since",
        commit: "0000000",
        timestamp: "2026-01-05T00:00:00Z",
        attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:TX2" }],
        notes: `Anchored wave 2\n${JSON.stringify({ txHash: "TX2", merkleRoot: sinceRoot, manifestHash, prev: genesisRoot })}`,
        signature: { alg: "ed25519", keyId: "k", value: "AA==", canonicalHash: crypto.createHash("sha256").update("anc-2").digest("hex") },
      };
      const e4 = makeEvent("2.0.0", "2026-01-06T00:00:00Z");

      fs.writeFileSync(
        path.join(root, "ledger", "events", "events.jsonl"),
        [e1, genesisAnchor, e2, e3, sinceAnchor, e4].map((e) => JSON.stringify(e)).join("\n") + "\n",
      );

      const r = await runVerifyAnchorInRoot(root, { tx: "TX2", network: "testnet" }, fakeTxResult);
      assert.equal(r.result?.ok, true, `historical since: anchor must pass after later events; got ${JSON.stringify(r.result)}`);
      assert.equal(r.result?.count, 2);
      assert.equal(r.result?.chainVerified, true, "walkPrevChain must resolve prior anchor even when prose contains braces");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("legacy rg='0' open-ended memo bounds by count, while tampered historical leaf or truncated ledger still fails", async () => {
    const e1 = makeEvent("1.0.0", "2026-01-01T00:00:00Z");
    const e2 = makeEvent("1.1.0", "2026-01-02T00:00:00Z");
    const e3 = makeEvent("2.0.0", "2026-01-03T00:00:00Z");

    const { memo, fakeTxResult } = buildAnchorArtifacts({
      partitionId: "all",
      leaves: [e1.signature.canonicalHash, e2.signature.canonicalHash],
      includeMemoRange: false,
    });

    const bounded = resolveAnchorLeaves([e1, e2, e3], memo, null);
    assert.equal(bounded.boundSource, "memo-count");
    assert.deepEqual(bounded.leaves, [e1.signature.canonicalHash, e2.signature.canonicalHash]);

    const slicedEvents = partitionEvents([e1, e2, e3], "all", { count: 2 });
    assert.equal(slicedEvents.length, 2);

    const root = setupCheckout();
    try {
      // Honest extended ledger passes
      fs.writeFileSync(
        path.join(root, "ledger", "events", "events.jsonl"),
        [e1, e2, e3].map((e) => JSON.stringify(e)).join("\n") + "\n",
      );
      const okRes = await runVerifyAnchorInRoot(root, { tx: "TX_LEGACY", network: "testnet" }, fakeTxResult);
      assert.equal(okRes.result?.ok, true);

      // Tampered historical leaf fails with exit 1
      const e2Tampered = makeEvent("1.1.0-tampered", "2026-01-02T00:00:00Z");
      fs.writeFileSync(
        path.join(root, "ledger", "events", "events.jsonl"),
        [e1, e2Tampered, e3].map((e) => JSON.stringify(e)).join("\n") + "\n",
      );
      const badRes = await runVerifyAnchorInRoot(root, { tx: "TX_LEGACY", network: "testnet" }, fakeTxResult);
      assert.equal(badRes.result?.ok, false);
      assert.equal(badRes.exitCode, 1);

      // Truncated ledger (only 1 event instead of 2) fails with Count mismatch (exit 1)
      fs.writeFileSync(path.join(root, "ledger", "events", "events.jsonl"), JSON.stringify(e1) + "\n");
      const truncRes = await runVerifyAnchorInRoot(root, { tx: "TX_LEGACY", network: "testnet" }, fakeTxResult);
      assert.equal(truncRes.result?.ok, false);
      assert.equal(truncRes.exitCode, 1);
      assert.match(truncRes.result?.error || "", /Count mismatch/i);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
