// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Wave Q 75dc821c — Unverified anchor manifests cannot bypass key revocation checks.
// Covers:
//   1. CLI isVerifiedAnchorManifest unit branches (count, meta count/eventCount, algo, root,
//      manifestHash, meta.merkleRoot / meta.manifestHash mismatches).
//   2. CLI computeVerifyResult rejects a tampered manifest (wrong Merkle root / manifestHash)
//      as a provable pre-compromise clock.
//   3. CLI online close-time fetch passes expect { r, h, c } to verifyAnchorTx so a mismatched
//      on-chain memo cannot supply an 'xrpl' provable timestamp.
//   4. tools/verify-release.mjs rejects both a tampered manifest AND an anchor signed by a
//      compromise-revoked anchor key (even when node.json window fields are stripped).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { canonicalize } from "../src/verify/canonicalize.mjs";
import { merkleRootForAlgo } from "../src/verify/merkle.mjs";
import { computeVerifyResult, isVerifiedAnchorManifest } from "../src/verify/verify-release.mjs";
import { BUNDLED_TRUSTED_ANCHOR_ACCOUNTS } from "../src/remote-defaults.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");
const ANCHOR_NODE = "mcp-tool-shop-org/repomesh-xrpl-anchor";
const ANCHOR_KEY = "ci-xrpl-anchor-2026";
const C = "2026-06-18T00:00:00Z";

function makeKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    privateKey,
    publicPem: publicKey.export({ type: "spki", format: "pem" }).toString().trim(),
  };
}

function signEvent(body, keyId, privateKey) {
  const ev = JSON.parse(JSON.stringify(body));
  delete ev.signature;
  const canonicalHash = crypto.createHash("sha256").update(canonicalize(ev), "utf8").digest("hex");
  const value = crypto.sign(null, Buffer.from(canonicalHash, "hex"), privateKey).toString("base64");
  return { ...ev, signature: { alg: "ed25519", keyId, value, canonicalHash } };
}

function makeManifest(leaves, overrides = {}) {
  const algo = overrides.algo || "sha256-merkle-v1";
  const base = {
    v: 1,
    algo,
    partitionId: "genesis",
    network: "testnet",
    prev: null,
    range: [leaves[0], leaves[leaves.length - 1]],
    count: leaves.length,
    root: merkleRootForAlgo(leaves, algo === "sha256-merkle-v2" ? "sha256-merkle-v2" : "sha256-merkle-v1"),
    ...overrides,
  };
  delete base.manifestHash;
  const manifestHash = overrides.manifestHash ?? crypto.createHash("sha256").update(canonicalize(base), "utf8").digest("hex");
  return { ...base, manifestHash };
}

function writeNode(root, orgRepo, kind, maintainers) {
  const [org, repo] = orgRepo.split("/");
  const dir = path.join(root, "ledger", "nodes", org, repo);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "node.json"),
    JSON.stringify({ id: orgRepo, kind, provides: [], consumes: [], interfaces: [], invariants: {}, maintainers }, null, 2),
  );
}

describe("Wave Q 75dc821c — isVerifiedAnchorManifest unit branches", () => {
  const leaf = "a".repeat(64);
  const validManifest = makeManifest([leaf]);

  it("accepts a valid manifest matching leaves and meta", () => {
    assert.equal(
      isVerifiedAnchorManifest(
        validManifest,
        { merkleRoot: validManifest.root, manifestHash: validManifest.manifestHash, count: 1 },
        [leaf],
      ),
      true,
    );
  });

  it("rejects mismatched count, meta count/eventCount, algo, root, manifestHash, and meta bindings", () => {
    assert.equal(isVerifiedAnchorManifest(null, {}, [leaf]), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, {}, []), false);
    assert.equal(isVerifiedAnchorManifest({ ...validManifest, count: 2 }, {}, [leaf]), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, { count: 2 }, [leaf]), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, { eventCount: 2 }, [leaf]), false);
    assert.equal(isVerifiedAnchorManifest({ ...validManifest, algo: "sha256-merkle-v99" }, {}, [leaf]), false);
    assert.equal(isVerifiedAnchorManifest({ ...validManifest, root: "0".repeat(64) }, {}, [leaf]), false);
    assert.equal(isVerifiedAnchorManifest({ ...validManifest, manifestHash: "0".repeat(64) }, {}, [leaf]), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, { merkleRoot: "0".repeat(64) }, [leaf]), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, { root: "0".repeat(64) }, [leaf]), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, { manifestHash: "0".repeat(64) }, [leaf]), false);
  });
});

describe("Wave Q 75dc821c — CLI rejects tampered manifests and mismatched on-chain memos for key-window clock", () => {
  it("CLI local mode rejects a tampered manifest attempting to assign a pre-compromise timestamp", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rm-wq-tamper-cli-"));
    try {
      const rel = makeKeypair();
      const anchor = makeKeypair();
      const repo = "org/tamper-cli";

      writeNode(tmpRoot, repo, "compute", [
        {
          name: "org",
          keyId: "ci-comp-2026",
          publicKey: rel.publicPem,
          contact: "x@x",
          revokedAt: "2026-06-20T09:00:00Z",
          revocationReason: "compromise",
          invalidAfter: C,
        },
      ]);
      writeNode(tmpRoot, ANCHOR_NODE, "attestor", [
        { name: "anchor", keyId: ANCHOR_KEY, publicKey: anchor.publicPem, contact: "a@x" },
      ]);

      const releaseEv = signEvent(
        {
          type: "ReleasePublished",
          repo,
          version: "1.0.0",
          commit: "abcdef0",
          timestamp: "2026-06-10T00:00:00Z",
          artifacts: [{ name: "a", sha256: "a".repeat(64), uri: "x" }],
          attestations: [],
        },
        "ci-comp-2026",
        rel.privateKey,
      );

      // Tampered manifest: range includes releaseEv's leaf, but root is forged.
      const manifestRel = "tampered-manifests/forged.json";
      const badManifest = makeManifest([releaseEv.signature.canonicalHash], { root: "f".repeat(64) });
      fs.mkdirSync(path.join(tmpRoot, "tampered-manifests"), { recursive: true });
      fs.writeFileSync(path.join(tmpRoot, manifestRel), JSON.stringify(badManifest, null, 2));

      const anchorEv = signEvent(
        {
          type: "AttestationPublished",
          repo,
          version: "1.0.0",
          commit: "abcdef0",
          timestamp: "2026-06-15T00:00:00Z", // pre-compromise timestamp
          attestations: [{ type: "ledger.anchor" }],
          notes: `Anchor\n${JSON.stringify({ manifestPath: manifestRel, network: "testnet" })}`,
        },
        ANCHOR_KEY,
        anchor.privateKey,
      );

      fs.mkdirSync(path.join(tmpRoot, "ledger", "events"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, "ledger", "events", "events.jsonl"),
        [releaseEv, anchorEv].map((e) => JSON.stringify(e)).join("\n") + "\n",
      );

      const { result } = await computeVerifyResult({
        repo,
        version: "1.0.0",
        local: true,
        localDir: tmpRoot,
      });

      assert.equal(result.ok, false);
      assert.equal(result.release.signatureValid, false, "tampered manifest must not provide a provable clock");
      assert.equal(result.release.signatureTime?.source, "self");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("CLI online mode passes expect { r, h, c } to verifyAnchorTx and refuses mismatched on-chain close-time", async () => {
    const rel = makeKeypair();
    const anchor = makeKeypair();
    const repo = "org/online-expect";

    const releaseEv = signEvent(
      {
        type: "ReleasePublished",
        repo,
        version: "1.0.0",
        commit: "abcdef0",
        timestamp: "2026-06-10T00:00:00Z",
        artifacts: [{ name: "a", sha256: "a".repeat(64), uri: "x" }],
        attestations: [],
      },
      "ci-comp-2026",
      rel.privateKey,
    );
    const validManifest = makeManifest([releaseEv.signature.canonicalHash]);
    const anchorEv = signEvent(
      {
        type: "AttestationPublished",
        repo,
        version: "1.0.0",
        commit: "abcdef0",
        timestamp: "2026-06-19T00:00:00Z", // anchor event timestamp AFTER C
        attestations: [{ type: "ledger.anchor" }],
        notes: `Anchor\n${JSON.stringify({
          manifestPath: "anchor/xrpl/manifests/genesis.json",
          txHash: "TX_MISMATCH",
          network: "testnet",
        })}`,
      },
      ANCHOR_KEY,
      anchor.privateKey,
    );

    const nodes = {
      [repo]: {
        id: repo,
        kind: "compute",
        maintainers: [
          {
            name: "org",
            keyId: "ci-comp-2026",
            publicKey: rel.publicPem,
            contact: "x@x",
            revokedAt: "2026-06-20T09:00:00Z",
            revocationReason: "compromise",
            invalidAfter: C,
          },
        ],
      },
      [ANCHOR_NODE]: {
        id: ANCHOR_NODE,
        kind: "attestor",
        maintainers: [{ name: "anchor", keyId: ANCHOR_KEY, publicKey: anchor.publicPem, contact: "a@x" }],
      },
    };

    const server = http.createServer((req, res) => {
      if (req.url === "/ledger/events/events.jsonl") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end([releaseEv, anchorEv].map((e) => JSON.stringify(e)).join("\n") + "\n");
      } else if (req.url === "/manifests/genesis.json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(validManifest));
      } else if (req.url.startsWith("/ledger/nodes/") && req.url.endsWith("/node.json")) {
        const repoId = req.url.slice("/ledger/nodes/".length, -"/node.json".length);
        if (nodes[repoId]) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(nodes[repoId]));
          return;
        }
        res.writeHead(404);
        res.end("not found");
      } else {
        res.writeHead(404);
        res.end("not found");
      }
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    // Mock XRPL tx with an EARLIER closeTime (before C), but a MISMATCHED memo root!
    // Without expect { r, h, c }, verifyAnchorTx would return this earlier closeTime and rescue the release.
    const hex = (s) => Buffer.from(s, "utf8").toString("hex");
    const preCompromiseRippleDate = Math.floor(new Date("2026-06-15T00:00:00Z").getTime() / 1000) - 946684800;
    const mismatchedMemo = { p: "genesis", r: "0".repeat(64), h: validManifest.manifestHash, c: 1 };
    const mockClientFactory = async () => ({
      connect: async () => {},
      disconnect: async () => {},
      request: async () => ({
        result: {
          validated: true,
          meta: { TransactionResult: "tesSUCCESS" },
          Account: BUNDLED_TRUSTED_ANCHOR_ACCOUNTS[0],
          date: preCompromiseRippleDate,
          Memos: [
            {
              Memo: {
                MemoType: hex("repomesh-anchor-v1"),
                MemoData: hex(JSON.stringify(mismatchedMemo)),
              },
            },
          ],
        },
      }),
    });

    try {
      const { result } = await computeVerifyResult({
        repo,
        version: "1.0.0",
        local: false,
        ledgerUrl: `${base}/ledger/events/events.jsonl`,
        nodesUrl: `${base}/ledger/nodes`,
        manifestsUrl: `${base}/manifests`,
        _clientFactory: mockClientFactory,
      });

      assert.equal(result.release.signatureValid, false, "mismatched on-chain memo must not supply pre-compromise xrpl closeTime");
      assert.notEqual(result.release.signatureTime?.source, "xrpl");
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

describe("Wave Q 75dc821c — tools/verify-release.mjs rejects tampered manifests and revoked anchor signers", () => {
  function runToolsVerify(tmpRoot, repo, version) {
    return spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, "tools", "verify-release.mjs"), "--repo", repo, "--version", version, "--json"],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          REPOMESH_LEDGER_PATH: path.join(tmpRoot, "ledger", "events", "events.jsonl"),
          REPOMESH_NODES_PATH: path.join(tmpRoot, "ledger", "nodes"),
          REPOMESH_ROOT: tmpRoot,
          REPOMESH_OFFLINE: "1",
        },
        encoding: "utf8",
      },
    );
  }

  it("rejects a tampered manifest attempting to rescue a compromise-revoked release in tools/verify-release.mjs", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rm-wq-tools-tamper-"));
    try {
      const rel = makeKeypair();
      const anchor = makeKeypair();
      const repo = "org/tools-tamper";
      writeNode(tmpRoot, repo, "compute", [
        {
          name: "org",
          keyId: "ci-comp-2026",
          publicKey: rel.publicPem,
          contact: "x@x",
          revokedAt: "2026-06-20T09:00:00Z",
          revocationReason: "compromise",
          invalidAfter: C,
        },
      ]);
      writeNode(tmpRoot, ANCHOR_NODE, "attestor", [
        { name: "anchor", keyId: ANCHOR_KEY, publicKey: anchor.publicPem, contact: "a@x" },
      ]);

      const releaseEv = signEvent(
        { type: "ReleasePublished", repo, version: "1.0.0", commit: "abc", timestamp: "2026-06-10T00:00:00Z", artifacts: [], notes: "" },
        "ci-comp-2026",
        rel.privateKey,
      );
      const manifestRel = "tampered-manifests/forged.json";
      fs.mkdirSync(path.join(tmpRoot, "tampered-manifests"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, manifestRel),
        JSON.stringify(makeManifest([releaseEv.signature.canonicalHash], { root: "e".repeat(64) }), null, 2),
      );
      const anchorEv = signEvent(
        {
          type: "AttestationPublished",
          repo,
          version: "1.0.0",
          commit: "abc",
          timestamp: "2026-06-15T00:00:00Z",
          attestations: [{ type: "ledger.anchor" }],
          notes: `Anchor\n${JSON.stringify({ manifestPath: manifestRel, network: "testnet" })}`,
        },
        ANCHOR_KEY,
        anchor.privateKey,
      );
      fs.mkdirSync(path.join(tmpRoot, "ledger", "events"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, "ledger", "events", "events.jsonl"),
        [releaseEv, anchorEv].map((e) => JSON.stringify(e)).join("\n") + "\n",
      );

      const res = runToolsVerify(tmpRoot, repo, "1.0.0");
      assert.notEqual(res.status, 0);
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.release.signatureValid, false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("rejects an anchor signed by a compromise-revoked anchor key (stripped node.json) in tools/verify-release.mjs", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rm-wq-tools-revanchor-"));
    try {
      const rel = makeKeypair();
      const anchorK1 = makeKeypair();
      const anchorK2 = makeKeypair();
      const repo = "org/tools-revanchor";
      writeNode(tmpRoot, repo, "compute", [
        {
          name: "org",
          keyId: "ci-comp-2026",
          publicKey: rel.publicPem,
          contact: "x@x",
          revokedAt: "2026-06-20T09:00:00Z",
          revocationReason: "compromise",
          invalidAfter: C,
        },
      ]);
      // Anchor node.json has stripped window fields for anchorK1.
      writeNode(tmpRoot, ANCHOR_NODE, "attestor", [
        { name: "anchor", keyId: ANCHOR_KEY, publicKey: anchorK1.publicPem, contact: "a@x" },
        { name: "anchor2", keyId: "ci-xrpl-anchor-backup", publicKey: anchorK2.publicPem, contact: "a@x" },
      ]);

      const releaseEv = signEvent(
        { type: "ReleasePublished", repo, version: "1.0.0", commit: "abc", timestamp: "2026-06-10T00:00:00Z", artifacts: [], notes: "" },
        "ci-comp-2026",
        rel.privateKey,
      );
      const manifestRel = "valid-manifests/genesis.json";
      fs.mkdirSync(path.join(tmpRoot, "valid-manifests"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, manifestRel),
        JSON.stringify(makeManifest([releaseEv.signature.canonicalHash]), null, 2),
      );
      const anchorEv = signEvent(
        {
          type: "AttestationPublished",
          repo,
          version: "1.0.0",
          commit: "abc",
          timestamp: "2026-06-15T00:00:00Z",
          attestations: [{ type: "ledger.anchor" }],
          notes: `Anchor\n${JSON.stringify({ manifestPath: manifestRel, network: "testnet" })}`,
        },
        ANCHOR_KEY,
        anchorK1.privateKey,
      );
      // Later compromise revocation of the anchor signing key.
      const revokeAnchor = signEvent(
        {
          type: "KeyRevocation",
          repo: ANCHOR_NODE,
          timestamp: "2026-06-16T00:00:00Z",
          key: {
            action: "revoke",
            revokedKeyId: ANCHOR_KEY,
            reason: "compromise",
            invalidAfter: "2026-06-14T00:00:00Z",
          },
        },
        "ci-xrpl-anchor-backup",
        anchorK2.privateKey,
      );

      fs.mkdirSync(path.join(tmpRoot, "ledger", "events"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, "ledger", "events", "events.jsonl"),
        [releaseEv, anchorEv, revokeAnchor].map((e) => JSON.stringify(e)).join("\n") + "\n",
      );

      const res = runToolsVerify(tmpRoot, repo, "1.0.0");
      assert.notEqual(res.status, 0);
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.release.signatureValid, false, "compromise-revoked anchor key must not supply a provable clock");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
