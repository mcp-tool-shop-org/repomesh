// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R03 (2fa22124) + R12 (39b936c9) — build-trust.mjs verified anchor membership (closing
// lexicographic-range bypass & supporting non-sorted Merkle v2 slices) and profileOverrides /
// monotonic strictness enforcement.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildTrust, validateOverrides } from "../scripts/build-trust.mjs";
import { merkleRootV1, merkleRootV2 } from "../../verifiers/lib/anchor-index.mjs";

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
function stageBuildTrust({ events, nodes, trustedAttestors }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-r03-bt-"));
  createdDirs.push(dir);
  const nodesDir = path.join(dir, "ledger", "nodes");
  const profilesDir = path.join(dir, "profiles");
  const registryDir = path.join(dir, "registry");
  fs.mkdirSync(profilesDir, { recursive: true });
  fs.mkdirSync(registryDir, { recursive: true });
  for (const n of nodes) {
    const [o, r] = n.id.split("/");
    fs.mkdirSync(path.join(nodesDir, o, r), { recursive: true });
    fs.writeFileSync(path.join(nodesDir, o, r, "node.json"), JSON.stringify(n, null, 2), "utf8");
  }
  const ledgerPath = path.join(dir, "events.jsonl");
  fs.writeFileSync(ledgerPath, events.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  const policyPath = path.join(dir, "verifier.policy.json");
  fs.writeFileSync(policyPath, JSON.stringify({
    v: 2, trustedAttestors, trustedPolicy: [], checks: {},
  }, null, 2), "utf8");
  return { dir, ledgerPath, nodesDir, profilesDir, registryDir, policyPath };
}

describe("R03 build-trust — verified anchor membership closes lexicographic bypass", () => {
  it("REJECTS unanchored release whose hash happens to fall lexicographically between range[0] and range[1]", () => {
    const relKp = genKeyPair();
    const ancKp = genKeyPair();
    const REPO = "test-org/widget";
    const ANCHOR_REPO = "test-org/anchor";
    const C = "2026-06-18T00:00:00.000Z";

    const candidates = [];
    for (let i = 0; i < 12; i++) {
      candidates.push(signEvent({
        type: "ReleasePublished", repo: REPO, version: `1.0.${i}`, commit: "a".repeat(40),
        timestamp: "2026-06-01T00:00:00.000Z", artifacts: [], attestations: [],
      }, "rel-k", relKp.privateKey));
    }
    candidates.sort((a, b) => a.signature.canonicalHash.localeCompare(b.signature.canonicalHash));
    const firstEv = candidates[0];
    const unanchoredMiddle = candidates[Math.floor(candidates.length / 2)];
    const lastEv = candidates[candidates.length - 1];

    assert.ok(firstEv.signature.canonicalHash < unanchoredMiddle.signature.canonicalHash);
    assert.ok(unanchoredMiddle.signature.canonicalHash < lastEv.signature.canonicalHash);

    const sliceLeaves = [firstEv.signature.canonicalHash, lastEv.signature.canonicalHash];
    const anchorRoot = merkleRootV1(sliceLeaves);
    const anchorEv = signEvent({
      type: "AttestationPublished", repo: ANCHOR_REPO, version: "0.0.0-anchor", commit: "0".repeat(40),
      timestamp: "2026-06-15T00:00:00.000Z", artifacts: [],
      attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:LEX1" }],
      notes: `ledger.anchor: pass\n${JSON.stringify({ range: [sliceLeaves[0], sliceLeaves[1]], count: 2, merkleRoot: anchorRoot })}`,
    }, "anc-k", ancKp.privateKey);

    const nodes = [
      nodeManifest(REPO, "compute", [{
        name: "dev", keyId: "rel-k", publicKey: relKp.publicKey.trim(), contact: "d@x",
        revokedAt: "2026-06-20T00:00:00.000Z", revocationReason: "compromise", invalidAfter: C,
      }]),
      nodeManifest(ANCHOR_REPO, "attestor", [{
        name: "anc", keyId: "anc-k", publicKey: ancKp.publicKey.trim(), contact: "a@x",
      }]),
    ];

    const fx = stageBuildTrust({
      events: [firstEv, lastEv, anchorEv, unanchoredMiddle],
      nodes,
      trustedAttestors: [ANCHOR_REPO],
    });
    const out = buildTrust({
      ledgerPath: fx.ledgerPath, nodesDir: fx.nodesDir, profilesDir: fx.profilesDir,
      registryDir: fx.registryDir, policyPath: fx.policyPath, write: false,
    });
    assert.ok(out.some((e) => e.version === firstEv.version), "genuinely anchored firstEv must be scored");
    assert.ok(out.some((e) => e.version === lastEv.version), "genuinely anchored lastEv must be scored");
    assert.ok(
      !out.some((e) => e.version === unanchoredMiddle.version),
      "unanchored release with hash lexicographically between range[0] and range[1] must NOT be accepted"
    );
  });

  it("ACCEPTS genuinely anchored release whose hash is lexicographically OUTSIDE [range[0], range[1]]", () => {
    const relKp = genKeyPair();
    const ancKp = genKeyPair();
    const REPO = "test-org/widget2";
    const ANCHOR_REPO = "test-org/anchor";
    const C = "2026-06-18T00:00:00.000Z";

    const candidates = [];
    for (let i = 0; i < 12; i++) {
      candidates.push(signEvent({
        type: "ReleasePublished", repo: REPO, version: `2.0.${i}`, commit: "a".repeat(40),
        timestamp: "2026-06-01T00:00:00.000Z", artifacts: [], attestations: [],
      }, "rel-k", relKp.privateKey));
    }
    candidates.sort((a, b) => a.signature.canonicalHash.localeCompare(b.signature.canonicalHash));
    const midLow = candidates[2];
    const largest = candidates[candidates.length - 1];
    const midHigh = candidates[candidates.length - 3];
    assert.ok(largest.signature.canonicalHash > midHigh.signature.canonicalHash);

    const leaves = [midLow.signature.canonicalHash, largest.signature.canonicalHash, midHigh.signature.canonicalHash];
    const rootV2 = merkleRootV2(leaves);
    const anchorEv = signEvent({
      type: "AttestationPublished", repo: ANCHOR_REPO, version: "0.0.0-anchor", commit: "0".repeat(40),
      timestamp: "2026-06-15T00:00:00.000Z", artifacts: [],
      attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:V2OK" }],
      notes: `ledger.anchor: pass\n${JSON.stringify({ range: [leaves[0], leaves[2]], count: 3, algo: "sha256-merkle-v2", merkleRoot: rootV2 })}`,
    }, "anc-k", ancKp.privateKey);

    const nodes = [
      nodeManifest(REPO, "compute", [{
        name: "dev", keyId: "rel-k", publicKey: relKp.publicKey.trim(), contact: "d@x",
        revokedAt: "2026-06-20T00:00:00.000Z", revocationReason: "compromise", invalidAfter: C,
      }]),
      nodeManifest(ANCHOR_REPO, "attestor", [{
        name: "anc", keyId: "anc-k", publicKey: ancKp.publicKey.trim(), contact: "a@x",
      }]),
    ];

    const fx = stageBuildTrust({
      events: [midLow, largest, midHigh, anchorEv],
      nodes,
      trustedAttestors: [ANCHOR_REPO],
    });
    const out = buildTrust({
      ledgerPath: fx.ledgerPath, nodesDir: fx.nodesDir, profilesDir: fx.profilesDir,
      registryDir: fx.registryDir, policyPath: fx.policyPath, write: false,
    });
    assert.ok(
      out.some((e) => e.version === largest.version),
      "genuinely anchored leaf outside lexicographic endpoints MUST be accepted under verified Merkle slice"
    );
  });

  it("REJECTS anchor with forged merkleRoot or signed by a revoked anchor key in build-trust", () => {
    const relKp = genKeyPair();
    const ancKp = genKeyPair();
    const REPO = "test-org/widget3";
    const ANCHOR_REPO = "test-org/anchor";
    const C = "2026-06-18T00:00:00.000Z";

    const rel = signEvent({
      type: "ReleasePublished", repo: REPO, version: "1.0.0", commit: "a".repeat(40),
      timestamp: "2026-06-01T00:00:00.000Z", artifacts: [], attestations: [],
    }, "rel-k", relKp.privateKey);
    const lh = rel.signature.canonicalHash;

    const badRootAnchor = signEvent({
      type: "AttestationPublished", repo: ANCHOR_REPO, version: "0.0.0-anchor", commit: "0".repeat(40),
      timestamp: "2026-06-15T00:00:00.000Z", artifacts: [],
      attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:BADROOT" }],
      notes: `ledger.anchor: pass\n${JSON.stringify({ range: [lh, lh], count: 1, merkleRoot: "0".repeat(64) })}`,
    }, "anc-k", ancKp.privateKey);

    const nodes = [
      nodeManifest(REPO, "compute", [{
        name: "dev", keyId: "rel-k", publicKey: relKp.publicKey.trim(), contact: "d@x",
        revokedAt: "2026-06-20T00:00:00.000Z", revocationReason: "compromise", invalidAfter: C,
      }]),
      nodeManifest(ANCHOR_REPO, "attestor", [{
        name: "anc", keyId: "anc-k", publicKey: ancKp.publicKey.trim(), contact: "a@x",
      }]),
    ];

    const fx1 = stageBuildTrust({ events: [rel, badRootAnchor], nodes, trustedAttestors: [ANCHOR_REPO] });
    const out1 = buildTrust({
      ledgerPath: fx1.ledgerPath, nodesDir: fx1.nodesDir, profilesDir: fx1.profilesDir,
      registryDir: fx1.registryDir, policyPath: fx1.policyPath, write: false,
    });
    assert.equal(out1.length, 0, "anchor with forged merkleRoot must not rescue compromised key");

    const goodRootAnchor = signEvent({
      type: "AttestationPublished", repo: ANCHOR_REPO, version: "0.0.0-anchor", commit: "0".repeat(40),
      timestamp: "2026-06-15T00:00:00.000Z", artifacts: [],
      attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:REVANC" }],
      notes: `ledger.anchor: pass\n${JSON.stringify({ range: [lh, lh], count: 1, merkleRoot: lh })}`,
    }, "anc-k", ancKp.privateKey);

    const revokedNodes = [
      nodes[0],
      nodeManifest(ANCHOR_REPO, "attestor", [{
        name: "anc", keyId: "anc-k", publicKey: ancKp.publicKey.trim(), contact: "a@x",
        revokedAt: "2026-06-14T00:00:00.000Z", revocationReason: "compromise", invalidAfter: "2026-06-14T00:00:00.000Z",
      }]),
    ];
    const fx2 = stageBuildTrust({ events: [rel, goodRootAnchor], nodes: revokedNodes, trustedAttestors: [ANCHOR_REPO] });
    const out2 = buildTrust({
      ledgerPath: fx2.ledgerPath, nodesDir: fx2.nodesDir, profilesDir: fx2.profilesDir,
      registryDir: fx2.registryDir, policyPath: fx2.policyPath, write: false,
    });
    assert.equal(out2.length, 0, "compromise-revoked anchor key must not rescue compromised release key");
  });
});

describe("R12 build-trust — profileOverrides quorum-pass & monotonic validateOverrides", () => {
  it("validateOverrides enforces monotonic strictness on real override schema keys", () => {
    const regulated = {
      id: "regulated",
      thresholds: { licenseTreatUnknownAs: "fail", securityFailOn: ["critical", "high", "moderate"] },
    };
    const out = validateOverrides(
      { license: { treatUnknownAs: "warn" }, security: { failOnSeverities: ["critical"] } },
      regulated
    );
    assert.equal(out.license.treatUnknownAs, undefined);
    assert.deepEqual([...out.security.failOnSeverities].sort(), ["critical", "high", "moderate"]);
  });

  it("build-trust honors verifier.policy.json profileOverrides (quorum=2 under regulated profile)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-r12-trust-"));
    createdDirs.push(dir);
    const relKp = genKeyPair();
    const att1Kp = genKeyPair();
    const att2Kp = genKeyPair();
    const repo = "r12-org/quorum-app";

    const nodesDir = path.join(dir, "ledger", "nodes");
    const profilesDir = path.join(dir, "profiles");
    const registryDir = path.join(dir, "registry");
    fs.mkdirSync(path.join(nodesDir, "r12-org", "quorum-app"), { recursive: true });
    fs.mkdirSync(path.join(nodesDir, "att-org", "att1"), { recursive: true });
    fs.mkdirSync(path.join(nodesDir, "att-org", "att2"), { recursive: true });
    fs.mkdirSync(profilesDir, { recursive: true });
    fs.mkdirSync(registryDir, { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, "profiles", "regulated.json"), path.join(profilesDir, "regulated.json"));
    fs.writeFileSync(
      path.join(nodesDir, "r12-org", "quorum-app", "repomesh.profile.json"),
      JSON.stringify({ profileId: "regulated" }),
      "utf8"
    );
    const writeNode = (id, kind, keyId, pub) => {
      const [o, r] = id.split("/");
      fs.writeFileSync(path.join(nodesDir, o, r, "node.json"), JSON.stringify({
        id, kind, description: "test", provides: ["test.v1"], consumes: [],
        interfaces: [{ name: "i", version: "v1", schemaPath: "./schemas/event.schema.json" }],
        invariants: { deterministicBuild: false, signedReleases: false, semver: true, changelog: true },
        maintainers: [{ name: "m", keyId, publicKey: pub.trim(), contact: "m@example.com" }],
      }), "utf8");
    };
    writeNode(repo, "compute", "rel-k", relKp.publicKey);
    writeNode("att-org/att1", "attestor", "att1-k", att1Kp.publicKey);
    writeNode("att-org/att2", "attestor", "att2-k", att2Kp.publicKey);

    const policyPath = path.join(dir, "verifier.policy.json");
    fs.writeFileSync(policyPath, JSON.stringify({
      v: 2,
      trustedAttestors: ["att-org/att1", "att-org/att2"],
      checks: {
        "security.scan": { mode: "open", quorum: 1, conflictPolicy: "fail-wins" },
      },
      profileOverrides: {
        regulated: {
          "security.scan": { mode: "open", quorum: 2, conflictPolicy: "quorum-pass" },
        },
      },
    }), "utf8");

    const rel = signEvent({
      type: "ReleasePublished", repo, version: "1.0.0", commit: "a".repeat(40),
      timestamp: "2026-06-01T00:00:00.000Z", artifacts: [], attestations: [],
    }, "rel-k", relKp.privateKey);
    const att1 = signEvent({
      type: "AttestationPublished", repo, version: "1.0.0", commit: "a".repeat(40),
      timestamp: "2026-06-01T01:00:00.000Z", artifacts: [],
      attestations: [{ type: "security.scan", uri: "repomesh:attestor:security.scan:pass" }],
      notes: "security.scan: pass",
    }, "att1-k", att1Kp.privateKey);
    const att2 = signEvent({
      type: "AttestationPublished", repo, version: "1.0.0", commit: "a".repeat(40),
      timestamp: "2026-06-01T02:00:00.000Z", artifacts: [],
      attestations: [{ type: "security.scan", uri: "repomesh:attestor:security.scan:pass" }],
      notes: "security.scan: pass",
    }, "att2-k", att2Kp.privateKey);

    const ledger1 = path.join(dir, "events1.jsonl");
    fs.writeFileSync(ledger1, [rel, att1].map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
    const out1 = buildTrust({ ledgerPath: ledger1, nodesDir, profilesDir, registryDir, policyPath, write: false });
    const entry1 = out1.find((e) => e.repo === repo);
    assert.equal(entry1.assuranceConsensus["security.scan"].consensus, "fail", "1 attestor must not satisfy regulated quorum=2");

    const ledger2 = path.join(dir, "events2.jsonl");
    fs.writeFileSync(ledger2, [rel, att1, att2].map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
    const out2 = buildTrust({ ledgerPath: ledger2, nodesDir, profilesDir, registryDir, policyPath, write: false });
    const entry2 = out2.find((e) => e.repo === repo);
    assert.equal(entry2.assuranceConsensus["security.scan"].consensus, "pass", "2 distinct attestors must satisfy regulated quorum=2");
  });
});
