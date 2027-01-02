// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Wave Q 4d1b0166 + ca7165ce — buildTrust startup manifest indexing & O(1) key lookup tests.
// Verifies cached manifest lookups, O(1) trusted-key resolution, missing/corrupt manifest
// handling, keyId collision fail-closed behavior, and cross-repo governance key revocation.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalizeForHash } from "../../ledger/scripts/canonicalize.mjs";
import { buildTrust } from "../scripts/build-trust.mjs";

function genKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    publicPem: publicKey.export({ type: "spki", format: "pem" }).toString().trim(),
    privateKey,
  };
}

function signEvent(body, keyId, privateKey) {
  const copy = JSON.parse(JSON.stringify(body));
  delete copy.signature;
  const canonicalHash = crypto
    .createHash("sha256")
    .update(canonicalizeForHash(copy), "utf8")
    .digest("hex");
  const value = crypto.sign(null, Buffer.from(canonicalHash, "hex"), privateKey).toString("base64");
  return { ...copy, signature: { alg: "ed25519", keyId, value, canonicalHash } };
}

function writeNode(root, id, manifest) {
  const [org, repo] = id.split("/");
  const dir = path.join(root, "ledger", "nodes", org, repo);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "node.json"), JSON.stringify(manifest, null, 2));
}

function writeLedger(root, events) {
  const dir = path.join(root, "ledger", "events");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "events.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
}

function writePolicy(root, policy) {
  fs.writeFileSync(path.join(root, "verifier.policy.json"), JSON.stringify(policy, null, 2));
}

describe("Wave Q 4d1b0166 — buildTrust startup manifest cache and O(1) key lookup", () => {
  it("scores releases, attestations, and key events accurately using startup-indexed manifests", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rm-wq-trust-idx-"));
    try {
      const appK1 = genKeypair();
      const attK1 = genKeypair();
      const govK1 = genKeypair();
      const govK2 = genKeypair();

      writeNode(tmpRoot, "org/app", {
        id: "org/app",
        kind: "compute",
        maintainers: [{ name: "app", keyId: "app-k1", publicKey: appK1.publicPem, contact: "a@x" }],
      });
      writeNode(tmpRoot, "org/att", {
        id: "org/att",
        kind: "attestor",
        maintainers: [{ name: "att", keyId: "att-k1", publicKey: attK1.publicPem, contact: "b@x" }],
      });
      // Governance node with stripped window fields for gov-k1.
      writeNode(tmpRoot, "org/gov", {
        id: "org/gov",
        kind: "policy",
        maintainers: [
          { name: "gov", keyId: "gov-k1", publicKey: govK1.publicPem, contact: "g@x" },
          { name: "gov", keyId: "gov-k2", publicKey: govK2.publicPem, contact: "g@x" },
        ],
      });
      // Corrupt node.json for another repo to verify graceful fallback/caching.
      const badDir = path.join(tmpRoot, "ledger", "nodes", "org", "corrupt");
      fs.mkdirSync(badDir, { recursive: true });
      fs.writeFileSync(path.join(badDir, "node.json"), "{not-valid-json");

      writePolicy(tmpRoot, {
        v: 2,
        trustedAttestors: ["org/att"],
        trustedPolicy: ["org/gov"],
        checks: {
          "license.audit": { mode: "trusted-set", trustedNodes: ["org/att"] },
        },
      });

      const rel1 = signEvent(
        {
          type: "ReleasePublished",
          repo: "org/app",
          version: "1.0.0",
          commit: "a".repeat(40),
          timestamp: "2026-05-10T00:00:00.000Z",
          artifacts: [{ name: "pkg.tgz", sha256: "b".repeat(64), uri: "https://example.com/pkg.tgz" }],
          attestations: [],
        },
        "app-k1",
        appK1.privateKey,
      );
      const att1 = signEvent(
        {
          type: "AttestationPublished",
          repo: "org/app",
          version: "1.0.0",
          commit: "a".repeat(40),
          timestamp: "2026-05-10T01:00:00.000Z",
          artifacts: [],
          attestations: [{ type: "license.audit", uri: "repomesh:attestor:license.audit:pass" }],
          notes: "license.audit: pass — MIT",
        },
        "att-k1",
        attK1.privateKey,
      );
      // Missing-node and corrupt-node releases should be cleanly dropped (cached miss/error).
      const missingRel = signEvent(
        {
          type: "ReleasePublished",
          repo: "org/missing",
          version: "1.0.0",
          commit: "c".repeat(40),
          timestamp: "2026-05-10T02:00:00.000Z",
          artifacts: [],
          attestations: [],
        },
        "missing-k1",
        appK1.privateKey,
      );
      const corruptRel = signEvent(
        {
          type: "ReleasePublished",
          repo: "org/corrupt",
          version: "1.0.0",
          commit: "d".repeat(40),
          timestamp: "2026-05-10T03:00:00.000Z",
          artifacts: [],
          attestations: [],
        },
        "corrupt-k1",
        appK1.privateKey,
      );
      // Revoke gov-k1 on org/gov, then gov-k1 tries to revoke app-k1 (ca7165ce).
      const revokeGov = signEvent(
        {
          type: "KeyRevocation",
          repo: "org/gov",
          timestamp: "2026-05-08T00:00:00.000Z",
          key: { action: "revoke", revokedKeyId: "gov-k1", reason: "compromise", invalidAfter: "2026-05-07T00:00:00.000Z" },
        },
        "gov-k2",
        govK2.privateKey,
      );
      const forgedAppRevoke = signEvent(
        {
          type: "KeyRevocation",
          repo: "org/app",
          timestamp: "2026-05-09T00:00:00.000Z",
          key: { action: "revoke", revokedKeyId: "app-k1", reason: "compromise", invalidAfter: "2026-05-01T00:00:00.000Z" },
        },
        "gov-k1",
        govK1.privateKey,
      );

      writeLedger(tmpRoot, [revokeGov, forgedAppRevoke, rel1, att1, missingRel, corruptRel]);

      const trust = buildTrust({ root: tmpRoot, write: false });
      const appEntry = trust.find((e) => e.repo === "org/app" && e.version === "1.0.0");
      assert.ok(appEntry, "valid release must be scored (forged governance revoke ignored)");
      assert.equal(trust.find((e) => e.repo === "org/missing"), undefined);
      assert.equal(trust.find((e) => e.repo === "org/corrupt"), undefined);
      assert.equal(appEntry.attestationSources?.["license.audit"]?.consensus ?? appEntry.checks?.["license.audit"], "pass");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("still throws on keyId collision across multiple trusted nodes with the O(1) index", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rm-wq-trust-coll-"));
    try {
      const k1 = genKeypair();
      const k2 = genKeypair();
      writeNode(tmpRoot, "org/att1", {
        id: "org/att1",
        kind: "attestor",
        maintainers: [{ name: "a1", keyId: "shared-key", publicKey: k1.publicPem, contact: "a@x" }],
      });
      writeNode(tmpRoot, "org/att2", {
        id: "org/att2",
        kind: "attestor",
        maintainers: [{ name: "a2", keyId: "shared-key", publicKey: k2.publicPem, contact: "b@x" }],
      });
      writePolicy(tmpRoot, {
        v: 2,
        trustedAttestors: ["org/att1", "org/att2"],
      });
      const att = signEvent(
        {
          type: "AttestationPublished",
          repo: "org/app",
          version: "1.0.0",
          commit: "a".repeat(40),
          timestamp: "2026-05-10T01:00:00.000Z",
          artifacts: [],
          attestations: [{ type: "license.audit", uri: "repomesh:attestor:license.audit:pass" }],
          notes: "license.audit: pass — MIT",
        },
        "shared-key",
        k1.privateKey,
      );
      writeLedger(tmpRoot, [att]);

      assert.throws(
        () => buildTrust({ root: tmpRoot, write: false }),
        /collision across multiple trusted nodes/i,
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("reads each node.json at most once across many releases, attestations, and key events", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rm-wbg-trust-reads-"));
    const origReadFileSync = fs.readFileSync;
    try {
      const appAK1 = genKeypair();
      const appAK2 = genKeypair();
      const appBK1 = genKeypair();
      const attK1 = genKeypair();
      const polK1 = genKeypair();

      writeNode(tmpRoot, "org/app-a", {
        id: "org/app-a",
        kind: "compute",
        maintainers: [
          { name: "a1", keyId: "app-a-k1", publicKey: appAK1.publicPem, contact: "a@x" },
          { name: "a2", keyId: "app-a-k2", publicKey: appAK2.publicPem, contact: "a@x" },
        ],
      });
      writeNode(tmpRoot, "org/app-b", {
        id: "org/app-b",
        kind: "compute",
        maintainers: [
          { name: "b1", keyId: "app-b-k1", publicKey: appBK1.publicPem, contact: "b@x" },
        ],
      });
      writeNode(tmpRoot, "org/att", {
        id: "org/att",
        kind: "attestor",
        maintainers: [
          { name: "att", keyId: "att-k1", publicKey: attK1.publicPem, contact: "att@x" },
        ],
      });
      writeNode(tmpRoot, "org/pol", {
        id: "org/pol",
        kind: "policy",
        maintainers: [
          { name: "pol", keyId: "pol-k1", publicKey: polK1.publicPem, contact: "pol@x" },
        ],
      });

      writePolicy(tmpRoot, {
        v: 2,
        trustedAttestors: ["org/att"],
        trustedPolicy: ["org/pol"],
        checks: {
          "license.audit": { mode: "trusted-set", trustedNodes: ["org/att"] },
          "security.scan": { mode: "trusted-set", trustedNodes: ["org/att"] },
        },
      });

      const events = [];
      // Key rotation + revocation on org/app-a (triggers deriveKeyWindowConstraints + getMaintainerFor).
      events.push(
        signEvent(
          {
            type: "KeyRotation",
            repo: "org/app-a",
            timestamp: "2026-05-01T00:00:00.000Z",
            key: { action: "rotate", oldKeyId: "app-a-k1", newKeyId: "app-a-k2", graceUntil: "2026-05-05T00:00:00.000Z" },
          },
          "app-a-k1",
          appAK1.privateKey,
        ),
      );
      events.push(
        signEvent(
          {
            type: "KeyRevocation",
            repo: "org/app-a",
            timestamp: "2026-05-06T00:00:00.000Z",
            key: { action: "revoke", revokedKeyId: "app-a-k1", reason: "compromise", invalidAfter: "2026-05-05T00:00:00.000Z" },
          },
          "app-a-k2",
          appAK2.privateKey,
        ),
      );

      // 4 releases for org/app-a (3 valid with app-a-k2, 1 post-revocation with app-a-k1 dropped)
      // + 2 releases for org/app-b, each with multiple third-party attestations.
      for (let i = 1; i <= 3; i++) {
        const version = `1.${i}.0`;
        events.push(
          signEvent(
            {
              type: "ReleasePublished",
              repo: "org/app-a",
              version,
              commit: String(i).repeat(40),
              timestamp: `2026-05-1${i}T00:00:00.000Z`,
              artifacts: [{ name: `pkg-${i}.tgz`, sha256: String(i).repeat(64), uri: `https://example.com/${i}.tgz` }],
              attestations: [],
            },
            "app-a-k2",
            appAK2.privateKey,
          ),
        );
        events.push(
          signEvent(
            {
              type: "AttestationPublished",
              repo: "org/app-a",
              version,
              commit: String(i).repeat(40),
              timestamp: `2026-05-1${i}T01:00:00.000Z`,
              artifacts: [],
              attestations: [
                { type: "license.audit", uri: "repomesh:attestor:license.audit:pass" },
                { type: "security.scan", uri: "repomesh:attestor:security.scan:pass" },
              ],
              notes: "license.audit: pass — MIT\nsecurity.scan: pass — 0 vulns",
            },
            "att-k1",
            attK1.privateKey,
          ),
        );
      }

      // Post-revocation release signed by revoked app-a-k1 must be rejected.
      events.push(
        signEvent(
          {
            type: "ReleasePublished",
            repo: "org/app-a",
            version: "9.9.9",
            commit: "f".repeat(40),
            timestamp: "2026-05-20T00:00:00.000Z",
            artifacts: [{ name: "bad.tgz", sha256: "e".repeat(64), uri: "https://example.com/bad.tgz" }],
            attestations: [],
          },
          "app-a-k1",
          appAK1.privateKey,
        ),
      );

      for (let i = 1; i <= 2; i++) {
        const version = `2.${i}.0`;
        events.push(
          signEvent(
            {
              type: "ReleasePublished",
              repo: "org/app-b",
              version,
              commit: "b".repeat(40),
              timestamp: `2026-05-1${i}T02:00:00.000Z`,
              artifacts: [{ name: `b-${i}.tgz`, sha256: "c".repeat(64), uri: `https://example.com/b-${i}.tgz` }],
              attestations: [],
            },
            "app-b-k1",
            appBK1.privateKey,
          ),
        );
        events.push(
          signEvent(
            {
              type: "AttestationPublished",
              repo: "org/app-b",
              version,
              commit: "b".repeat(40),
              timestamp: `2026-05-1${i}T03:00:00.000Z`,
              artifacts: [],
              attestations: [{ type: "license.audit", uri: "repomesh:attestor:license.audit:pass" }],
              notes: "license.audit: pass — Apache-2.0",
            },
            "att-k1",
            attK1.privateKey,
          ),
        );
      }

      writeLedger(tmpRoot, events);

      const nodeJsonReads = new Map();
      fs.readFileSync = function patchedReadFileSync(filePath, ...rest) {
        const normalized = String(filePath).replace(/\\/g, "/");
        if (normalized.endsWith("/node.json")) {
          nodeJsonReads.set(normalized, (nodeJsonReads.get(normalized) || 0) + 1);
        }
        return origReadFileSync.call(fs, filePath, ...rest);
      };

      const trust = buildTrust({ root: tmpRoot, write: false });

      // Every registered node.json must have been read exactly ONCE (during startup enumeration).
      assert.equal(nodeJsonReads.size, 4, "expected exactly 4 registered node.json files read at startup");
      for (const [filePath, count] of nodeJsonReads.entries()) {
        assert.equal(count, 1, `expected ${filePath} to be read once, got ${count}`);
      }

      // Verify identical trust index semantics: 3 valid org/app-a releases + 2 valid org/app-b releases;
      // post-revocation 9.9.9 must be dropped.
      assert.equal(trust.length, 5);
      assert.equal(trust.find((e) => e.repo === "org/app-a" && e.version === "9.9.9"), undefined);
      const a1 = trust.find((e) => e.repo === "org/app-a" && e.version === "1.1.0");
      assert.ok(a1);
      assert.equal(a1.integrityScore, 45); // signed (15) + hasArtifacts (15) + noPolicyViolations (15)
      assert.equal(a1.assuranceScore, 70); // license.audit (30) + security.scan (40)
      assert.equal(a1.verdict, "PARTIAL");
      assert.equal(a1.attestationSources["license.audit"].consensus, "pass");
      assert.equal(a1.attestationSources["security.scan"].consensus, "pass");

      const b1 = trust.find((e) => e.repo === "org/app-b" && e.version === "2.1.0");
      assert.ok(b1);
      assert.equal(b1.integrityScore, 45);
      assert.equal(b1.assuranceScore, 30); // license.audit (30)
      assert.equal(b1.attestationSources["license.audit"].consensus, "pass");
    } finally {
      fs.readFileSync = origReadFileSync;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
