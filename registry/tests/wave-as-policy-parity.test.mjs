// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Wave AS (73ebb477) — Registry trust builder enforces `quorum` under fail-wins and majority
// policies so registry verdicts stay aligned with the CLI verifier.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildTrust, resolveConsensus } from "../scripts/build-trust.mjs";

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

describe("Wave AS (73ebb477): resolveConsensus enforces quorum under fail-wins and majority", () => {
  it("fail-wins requires quorum passing attestors before resolving to pass", () => {
    const policy = { mode: "open", conflictPolicy: "fail-wins", quorum: 2 };
    assert.equal(
      resolveConsensus([{ node: "att/a", result: "pass" }], policy).consensus,
      "fail",
      "1 pass must not satisfy fail-wins quorum=2"
    );
    assert.equal(
      resolveConsensus([{ node: "att/a", result: "pass" }, { node: "att/b", result: "pass" }], policy).consensus,
      "pass",
      "2 passes must satisfy fail-wins quorum=2"
    );
    assert.equal(
      resolveConsensus([{ node: "att/a", result: "pass" }, { node: "att/b", result: "warn" }], policy).consensus,
      "warn"
    );
    assert.equal(
      resolveConsensus([{ node: "att/a", result: "pass" }, { node: "att/b", result: "unscored" }], policy).consensus,
      "unscored"
    );
  });

  it("majority requires quorum passing attestors and breaks pass/unscored ties safely", () => {
    const policy2 = { mode: "open", conflictPolicy: "majority", quorum: 2 };
    const policy3 = { mode: "open", conflictPolicy: "majority", quorum: 3 };

    assert.equal(
      resolveConsensus([{ node: "att/a", result: "pass" }], policy2).consensus,
      "fail",
      "1 pass must not satisfy majority quorum=2"
    );
    assert.equal(
      resolveConsensus(
        [{ node: "att/a", result: "pass" }, { node: "att/b", result: "pass" }, { node: "att/c", result: "warn" }],
        policy2
      ).consensus,
      "pass",
      "2 passes > 1 warn and 2 >= quorum(2) must pass"
    );
    assert.equal(
      resolveConsensus(
        [{ node: "att/a", result: "pass" }, { node: "att/b", result: "pass" }, { node: "att/c", result: "warn" }],
        policy3
      ).consensus,
      "fail",
      "2 passes < quorum(3) must fail even when pass is the majority"
    );
    assert.equal(
      resolveConsensus(
        [{ node: "att/a", result: "pass" }, { node: "att/b", result: "unscored" }],
        { mode: "open", conflictPolicy: "majority", quorum: 1 }
      ).consensus,
      "unscored",
      "pass/unscored tie must resolve to unscored, not pass"
    );
  });

  it("buildTrust honors fail-wins quorum=2 end-to-end", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-was-quorum-"));
    createdDirs.push(dir);
    const relKp = genKeyPair();
    const att1Kp = genKeyPair();
    const att2Kp = genKeyPair();
    const repo = "was-org/app";

    const nodesDir = path.join(dir, "ledger", "nodes");
    const profilesDir = path.join(dir, "profiles");
    const registryDir = path.join(dir, "registry");
    fs.mkdirSync(path.join(nodesDir, "was-org", "app"), { recursive: true });
    fs.mkdirSync(path.join(nodesDir, "att-org", "att1"), { recursive: true });
    fs.mkdirSync(path.join(nodesDir, "att-org", "att2"), { recursive: true });
    fs.mkdirSync(profilesDir, { recursive: true });
    fs.mkdirSync(registryDir, { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, "profiles", "regulated.json"), path.join(profilesDir, "regulated.json"));
    fs.writeFileSync(
      path.join(nodesDir, "was-org", "app", "repomesh.profile.json"),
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
          "security.scan": { mode: "open", quorum: 2, conflictPolicy: "fail-wins" },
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
      notes: "security.scan: pass — ok",
    }, "att1-k", att1Kp.privateKey);
    const att2 = signEvent({
      type: "AttestationPublished", repo, version: "1.0.0", commit: "a".repeat(40),
      timestamp: "2026-06-01T02:00:00.000Z", artifacts: [],
      attestations: [{ type: "security.scan", uri: "repomesh:attestor:security.scan:pass" }],
      notes: "security.scan: pass — ok",
    }, "att2-k", att2Kp.privateKey);

    const ledger1 = path.join(dir, "events1.jsonl");
    fs.writeFileSync(ledger1, [rel, att1].map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
    const out1 = buildTrust({ ledgerPath: ledger1, nodesDir, profilesDir, registryDir, policyPath, write: false });
    assert.equal(out1[0].assuranceConsensus["security.scan"].consensus, "fail");

    const ledger2 = path.join(dir, "events2.jsonl");
    fs.writeFileSync(ledger2, [rel, att1, att2].map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
    const out2 = buildTrust({ ledgerPath: ledger2, nodesDir, profilesDir, registryDir, policyPath, write: false });
    assert.equal(out2[0].assuranceConsensus["security.scan"].consensus, "pass");
  });
});
