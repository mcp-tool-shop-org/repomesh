// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Wave AS (73ebb477 + 7bbe75e8):
//   1. Security verifier honors baseline/open-source critical+high profile limits without unioning
//      the default config.json severityThreshold ("moderate") onto them.
//   2. Anchor index and attestor time context avoid quadratic ledger rescanning and uncached
//      per-event node manifest disk reads.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { resolveEffectiveSecurityFailSeverities } from "../lib/profile-resolver.mjs";
import { computeFailSeverities, runOne as runSecurityOne } from "../security/scripts/verify-security.mjs";
import { OsvCache } from "../lib/osv-cache.mjs";
import { buildVerifiedAnchorIndex, merkleRootV1 } from "../lib/anchor-index.mjs";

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

describe("Wave AS (73ebb477): security verifier respects baseline/open-source critical+high limit", () => {
  const baseline = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "profiles", "baseline.json"), "utf8"));
  const openSource = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "profiles", "open-source.json"), "utf8"));
  const regulated = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "profiles", "regulated.json"), "utf8"));

  it("does not union config default 'moderate' onto baseline or open-source profiles", () => {
    for (const prof of [baseline, openSource]) {
      const sevs = resolveEffectiveSecurityFailSeverities("moderate", null, prof);
      assert.equal(sevs.has("critical"), true);
      assert.equal(sevs.has("high"), true);
      assert.equal(sevs.has("unknown"), true);
      assert.equal(sevs.has("moderate"), false, `${prof.id} profile must not fail on moderate by default`);
    }

    const regSevs = computeFailSeverities("high", null, regulated);
    assert.equal(regSevs.has("moderate"), true, "regulated profile must still fail on moderate");

    const tightened = resolveEffectiveSecurityFailSeverities("moderate", { failOnSeverities: ["moderate"] }, baseline);
    assert.equal(tightened.has("moderate"), true, "explicit repo override can still tighten baseline to include moderate");
  });

  it("runSecurityOne warns (not fails) on a moderate CVE under baseline profile with default config.json", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-was-sec-base-"));
    createdDirs.push(dir);
    const repo = "was-org/base-app";
    const sbomRaw = Buffer.from(JSON.stringify({
      components: [{ name: "mod-lib", version: "1.0.0", purl: "pkg:npm/mod-lib@1.0.0" }],
    }), "utf8");
    const sha256 = crypto.createHash("sha256").update(sbomRaw).digest("hex");

    const nodeDir = path.join(dir, "ledger", "nodes", "was-org", "base-app");
    fs.mkdirSync(nodeDir, { recursive: true });
    fs.mkdirSync(path.join(dir, "ledger", "events"), { recursive: true });
    fs.mkdirSync(path.join(dir, "profiles"), { recursive: true });
    fs.mkdirSync(path.join(dir, "verifiers", "security"), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, "profiles", "baseline.json"), path.join(dir, "profiles", "baseline.json"));
    fs.copyFileSync(path.join(REPO_ROOT, "verifiers", "security", "config.json"), path.join(dir, "verifiers", "security", "config.json"));
    fs.writeFileSync(path.join(nodeDir, "repomesh.profile.json"), JSON.stringify({ profileId: "baseline" }), "utf8");
    fs.writeFileSync(path.join(dir, "ledger", "events", "events.jsonl"), JSON.stringify({
      type: "ReleasePublished",
      repo,
      version: "1.0.0",
      commit: "a".repeat(40),
      timestamp: "2026-06-01T00:00:00.000Z",
      artifacts: [],
      attestations: [{ type: "sbom", uri: "https://93.184.216.34/sbom.json", sha256 }],
      signature: { alg: "ed25519", keyId: "k1", value: "AA==", canonicalHash: "c".repeat(64) },
    }) + "\n", "utf8");

    const origCwd = process.cwd();
    process.chdir(dir);
    try {
      const r = await runSecurityOne({
        repo,
        version: "1.0.0",
        sign: false,
        fetchOpts: { fetchImpl: async () => new Response(sbomRaw, { status: 200 }), sleepImpl: async () => {} },
        osvOpts: {
          fetchImpl: async () => new Response(JSON.stringify({
            vulns: [{ id: "GHSA-mod-base", database_specific: { severity: "MODERATE" } }],
          }), { status: 200 }),
          cache: new OsvCache(),
        },
      });
      assert.equal(r.result, "warn", "baseline profile with moderate CVE must warn, not fail");
    } finally {
      process.chdir(origCwd);
    }
  });
});

describe("Wave AS (7bbe75e8): anchor index caches node loads & scales linearly with key rotations", () => {
  it("caches loadNode calls and preserves pre/post-rotation anchor trust across many anchors", () => {
    const ancKp1 = genKeyPair();
    const ancKp2 = genKeyPair();
    const relKp = genKeyPair();
    const ANCHOR_REPO = "test-org/anchor";
    const APP_REPO = "test-org/app";

    const events = [];
    const preLeaves = [];
    const postLeaves = [];

    // 25 releases + 25 anchors BEFORE rotation (signed by anc-k1)
    for (let i = 0; i < 25; i++) {
      const rel = signEvent({
        type: "ReleasePublished", repo: APP_REPO, version: `1.0.${i}`, commit: "a".repeat(40),
        timestamp: `2026-06-01T00:${String(i).padStart(2, "0")}:00.000Z`, artifacts: [], attestations: [],
      }, "rel-k", relKp.privateKey);
      const lh = rel.signature.canonicalHash;
      preLeaves.push(lh);
      events.push(rel);
      events.push(signEvent({
        type: "AttestationPublished", repo: ANCHOR_REPO, version: "0.0.0-anchor", commit: "0".repeat(40),
        timestamp: `2026-06-01T01:${String(i).padStart(2, "0")}:00.000Z`, artifacts: [],
        attestations: [{ type: "ledger.anchor", uri: `xrpl:tx:PRE${i}` }],
        notes: `ledger.anchor: pass\n${JSON.stringify({ range: [lh, lh], count: 1, merkleRoot: merkleRootV1([lh]) })}`,
      }, "anc-k1", ancKp1.privateKey));
    }

    // KeyRotation retiring anc-k1 -> anc-k2 (signed strictly before effectiveAt so anc-k1 is
    // still inside its validUntil window when authorizing its own rotation).
    const rotSignedAt = "2026-06-09T23:59:59.000Z";
    const rotAt = "2026-06-10T00:00:00.000Z";
    events.push(signEvent({
      type: "KeyRotation", repo: ANCHOR_REPO, timestamp: rotSignedAt,
      key: {
        action: "rotate",
        retiringKeyId: "anc-k1",
        newKeyId: "anc-k2",
        newPublicKey: ancKp2.publicKey.trim(),
        effectiveAt: rotAt,
      },
    }, "anc-k1", ancKp1.privateKey));

    // Anchor AFTER rotation signed by RETIRED anc-k1 (must be rejected even with backdated timestamp!)
    const forgedRel = signEvent({
      type: "ReleasePublished", repo: APP_REPO, version: "2.0.0", commit: "b".repeat(40),
      timestamp: "2026-06-05T00:00:00.000Z", artifacts: [], attestations: [],
    }, "rel-k", relKp.privateKey);
    events.push(forgedRel);
    events.push(signEvent({
      type: "AttestationPublished", repo: ANCHOR_REPO, version: "0.0.0-anchor", commit: "0".repeat(40),
      timestamp: "2026-06-05T01:00:00.000Z", artifacts: [],
      attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:STALE" }],
      notes: `ledger.anchor: pass\n${JSON.stringify({ range: [forgedRel.signature.canonicalHash, forgedRel.signature.canonicalHash], count: 1, merkleRoot: merkleRootV1([forgedRel.signature.canonicalHash]) })}`,
    }, "anc-k1", ancKp1.privateKey));

    // 25 releases + 25 anchors AFTER rotation (signed by new anc-k2)
    for (let i = 0; i < 25; i++) {
      const rel = signEvent({
        type: "ReleasePublished", repo: APP_REPO, version: `3.0.${i}`, commit: "c".repeat(40),
        timestamp: `2026-06-11T00:${String(i).padStart(2, "0")}:00.000Z`, artifacts: [], attestations: [],
      }, "rel-k", relKp.privateKey);
      const lh = rel.signature.canonicalHash;
      postLeaves.push(lh);
      events.push(rel);
      events.push(signEvent({
        type: "AttestationPublished", repo: ANCHOR_REPO, version: "0.0.0-anchor", commit: "0".repeat(40),
        timestamp: `2026-06-11T01:${String(i).padStart(2, "0")}:00.000Z`, artifacts: [],
        attestations: [{ type: "ledger.anchor", uri: `xrpl:tx:POST${i}` }],
        notes: `ledger.anchor: pass\n${JSON.stringify({ range: [lh, lh], count: 1, merkleRoot: merkleRootV1([lh]) })}`,
      }, "anc-k2", ancKp2.privateKey));
    }

    const anchorNode = nodeManifest(ANCHOR_REPO, "attestor", [
      {
        name: "a", keyId: "anc-k1", publicKey: ancKp1.publicKey.trim(), contact: "a@x",
        validUntil: rotAt, revokedAt: rotAt, revocationReason: "rotation",
      },
      {
        name: "a", keyId: "anc-k2", publicKey: ancKp2.publicKey.trim(), contact: "a@x",
        validFrom: rotAt,
      },
    ]);

    let loadNodeCalls = 0;
    const idx = buildVerifiedAnchorIndex(events, {
      trustedAttestors: [ANCHOR_REPO],
      trustedPolicy: [ANCHOR_REPO],
      loadNode: (id) => {
        loadNodeCalls++;
        return id === ANCHOR_REPO ? anchorNode : null;
      },
    });

    assert.equal(loadNodeCalls, 1, `loadNode must be cached (called once per repo), got ${loadNodeCalls}`);
    assert.equal(idx.verifiedAnchors.length, 50, "all 25 pre-rotation + 25 post-rotation anchors must verify");
    for (const lh of preLeaves) {
      assert.ok(idx.findEarliestAnchorForLeaf(lh), "pre-rotation leaf must be indexed");
    }
    assert.equal(
      idx.findEarliestAnchorForLeaf(forgedRel.signature.canonicalHash),
      null,
      "post-rotation anchor signed by retired key must be rejected"
    );
    for (const lh of postLeaves) {
      assert.ok(idx.findEarliestAnchorForLeaf(lh), "post-rotation leaf must be indexed");
    }
  });

  it("buildAttestorTimeCtx exposes cached loadNode and memoized deriveConstraintsForRepo", async () => {
    const attestorUrl = pathToFileURL(path.join(REPO_ROOT, "attestor", "scripts", "attest-release.mjs")).href;
    const { buildAttestorTimeCtx } = await import(attestorUrl);
    const ctx = buildAttestorTimeCtx([]);
    assert.equal(typeof ctx.loadNode, "function");
    assert.equal(typeof ctx.deriveConstraintsForRepo, "function");
    const first = ctx.deriveConstraintsForRepo("mcp-tool-shop-org/repomesh");
    const second = ctx.deriveConstraintsForRepo("mcp-tool-shop-org/repomesh");
    assert.strictEqual(first, second, "deriveConstraintsForRepo must memoize per repo");
  });
});
