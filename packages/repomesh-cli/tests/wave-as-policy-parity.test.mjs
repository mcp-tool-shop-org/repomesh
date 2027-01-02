// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Wave AS (73ebb477) — CLI verify-release respects `unscored` and `warn` attestations during
// fail-wins and majority pass checks so CLI verdicts match registry/scripts/build-trust.mjs.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { computeVerifyResult } from "../src/verify/verify-release.mjs";
import { canonicalize } from "../src/verify/canonicalize.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");

function makeKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    privateKey,
    publicPem: publicKey.export({ type: "spki", format: "pem" }).toString().trim(),
  };
}

function signEvent(body, keyId, privateKey) {
  const ev = { ...body };
  delete ev.signature;
  const canonHash = crypto.createHash("sha256").update(canonicalize(ev), "utf8").digest("hex");
  const value = crypto.sign(null, Buffer.from(canonHash, "hex"), privateKey).toString("base64");
  return { ...ev, signature: { alg: "ed25519", keyId, value, canonicalHash: canonHash } };
}

function setupFixture({ securityPolicy = { conflictPolicy: "fail-wins", quorum: 1 } } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repomesh-was-cli-"));
  fs.mkdirSync(path.join(root, "ledger", "events"), { recursive: true });
  fs.mkdirSync(path.join(root, "registry"), { recursive: true });
  fs.mkdirSync(path.join(root, "schemas"), { recursive: true });

  const rel = makeKeypair();
  const reg = makeKeypair();
  const sec = makeKeypair();
  const lic = makeKeypair();

  const writeNode = (id, kind, keyId, publicPem, profileId) => {
    const [org, repo] = id.split("/");
    const dir = path.join(root, "ledger", "nodes", org, repo);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "node.json"), JSON.stringify({
      id, kind, provides: [], consumes: [], interfaces: [], invariants: {},
      maintainers: [{ name: org, keyId, publicKey: publicPem, contact: "x@example.com" }],
    }, null, 2));
    if (profileId) {
      fs.writeFileSync(path.join(dir, "repomesh.profile.json"), JSON.stringify({ profileId, profileVersion: "v1" }));
    }
  };

  writeNode("org/app", "compute", "ci-app-2026", rel.publicPem, "open-source");
  writeNode("mcp-tool-shop-org/repomesh", "registry", "ci-reg-2026", reg.publicPem);
  writeNode("mcp-tool-shop-org/repomesh-security-verifier", "attestor", "ci-sec-2026", sec.publicPem);
  writeNode("mcp-tool-shop-org/repomesh-license-verifier", "attestor", "ci-lic-2026", lic.publicPem);

  const policy = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "verifier.policy.json"), "utf8"));
  policy.checks["security.scan"] = {
    ...policy.checks["security.scan"],
    ...securityPolicy,
  };
  fs.writeFileSync(path.join(root, "verifier.policy.json"), JSON.stringify(policy, null, 2));

  const release = signEvent({
    type: "ReleasePublished", repo: "org/app", version: "1.0.0", commit: "abcdef0",
    timestamp: "2026-01-01T00:00:00Z", artifacts: [{ name: "a", sha256: "a".repeat(64), uri: "x" }], attestations: [],
  }, "ci-app-2026", rel.privateKey);

  const mkAtt = (type, result, keyId, priv, { uriOnly = false } = {}) => signEvent({
    type: "AttestationPublished", repo: "org/app", version: "1.0.0", commit: "abcdef0",
    timestamp: "2026-01-02T00:00:00Z", artifacts: [{ name: "att", sha256: "b".repeat(64), uri: "x" }],
    attestations: [{ type, uri: `repomesh:attestor:${type}:${result}` }],
    notes: uriOnly ? "" : `${type}: ${result} — test`,
  }, keyId, priv);

  const baseEvents = [
    release,
    mkAtt("sbom.present", "pass", "ci-reg-2026", reg.privateKey),
    mkAtt("provenance.present", "pass", "ci-reg-2026", reg.privateKey),
    mkAtt("signature.chain", "pass", "ci-reg-2026", reg.privateKey),
    mkAtt("license.audit", "pass", "ci-lic-2026", lic.privateKey),
  ];

  const writeEvents = (evs) => {
    fs.writeFileSync(
      path.join(root, "ledger", "events", "events.jsonl"),
      evs.map((e) => JSON.stringify(e)).join("\n") + "\n"
    );
  };

  return { root, reg, sec, lic, mkAtt, baseEvents, writeEvents };
}

describe("Wave AS (73ebb477): CLI verify-release enforces unscored and warn under fail-wins & majority", () => {
  it("fail-wins rejects mixed {pass, unscored} (both note form and URI-only form)", async () => {
    const fx = setupFixture({ securityPolicy: { conflictPolicy: "fail-wins", quorum: 1 } });
    try {
      fx.writeEvents([
        ...fx.baseEvents,
        fx.mkAtt("security.scan", "pass", "ci-reg-2026", fx.reg.privateKey),
        fx.mkAtt("security.scan", "unscored", "ci-sec-2026", fx.sec.privateKey),
      ]);
      const rNote = await computeVerifyResult({ repo: "org/app", version: "1.0.0", local: fx.root });
      assert.equal(rNote.status, "FAIL", "unscored attestation must poison pass under fail-wins");
      assert.ok(rNote.result.gate.failures.some((f) => f.check === "security.scan" && /unscored/i.test(f.reason)));

      fx.writeEvents([
        ...fx.baseEvents,
        fx.mkAtt("security.scan", "pass", "ci-reg-2026", fx.reg.privateKey),
        fx.mkAtt("security.scan", "unscored", "ci-sec-2026", fx.sec.privateKey, { uriOnly: true }),
      ]);
      const rUri = await computeVerifyResult({ repo: "org/app", version: "1.0.0", local: fx.root });
      assert.equal(rUri.status, "FAIL", "URI-only unscored attestation must also poison pass under fail-wins");
    } finally {
      fs.rmSync(fx.root, { recursive: true, force: true });
    }
  });

  it("fail-wins rejects mixed {pass, warn} instead of ignoring warn", async () => {
    const fx = setupFixture({ securityPolicy: { conflictPolicy: "fail-wins", quorum: 1 } });
    try {
      fx.writeEvents([
        ...fx.baseEvents,
        fx.mkAtt("security.scan", "pass", "ci-reg-2026", fx.reg.privateKey),
        fx.mkAtt("security.scan", "warn", "ci-sec-2026", fx.sec.privateKey),
      ]);
      const r = await computeVerifyResult({ repo: "org/app", version: "1.0.0", local: fx.root });
      assert.equal(r.status, "FAIL", "warn attestation must block pass under fail-wins");
      assert.ok(r.result.gate.failures.some((f) => f.check === "security.scan" && /warn/i.test(f.reason)));
    } finally {
      fs.rmSync(fx.root, { recursive: true, force: true });
    }
  });

  it("majority rejects a {pass, unscored} tie instead of ignoring unscored", async () => {
    const fx = setupFixture({ securityPolicy: { conflictPolicy: "majority", quorum: 1 } });
    try {
      fx.writeEvents([
        ...fx.baseEvents,
        fx.mkAtt("security.scan", "pass", "ci-reg-2026", fx.reg.privateKey),
        fx.mkAtt("security.scan", "unscored", "ci-sec-2026", fx.sec.privateKey),
      ]);
      const r = await computeVerifyResult({ repo: "org/app", version: "1.0.0", local: fx.root });
      assert.equal(r.status, "FAIL", "1 pass vs 1 unscored tie must not pass under majority");
      assert.ok(r.result.gate.failures.some((f) => f.check === "security.scan" && /unscored/i.test(f.reason)));
    } finally {
      fs.rmSync(fx.root, { recursive: true, force: true });
    }
  });
});
