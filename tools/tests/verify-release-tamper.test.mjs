// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Wave BG 17a0738b — Offline unit & integration tests for tools/verify-release.mjs tamper checks:
//   1. All fail-closed branches in checkLedgerImmutability (corrupt manifests, malformed fields,
//      deleted events, truncated slices, reordered partitions, unknown algorithms, mismatched roots).
//   2. All fail-closed branches in isVerifiedAnchorManifest.
//   3. Governance signer restrictions in isTrustedAttestorNode and end-to-end verification.
//   4. Anchor rejection branches, immutability deferral contract, and strict --anchored vs
//      --anchored-or-local offline enforcement.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { merkleRootForAlgo } from "../../anchor/xrpl/scripts/merkle.mjs";
import {
  checkLedgerImmutability,
  isVerifiedAnchorManifest,
  isTrustedAttestorNode,
} from "../verify-release.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const VERIFY_BIN = path.join(REPO_ROOT, "tools", "verify-release.mjs");
const ANCHOR_NODE = "mcp-tool-shop-org/repomesh-xrpl-anchor";
const WITNESS_NODE = "mcp-tool-shop-org/repomesh-license-verifier";

function makeTempDir(prefix = "rm-wbg-vr-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function generateKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString().trim(),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString().trim(),
  };
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.keys(v).sort().reduce((o, k) => {
      o[k] = sortKeys(v[k]);
      return o;
    }, {});
  }
  return v;
}

function canonicalize(value) {
  return JSON.stringify(sortKeys(value));
}

function computeManifestHash(manifest) {
  const { manifestHash: _mh, ...base } = manifest;
  return crypto.createHash("sha256").update(canonicalize(base), "utf8").digest("hex");
}

function signEvent(body, privateKeyPem, keyId) {
  const copy = JSON.parse(JSON.stringify(body));
  delete copy.signature;
  const canonicalHash = crypto.createHash("sha256").update(canonicalize(copy), "utf8").digest("hex");
  const value = crypto
    .sign(null, Buffer.from(canonicalHash, "hex"), crypto.createPrivateKey(privateKeyPem))
    .toString("base64");
  return { ...copy, signature: { alg: "ed25519", keyId, value, canonicalHash } };
}

function fakeEvent(hexChar) {
  return { signature: { canonicalHash: hexChar.repeat(64) } };
}

function writeNode(tmpDir, repoId, kind, keyId, publicKeyPem) {
  const [org, repo] = repoId.split("/");
  const dir = path.join(tmpDir, "ledger", "nodes", org, repo);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "node.json"),
    JSON.stringify({ id: repoId, kind, maintainers: [{ keyId, publicKey: publicKeyPem, contact: "x@x" }] }, null, 2),
    "utf8",
  );
}

function writeLedger(tmpDir, events) {
  const dir = path.join(tmpDir, "ledger", "events");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "events.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  fs.copyFileSync(path.join(REPO_ROOT, "verifier.policy.json"), path.join(tmpDir, "verifier.policy.json"));
}

function writeManifestRaw(tmpDir, name, rawText) {
  const dir = path.join(tmpDir, "anchor", "xrpl", "manifests");
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${name}.json`);
  fs.writeFileSync(filePath, rawText, "utf8");
  return `anchor/xrpl/manifests/${name}.json`;
}

function writeManifest(tmpDir, name, manifest, { preserveHash = false } = {}) {
  const body = preserveHash
    ? manifest
    : { ...manifest, manifestHash: computeManifestHash(manifest) };
  return writeManifestRaw(tmpDir, name, JSON.stringify(body, null, 2));
}

function runVerifyCli(tmpDir, args, extraEnv = {}) {
  const res = spawnSync(process.execPath, [VERIFY_BIN, ...args], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      REPOMESH_ROOT: tmpDir,
      REPOMESH_LEDGER_PATH: path.join(tmpDir, "ledger", "events", "events.jsonl"),
      REPOMESH_NODES_PATH: path.join(tmpDir, "ledger", "nodes"),
      REPOMESH_MANIFESTS_PATH: path.join(tmpDir, "anchor", "xrpl", "manifests"),
      REPOMESH_FORCE_OFFLINE: "1",
      ...extraEnv,
    },
    encoding: "utf8",
  });
  let parsed = null;
  try {
    parsed = JSON.parse(res.stdout || "");
  } catch { /* non-JSON output */ }
  return { status: res.status, stdout: res.stdout || "", stderr: res.stderr || "", json: parsed };
}

function buildAnchoredFixture(tmpDir, {
  algo = "sha256-merkle-v1",
  txHash = null,
  anchorSignerId = ANCHOR_NODE,
  anchorSignerKind = "attestor",
  corruptManifestHash = false,
  overrideRoot = null,
  overrideManifestAlgo = null,
  omitAnchorEvent = false,
} = {}) {
  const repo = "org/app";
  const relKeys = generateKeypair();
  const anchorKeys = generateKeypair();

  writeNode(tmpDir, repo, "tool", "app-k1", relKeys.publicKeyPem);
  writeNode(tmpDir, anchorSignerId, anchorSignerKind, "anchor-k1", anchorKeys.publicKeyPem);

  const release = signEvent(
    {
      type: "ReleasePublished",
      repo,
      version: "1.0.0",
      commit: "a".repeat(40),
      timestamp: "2026-06-01T00:00:00.000Z",
      artifacts: [{ name: "app.tgz", sha256: "b".repeat(64), uri: "https://example.com/app.tgz" }],
      attestations: [],
      notes: "",
    },
    relKeys.privateKeyPem,
    "app-k1",
  );
  const filler = signEvent(
    {
      type: "ReleasePublished",
      repo,
      version: "1.0.1",
      commit: "c".repeat(40),
      timestamp: "2026-06-02T00:00:00.000Z",
      artifacts: [],
      attestations: [],
      notes: "",
    },
    relKeys.privateKeyPem,
    "app-k1",
  );

  const leaves = [release.signature.canonicalHash, filler.signature.canonicalHash];
  const root = overrideRoot ?? merkleRootForAlgo(leaves, algo);
  const manifestObj = {
    v: 1,
    algo: overrideManifestAlgo ?? algo,
    partitionId: "all",
    network: "testnet",
    prev: null,
    range: [leaves[0], leaves[1]],
    count: leaves.length,
    root,
  };
  const validHash = computeManifestHash(manifestObj);
  manifestObj.manifestHash = corruptManifestHash ? "0".repeat(64) : validHash;
  const manifestPath = writeManifest(tmpDir, "all", manifestObj, { preserveHash: true });

  const meta = {
    partitionId: "all",
    merkleRoot: manifestObj.root,
    manifestHash: manifestObj.manifestHash,
    manifestPath,
    count: leaves.length,
    network: "testnet",
    ...(txHash ? { txHash } : {}),
  };

  const events = [release, filler];
  if (!omitAnchorEvent) {
    const anchorEvent = signEvent(
      {
        type: "AttestationPublished",
        repo: ANCHOR_NODE,
        version: "0.0.0",
        commit: "d".repeat(40),
        timestamp: "2026-06-03T00:00:00.000Z",
        artifacts: [],
        attestations: [{ type: "ledger.anchor", uri: "repomesh:anchor:all" }],
        notes: `ledger.anchor: pass — anchored partition all\n${JSON.stringify(meta)}`,
      },
      anchorKeys.privateKeyPem,
      "anchor-k1",
    );
    events.push(anchorEvent);
  }

  writeLedger(tmpDir, events);
  return { repo, release, filler, events, manifestObj, manifestPath };
}

describe("17a0738b — checkLedgerImmutability fail-closed branches", () => {
  it("returns ok:true when manifestsDir does not exist or has no .json manifests", () => {
    const tmpDir = makeTempDir();
    try {
      const missingDir = path.join(tmpDir, "does-not-exist");
      assert.deepEqual(checkLedgerImmutability([fakeEvent("a")], missingDir), { ok: true });

      const emptyDir = path.join(tmpDir, "empty-manifests");
      fs.mkdirSync(emptyDir, { recursive: true });
      fs.writeFileSync(path.join(emptyDir, "README.txt"), "ignore me", "utf8");
      assert.deepEqual(checkLedgerImmutability([fakeEvent("a")], emptyDir), { ok: true });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("fails closed on corrupt/unreadable manifest JSON with category manifest-issue", () => {
    const tmpDir = makeTempDir();
    try {
      writeManifestRaw(tmpDir, "corrupt", "{bad-json");
      const res = checkLedgerImmutability([fakeEvent("a")], path.join(tmpDir, "anchor", "xrpl", "manifests"));
      assert.equal(res.ok, false);
      assert.equal(res.file, "corrupt.json");
      assert.equal(res.category, "manifest-issue");
      assert.match(res.reason, /unreadable\/corrupt/i);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("fails closed on malformed manifest missing range, root, or integer count", () => {
    const badManifests = [
      { name: "no-range", obj: { count: 1, root: "a".repeat(64) } },
      { name: "short-range", obj: { range: ["a".repeat(64)], count: 1, root: "a".repeat(64) } },
      { name: "bad-root", obj: { range: ["a".repeat(64), "a".repeat(64)], count: 1, root: 123 } },
      { name: "bad-count", obj: { range: ["a".repeat(64), "a".repeat(64)], count: "1", root: "a".repeat(64) } },
    ];
    for (const { name, obj } of badManifests) {
      const tmpDir = makeTempDir();
      try {
        writeManifestRaw(tmpDir, name, JSON.stringify(obj));
        const res = checkLedgerImmutability([fakeEvent("a")], path.join(tmpDir, "anchor", "xrpl", "manifests"));
        assert.equal(res.ok, false, `${name} must fail`);
        assert.equal(res.category, "manifest-issue");
        assert.match(res.reason, /malformed/i);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  });

  it("fails closed with ledger-tamper when pinned start event is deleted", () => {
    const tmpDir = makeTempDir();
    try {
      const events = [fakeEvent("a"), fakeEvent("b"), fakeEvent("c")];
      const leaves = events.map((e) => e.signature.canonicalHash);
      writeManifest(tmpDir, "all", {
        algo: "sha256-merkle-v1",
        range: [leaves[0], leaves[2]],
        count: 3,
        root: merkleRootForAlgo(leaves, "sha256-merkle-v1"),
      });
      const res = checkLedgerImmutability(events.slice(1), path.join(tmpDir, "anchor", "xrpl", "manifests"));
      assert.equal(res.ok, false);
      assert.equal(res.category, "ledger-tamper");
      assert.match(res.reason, /no longer present in the ledger/i);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("fails closed with ledger-tamper when partition is truncated or contains an unsigned event", () => {
    const tmpDir = makeTempDir();
    try {
      const events = [fakeEvent("a"), fakeEvent("b"), fakeEvent("c")];
      const leaves = events.map((e) => e.signature.canonicalHash);
      writeManifest(tmpDir, "all", {
        algo: "sha256-merkle-v1",
        range: [leaves[0], leaves[2]],
        count: 3,
        root: merkleRootForAlgo(leaves, "sha256-merkle-v1"),
      });
      const manifestsDir = path.join(tmpDir, "anchor", "xrpl", "manifests");

      const truncated = checkLedgerImmutability(events.slice(0, 2), manifestsDir);
      assert.equal(truncated.ok, false);
      assert.equal(truncated.category, "ledger-tamper");
      assert.match(truncated.reason, /truncated/i);

      const unsignedMid = checkLedgerImmutability([events[0], { type: "ReleasePublished" }, events[2]], manifestsDir);
      assert.equal(unsignedMid.ok, false);
      assert.equal(unsignedMid.category, "ledger-tamper");
      assert.match(unsignedMid.reason, /truncated/i);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("fails closed with ledger-tamper when partition events are reordered or end is replaced", () => {
    const tmpDir = makeTempDir();
    try {
      const events = [fakeEvent("a"), fakeEvent("b"), fakeEvent("c")];
      const leaves = events.map((e) => e.signature.canonicalHash);
      writeManifest(tmpDir, "all", {
        algo: "sha256-merkle-v1",
        range: [leaves[0], leaves[2]],
        count: 3,
        root: merkleRootForAlgo(leaves, "sha256-merkle-v1"),
      });
      const reordered = [events[0], events[2], events[1]];
      const res = checkLedgerImmutability(reordered, path.join(tmpDir, "anchor", "xrpl", "manifests"));
      assert.equal(res.ok, false);
      assert.equal(res.category, "ledger-tamper");
      assert.match(res.reason, /reordered or replaced/i);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("fails closed with manifest-issue on unknown Merkle algorithm", () => {
    const tmpDir = makeTempDir();
    try {
      const events = [fakeEvent("a"), fakeEvent("b")];
      const leaves = events.map((e) => e.signature.canonicalHash);
      writeManifest(tmpDir, "all", {
        algo: "sha512-unknown-v99",
        range: [leaves[0], leaves[1]],
        count: 2,
        root: "0".repeat(64),
      });
      const res = checkLedgerImmutability(events, path.join(tmpDir, "anchor", "xrpl", "manifests"));
      assert.equal(res.ok, false);
      assert.equal(res.category, "manifest-issue");
      assert.match(res.reason, /unverifiable algo/i);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("fails closed with manifest-issue when recomputed Merkle root does not match manifest.root", () => {
    const tmpDir = makeTempDir();
    try {
      const events = [fakeEvent("a"), fakeEvent("b"), fakeEvent("c")];
      const leaves = events.map((e) => e.signature.canonicalHash);
      writeManifest(tmpDir, "all", {
        algo: "sha256-merkle-v2",
        range: [leaves[0], leaves[2]],
        count: 3,
        root: "f".repeat(64),
      });
      const res = checkLedgerImmutability(events, path.join(tmpDir, "anchor", "xrpl", "manifests"));
      assert.equal(res.ok, false);
      assert.equal(res.category, "manifest-issue");
      assert.match(res.reason, /Merkle root mismatch/i);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("accepts honest legacy (omitted algo) v1 and v2 manifests", () => {
    const tmpDir = makeTempDir();
    try {
      const events = [fakeEvent("a"), fakeEvent("b")];
      const leaves = events.map((e) => e.signature.canonicalHash);
      writeManifest(tmpDir, "legacy-v1", {
        range: [leaves[0], leaves[1]],
        count: 2,
        root: merkleRootForAlgo(leaves, "sha256-merkle-v1"),
      });
      writeManifest(tmpDir, "modern-v2", {
        algo: "sha256-merkle-v2",
        range: [leaves[0], leaves[1]],
        count: 2,
        root: merkleRootForAlgo(leaves, "sha256-merkle-v2"),
      });
      const res = checkLedgerImmutability(events, path.join(tmpDir, "anchor", "xrpl", "manifests"));
      assert.deepEqual(res, { ok: true });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("17a0738b — isVerifiedAnchorManifest fail-closed branches", () => {
  const leaves = ["a".repeat(64), "b".repeat(64)];
  const v2Root = merkleRootForAlgo(leaves, "sha256-merkle-v2");
  const baseManifest = {
    v: 1,
    algo: "sha256-merkle-v2",
    partitionId: "all",
    range: [leaves[0], leaves[1]],
    count: leaves.length,
    root: v2Root,
  };
  const validManifest = { ...baseManifest, manifestHash: computeManifestHash(baseManifest) };
  const validMeta = {
    count: leaves.length,
    eventCount: leaves.length,
    merkleRoot: v2Root,
    root: v2Root,
    manifestHash: validManifest.manifestHash,
  };

  it("accepts a cryptographically bound manifest + matching meta", () => {
    assert.equal(isVerifiedAnchorManifest(validManifest, validMeta, leaves), true);
  });

  it("rejects null manifest, empty leaves, count mismatches, bad algo, bad root, and bad meta claims", () => {
    assert.equal(isVerifiedAnchorManifest(null, validMeta, leaves), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, validMeta, []), false);
    assert.equal(isVerifiedAnchorManifest({ ...validManifest, count: 99 }, validMeta, leaves), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, { ...validMeta, count: 1 }, leaves), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, { ...validMeta, eventCount: 1 }, leaves), false);
    assert.equal(isVerifiedAnchorManifest({ ...validManifest, root: "" }, validMeta, leaves), false);
    assert.equal(isVerifiedAnchorManifest({ ...validManifest, algo: "unknown-algo" }, validMeta, leaves), false);
    assert.equal(isVerifiedAnchorManifest({ ...validManifest, root: "0".repeat(64) }, validMeta, leaves), false);
    assert.equal(isVerifiedAnchorManifest({ ...validManifest, manifestHash: "" }, validMeta, leaves), false);
    assert.equal(isVerifiedAnchorManifest({ ...validManifest, manifestHash: "0".repeat(64) }, validMeta, leaves), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, { ...validMeta, merkleRoot: "0".repeat(64) }, leaves), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, { ...validMeta, root: "0".repeat(64) }, leaves), false);
    assert.equal(isVerifiedAnchorManifest(validManifest, { ...validMeta, manifestHash: "0".repeat(64) }, leaves), false);
  });
});

describe("17a0738b — governance signer restrictions (isTrustedAttestorNode)", () => {
  const allowlist = new Set([WITNESS_NODE, "org/gov-node"]);

  it("rejects null key, missing nodeId, non-allowlisted node, and disallowed kinds", () => {
    assert.equal(isTrustedAttestorNode(null, allowlist), false);
    assert.equal(isTrustedAttestorNode({ kind: "attestor" }, allowlist), false);
    assert.equal(isTrustedAttestorNode({ nodeId: "org/unlisted", kind: "attestor" }, allowlist), false);
    assert.equal(isTrustedAttestorNode({ nodeId: WITNESS_NODE, kind: "tool" }, allowlist), false);
    assert.equal(isTrustedAttestorNode({ nodeId: WITNESS_NODE, kind: "policy" }, allowlist), false);
  });

  it("accepts allowlisted attestor and registry nodes", () => {
    assert.equal(isTrustedAttestorNode({ nodeId: WITNESS_NODE, kind: "attestor" }, allowlist), true);
    assert.equal(isTrustedAttestorNode({ nodeId: WITNESS_NODE, kind: "registry" }, allowlist), true);
  });

  it("restricts governance nodes exclusively to run attestation types", () => {
    const govKey = { nodeId: "org/gov-node", kind: "governance" };
    assert.equal(isTrustedAttestorNode(govKey, allowlist, null), false);
    assert.equal(isTrustedAttestorNode(govKey, allowlist, { attestations: [] }), false);
    assert.equal(
      isTrustedAttestorNode(govKey, allowlist, { attestations: [{ type: "license.audit" }] }),
      false,
    );
    assert.equal(
      isTrustedAttestorNode(govKey, allowlist, { attestations: [{ type: "ledger.anchor" }] }),
      false,
    );
    assert.equal(
      isTrustedAttestorNode(govKey, allowlist, {
        attestations: [{ type: "run.outcome" }, { type: "license.audit" }],
      }),
      false,
    );
    assert.equal(
      isTrustedAttestorNode(govKey, allowlist, {
        attestations: [{ type: "run.preregistered" }, { type: "run.outcome" }, { type: "cognate.root.anchored" }],
      }),
      true,
    );
  });
});

describe("17a0738b — tools/verify-release.mjs CLI tamper, anchor rejection, strict on-chain & governance tests", () => {
  it("hard-fails ledger-tamper early even when --anchored-or-local is requested", () => {
    const tmpDir = makeTempDir();
    try {
      const { repo, events } = buildAnchoredFixture(tmpDir);
      // Reorder the first two anchored events so range[1] no longer matches slice end.
      writeLedger(tmpDir, [events[1], events[0], events[2]]);
      const res = runVerifyCli(tmpDir, ["--repo", repo, "--version", "1.0.0", "--anchored-or-local", "--json"]);
      assert.notEqual(res.status, 0);
      assert.equal(res.json?.ok, false);
      assert.equal(res.json?.gate?.verdict, "FAIL");
      assert.deepEqual(res.json?.gate?.failed, ["ledger.immutability"]);
      assert.equal(res.json?.anchor?.immutabilityValid, false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("defers manifest-issue (root mismatch / unknown algo) to anchor path under --anchored-or-local, but hard-fails without it", () => {
    const tmpDir1 = makeTempDir();
    const tmpDir2 = makeTempDir();
    try {
      const { repo } = buildAnchoredFixture(tmpDir1, { overrideRoot: "f".repeat(64) });
      const plain = runVerifyCli(tmpDir1, ["--repo", repo, "--version", "1.0.0", "--json"]);
      assert.notEqual(plain.status, 0);
      assert.deepEqual(plain.json?.gate?.failed, ["ledger.immutability"]);

      const deferredRoot = runVerifyCli(tmpDir1, ["--repo", repo, "--version", "1.0.0", "--anchored-or-local", "--json"]);
      assert.notEqual(deferredRoot.status, 0);
      assert.equal(deferredRoot.json?.anchor?.rootValid, false);
      assert.equal(deferredRoot.json?.anchor?.manifestRoot, "f".repeat(64));

      const { repo: repo2 } = buildAnchoredFixture(tmpDir2, { overrideManifestAlgo: "sha512-unknown-v99" });
      const deferredAlgo = runVerifyCli(tmpDir2, ["--repo", repo2, "--version", "1.0.0", "--anchored-or-local", "--json"]);
      assert.notEqual(deferredAlgo.status, 0);
      assert.equal(deferredAlgo.json?.anchor?.rootValid, false);
      assert.match(deferredAlgo.json?.anchor?.reason || "", /unknown|unsupported|algo/i);
    } finally {
      fs.rmSync(tmpDir1, { recursive: true, force: true });
      fs.rmSync(tmpDir2, { recursive: true, force: true });
    }
  });

  it("rejects unanchored release under --anchored and corrupt manifestHash under --anchored-or-local", () => {
    const tmpDir1 = makeTempDir();
    const tmpDir2 = makeTempDir();
    try {
      const { repo } = buildAnchoredFixture(tmpDir1, { omitAnchorEvent: true });
      const unanchored = runVerifyCli(tmpDir1, ["--repo", repo, "--version", "1.0.0", "--anchored", "--json"]);
      assert.notEqual(unanchored.status, 0);
      assert.equal(unanchored.json?.ok, false);
      assert.equal(unanchored.json?.anchor?.anchored, false);

      const { repo: repo2 } = buildAnchoredFixture(tmpDir2, { corruptManifestHash: true });
      const badMh = runVerifyCli(tmpDir2, ["--repo", repo2, "--version", "1.0.0", "--anchored-or-local", "--json"]);
      assert.notEqual(badMh.status, 0);
      assert.equal(badMh.json?.ok, false);
      assert.equal(badMh.json?.anchor?.manifestValid, false);
    } finally {
      fs.rmSync(tmpDir1, { recursive: true, force: true });
      fs.rmSync(tmpDir2, { recursive: true, force: true });
    }
  });

  it("enforces strict --anchored offline (both with txHash and without txHash) while --anchored-or-local passes for trusted anchor", () => {
    const tmpWithTx = makeTempDir();
    const tmpNoTx = makeTempDir();
    try {
      const { repo } = buildAnchoredFixture(tmpWithTx, { txHash: "A".repeat(64) });
      const strictWithTx = runVerifyCli(tmpWithTx, ["--repo", repo, "--version", "1.0.0", "--anchored", "--json"]);
      assert.notEqual(strictWithTx.status, 0);
      assert.equal(strictWithTx.json?.ok, false);
      assert.equal(strictWithTx.json?.anchor?.xrplVerified, false);
      assert.equal(strictWithTx.json?.anchor?.anchored, "local-manifest-only");
      assert.equal(strictWithTx.json?.anchor?.txHash, null);

      const localWithTx = runVerifyCli(tmpWithTx, ["--repo", repo, "--version", "1.0.0", "--anchored-or-local", "--json"]);
      assert.equal(localWithTx.status, 0);
      assert.equal(localWithTx.json?.ok, true);
      assert.equal(localWithTx.json?.gate?.verdict, "PASS");
      assert.equal(localWithTx.json?.anchor?.signerTrusted, true);
      assert.equal(localWithTx.json?.anchor?.anchored, "local-manifest-only");

      const { repo: repo2 } = buildAnchoredFixture(tmpNoTx, { txHash: null });
      const strictNoTx = runVerifyCli(tmpNoTx, ["--repo", repo2, "--version", "1.0.0", "--anchored", "--json"]);
      assert.notEqual(strictNoTx.status, 0);
      assert.equal(strictNoTx.json?.ok, false);
      assert.equal(strictNoTx.json?.anchor?.anchored, "local-manifest-only");

      const localNoTx = runVerifyCli(tmpNoTx, ["--repo", repo2, "--version", "1.0.0", "--anchored-or-local", "--json"]);
      assert.equal(localNoTx.status, 0);
      assert.equal(localNoTx.json?.ok, true);
      assert.equal(localNoTx.json?.gate?.verdict, "PASS");
    } finally {
      fs.rmSync(tmpWithTx, { recursive: true, force: true });
      fs.rmSync(tmpNoTx, { recursive: true, force: true });
    }
  });

  it("rejects untrusted/forged anchor signer under --anchored-or-local as UNVERIFIED", () => {
    const tmpDir = makeTempDir();
    try {
      const { repo } = buildAnchoredFixture(tmpDir, { anchorSignerId: "org/rogue-anchor" });
      const res = runVerifyCli(tmpDir, ["--repo", repo, "--version", "1.0.0", "--anchored-or-local", "--json"]);
      assert.notEqual(res.status, 0);
      assert.equal(res.json?.ok, false);
      assert.equal(res.json?.anchor?.signerTrusted, false);
      assert.equal(res.json?.gate?.verdict, "UNVERIFIED");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects a governance-kind node attempting to sign a release attestation end-to-end", () => {
    const tmpDir = makeTempDir();
    try {
      const repo = "org/app";
      const relKeys = generateKeypair();
      const govKeys = generateKeypair();

      writeNode(tmpDir, repo, "tool", "app-k1", relKeys.publicKeyPem);
      // Even using an allowlisted node id, kind="governance" must NOT be trusted for release attestations.
      writeNode(tmpDir, WITNESS_NODE, "governance", "gov-k1", govKeys.publicKeyPem);

      const release = signEvent(
        {
          type: "ReleasePublished",
          repo,
          version: "1.0.0",
          commit: "a".repeat(40),
          timestamp: "2026-06-01T00:00:00.000Z",
          artifacts: [],
          attestations: [],
          notes: "",
        },
        relKeys.privateKeyPem,
        "app-k1",
      );
      const govAtt = signEvent(
        {
          type: "AttestationPublished",
          repo,
          version: "1.0.0",
          commit: "a".repeat(40),
          timestamp: "2026-06-01T01:00:00.000Z",
          artifacts: [],
          attestations: [{ type: "license.audit", uri: "repomesh:attestor:license.audit:pass" }],
          notes: "license.audit: pass — MIT",
        },
        govKeys.privateKeyPem,
        "gov-k1",
      );

      writeLedger(tmpDir, [release, govAtt]);
      const res = runVerifyCli(tmpDir, ["--repo", repo, "--version", "1.0.0", "--json"]);
      assert.notEqual(res.status, 0);
      assert.equal(res.json?.ok, false);
      assert.equal(res.json?.gate?.independentAttestor, false);
      assert.equal(res.json?.gate?.verdict, "UNVERIFIED");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
