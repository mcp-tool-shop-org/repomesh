// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R18 (57fda6e9) + R28 (afc0e5f6) + R37 (e705242c) — Historical XRPL anchor verification
// stays green after newer ledger events are appended, and verifyAnchorWithClient covers all
// on-chain / manifest / memo / chain-link verification branches offline.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  BUNDLED_TRUSTED_ACCOUNTS,
  loadManifestBoundsForMemo,
  resolvePartition,
  findPrevAnchorEvent,
  rippleDateToCloseTime,
  localManifestRoot,
  verifyAnchorWithClient,
} from "../scripts/verify-anchor.mjs";
import { merkleRootForAlgo } from "../scripts/merkle.mjs";

const createdDirs = [];
after(() => {
  for (const d of createdDirs) fs.rmSync(d, { recursive: true, force: true });
});

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.keys(v).sort().reduce((o, k) => { o[k] = sortKeys(v[k]); return o; }, {});
  }
  return v;
}
function canonicalManifestHash(base) {
  return crypto.createHash("sha256").update(JSON.stringify(sortKeys(base)), "utf8").digest("hex");
}
function makeEvent(hexChar, extra = {}) {
  return {
    type: "ReleasePublished",
    repo: "test-org/app",
    version: `1.0.${hexChar}`,
    timestamp: "2026-06-01T00:00:00.000Z",
    signature: { canonicalHash: hexChar.repeat(64) },
    ...extra,
  };
}
function toHex(str) {
  return Buffer.from(str, "utf8").toString("hex").toUpperCase();
}
function makeAnchorMemo(memoObj) {
  return [{
    Memo: {
      MemoType: toHex("repomesh-anchor-v1"),
      MemoData: toHex(JSON.stringify(memoObj)),
    },
  }];
}
function makeMockClient({ txResult, connectErr = null, requestErr = null } = {}) {
  let disconnected = false;
  return {
    get disconnected() { return disconnected; },
    async connect() { if (connectErr) throw connectErr; },
    async request() {
      if (requestErr) throw requestErr;
      return { result: txResult };
    },
    async disconnect() { disconnected = true; },
  };
}
function noopLog() {}

const TRUSTED_ACCOUNT = BUNDLED_TRUSTED_ACCOUNTS[0];
const BASE_CONFIG = {
  network: "testnet",
  rippledUrl: "wss://mock.xrpl.invalid",
  trustedAnchorAccounts: [TRUSTED_ACCOUNT],
};

describe("R18 historical partition bounding — resolvePartition & loadManifestBoundsForMemo", () => {
  it("resolves historical genesis/all/since partitions accurately even after newer events are appended", () => {
    const e1 = makeEvent("1");
    const e2 = makeEvent("2");
    const e3 = makeEvent("3");
    const e4 = makeEvent("4");
    const e5 = makeEvent("5");
    const ledger = [e1, e2, e3, e4, e5];

    // Historical anchor covered only [e1, e2]; newer events e3..e5 were appended later.
    const bounds = { range: [e1.signature.canonicalHash, e2.signature.canonicalHash], count: 2 };
    const rGenesis = resolvePartition(ledger, "genesis", bounds);
    assert.equal(rGenesis.bounded, true);
    assert.equal(rGenesis.boundError, undefined);
    assert.deepEqual(rGenesis.events.map((e) => e.signature.canonicalHash), [e1.signature.canonicalHash, e2.signature.canonicalHash]);

    const rAll = resolvePartition(ledger, "all", bounds);
    assert.equal(rAll.events.length, 2);

    // Range-only bounds (without count)
    const rRangeOnly = resolvePartition(ledger, "all", { range: [e2.signature.canonicalHash, e4.signature.canonicalHash] });
    assert.equal(rRangeOnly.events.length, 3);

    // Count-only bounds
    const rCountOnly = resolvePartition(ledger, "all", { count: 2 });
    assert.equal(rCountOnly.events.length, 2);

    // Error branches: missing start, truncated, end mismatch, missing end
    assert.match(resolvePartition(ledger, "all", { range: ["f".repeat(64), e2.signature.canonicalHash], count: 2 }).boundError, /start leaf not found/);
    assert.match(resolvePartition(ledger, "all", { range: [e4.signature.canonicalHash, e5.signature.canonicalHash], count: 5 }).boundError, /truncated/);
    assert.match(resolvePartition(ledger, "all", { range: [e1.signature.canonicalHash, e3.signature.canonicalHash], count: 2 }).boundError, /end leaf mismatch/);
    assert.match(resolvePartition(ledger, "all", { range: [e2.signature.canonicalHash, "f".repeat(64)] }).boundError, /end leaf not found/);
  });

  it("loads bounds from committed manifest by manifestHash, falling back to partitionId or memo rg/c", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-r18-m-"));
    createdDirs.push(dir);
    const h1 = "1".repeat(64);
    const h2 = "2".repeat(64);
    fs.writeFileSync(path.join(dir, "genesis.json"), JSON.stringify({
      partitionId: "genesis",
      manifestHash: "a".repeat(64),
      range: [h1, h2],
      count: 2,
      root: "b".repeat(64),
    }), "utf8");
    fs.writeFileSync(path.join(dir, "corrupt.json"), "{not-json", "utf8");

    const byHash = loadManifestBoundsForMemo(dir, { h: "a".repeat(64), p: "other" });
    assert.equal(byHash.source, "manifest");
    assert.deepEqual(byHash.range, [h1, h2]);
    assert.equal(byHash.count, 2);

    const byPid = loadManifestBoundsForMemo(dir, { h: "c".repeat(64), p: "genesis" });
    assert.equal(byPid.source, "manifest");
    assert.equal(byPid.file, "genesis.json");

    const byMemo = loadManifestBoundsForMemo(dir, { h: "d".repeat(64), p: "missing", rg: `${h1}..${h2}`, c: 2 });
    assert.equal(byMemo.source, "memo");
    assert.deepEqual(byMemo.range, [h1, h2]);
    assert.equal(byMemo.count, 2);

    assert.equal(loadManifestBoundsForMemo(dir, { h: "d".repeat(64), p: "missing" }), null);
  });
});

describe("R28/R37 verifyAnchorWithClient — full offline verification & negative branches", () => {
  it("verifies a historical genesis anchor EVEN AFTER newer events + anchor attestation are appended (with brace-in-prose prevAnchor lookup)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-r18-v-"));
    createdDirs.push(dir);
    const manifestsDir = path.join(dir, "anchor", "xrpl", "manifests");
    fs.mkdirSync(manifestsDir, { recursive: true });

    const e1 = makeEvent("1");
    const e2 = makeEvent("2");
    const prevRoot = merkleRootForAlgo([e1.signature.canonicalHash], "sha256-merkle-v1");
    const prevAnchorEv = {
      type: "AttestationPublished",
      timestamp: "2026-05-01T00:00:00.000Z",
      attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:PREV" }],
      notes: `ledger.anchor: pass — {prose} note\n${JSON.stringify({ merkleRoot: prevRoot })}`,
      signature: { canonicalHash: "9".repeat(64) },
    };
    const e3 = makeEvent("3");
    const e4 = makeEvent("4");
    const newerAfterAnchor = makeEvent("5");

    // Second anchor covers [e2, e3] ONLY (with prev = prevRoot, algo = sha256-merkle-v2).
    const leaves = [e2.signature.canonicalHash, e3.signature.canonicalHash];
    const root = merkleRootForAlgo(leaves, "sha256-merkle-v2");
    const manifestBase = {
      v: 1,
      algo: "sha256-merkle-v2",
      partitionId: "all",
      network: "testnet",
      prev: prevRoot,
      range: [leaves[0], leaves[1]],
      count: 2,
      root,
    };
    const manifestHash = canonicalManifestHash(manifestBase);
    fs.writeFileSync(path.join(manifestsDir, "all.json"), JSON.stringify({ ...manifestBase, manifestHash }), "utf8");

    const memo = {
      v: 1, algo: "sha256-merkle-v2", p: "all", n: "testnet",
      r: root, h: manifestHash, c: 2, pv: prevRoot, rg: `${leaves[0]}..${leaves[1]}`,
    };
    const client = makeMockClient({
      txResult: {
        validated: true,
        Account: TRUSTED_ACCOUNT,
        date: 825000000,
        meta: { TransactionResult: "tesSUCCESS" },
        Memos: makeAnchorMemo(memo),
      },
    });

    // Full ledger has events BEFORE and AFTER the anchored slice!
    const events = [e1, prevAnchorEv, e2, e3, e4, newerAfterAnchor];
    const res = await verifyAnchorWithClient({
      txHash: "TX-HIST-OK",
      config: BASE_CONFIG,
      events,
      manifestsDir,
      rootDir: dir,
      client,
      log: noopLog, warn: noopLog, error: noopLog,
    });
    assert.equal(res.ok, true);
    assert.equal(res.localRoot, root);
    assert.equal(res.leafCount, 2);
    assert.equal(client.disconnected, true);
    assert.equal(res.prevAnchor, prevAnchorEv, "brace-in-prose previous anchor must be found via parseAnchorPartitionMeta");
    assert.ok(res.closeTime instanceof Date);
    assert.equal(localManifestRoot(dir), root);
    assert.equal(findPrevAnchorEvent(events, prevRoot), prevAnchorEv);
    assert.equal(rippleDateToCloseTime("bad"), null);
  });

  it("fails closed across connect error, txNotFound, missing/malformed memo, empty ledger, bad algo, unvalidated tx, non-tesSUCCESS, untrusted account, and root mismatch", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-r18-neg-"));
    createdDirs.push(dir);
    const manifestsDir = path.join(dir, "manifests");
    fs.mkdirSync(manifestsDir, { recursive: true });
    const e1 = makeEvent("1");
    const root1 = merkleRootForAlgo([e1.signature.canonicalHash], "sha256-merkle-v1");
    const base1 = {
      v: 1, algo: "sha256-merkle-v1", partitionId: "genesis", network: "testnet",
      prev: null, range: [e1.signature.canonicalHash, e1.signature.canonicalHash], count: 1, root: root1,
    };
    const mh1 = canonicalManifestHash(base1);
    const goodMemo = {
      v: 1, algo: "sha256-merkle-v1", p: "genesis", n: "testnet",
      r: root1, h: mh1, c: 1, pv: "0", rg: `${e1.signature.canonicalHash}..${e1.signature.canonicalHash}`,
    };

    const run = (client, events = [e1]) => verifyAnchorWithClient({
      txHash: "TX-NEG", config: BASE_CONFIG, events, manifestsDir, rootDir: dir, client,
      log: noopLog, warn: noopLog, error: noopLog,
    });

    // 1. Connect error
    assert.equal((await run(makeMockClient({ connectErr: new Error("ECONNREFUSED") }))).stage, "connect");
    // 2. txNotFound
    assert.equal((await run(makeMockClient({ requestErr: { data: { error: "txnNotFound" } } }))).stage, "tx-fetch");
    // 3. Missing memo
    assert.equal((await run(makeMockClient({ txResult: { validated: true, Memos: [] } }))).stage, "memo-missing");
    // 4. Malformed memo JSON
    assert.equal((await run(makeMockClient({
      txResult: {
        validated: true,
        Memos: [{ Memo: { MemoType: toHex("repomesh-anchor-v1"), MemoData: toHex("{bad") } }],
      },
    }))).stage, "memo-parse");
    // 5. Empty ledger
    assert.equal((await run(makeMockClient({
      txResult: { validated: true, Account: TRUSTED_ACCOUNT, meta: { TransactionResult: "tesSUCCESS" }, Memos: makeAnchorMemo(goodMemo) },
    }), [])).stage, "ledger-empty");
    // 6. Partition bounds error (missing leaf)
    assert.equal((await run(makeMockClient({
      txResult: { validated: true, Account: TRUSTED_ACCOUNT, meta: { TransactionResult: "tesSUCCESS" }, Memos: makeAnchorMemo({ ...goodMemo, rg: `${"f".repeat(64)}..${"f".repeat(64)}` }) },
    }))).stage, "partition-bounds");
    // 7. Unsupported algo
    assert.equal((await run(makeMockClient({
      txResult: { validated: true, Account: TRUSTED_ACCOUNT, meta: { TransactionResult: "tesSUCCESS" }, Memos: makeAnchorMemo({ ...goodMemo, algo: "sha999-bogus" }) },
    }))).stage, "algo");
    // 8. Unvalidated tx
    assert.equal((await run(makeMockClient({
      txResult: { validated: false, Account: TRUSTED_ACCOUNT, meta: { TransactionResult: "tesSUCCESS" }, Memos: makeAnchorMemo(goodMemo) },
    }))).verdict.checks.validated, false);
    // 9. Non-tesSUCCESS
    assert.equal((await run(makeMockClient({
      txResult: { validated: true, Account: TRUSTED_ACCOUNT, meta: { TransactionResult: "tecUNFUNDED" }, Memos: makeAnchorMemo(goodMemo) },
    }))).verdict.checks.tesSUCCESS, false);
    // 10. Untrusted account
    assert.equal((await run(makeMockClient({
      txResult: { validated: true, Account: "rEvilAccount1111111111111111111", meta: { TransactionResult: "tesSUCCESS" }, Memos: makeAnchorMemo(goodMemo) },
    }))).verdict.checks.account, false);
    // 11. Root mismatch
    assert.equal((await run(makeMockClient({
      txResult: { validated: true, Account: TRUSTED_ACCOUNT, meta: { TransactionResult: "tesSUCCESS" }, Memos: makeAnchorMemo({ ...goodMemo, r: "0".repeat(64) }) },
    }))).verdict.checks.root, false);
    // 12. ManifestHash mismatch
    assert.equal((await run(makeMockClient({
      txResult: { validated: true, Account: TRUSTED_ACCOUNT, meta: { TransactionResult: "tesSUCCESS" }, Memos: makeAnchorMemo({ ...goodMemo, h: "0".repeat(64) }) },
    }))).verdict.checks.manifestHash, false);
  });
});
