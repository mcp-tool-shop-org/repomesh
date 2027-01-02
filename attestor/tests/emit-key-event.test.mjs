// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// B-emit — attestor/scripts/emit-key-event.mjs (root-side twin of `repomesh key rotate|revoke`).
// Contract: docs/contracts/key-lifecycle-contract.md §4 (event shapes), §7 (emission), §8 (binding).
//
// This script reuses signEvent from verifiers/lib/common.mjs (contract §7), so we verify the emitted
// signatures the same way the verifier chain does. Written BEFORE the script existed: on the pre-fix
// tree the import below fails (module absent) => every case FAILS. After the fix they PASS.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const scriptPath = path.join(ROOT, "attestor", "scripts", "emit-key-event.mjs");
function toURL(p) { return pathToFileURL(p).href; }

const emit = await import(toURL(scriptPath));
const { canonicalize } = await import(toURL(path.join(ROOT, "verifiers", "lib", "common.mjs")));

function makeKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicPem: publicKey.export({ type: "spki", format: "pem" }).toString().trim(),
  };
}

function verifyEventSig(event, publicPem) {
  const stripped = JSON.parse(JSON.stringify(event));
  delete stripped.signature;
  const hash = crypto.createHash("sha256").update(canonicalize(stripped), "utf8").digest("hex");
  if (hash !== event.signature.canonicalHash) return { ok: false, why: "canonicalHash mismatch" };
  const ok = crypto.verify(null, Buffer.from(hash, "hex"), publicPem, Buffer.from(event.signature.value, "base64"));
  return { ok, why: ok ? null : "ed25519 verify failed" };
}

function setupLedger({ repo = "org/app", maintainers }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rm-emit-att-"));
  const [org, repoName] = repo.split("/");
  const nodeDir = path.join(root, "ledger", "nodes", org, repoName);
  fs.mkdirSync(nodeDir, { recursive: true });
  fs.writeFileSync(path.join(nodeDir, "node.json"), JSON.stringify({
    id: repo, kind: "compute", description: "", provides: [], consumes: [], interfaces: [],
    invariants: {}, maintainers,
  }, null, 2) + "\n");
  fs.mkdirSync(path.join(root, "ledger", "events"), { recursive: true });
  return { root, nodePath: path.join(nodeDir, "node.json"), eventsPath: path.join(root, "ledger", "events", "events.jsonl") };
}
function readNode(p) { return JSON.parse(fs.readFileSync(p, "utf8")); }

describe("emitKeyEvent rotate (reuses signEvent — contract §7)", () => {
  it("produces a well-formed signed KeyRotation + node.json validUntil/validFrom edits", () => {
    const retiring = makeKeypair();
    const minted = makeKeypair();
    const { root, nodePath, eventsPath } = setupLedger({
      maintainers: [{ name: "org", keyId: "k1", publicKey: retiring.publicPem, contact: "a@x.com" }],
    });

    const res = emit.emitKeyEvent({
      action: "rotate", repo: "org/app", root,
      retiringKeyId: "k1", newKeyId: "k2", newPublicKey: minted.publicPem,
      effectiveAt: "2026-06-14T12:00:00Z", timestamp: "2026-06-14T12:00:00Z",
      signingKeyId: "k1", signingKey: retiring.privatePem,
    });

    const ev = res.event;
    assert.equal(ev.type, "KeyRotation");
    assert.equal(ev.key.action, "rotate");
    assert.equal(ev.key.retiringKeyId, "k1");
    assert.equal(ev.key.newKeyId, "k2");
    assert.equal(ev.key.effectiveAt, "2026-06-14T12:00:00Z");
    assert.ok(!("version" in ev) && !("artifacts" in ev));
    assert.equal(ev.signature.keyId, "k1");
    assert.deepEqual(verifyEventSig(ev, retiring.publicPem), { ok: true, why: null });

    const node = readNode(nodePath);
    const k1 = node.maintainers.find((m) => m.keyId === "k1");
    const k2 = node.maintainers.find((m) => m.keyId === "k2");
    assert.equal(k1.validUntil, "2026-06-14T12:00:00Z");
    assert.equal(k1.revokedAt, "2026-06-14T12:00:00Z");
    assert.equal(k1.revocationReason, "rotation");
    assert.equal(k2.validFrom, "2026-06-14T12:00:00Z");

    const lines = fs.readFileSync(eventsPath, "utf8").trim().split("\n").filter(Boolean);
    assert.equal(lines.length, 1);
    assert.deepEqual(JSON.parse(lines[0]), ev);

    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("emitKeyEvent revoke compromise (contract §4.2, §8)", () => {
  it("sets revokedAt/reason/invalidAfter and signs with a surviving key", () => {
    const compromised = makeKeypair();
    const surviving = makeKeypair();
    const { root, nodePath } = setupLedger({
      maintainers: [
        { name: "org", keyId: "k1", publicKey: compromised.publicPem, contact: "a@x.com" },
        { name: "org", keyId: "k2", publicKey: surviving.publicPem, contact: "b@x.com" },
      ],
    });
    const res = emit.emitKeyEvent({
      action: "revoke", repo: "org/app", root,
      revokedKeyId: "k1", reason: "compromise", invalidAfter: "2026-06-18T00:00:00Z",
      timestamp: "2026-06-20T09:00:00Z", signingKeyId: "k2", signingKey: surviving.privatePem,
    });
    const ev = res.event;
    assert.equal(ev.type, "KeyRevocation");
    assert.equal(ev.key.reason, "compromise");
    assert.equal(ev.key.invalidAfter, "2026-06-18T00:00:00Z");
    assert.deepEqual(verifyEventSig(ev, surviving.publicPem), { ok: true, why: null });

    const k1 = readNode(nodePath).maintainers.find((m) => m.keyId === "k1");
    assert.equal(k1.revokedAt, "2026-06-20T09:00:00Z");
    assert.equal(k1.revocationReason, "compromise");
    assert.equal(k1.invalidAfter, "2026-06-18T00:00:00Z");

    fs.rmSync(root, { recursive: true, force: true });
  });

  it("[9bb87f62] defaults event.key.invalidAfter to timestamp when omitted and passes validate-ledger", async () => {
    const { spawnSync } = await import("node:child_process");
    const compromised = makeKeypair();
    const surviving = makeKeypair();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "rm-emit-val-"));
    const nodeDir = path.join(root, "ledger", "nodes", "org", "app");
    fs.mkdirSync(nodeDir, { recursive: true });
    fs.mkdirSync(path.join(root, "ledger", "events"), { recursive: true });
    fs.mkdirSync(path.join(root, "schemas"), { recursive: true });
    for (const s of ["event.schema.json", "node.schema.json", "verifier.policy.schema.json"]) {
      fs.copyFileSync(path.join(ROOT, "schemas", s), path.join(root, "schemas", s));
    }
    fs.copyFileSync(path.join(ROOT, "verifier.policy.json"), path.join(root, "verifier.policy.json"));
    const nodePath = path.join(nodeDir, "node.json");
    fs.writeFileSync(nodePath, JSON.stringify({
      id: "org/app",
      kind: "compute",
      description: "Test app node",
      provides: ["app.v1"],
      consumes: [],
      interfaces: [{ name: "app-cli", version: "v1", schemaPath: "./schemas/app.v1.json" }],
      invariants: { deterministicBuild: true, signedReleases: true, semver: true, changelog: true },
      maintainers: [
        { name: "org", keyId: "k1", publicKey: compromised.publicPem, contact: "a@x.com" },
        { name: "org", keyId: "k2", publicKey: surviving.publicPem, contact: "b@x.com" },
      ],
    }, null, 2) + "\n");

    try {
      const ts = new Date().toISOString();
      const res = emit.emitKeyEvent({
        action: "revoke",
        repo: "org/app",
        root,
        revokedKeyId: "k1",
        reason: "compromise",
        timestamp: ts,
        signingKeyId: "k2",
        signingKey: surviving.privatePem,
      });
      assert.equal(res.event.key.invalidAfter, ts);
      const k1 = readNode(nodePath).maintainers.find((m) => m.keyId === "k1");
      assert.equal(k1.invalidAfter, ts);

      const val = spawnSync(process.execPath, [path.join(ROOT, "ledger", "scripts", "validate-ledger.mjs")], {
        env: {
          ...process.env,
          HEAD_LEDGER: res.eventsPath,
          BASE_LEDGER: "",
          REPOMESH_NODES_PATH: path.join(root, "ledger", "nodes"),
          REPOMESH_MANIFESTS_PATH: path.join(root, "anchor", "xrpl", "manifests"),
          REPOMESH_VERIFIER_POLICY_PATH: path.join(root, "verifier.policy.json"),
        },
        encoding: "utf8",
      });
      assert.equal(val.status, 0, `validate-ledger must accept default-invalidAfter compromise revocation:\n${val.stdout}\n${val.stderr}`);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("--dry-run writes nothing", () => {
    const retiring = makeKeypair();
    const minted = makeKeypair();
    const { root, nodePath, eventsPath } = setupLedger({
      maintainers: [{ name: "org", keyId: "k1", publicKey: retiring.publicPem, contact: "a@x.com" }],
    });
    const before = fs.readFileSync(nodePath, "utf8");
    const res = emit.emitKeyEvent({
      action: "rotate", repo: "org/app", root, dryRun: true,
      retiringKeyId: "k1", newKeyId: "k2", newPublicKey: minted.publicPem,
      effectiveAt: "2026-06-14T12:00:00Z", signingKeyId: "k1", signingKey: retiring.privatePem,
    });
    assert.equal(res.dryRun, true);
    assert.equal(res.event.type, "KeyRotation");
    assert.equal(fs.existsSync(eventsPath), false);
    assert.equal(fs.readFileSync(nodePath, "utf8"), before);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("emit-key-event CLI (spawned)", () => {
  it("rotate via CLI appends a signed event + edits node.json", async () => {
    const { execFileSync } = await import("node:child_process");
    const retiring = makeKeypair();
    const minted = makeKeypair();
    const { root, nodePath, eventsPath } = setupLedger({
      maintainers: [{ name: "org", keyId: "k1", publicKey: retiring.publicPem, contact: "a@x.com" }],
    });
    const keyFile = path.join(root, "retiring.priv.pem");
    fs.writeFileSync(keyFile, retiring.privatePem);
    const pubFile = path.join(root, "new.pub.pem");
    fs.writeFileSync(pubFile, minted.publicPem);

    execFileSync("node", [
      scriptPath, "rotate",
      "--repo", "org/app", "--root", root,
      "--retiring-key-id", "k1", "--new-key-id", "k2",
      "--new-public-key-file", pubFile,
      "--effective-at", "2026-06-14T12:00:00Z",
      "--signing-key-id", "k1", "--signing-key-file", keyFile,
    ], { encoding: "utf8" });

    const lines = fs.readFileSync(eventsPath, "utf8").trim().split("\n").filter(Boolean);
    assert.equal(lines.length, 1);
    const ev = JSON.parse(lines[0]);
    assert.equal(ev.type, "KeyRotation");
    assert.deepEqual(verifyEventSig(ev, retiring.publicPem), { ok: true, why: null });
    const k2 = readNode(nodePath).maintainers.find((m) => m.keyId === "k2");
    assert.equal(k2.validFrom, "2026-06-14T12:00:00Z");

    fs.rmSync(root, { recursive: true, force: true });
  });

  it("CLI --help exits 0 and unknown action exits 1", async () => {
    const { spawnSync } = await import("node:child_process");
    const helpRes = spawnSync(process.execPath, [scriptPath, "--help"], { encoding: "utf8" });
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stderr, /Usage:/);

    const badRes = spawnSync(process.execPath, [scriptPath, "bogus"], { encoding: "utf8" });
    assert.equal(badRes.status, 1);
    assert.match(badRes.stderr, /Usage:/);
  });

  it("CLI revoke --dry-run prints JSON without mutating node.json or events.jsonl", async () => {
    const { spawnSync } = await import("node:child_process");
    const compromised = makeKeypair();
    const surviving = makeKeypair();
    const { root, nodePath, eventsPath } = setupLedger({
      maintainers: [
        { name: "org", keyId: "k1", publicKey: compromised.publicPem, contact: "a@x.com" },
        { name: "org", keyId: "k2", publicKey: surviving.publicPem, contact: "b@x.com" },
      ],
    });
    const keyFile = path.join(root, "surv.priv.pem");
    fs.writeFileSync(keyFile, surviving.privatePem);
    try {
      const before = fs.readFileSync(nodePath, "utf8");
      const res = spawnSync(process.execPath, [
        scriptPath, "revoke",
        "--repo", "org/app", "--root", root,
        "--revoked-key-id", "k1", "--reason", "compromise",
        "--invalid-after", "2026-06-18T00:00:00Z",
        "--signing-key-id", "k2", "--signing-key-file", keyFile,
        "--dry-run",
      ], { encoding: "utf8" });
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /DRY RUN: revoke org\/app/);
      assert.equal(fs.existsSync(eventsPath), false);
      assert.equal(fs.readFileSync(nodePath, "utf8"), before);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("CLI exits 1 on invalid flags or traversal --repo", async () => {
    const { spawnSync } = await import("node:child_process");
    const res = spawnSync(process.execPath, [
      scriptPath, "rotate",
      "--repo", "../escape",
      "--signing-key-id", "k1",
    ], { encoding: "utf8" });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /Error:/);
  });
});

describe("emitKeyEvent negative validation & path traversal rejection (R05/R26)", () => {
  it("rejects traversal and malformed repo IDs before touching the filesystem", () => {
    const kp = makeKeypair();
    const { root } = setupLedger({
      maintainers: [{ name: "org", keyId: "k1", publicKey: kp.publicPem, contact: "a@x.com" }],
    });
    try {
      for (const badRepo of ["../evil", "org/..", "./app", "org/.", "a/b/c", "noslash"]) {
        assert.throws(
          () => emit.emitKeyEvent({
            action: "rotate", repo: badRepo, root,
            retiringKeyId: "k1", newKeyId: "k2", newPublicKey: kp.publicPem,
            signingKeyId: "k1", signingKey: kp.privatePem,
          }),
          /Invalid --repo/i,
          `must reject malformed/traversal repo "${badRepo}"`
        );
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects unknown action, missing required args, missing node.json, and invalid reasons", () => {
    const kp = makeKeypair();
    const kp2 = makeKeypair();
    const { root, eventsPath } = setupLedger({
      maintainers: [{ name: "org", keyId: "k1", publicKey: kp.publicPem, contact: "a@x.com" }],
    });
    try {
      assert.throws(() => emit.emitKeyEvent({ action: "delete", repo: "org/app", root, signingKeyId: "k1" }), /Unknown action/);
      assert.throws(() => emit.emitKeyEvent({ action: "rotate", root, signingKeyId: "k1" }), /Missing --repo/);
      assert.throws(() => emit.emitKeyEvent({ action: "rotate", repo: "org/app", root }), /Missing --signing-key-id/);
      assert.throws(
        () => emit.emitKeyEvent({ action: "rotate", repo: "org/nonexistent", root, signingKeyId: "k1" }),
        /node\.json not found/
      );
      assert.throws(
        () => emit.emitKeyEvent({ action: "rotate", repo: "org/app", root, retiringKeyId: "k1", signingKeyId: "k1", signingKey: kp.privatePem }),
        /rotate requires/
      );
      assert.throws(
        () => emit.emitKeyEvent({
          action: "rotate", repo: "org/app", root,
          retiringKeyId: "missing", newKeyId: "k2", newPublicKey: kp2.publicPem,
          signingKeyId: "k1", signingKey: kp.privatePem,
        }),
        /Retiring keyId "missing" not found/
      );
      assert.throws(
        () => emit.emitKeyEvent({
          action: "rotate", repo: "org/app", root,
          retiringKeyId: "k1", newKeyId: "k1", newPublicKey: kp2.publicPem,
          signingKeyId: "k1", signingKey: kp.privatePem,
        }),
        /New keyId "k1" already exists/
      );
      assert.throws(
        () => emit.emitKeyEvent({ action: "revoke", repo: "org/app", root, signingKeyId: "k1", signingKey: kp.privatePem }),
        /revoke requires --revoked-key-id/
      );
      assert.throws(
        () => emit.emitKeyEvent({ action: "revoke", repo: "org/app", root, revokedKeyId: "k1", signingKeyId: "k1", signingKey: kp.privatePem }),
        /revoke requires --reason/
      );
      assert.throws(
        () => emit.emitKeyEvent({ action: "revoke", repo: "org/app", root, revokedKeyId: "k1", reason: "lost", signingKeyId: "k1", signingKey: kp.privatePem }),
        /Invalid --reason/
      );
      assert.throws(
        () => emit.emitKeyEvent({ action: "revoke", repo: "org/app", root, revokedKeyId: "ghost", reason: "retirement", signingKeyId: "k1", signingKey: kp.privatePem }),
        /Revoked keyId "ghost" not found/
      );
      assert.throws(
        () => emit.emitKeyEvent({ action: "revoke", repo: "org/app", root, revokedKeyId: "k1", reason: "retirement", signingKeyId: "k1" }),
        /No signing key/
      );

      // Non-trailing-newline events.jsonl gets a separating newline on append
      fs.writeFileSync(eventsPath, "{\"type\":\"Seed\"}", "utf8");
      const res = emit.emitKeyEvent({
        action: "revoke", repo: "org/app", root,
        revokedKeyId: "k1", reason: "retirement",
        timestamp: "2026-07-01T00:00:00Z", signingKeyId: "k1", signingKey: kp.privatePem,
      });
      assert.equal(res.wrote.event, true);
      assert.equal(res.wrote.node, true);
      const raw = fs.readFileSync(eventsPath, "utf8");
      assert.equal(raw.trim().split("\n").length, 2);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
