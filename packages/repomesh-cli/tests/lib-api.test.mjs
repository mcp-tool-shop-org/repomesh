// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// FT-C-002 + R07 + R09 — the stable PROGRAMMATIC API surface.
//
// Proves:
//   - Curated public exports (including computeVerifyResult, computeVerifyAllResult,
//     createVerifyContext) are callable functions.
//   - Bundled TypeScript declarations (src/index.d.ts) exist and declare the public API.
//   - Unmocked programmatic calls to computeVerifyResult and computeVerifyAllResult accept
//     a directory string in `local`, forward `failOn` accurately, and NEVER call process.exit().
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { canonicalize } from "../src/verify/canonicalize.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ENTRY = pathToFileURL(join(__dirname, "..", "src", "index.mjs")).href;
const DTS_PATH = join(__dirname, "..", "src", "index.d.ts");
const PKG_JSON_PATH = join(__dirname, "..", "package.json");

function makeKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return { privateKey, publicPem: publicKey.export({ type: "spki", format: "pem" }).toString() };
}

function signEvent(body, keyId, privateKey) {
  const ev = { ...body };
  delete ev.signature;
  const canonHash = crypto.createHash("sha256").update(canonicalize(ev), "utf8").digest("hex");
  const value = crypto.sign(null, Buffer.from(canonHash, "hex"), privateKey).toString("base64");
  return { ...ev, signature: { alg: "ed25519", keyId, value, canonicalHash: canonHash } };
}

function createFixtureLedger() {
  const root = fs.mkdtempSync(join(os.tmpdir(), "repomesh-libapi-"));
  fs.mkdirSync(join(root, "ledger", "events"), { recursive: true });
  fs.mkdirSync(join(root, "registry"), { recursive: true });
  fs.mkdirSync(join(root, "schemas"), { recursive: true });

  const appA = makeKeypair();
  const appB = makeKeypair();
  const verifier = makeKeypair();
  const ATT = "mcp-tool-shop-org/repomesh-security-verifier";

  const writeNode = (id, kind, keyId, publicPem, profileId) => {
    const [org, repo] = id.split("/");
    const dir = join(root, "ledger", "nodes", org, repo);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(join(dir, "node.json"), JSON.stringify({
      id, kind, provides: [], consumes: [], interfaces: [], invariants: {},
      maintainers: [{ name: org, keyId, publicKey: publicPem, contact: "x@example.com" }],
    }, null, 2));
    if (profileId) {
      fs.writeFileSync(join(dir, "repomesh.profile.json"), JSON.stringify({ profileId, profileVersion: "v1" }, null, 2));
    }
  };

  writeNode("org/verified", "compute", "ci-verified-2026", appA.publicPem, "baseline");
  writeNode("org/unverified", "compute", "ci-unverified-2026", appB.publicPem, "baseline");
  writeNode(ATT, "attestor", "ci-sec-2026", verifier.publicPem);

  const relVerified = signEvent({
    type: "ReleasePublished", repo: "org/verified", version: "1.0.0",
    commit: "abcdef0", timestamp: "2026-01-01T00:00:00Z",
    artifacts: [{ name: "a", sha256: "a".repeat(64), uri: "x" }], attestations: [],
  }, "ci-verified-2026", appA.privateKey);

  const attVerified = signEvent({
    type: "AttestationPublished", repo: "org/verified", version: "1.0.0",
    commit: "abcdef0", timestamp: "2026-01-02T00:00:00Z",
    artifacts: [{ name: "att", sha256: "b".repeat(64), uri: "x" }],
    attestations: [{ type: "security.scan", uri: "x" }], notes: "security.scan: pass",
  }, "ci-sec-2026", verifier.privateKey);

  const relUnverified = signEvent({
    type: "ReleasePublished", repo: "org/unverified", version: "1.0.0",
    commit: "1234567", timestamp: "2026-01-01T00:00:00Z",
    artifacts: [{ name: "b", sha256: "c".repeat(64), uri: "x" }], attestations: [],
  }, "ci-unverified-2026", appB.privateKey);

  fs.writeFileSync(
    join(root, "ledger", "events", "events.jsonl"),
    [relVerified, attVerified, relUnverified].map((e) => JSON.stringify(e)).join("\n") + "\n",
  );
  fs.writeFileSync(
    join(root, "registry", "trust.json"),
    JSON.stringify([
      { repo: "org/verified", version: "1.0.0" },
      { repo: "org/unverified", version: "1.0.0" },
    ], null, 2),
  );
  return root;
}

describe("FT-C-002 stable library API", () => {
  it("exposes the curated public surface as callable functions", async () => {
    const lib = await import(ENTRY);
    const required = [
      "verifyRelease",
      "computeVerifyResult",
      "verifyAll",
      "computeVerifyAllResult",
      "createVerifyContext",
      "buildSarif",
      "exitCodeForStatus",
      "isKeyValidForSignature",
      "keyWindow",
      "verifyAnchorTx",
    ];
    for (const name of required) {
      assert.equal(typeof lib[name], "function", `expected ${name} to be an exported function`);
    }
  });

  it("ships bundled TypeScript declarations wired via package.json types and exports", () => {
    const pkg = JSON.parse(fs.readFileSync(PKG_JSON_PATH, "utf8"));
    assert.equal(pkg.types, "./dist/index.d.ts");
    assert.equal(pkg.exports["."].types, "./dist/index.d.ts");
    const dts = fs.readFileSync(DTS_PATH, "utf8");
    for (const sym of [
      "computeVerifyResult",
      "verifyRelease",
      "computeVerifyAllResult",
      "verifyAll",
      "createVerifyContext",
      "buildSarif",
      "exitCodeForStatus",
      "isKeyValidForSignature",
      "keyWindow",
      "verifyAnchorTx",
    ]) {
      assert.match(dts, new RegExp(`export function ${sym}\\b`), `index.d.ts must declare ${sym}`);
    }
  });

  it("exitCodeForStatus maps the tri-state to the exit-code contract", async () => {
    const { exitCodeForStatus } = await import(ENTRY);
    assert.equal(exitCodeForStatus("PASS"), 0);
    assert.equal(exitCodeForStatus("FAIL"), 1);
    assert.equal(exitCodeForStatus("ERROR"), 2);
    assert.equal(exitCodeForStatus("UNVERIFIED"), 3);
    assert.equal(exitCodeForStatus("UNVERIFIED", "fail"), 0);
    assert.equal(exitCodeForStatus("FAIL", "fail"), 1);
  });

  it("buildSarif returns a valid SARIF 2.1.0 skeleton for an empty input", async () => {
    const { buildSarif } = await import(ENTRY);
    const sarif = buildSarif([]);
    assert.equal(sarif.version, "2.1.0");
    assert.ok(typeof sarif.$schema === "string" && sarif.$schema.includes("sarif"));
    assert.ok(Array.isArray(sarif.runs) && sarif.runs.length === 1);
    const run = sarif.runs[0];
    assert.equal(run.tool.driver.name, "repomesh");
    assert.ok(Array.isArray(run.results) && run.results.length === 0);
  });

  it("isKeyValidForSignature grandfathers a window-less maintainer", async () => {
    const { isKeyValidForSignature } = await import(ENTRY);
    const dec = isKeyValidForSignature({ keyId: "k1" }, { time: null, provable: false, source: "none" });
    assert.equal(dec.valid, true);
    assert.equal(dec.reason, null);
  });

  it("keyWindow reports a grandfathered (window-less) maintainer as not windowed", async () => {
    const { keyWindow } = await import(ENTRY);
    const w = keyWindow({ keyId: "k1" });
    assert.equal(w.isWindowed, false);
  });

  it("unmocked computeVerifyResult honors local string path + failOn without calling process.exit()", async () => {
    const { computeVerifyResult } = await import(ENTRY);
    const root = createFixtureLedger();
    const origExit = process.exit;
    const origCwd = process.cwd;
    let exited = false;
    process.exit = () => { exited = true; throw new Error("UNEXPECTED_PROCESS_EXIT"); };
    process.cwd = () => os.tmpdir();
    try {
      // Directory string in `local` must work (R07)
      const passRes = await computeVerifyResult({
        repo: "org/verified",
        version: "1.0.0",
        local: root,
      });
      assert.equal(exited, false);
      assert.equal(passRes.status, "PASS");
      assert.equal(passRes.exitCode, 0);
      assert.equal(passRes.result.ok, true);

      // failOn: "unverified" (default) -> exitCode 3
      const strictUnv = await computeVerifyResult({
        repo: "org/unverified",
        version: "1.0.0",
        local: root,
        failOn: "unverified",
      });
      assert.equal(exited, false);
      assert.equal(strictUnv.status, "UNVERIFIED");
      assert.equal(strictUnv.exitCode, 3);

      // failOn: "fail" -> exitCode 0 while preserving status "UNVERIFIED" (R09)
      const relaxedUnv = await computeVerifyResult({
        repo: "org/unverified",
        version: "1.0.0",
        local: root,
        failOn: "fail",
      });
      assert.equal(exited, false);
      assert.equal(relaxedUnv.status, "UNVERIFIED");
      assert.equal(relaxedUnv.exitCode, 0);
      assert.equal(relaxedUnv.failOn, "fail");
    } finally {
      process.exit = origExit;
      process.cwd = origCwd;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("unmocked computeVerifyAllResult returns structured results + failOn without calling process.exit()", async () => {
    const { computeVerifyAllResult } = await import(ENTRY);
    const root = createFixtureLedger();
    const origExit = process.exit;
    const origCwd = process.cwd;
    let exited = false;
    process.exit = () => { exited = true; throw new Error("UNEXPECTED_PROCESS_EXIT"); };
    process.cwd = () => os.tmpdir();
    try {
      // Missing args returns structured ERROR without exiting (R09)
      const bad = await computeVerifyAllResult({});
      assert.equal(exited, false);
      assert.equal(bad.ok, false);
      assert.equal(bad.overall, "ERROR");
      assert.equal(bad.exitCode, 2);
      assert.match(bad.error, /requires/);

      // Programmatic releases array + local string + failOn: "fail"
      const batchRelaxed = await computeVerifyAllResult({
        releases: [
          { repo: "org/verified", version: "1.0.0" },
          { repo: "org/unverified", version: "1.0.0" },
        ],
        local: root,
        failOn: "fail",
      });
      assert.equal(exited, false);
      assert.equal(batchRelaxed.overall, "UNVERIFIED");
      assert.equal(batchRelaxed.status, "UNVERIFIED");
      assert.equal(batchRelaxed.exitCode, 0, "failOn=fail must return exitCode 0 for UNVERIFIED");
      assert.equal(batchRelaxed.releases.length, 2);

      // Same batch via --from-registry with default failOn: "unverified" -> exitCode 3
      const batchStrict = await computeVerifyAllResult({
        fromRegistry: true,
        local: root,
      });
      assert.equal(exited, false);
      assert.equal(batchStrict.overall, "UNVERIFIED");
      assert.equal(batchStrict.exitCode, 3);
      assert.equal(batchStrict.releases.length, 2);
    } finally {
      process.exit = origExit;
      process.cwd = origCwd;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
