// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R03 (2fa22124) + R28 (afc0e5f6) — Cryptographically verified ledger-order anchor membership
// index in verifiers/lib/anchor-index.mjs and attestor/scripts/attest-release.mjs.
// (build-trust.mjs R03 coverage lives in registry/tests/sec-r03-r12-trust-hardening.test.mjs.)

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  merkleRootV1,
  merkleRootV2,
  merkleRootForAlgo,
  resolveVerifiedAnchorSlice,
  buildVerifiedAnchorIndex,
} from "../lib/anchor-index.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const createdDirs = [];
after(() => {
  for (const d of createdDirs) fs.rmSync(d, { recursive: true, force: true });
});

function genKeyPair() {
  return crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}
function canonicalize(v) {
  if (Array.isArray(v)) return v.map(canonicalize);
  if (v && typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = canonicalize(v[k]);
    return out;
  }
  return v;
}
function signEvent(ev, keyId, privateKey) {
  const copy = JSON.parse(JSON.stringify(ev));
  delete copy.signature;
  const hash = crypto.createHash("sha256").update(JSON.stringify(canonicalize(copy)), "utf8").digest("hex");
  const sig = crypto.sign(null, Buffer.from(hash, "hex"), privateKey).toString("base64");
  return { ...copy, signature: { alg: "ed25519", keyId, value: sig, canonicalHash: hash } };
}
function nodeManifest(id, kind, maintainers) {
  return {
    id, kind, description: "test node", provides: ["test.v1"], consumes: [],
    interfaces: [{ name: "i", version: "v1", schemaPath: "./schemas/event.schema.json" }],
    invariants: { deterministicBuild: false, signedReleases: false, semver: true, changelog: true },
    maintainers,
  };
}

describe("R03 anchor-index unit checks — Merkle v1/v2 & slice verification", () => {
  it("computes v1/v2 Merkle roots, rejects unknown algo, and verifies exact ledger-order slices", () => {
    const h1 = "a".repeat(64);
    const h2 = "b".repeat(64);
    const h3 = "c".repeat(64);
    const evs = [h1, h2, h3].map((h) => ({ signature: { canonicalHash: h } }));

    const r1 = merkleRootV1([h1, h2]);
    const r2 = merkleRootV2([h1, h2]);
    assert.notEqual(r1, r2);
    assert.equal(merkleRootForAlgo([h1, h2], "sha256-merkle-v1"), r1);
    assert.equal(merkleRootForAlgo([h1, h2], "sha256-merkle-v2"), r2);
    assert.throws(() => merkleRootForAlgo([h1], "sha512-unknown"), /Unknown merkle algorithm/);

    const okSlice = resolveVerifiedAnchorSlice(evs, { range: [h1, h2], count: 2, merkleRoot: r2, algo: "sha256-merkle-v2" });
    assert.deepEqual(okSlice.leaves, [h1, h2]);

    // Wrong merkleRoot fails closed
    assert.equal(resolveVerifiedAnchorSlice(evs, { range: [h1, h2], count: 2, merkleRoot: "0".repeat(64) }), null);
    // Wrong count fails closed
    assert.equal(resolveVerifiedAnchorSlice(evs, { range: [h1, h2], count: 3, merkleRoot: r1 }), null);
    // Unknown algo fails closed
    assert.equal(resolveVerifiedAnchorSlice(evs, { range: [h1, h2], count: 2, merkleRoot: r1, algo: "bogus" }), null);
  });

  it("handles brace-in-prose anchor notes via parseAnchorPartitionMeta (R28)", () => {
    const ancKp = genKeyPair();
    const ANCHOR_REPO = "test-org/anchor";
    const dummyLeaf = {
      type: "ReleasePublished", repo: "test-org/a", version: "1.0.0", commit: "a".repeat(40),
      timestamp: "2026-06-01T00:00:00.000Z", artifacts: [], attestations: [],
    };
    const signedLeaf = signEvent(dummyLeaf, "k1", ancKp.privateKey);
    const lh = signedLeaf.signature.canonicalHash;
    const anchorEv = signEvent({
      type: "AttestationPublished", repo: ANCHOR_REPO, version: "0.0.0-anchor", commit: "0".repeat(40),
      timestamp: "2026-06-02T00:00:00.000Z", artifacts: [],
      attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:TX1" }],
      notes: `ledger.anchor: pass — anchored {partition} batch\n${JSON.stringify({ range: [lh, lh], merkleRoot: lh, count: 1 })}`,
    }, "anc-k", ancKp.privateKey);
    const node = nodeManifest(ANCHOR_REPO, "attestor", [{ name: "a", keyId: "anc-k", publicKey: ancKp.publicKey.trim(), contact: "a@x" }]);

    const idx = buildVerifiedAnchorIndex([signedLeaf, anchorEv], {
      trustedAttestors: [ANCHOR_REPO],
      loadNode: (id) => (id === ANCHOR_REPO ? node : null),
    });
    const found = idx.findEarliestAnchorForLeaf(lh);
    assert.ok(found, "brace-in-prose notes must parse via parseAnchorPartitionMeta");
    assert.equal(found.anchor.signature.canonicalHash, anchorEv.signature.canonicalHash);
  });
});

describe("R03 attest-release — closes timestamp-only partition bypass", () => {
  it("REJECTS unanchored release whose backdated timestamp falls inside an anchor's [partitionStart, partitionEnd]", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-r03-att-"));
    createdDirs.push(dir);
    const relKp = genKeyPair();
    const ancKp = genKeyPair();
    const REPO = "test-org/backdate-app";
    const REAL_ANCHOR = "mcp-tool-shop-org/repomesh-xrpl-anchor";
    const C = "2026-06-18T00:00:00.000Z";

    const legitRel = signEvent({
      type: "ReleasePublished", repo: REPO, version: "1.0.0", commit: "a".repeat(40),
      timestamp: "2026-06-10T00:00:00.000Z", artifacts: [], attestations: [],
    }, "rel-k", relKp.privateKey);
    const backdatedUnanchored = signEvent({
      type: "ReleasePublished", repo: REPO, version: "1.0.1", commit: "b".repeat(40),
      timestamp: "2026-06-12T00:00:00.000Z", artifacts: [], attestations: [],
    }, "rel-k", relKp.privateKey);
    const lh = legitRel.signature.canonicalHash;
    const anchorEv = signEvent({
      type: "AttestationPublished", repo: REAL_ANCHOR, version: "0.0.0-anchor", commit: "0".repeat(40),
      timestamp: "2026-06-15T00:00:00.000Z", artifacts: [],
      attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:TSBYPASS" }],
      notes: `ledger.anchor: pass\n${JSON.stringify({
        partitionStart: "2026-06-01T00:00:00.000Z",
        partitionEnd: "2026-06-14T00:00:00.000Z",
        range: [lh, lh],
        count: 1,
        merkleRoot: lh,
      })}`,
    }, "anc-k", ancKp.privateKey);

    const nodesDir = path.join(dir, "nodes");
    fs.mkdirSync(path.join(nodesDir, "test-org", "backdate-app"), { recursive: true });
    fs.mkdirSync(path.join(nodesDir, "mcp-tool-shop-org", "repomesh-xrpl-anchor"), { recursive: true });
    fs.writeFileSync(path.join(nodesDir, "test-org", "backdate-app", "node.json"), JSON.stringify(
      nodeManifest(REPO, "compute", [{
        name: "dev", keyId: "rel-k", publicKey: relKp.publicKey.trim(), contact: "d@x",
        revokedAt: "2026-06-20T00:00:00.000Z", revocationReason: "compromise", invalidAfter: C,
      }])
    ), "utf8");
    fs.writeFileSync(path.join(nodesDir, "mcp-tool-shop-org", "repomesh-xrpl-anchor", "node.json"), JSON.stringify(
      nodeManifest(REAL_ANCHOR, "attestor", [{
        name: "anc", keyId: "anc-k", publicKey: ancKp.publicKey.trim(), contact: "a@x",
      }])
    ), "utf8");

    const ledgerPath = path.join(dir, "events.jsonl");
    fs.writeFileSync(ledgerPath, [legitRel, anchorEv, backdatedUnanchored].map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");

    const attestorUrl = pathToFileURL(path.join(REPO_ROOT, "attestor", "scripts", "attest-release.mjs")).href;
    const driverPath = path.join(dir, "driver.mjs");
    fs.writeFileSync(driverPath, `
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildAttestorTimeCtx, checkSignatureChain } from ${JSON.stringify(attestorUrl)};
const events = fs.readFileSync(${JSON.stringify(ledgerPath.replace(/\\/g, "/"))}, "utf8").trim().split("\\n").map(l => JSON.parse(l));
const ctx = buildAttestorTimeCtx(events);
const legitRes = checkSignatureChain(events[0], ctx);
const backdatedRes = checkSignatureChain(events[2], ctx);
assert.equal(legitRes.result, "pass", "genuinely anchored pre-C release must pass: " + JSON.stringify(legitRes));
assert.equal(backdatedRes.result, "fail", "unanchored backdated release must be REJECTED: " + JSON.stringify(backdatedRes));
assert.equal(backdatedRes.code, "key-time-invalid");
console.log("R03_ATTESTOR_OK");
`, "utf8");

    const out = execFileSync(process.execPath, [driverPath], {
      cwd: REPO_ROOT,
      env: { ...process.env, REPOMESH_NODES_PATH: nodesDir },
      encoding: "utf8",
    });
    assert.match(out, /R03_ATTESTOR_OK/);
  });
});
