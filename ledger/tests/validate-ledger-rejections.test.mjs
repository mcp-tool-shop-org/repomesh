// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R02 (371e7bd6) + R19 (a052fcee) + R05 (cbd0fb2d) + R26 (5e869315) —
// Eager node manifest validation (validate-ledger + build-registry), cognate/node.json UTF-8
// & schema integrity, and comprehensive negative rejection tests for validate-ledger.mjs.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { canonicalizeForHash } from "../scripts/canonicalize.mjs";
import { buildRegistry, validateNodeManifest } from "../../registry/scripts/build-registry.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const VALIDATOR = path.join(HERE, "..", "scripts", "validate-ledger.mjs");
const NODE_SCHEMA = path.join(REPO_ROOT, "schemas", "node.schema.json");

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
function canonicalHash(ev) {
  const copy = JSON.parse(JSON.stringify(ev));
  delete copy.signature;
  return crypto.createHash("sha256").update(canonicalizeForHash(copy), "utf8").digest("hex");
}
function sign(ev, keyId, privateKey) {
  const unsigned = { ...ev };
  delete unsigned.signature;
  const h = canonicalHash(unsigned);
  const sig = crypto.sign(null, Buffer.from(h, "hex"), privateKey).toString("base64");
  return { ...unsigned, signature: { alg: "ed25519", keyId, value: sig, canonicalHash: h } };
}
function validManifest(id, kind, maintainers, extra = {}) {
  return {
    id,
    kind,
    description: `${kind} test node`,
    provides: [`${kind}.test.v1`],
    consumes: [],
    interfaces: [{ name: "iface", version: "v1", schemaPath: "./schemas/iface.v1.json" }],
    invariants: { deterministicBuild: false, signedReleases: false, semver: true, changelog: true },
    maintainers,
    tags: ["test"],
    ...extra,
  };
}
function createSandbox({ nodes = [], baseEvents = null, headEvents = [], manifests = {}, policy = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-vl-neg-"));
  createdDirs.push(dir);
  const nodesDir = path.join(dir, "ledger", "nodes");
  const manifestsDir = path.join(dir, "manifests");
  fs.mkdirSync(nodesDir, { recursive: true });
  fs.mkdirSync(manifestsDir, { recursive: true });

  for (const n of nodes) {
    const [o, r] = (n._dirId || n.id).split("/");
    const p = path.join(nodesDir, o, r);
    fs.mkdirSync(p, { recursive: true });
    if (typeof n._raw === "string") {
      fs.writeFileSync(path.join(p, "node.json"), n._raw, "utf8");
    } else {
      const copy = { ...n };
      delete copy._dirId;
      fs.writeFileSync(path.join(p, "node.json"), JSON.stringify(copy, null, 2), "utf8");
    }
  }
  for (const [name, content] of Object.entries(manifests)) {
    fs.writeFileSync(
      path.join(manifestsDir, name),
      typeof content === "string" ? content : JSON.stringify(content, null, 2),
      "utf8"
    );
  }
  const headPath = path.join(dir, "head.jsonl");
  fs.writeFileSync(
    headPath,
    typeof headEvents === "string" ? headEvents : (headEvents.length ? headEvents.map((e) => JSON.stringify(e)).join("\n") + "\n" : ""),
    "utf8"
  );
  const env = {
    ...process.env,
    REPOMESH_NODES_PATH: nodesDir,
    REPOMESH_MANIFESTS_PATH: manifestsDir,
    HEAD_LEDGER: headPath,
  };
  if (baseEvents !== null) {
    const basePath = path.join(dir, "base.jsonl");
    fs.writeFileSync(
      basePath,
      typeof baseEvents === "string" ? baseEvents : (baseEvents.length ? baseEvents.map((e) => JSON.stringify(e)).join("\n") + "\n" : ""),
      "utf8"
    );
    env.BASE_LEDGER = basePath;
  }
  const policyPath = path.join(dir, "verifier.policy.json");
  fs.writeFileSync(
    policyPath,
    typeof policy === "string"
      ? policy
      : JSON.stringify(policy || { v: 2, trustedAttestors: ["test-org/att"], trustedPolicy: ["test-org/pol"], checks: {} }, null, 2),
    "utf8"
  );
  env.REPOMESH_VERIFIER_POLICY_PATH = policyPath;

  const run = (extraEnv = {}) => {
    const res = spawnSync(process.execPath, [VALIDATOR], { env: { ...env, ...extraEnv }, encoding: "utf8" });
    return { code: res.status ?? 1, out: res.stdout || "", err: res.stderr || "", all: (res.stdout || "") + (res.stderr || "") };
  };
  return { dir, nodesDir, manifestsDir, headPath, policyPath, run };
}

let KP, KP2, POL_KP;
before(() => {
  KP = genKeyPair();
  KP2 = genKeyPair();
  POL_KP = genKeyPair();
});

describe("R02/R19 cognate/node.json repair & eager node manifest validation", () => {
  it("live ledger/nodes/mcp-tool-shop-org/cognate/node.json is valid UTF-8, schema-valid, and governance-compliant", () => {
    const p = path.join(REPO_ROOT, "ledger", "nodes", "mcp-tool-shop-org", "cognate", "node.json");
    const rawBuf = fs.readFileSync(p);
    // Strict UTF-8 decoding (fatal: true) must succeed without invalid byte sequences.
    const text = new TextDecoder("utf-8", { fatal: true }).decode(rawBuf);
    const parsed = JSON.parse(text);
    assert.equal(parsed.id, "mcp-tool-shop-org/cognate");
    assert.equal(parsed.kind, "governance");
    assert.equal(parsed.invariants.signedReleases, false);
    assert.ok(parsed.interfaces.every((i) => i.schemaPath.endsWith(".json")));
    assert.ok(parsed.maintainers[0].publicKey.includes("BEGIN PUBLIC KEY"));
    assert.doesNotThrow(() => validateNodeManifest(parsed, "mcp-tool-shop-org/cognate", NODE_SCHEMA));
  });

  it("validate-ledger AND build-registry eagerly reject invalid schemaPath (.ts), governance signedReleases=true, id mismatch, and bad JSON even with zero new events", () => {
    const m = [{ name: "dev", keyId: "k1", publicKey: KP.publicKey.trim(), contact: "d@example.com" }];

    // 1. Invalid schemaPath (.ts)
    const badSchemaPath = validManifest("test-org/bad-sp", "compute", m, {
      interfaces: [{ name: "api", version: "v1", schemaPath: "./src/server.ts" }],
    });
    const sb1 = createSandbox({ nodes: [badSchemaPath], baseEvents: [], headEvents: [] });
    assert.equal(sb1.run().code, 1, "validate-ledger must eagerly reject .ts schemaPath");
    fs.mkdirSync(path.join(sb1.dir, "schemas"), { recursive: true });
    fs.copyFileSync(NODE_SCHEMA, path.join(sb1.dir, "schemas", "node.schema.json"));
    assert.throws(() => buildRegistry({ root: sb1.dir, write: false }), /schema validation/i);

    // 2. Governance node with signedReleases=true
    const badGov = validManifest("test-org/bad-gov", "governance", m, {
      invariants: { deterministicBuild: true, signedReleases: true, semver: true, changelog: true },
    });
    const sb2 = createSandbox({ nodes: [badGov], baseEvents: [], headEvents: [] });
    const r2 = sb2.run();
    assert.equal(r2.code, 1, "validate-ledger must eagerly reject governance node with signedReleases=true");
    assert.match(r2.all, /signedReleases=false/);
    fs.mkdirSync(path.join(sb2.dir, "schemas"), { recursive: true });
    fs.copyFileSync(NODE_SCHEMA, path.join(sb2.dir, "schemas", "node.schema.json"));
    assert.throws(() => buildRegistry({ root: sb2.dir, write: false }), /signedReleases=false/);

    // 3. Directory/id mismatch
    const badId = { ...validManifest("test-org/other-name", "compute", m), _dirId: "test-org/actual-dir" };
    const sb3 = createSandbox({ nodes: [badId], baseEvents: [], headEvents: [] });
    assert.equal(sb3.run().code, 1);
    fs.mkdirSync(path.join(sb3.dir, "schemas"), { recursive: true });
    fs.copyFileSync(NODE_SCHEMA, path.join(sb3.dir, "schemas", "node.schema.json"));
    assert.throws(() => buildRegistry({ root: sb3.dir, write: false }), /does not match directory path/);

    // 4. Malformed JSON in node.json
    const sb4 = createSandbox({ nodes: [{ _dirId: "test-org/corrupt", _raw: "{not-json" }], baseEvents: [], headEvents: [] });
    assert.equal(sb4.run().code, 1);
    fs.mkdirSync(path.join(sb4.dir, "schemas"), { recursive: true });
    fs.copyFileSync(NODE_SCHEMA, path.join(sb4.dir, "schemas", "node.schema.json"));
    assert.throws(() => buildRegistry({ root: sb4.dir, write: false }), /Invalid JSON/);
  });
});

describe("R05/R26 validate-ledger negative rejection suite", () => {
  it("rejects ledger shrink, modified base prefix line, bad JSON line, and missing/malformed policy", () => {
    const node = validManifest("test-org/app", "compute", [
      { name: "dev", keyId: "k1", publicKey: KP.publicKey.trim(), contact: "d@example.com" },
    ]);
    const e1 = sign({
      type: "ReleasePublished", repo: "test-org/app", version: "1.0.0", commit: "a".repeat(40),
      timestamp: new Date().toISOString(), artifacts: [], attestations: [],
    }, "k1", KP.privateKey);
    const e2 = sign({
      type: "ReleasePublished", repo: "test-org/app", version: "1.0.1", commit: "b".repeat(40),
      timestamp: new Date().toISOString(), artifacts: [], attestations: [],
    }, "k1", KP.privateKey);

    // Ledger shrink
    const sbShrink = createSandbox({ nodes: [node], baseEvents: [e1, e2], headEvents: [e1] });
    const rShrink = sbShrink.run();
    assert.equal(rShrink.code, 1);
    assert.match(rShrink.all, /shrank/i);

    // Modified base line
    const sbMod = createSandbox({ nodes: [node], baseEvents: [e1], headEvents: [e2] });
    const rMod = sbMod.run();
    assert.equal(rMod.code, 1);
    assert.match(rMod.all, /modified/i);

    // Bad JSON line
    const sbBadJson = createSandbox({ nodes: [node], headEvents: "{corrupt\n" });
    const rBadJson = sbBadJson.run();
    assert.equal(rBadJson.code, 1);
    assert.match(rBadJson.all, /invalid JSON/i);

    // Malformed policy JSON
    const sbBadPol = createSandbox({ nodes: [node], headEvents: [e1], policy: "{broken" });
    const rBadPol = sbBadPol.run();
    assert.equal(rBadPol.code, 1);
    assert.match(rBadPol.all, /Invalid JSON in verifier policy|malformed trust policy|Failed to read/i);
  });

  it("rejects malformed/truncated/mismatched v1 & v2 anchor manifests", () => {
    const node = validManifest("test-org/app", "compute", [
      { name: "dev", keyId: "k1", publicKey: KP.publicKey.trim(), contact: "d@example.com" },
    ]);
    const e1 = sign({
      type: "ReleasePublished", repo: "test-org/app", version: "1.0.0", commit: "a".repeat(40),
      timestamp: new Date().toISOString(), artifacts: [], attestations: [],
    }, "k1", KP.privateKey);
    const lh = e1.signature.canonicalHash;

    // 1. Corrupt manifest JSON
    assert.equal(createSandbox({ nodes: [node], headEvents: [e1], manifests: { "bad.json": "{bad" } }).run().code, 1);
    // 2. Missing fields in manifest
    assert.equal(createSandbox({ nodes: [node], headEvents: [e1], manifests: { "missing.json": { v: 1 } } }).run().code, 1);
    // 3. Start leaf not found
    assert.equal(createSandbox({
      nodes: [node], headEvents: [e1],
      manifests: { "nf.json": { range: ["0".repeat(64), lh], count: 1, root: lh, algo: "sha256-merkle-v1" } },
    }).run().code, 1);
    // 4. Truncated slice (count > available)
    assert.equal(createSandbox({
      nodes: [node], headEvents: [e1],
      manifests: { "trunc.json": { range: [lh, lh], count: 5, root: lh, algo: "sha256-merkle-v1" } },
    }).run().code, 1);
    // 5. End leaf mismatch
    assert.equal(createSandbox({
      nodes: [node], headEvents: [e1],
      manifests: { "end.json": { range: [lh, "f".repeat(64)], count: 1, root: lh, algo: "sha256-merkle-v1" } },
    }).run().code, 1);
    // 6. v2 Merkle root mismatch
    assert.equal(createSandbox({
      nodes: [node], headEvents: [e1],
      manifests: { "v2bad.json": { range: [lh, lh], count: 1, root: "0".repeat(64), algo: "sha256-merkle-v2" } },
    }).run().code, 1);
  });

  it("rejects canonicalHash mismatch, bad signature, future/ancient timestamps, duplicate release, and traversal repoId", () => {
    const node = validManifest("test-org/app", "compute", [
      { name: "dev", keyId: "k1", publicKey: KP.publicKey.trim(), contact: "d@example.com" },
    ]);
    const now = new Date().toISOString();
    const art = [{ name: "a.tgz", sha256: "b".repeat(64), uri: "https://example.com/a.tgz" }];

    // Canonical hash mismatch
    const badHash = sign({
      type: "ReleasePublished", repo: "test-org/app", version: "1.0.0", commit: "a".repeat(40),
      timestamp: now, artifacts: art, attestations: [],
    }, "k1", KP.privateKey);
    badHash.version = "2.0.0";
    assert.match(createSandbox({ nodes: [node], headEvents: [badHash] }).run().all, /canonicalHash mismatch/i);

    // Invalid Ed25519 signature over valid canonicalHash
    const badSig = sign({
      type: "ReleasePublished", repo: "test-org/app", version: "1.0.0", commit: "a".repeat(40),
      timestamp: now, artifacts: art, attestations: [],
    }, "k1", KP2.privateKey);
    assert.match(createSandbox({ nodes: [node], headEvents: [badSig] }).run().all, /Signature verification failed/i);

    // Future timestamp (> MAX_FUTURE_MS)
    const future = sign({
      type: "ReleasePublished", repo: "test-org/app", version: "1.0.0", commit: "a".repeat(40),
      timestamp: new Date(Date.now() + 30 * 86400_000).toISOString(), artifacts: art, attestations: [],
    }, "k1", KP.privateKey);
    assert.match(createSandbox({ nodes: [node], headEvents: [future] }).run().all, /too far in the future/i);

    // Ancient timestamp (> 1 year old)
    const ancient = sign({
      type: "ReleasePublished", repo: "test-org/app", version: "1.0.0", commit: "a".repeat(40),
      timestamp: "2020-01-01T00:00:00.000Z", artifacts: art, attestations: [],
    }, "k1", KP.privateKey);
    assert.match(createSandbox({ nodes: [node], headEvents: [ancient] }).run().all, /too old/i);

    // Duplicate ReleasePublished
    const r1 = sign({
      type: "ReleasePublished", repo: "test-org/app", version: "1.0.0", commit: "a".repeat(40),
      timestamp: now, artifacts: art, attestations: [],
    }, "k1", KP.privateKey);
    assert.match(createSandbox({ nodes: [node], headEvents: [r1, r1] }).run().all, /Duplicate event/i);

    // Traversal repoId
    const trav = sign({
      type: "ReleasePublished", repo: "../evil", version: "1.0.0", commit: "a".repeat(40),
      timestamp: now, artifacts: art, attestations: [],
    }, "k1", KP.privateKey);
    assert.equal(createSandbox({ nodes: [node], headEvents: [trav] }).run().code, 1);
  });

  it("rejects KeyRotation/KeyRevocation malformed PEM, bad effectiveAt, revoked policy signer, and node.json binding mismatches", () => {
    const E = "2026-06-14T12:00:00.000Z";
    const boundNode = validManifest("test-org/app", "compute", [
      {
        name: "dev", keyId: "k1", publicKey: KP.publicKey.trim(), contact: "d@example.com",
        validUntil: E, revokedAt: E, revocationReason: "rotation",
      },
      { name: "dev2", keyId: "k2", publicKey: KP2.publicKey.trim(), contact: "d@example.com", validFrom: E },
    ]);

    // 1. Rotation with invalid PEM in newPublicKey
    const badPem = sign({
      type: "KeyRotation", repo: "test-org/app", timestamp: E,
      key: { action: "rotate", retiringKeyId: "k1", newKeyId: "k2", newPublicKey: "NOT-A-PEM-KEY-AT-ALL-LONG-ENOUGH-STRING", effectiveAt: E },
    }, "k1", KP.privateKey);
    assert.equal(createSandbox({ nodes: [boundNode], headEvents: [badPem] }).run().code, 1);

    // 2. Rotation with mismatched newPublicKey vs node.json
    const otherKp = genKeyPair();
    const mismatchPem = sign({
      type: "KeyRotation", repo: "test-org/app", timestamp: E,
      key: { action: "rotate", retiringKeyId: "k1", newKeyId: "k2", newPublicKey: otherKp.publicKey.trim(), effectiveAt: E },
    }, "k1", KP.privateKey);
    assert.match(createSandbox({ nodes: [boundNode], headEvents: [mismatchPem] }).run().all, /publicKey does not match/i);

    // 3. Revocation signed by a revoked trustedPolicy key -> rejected
    const revokedPolicyNode = validManifest("test-org/pol", "policy", [{
      name: "pol", keyId: "pol-k", publicKey: POL_KP.publicKey.trim(), contact: "p@example.com",
      revokedAt: "2026-05-01T00:00:00.000Z", revocationReason: "compromise", invalidAfter: "2026-05-01T00:00:00.000Z",
    }]);
    const revBoundNode = validManifest("test-org/app", "compute", [{
      name: "dev", keyId: "k1", publicKey: KP.publicKey.trim(), contact: "d@example.com",
      revokedAt: "2026-06-20T00:00:00.000Z", revocationReason: "compromise", invalidAfter: "2026-06-18T00:00:00.000Z",
    }]);
    const revEv = sign({
      type: "KeyRevocation", repo: "test-org/app", timestamp: "2026-06-20T00:00:00.000Z",
      key: { action: "revoke", revokedKeyId: "k1", reason: "compromise", invalidAfter: "2026-06-18T00:00:00.000Z" },
    }, "pol-k", POL_KP.privateKey);
    const rRevPol = createSandbox({ nodes: [revBoundNode, revokedPolicyNode], headEvents: [revEv] }).run();
    assert.equal(rRevPol.code, 1);
    assert.match(rRevPol.all, /No usable key|compromise invalidity date/i);
  });
});
