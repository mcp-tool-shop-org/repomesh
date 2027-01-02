// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh Policy — Stage A amend tests (LDG-005 compareSemver NaN guard).
//
// check-policy.mjs is a top-level script that reads the ledger from REPOMESH_LEDGER_PATH and the
// node tree from REPOMESH_NODES_PATH. We feed it a crafted ledger containing a malformed version
// string (which reaches compareSemver only because the policy node reads raw, pre-schema) and
// assert it neither crashes nor emits a bogus monotonicity verdict — it warns and skips.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECKER = path.join(HERE, "..", "scripts", "check-policy.mjs");

function makeEvent(version, ts, opts = {}) {
  return {
    type: "ReleasePublished",
    repo: opts.repo || "test-org/test-repo",
    version,
    commit: "a".repeat(40),
    timestamp: ts,
    artifacts: [{ name: "b.js", sha256: opts.sha256 || "b".repeat(64), uri: "https://example.com/b.js" }],
    attestations: [],
    signature: { alg: "ed25519", keyId: "k", value: "x".repeat(40), canonicalHash: "f".repeat(64) },
  };
}

function runPolicy(events, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-policy-"));
  try {
    const ledgerPath = opts.missingLedger ? path.join(dir, "does-not-exist.jsonl") : path.join(dir, "events.jsonl");
    if (!opts.missingLedger) {
      const lines = events.map((e) => (typeof e === "string" ? e : JSON.stringify(e)));
      fs.writeFileSync(ledgerPath, lines.join("\n") + (lines.length ? "\n" : ""));
    }
    const nodesDir = path.join(dir, "nodes");
    if (opts.nodes) {
      for (const [repoId, content] of Object.entries(opts.nodes)) {
        const [org, repo] = repoId.split("/");
        const nodeDir = path.join(nodesDir, org, repo);
        fs.mkdirSync(nodeDir, { recursive: true });
        fs.writeFileSync(
          path.join(nodeDir, "node.json"),
          typeof content === "string" ? content : JSON.stringify(content, null, 2),
        );
      }
    }
    const args = [CHECKER];
    if (opts.repo) args.push("--repo", opts.repo);
    let outPath = null;
    if (opts.output) {
      outPath = path.join(dir, "out.jsonl");
      args.push("--output", outPath);
    }
    if (opts.sign) args.push("--sign");
    const env = { ...process.env, REPOMESH_LEDGER_PATH: ledgerPath, REPOMESH_NODES_PATH: nodesDir };
    if (opts.sign && !opts.signingKey) {
      delete env.REPOMESH_SIGNING_KEY;
      delete env.REPOMESH_KEY_ID;
    }
    if (opts.signingKey) env.REPOMESH_SIGNING_KEY = opts.signingKey;
    if (opts.signingKeyId) env.REPOMESH_KEY_ID = opts.signingKeyId;
    const res = spawnSync("node", args, { env, encoding: "utf8" });
    const outFile = outPath && fs.existsSync(outPath) ? fs.readFileSync(outPath) : null;
    return { code: res.status ?? 1, out: res.stdout || "", err: res.stderr || "", outFile };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("LDG-005 compareSemver NaN guard", () => {
  it("does not crash on a malformed version and warns instead of a bogus verdict", () => {
    const r = runPolicy([
      makeEvent("1.0.0", "2026-01-01T00:00:00.000Z"),
      makeEvent("1.x.0", "2026-01-02T00:00:00.000Z"), // non-integer minor → NaN segment
    ]);
    // Exit 2 means a monotonicity ERROR was raised; a NaN must NOT be coerced to 0 and produce one.
    assert.notEqual(r.code, 2, "NaN segment must not produce a bogus semver.monotonicity error\n" + r.err);
    assert.match(r.err + r.out, /non-integer|skipping semver/i, "must warn about the non-integer segment");
  });

  it("still flags a genuine non-monotonic downgrade", () => {
    const r = runPolicy([
      makeEvent("2.0.0", "2026-01-01T00:00:00.000Z"),
      makeEvent("1.0.0", "2026-01-02T00:00:00.000Z"), // real downgrade
    ]);
    assert.equal(r.code, 2, "a real downgrade must still be flagged as an error\n" + r.out);
    assert.match(r.out, /monotonicity/i);
  });

  it("accepts a clean monotonic sequence", () => {
    const r = runPolicy([
      makeEvent("1.0.0", "2026-01-01T00:00:00.000Z"),
      makeEvent("1.0.1", "2026-01-02T00:00:00.000Z"),
      makeEvent("1.1.0", "2026-01-03T00:00:00.000Z"),
    ]);
    assert.equal(r.code, 0, "clean monotonic sequence must pass\n" + r.out + r.err);
  });
});

describe("warnings-only output is an empty file, not a counted blank line", () => {
  const sharedHash = "c".repeat(64);

  it("writes zero bytes when the only finding is a hash-collision warning", () => {
    const r = runPolicy([
      makeEvent("1.0.0", "2026-01-01T00:00:00.000Z", { sha256: sharedHash }),
      makeEvent("1.0.1", "2026-01-02T00:00:00.000Z", { sha256: sharedHash, repo: "test-org/other" }),
    ], { output: true });
    assert.equal(r.code, 0, "a warning must not exit 2\n" + r.out + r.err);
    assert.match(r.out, /hash\.collision/i);
    assert.ok(r.outFile, "output file must exist");
    assert.equal(r.outFile.length, 0, "warnings-only output must be 0 bytes, not a lone newline");
  });

  it("does not require a signing key when nothing will be ledgered", () => {
    const r = runPolicy([
      makeEvent("1.0.0", "2026-01-01T00:00:00.000Z", { sha256: sharedHash }),
      makeEvent("1.0.1", "2026-01-02T00:00:00.000Z", { sha256: sharedHash, repo: "test-org/other" }),
    ], { output: true, sign: true });
    assert.equal(r.code, 0, "warnings-only --sign must not fail closed on a missing key\n" + r.err);
    assert.equal(r.outFile.length, 0);
  });

  it("still writes one PolicyViolation line for a real downgrade", () => {
    const r = runPolicy([
      makeEvent("2.0.0", "2026-01-01T00:00:00.000Z"),
      makeEvent("1.0.0", "2026-01-02T00:00:00.000Z"),
    ], { output: true });
    assert.equal(r.code, 2);
    const lines = r.outFile.toString("utf8").split("\n").filter((l) => l.trim().length > 0);
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).type, "PolicyViolation");
  });
});

describe("Wave Q 58acbb97 — core policy enforcement branches (registry, signing, traversal, CLI flags)", () => {
  it("flags registry nodes missing discovery/registry/index capability and accepts compliant registry nodes", () => {
    const rMissing = runPolicy(
      [makeEvent("1.0.0", "2026-01-01T00:00:00.000Z", { repo: "test-org/bad-reg" })],
      {
        nodes: {
          "test-org/bad-reg": { id: "test-org/bad-reg", kind: "registry", provides: ["compute.worker.v1"] },
        },
      },
    );
    assert.equal(rMissing.code, 0);
    assert.match(rMissing.out, /registry\.capability\.missing/);
    assert.match(rMissing.out, /--- Violations \(JSONL\) ---/);

    const rOk = runPolicy(
      [makeEvent("1.0.0", "2026-01-01T00:00:00.000Z", { repo: "test-org/good-reg" })],
      {
        nodes: {
          "test-org/good-reg": { id: "test-org/good-reg", kind: "registry", provides: ["node.discovery.v1"] },
        },
      },
    );
    assert.equal(rOk.code, 0);
    assert.match(rOk.out, /No policy violations found/);

    const rCompute = runPolicy(
      [makeEvent("1.0.0", "2026-01-01T00:00:00.000Z", { repo: "test-org/compute-node" })],
      {
        nodes: {
          "test-org/compute-node": { id: "test-org/compute-node", kind: "compute", provides: ["tool.v1"] },
        },
      },
    );
    assert.equal(rCompute.code, 0);
    assert.match(rCompute.out, /No policy violations found/);
  });

  it("handles corrupt node.json, bad JSONL lines, missing ledger, and path-traversal repoIds safely", () => {
    const rCorruptNode = runPolicy(
      [
        makeEvent("1.0.0", "2026-01-01T00:00:00.000Z", { repo: "test-org/corrupt" }),
        makeEvent("1.0.0", "2026-01-02T00:00:00.000Z", { repo: "../escape" }),
        makeEvent("1.0.0", "2026-01-03T00:00:00.000Z", { repo: "single-segment" }),
        makeEvent("1.0.0", "2026-01-04T00:00:00.000Z", { repo: "test-org/.." }),
        makeEvent("1.0.0", "2026-01-05T00:00:00.000Z", { repo: "test-org/bad name" }),
        "{not-json",
      ],
      {
        nodes: {
          "test-org/corrupt": "{invalid-json",
        },
      },
    );
    assert.equal(rCorruptNode.code, 0);
    assert.match(rCorruptNode.err, /Invalid JSON in/);
    assert.match(rCorruptNode.err, /skipping bad JSONL/);

    const rMissing = runPolicy([], { missingLedger: true, output: true });
    assert.equal(rMissing.code, 0);
    assert.equal(rMissing.outFile.length, 0);
  });

  it("supports --repo filtering and skips all-zero placeholder hashes and same-release duplicates", () => {
    const r = runPolicy(
      [
        makeEvent("2.0.0", "2026-01-01T00:00:00.000Z", { repo: "test-org/other", sha256: "0".repeat(64) }),
        makeEvent("1.0.0", "2026-01-02T00:00:00.000Z", { repo: "test-org/other", sha256: "0".repeat(64) }),
        {
          ...makeEvent("1.0.0", "2026-01-01T00:00:00.000Z", { repo: "test-org/clean" }),
          artifacts: [
            { name: "a.js", sha256: "d".repeat(64), uri: "https://example.com/a.js" },
            { name: "a-copy.js", sha256: "d".repeat(64), uri: "https://example.com/a-copy.js" },
            { name: "zero.js", sha256: "0".repeat(64), uri: "https://example.com/zero.js" },
          ],
        },
      ],
      { repo: "test-org/clean", output: true },
    );
    assert.equal(r.code, 0);
    assert.match(r.out, /for test-org\/clean/);
    assert.equal(r.outFile.length, 0);
  });

  it("exits 1 when --sign is requested on an error violation without signing env vars", () => {
    const r = runPolicy(
      [
        makeEvent("2.0.0", "2026-01-01T00:00:00.000Z"),
        makeEvent("1.0.0", "2026-01-02T00:00:00.000Z"),
      ],
      { sign: true, output: true },
    );
    assert.equal(r.code, 1);
    assert.match(r.err, /--sign requires REPOMESH_SIGNING_KEY and REPOMESH_KEY_ID/);
  });

  it("signs error PolicyViolation events with Ed25519 when --sign and signing env vars are provided", () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const r = runPolicy(
      [
        makeEvent("2.0.0", "2026-01-01T00:00:00.000Z"),
        makeEvent("1.0.0", "2026-01-02T00:00:00.000Z"),
      ],
      { sign: true, output: true, signingKey: privatePem, signingKeyId: "ci-policy-2026" },
    );
    assert.equal(r.code, 2);
    const lines = r.outFile.toString("utf8").split("\n").filter((l) => l.trim().length > 0);
    assert.equal(lines.length, 1);
    const ev = JSON.parse(lines[0]);
    assert.equal(ev.type, "PolicyViolation");
    assert.equal(ev.signature.keyId, "ci-policy-2026");
    assert.match(ev.signature.canonicalHash, /^[0-9a-f]{64}$/);
    const ok = crypto.verify(
      null,
      Buffer.from(ev.signature.canonicalHash, "hex"),
      publicKey,
      Buffer.from(ev.signature.value, "base64"),
    );
    assert.equal(ok, true, "signed PolicyViolation signature must verify");
  });
});
