// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R01 + R12 + R26 + R28 — profileOverrides & real override schema keys, repoId/profileId path
// traversal guards, CLI command/flag parity aliases, and canonical asset sync.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  isSafeRepoId,
  isSafeProfileId,
  validateVerifierPolicyShape,
  resolveCheckPolicy,
  checkPolicyForCli,
  resolveOverridesPath,
  checkOverridesAgainstProfile,
} from "../src/remote-defaults.mjs";
import { computeVerifyResult } from "../src/verify/verify-release.mjs";
import { canonicalize } from "../src/verify/canonicalize.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(HERE, "..");
const REPO_ROOT = path.resolve(PKG_ROOT, "..", "..");
const CLI_PATH = path.join(PKG_ROOT, "src", "cli.mjs");

function makeKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    privateKey,
    privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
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

describe("R26: path traversal rejection in repoId, profileId, and overridesPath", () => {
  it("isSafeRepoId rejects dot segments, traversal, and malformed IDs", () => {
    assert.equal(isSafeRepoId("mcp-tool-shop-org/repomesh"), true);
    assert.equal(isSafeRepoId("org/app.v1"), true);
    for (const bad of ["../etc", "./foo", "org/..", "org/.", "../..", "a/b/c", "org/a..b", "", null]) {
      assert.equal(isSafeRepoId(bad), false, `expected isSafeRepoId(${JSON.stringify(bad)}) === false`);
    }
  });

  it("isSafeProfileId rejects traversal and uppercase/path separators", () => {
    assert.equal(isSafeProfileId("baseline"), true);
    assert.equal(isSafeProfileId("open-source"), true);
    assert.equal(isSafeProfileId("regulated"), true);
    for (const bad of [".", "..", "../regulated", "foo/bar", "foo\\bar", "a..b", "", null]) {
      assert.equal(isSafeProfileId(bad), false, `expected isSafeProfileId(${JSON.stringify(bad)}) === false`);
    }
  });

  it("resolveOverridesPath honors custom safe overridesPath and rejects escaping repoDir", () => {
    const repoDir = path.resolve(os.tmpdir(), "repomesh-ov-guard");
    const def = resolveOverridesPath(repoDir, null);
    assert.equal(def.ok, true);
    assert.equal(def.path, path.join(repoDir, "repomesh.overrides.json"));

    const custom = resolveOverridesPath(repoDir, { overridesPath: "config/custom.overrides.json" });
    assert.equal(custom.ok, true);
    assert.equal(custom.path, path.join(repoDir, "config", "custom.overrides.json"));

    const escape = resolveOverridesPath(repoDir, { overridesPath: "../../etc/passwd" });
    assert.equal(escape.ok, false);
    assert.match(escape.reason, /escapes/i);
  });
});

describe("R12: profileOverrides enforcement and real override schema keys", () => {
  it("validateVerifierPolicyShape validates profileOverrides and rejects dot-dot repoIds", () => {
    const base = { trustedAttestors: ["mcp-tool-shop-org/repomesh"] };
    assert.equal(validateVerifierPolicyShape({ ...base, trustedAttestors: ["../evil"] }).ok, false);
    assert.equal(validateVerifierPolicyShape({
      ...base,
      profileOverrides: { "../bad": { "security.scan": { quorum: 1 } } },
    }).ok, false);
    assert.equal(validateVerifierPolicyShape({
      ...base,
      profileOverrides: { regulated: { "security.scan": { quorum: 0 } } },
    }).ok, false);
    assert.equal(validateVerifierPolicyShape({
      ...base,
      profileOverrides: {
        regulated: {
          "security.scan": {
            mode: "trusted-set",
            trustedNodes: ["mcp-tool-shop-org/repomesh-security-verifier"],
            quorum: 2,
            conflictPolicy: "fail-wins",
          },
        },
      },
    }).ok, true);
  });

  it("resolveCheckPolicy applies profileOverrides narrow-only (can tighten, never widen)", () => {
    const policy = {
      trustedAttestors: [
        "mcp-tool-shop-org/repomesh",
        "mcp-tool-shop-org/repomesh-security-verifier",
      ],
      checks: {
        "security.scan": {
          mode: "trusted-set",
          trustedNodes: [
            "mcp-tool-shop-org/repomesh",
            "mcp-tool-shop-org/repomesh-security-verifier",
          ],
          quorum: 1,
          conflictPolicy: "fail-wins",
        },
      },
      profileOverrides: {
        regulated: {
          "security.scan": {
            mode: "open", // must NOT widen trusted-set -> open
            trustedNodes: ["mcp-tool-shop-org/repomesh-security-verifier", "rogue/node"],
            quorum: 2,
            conflictPolicy: "fail-wins",
          },
        },
      },
    };

    const baseRes = resolveCheckPolicy("security.scan", policy, "open-source");
    assert.equal(baseRes.mode, "trusted-set");
    assert.equal(baseRes.quorum, 1);
    assert.equal(baseRes.trustedNodes.length, 2);

    const regRes = resolveCheckPolicy("security.scan", policy, "regulated");
    assert.equal(regRes.mode, "trusted-set", "profileOverrides cannot widen trusted-set to open");
    assert.deepEqual(regRes.trustedNodes, ["mcp-tool-shop-org/repomesh-security-verifier"]);
    assert.equal(regRes.quorum, 2, "profileOverrides tightening quorum must take effect");

    const viaCli = checkPolicyForCli("security.scan", { ok: true, policy }, "regulated");
    assert.equal(viaCli.quorum, 2);
    assert.deepEqual(viaCli.trustedNodes, ["mcp-tool-shop-org/repomesh-security-verifier"]);
  });

  it("computeVerifyResult enforces profileOverrides quorum & narrowed trustedNodes end-to-end", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repomesh-prof-ov-"));
    try {
      fs.mkdirSync(path.join(root, "ledger", "events"), { recursive: true });
      fs.mkdirSync(path.join(root, "registry"), { recursive: true });
      fs.mkdirSync(path.join(root, "schemas"), { recursive: true });

      const rel = makeKeypair();
      const reg = makeKeypair();
      const sec = makeKeypair();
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

      writeNode("org/app", "compute", "ci-app-2026", rel.publicPem, "regulated");
      writeNode("mcp-tool-shop-org/repomesh", "registry", "ci-reg-2026", reg.publicPem);
      writeNode("mcp-tool-shop-org/repomesh-security-verifier", "attestor", "ci-sec-2026", sec.publicPem);

      const policy = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "verifier.policy.json"), "utf8"));
      policy.profileOverrides.regulated["security.scan"] = { conflictPolicy: "fail-wins", quorum: 2 };
      fs.writeFileSync(path.join(root, "verifier.policy.json"), JSON.stringify(policy, null, 2));

      const release = signEvent({
        type: "ReleasePublished", repo: "org/app", version: "1.0.0", commit: "abcdef0",
        timestamp: "2026-01-01T00:00:00Z", artifacts: [{ name: "a", sha256: "a".repeat(64), uri: "x" }], attestations: [],
      }, "ci-app-2026", rel.privateKey);
      const att = (type, keyId, priv) => signEvent({
        type: "AttestationPublished", repo: "org/app", version: "1.0.0", commit: "abcdef0",
        timestamp: "2026-01-02T00:00:00Z", artifacts: [{ name: "att", sha256: "b".repeat(64), uri: "x" }],
        attestations: [{ type, uri: "x" }], notes: `${type}: pass`,
      }, keyId, priv);

      const baseEvents = [
        release,
        att("sbom.present", "ci-reg-2026", reg.privateKey),
        att("provenance.present", "ci-reg-2026", reg.privateKey),
        att("signature.chain", "ci-reg-2026", reg.privateKey),
        att("license.audit", "ci-reg-2026", reg.privateKey),
        att("repro.build", "ci-reg-2026", reg.privateKey),
        att("security.scan", "ci-sec-2026", sec.privateKey),
      ];

      // Only 1 passing security.scan while regulated profileOverride requires quorum: 2 -> FAIL
      fs.writeFileSync(path.join(root, "ledger", "events", "events.jsonl"), baseEvents.map((e) => JSON.stringify(e)).join("\n") + "\n");
      const r1 = await computeVerifyResult({ repo: "org/app", version: "1.0.0", local: root });
      assert.equal(r1.status, "FAIL");
      assert.ok(r1.result.gate.failures.some((f) => f.check === "security.scan" && /quorum/i.test(f.reason)));

      // Add 2nd independent passing security.scan signer -> PASS!
      const withTwo = [...baseEvents, att("security.scan", "ci-reg-2026", reg.privateKey)];
      fs.writeFileSync(path.join(root, "ledger", "events", "events.jsonl"), withTwo.map((e) => JSON.stringify(e)).join("\n") + "\n");
      const r2 = await computeVerifyResult({ repo: "org/app", version: "1.0.0", local: root });
      assert.equal(r2.status, "PASS");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("checkOverridesAgainstProfile inspects real override schema keys (license/security/scoring)", () => {
    const regulated = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "profiles", "regulated.json"), "utf8"));
    const check = checkOverridesAgainstProfile(
      {
        license: { treatUnknownAs: "pass" },
        security: { failOnSeverities: ["critical"] },
        scoring: { assuranceWeights: { "security.scan": { pass: 40, warn: 25, fail: 10 } } },
      },
      regulated,
    );
    assert.equal(check.ok, false, "fail > 0 must be reported as an error");
    assert.ok(check.errors.some((e) => /fail=10/.test(e)));
    assert.ok(check.warnings.some((w) => /license\.treatUnknownAs/.test(w)));
    assert.ok(check.warnings.some((w) => /security\.failOnSeverities/.test(w) && /moderate/.test(w)));
    assert.ok(check.warnings.some((w) => /assuranceWeights/.test(w) && /warn=25/.test(w)));
  });
});

describe("R01: CLI aliases & ergonomics parity", () => {
  it("supports global -v, positional completion bash/zsh, and rejects invalid completion shell with exit 2", () => {
    const help = spawnSync(process.execPath, [CLI_PATH, "--help"], { encoding: "utf8" });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /-v,\s*--verbose/);

    const bashPos = spawnSync(process.execPath, [CLI_PATH, "-v", "completion", "bash"], { encoding: "utf8" });
    assert.equal(bashPos.status, 0, bashPos.stderr);
    assert.match(bashPos.stdout, /complete -F _repomesh repomesh/);

    const zshPos = spawnSync(process.execPath, [CLI_PATH, "completion", "zsh"], { encoding: "utf8" });
    assert.equal(zshPos.status, 0, zshPos.stderr);
    assert.match(zshPos.stdout, /#compdef repomesh/);

    const badShell = spawnSync(process.execPath, [CLI_PATH, "completion", "fish"], { encoding: "utf8" });
    assert.equal(badShell.status, 2);
    assert.match(badShell.stderr, /bash, zsh/i);
  });

  it("supports README aliases on `key rotate` (--retiring/--new-key/--public-key) and `key revoke` (--key)", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repomesh-r01-key-"));
    try {
      const k1 = makeKeypair();
      const k2 = makeKeypair();
      const k3 = makeKeypair();
      const nodeDir = path.join(root, "ledger", "nodes", "org", "app");
      fs.mkdirSync(nodeDir, { recursive: true });
      fs.mkdirSync(path.join(root, "ledger", "events"), { recursive: true });
      fs.writeFileSync(path.join(nodeDir, "node.json"), JSON.stringify({
        id: "org/app", kind: "compute", description: "", provides: [], consumes: [], interfaces: [], invariants: {},
        maintainers: [
          { name: "org", keyId: "mike-2026-01", publicKey: k1.publicPem, contact: "a@x.com" },
          { name: "org", keyId: "mike-surv", publicKey: k3.publicPem, contact: "b@x.com" },
        ],
      }, null, 2));
      const newPubPath = path.join(root, "new.pem");
      fs.writeFileSync(newPubPath, k2.publicPem);

      // key rotate using README alias flags + file path in --public-key (signingKeyId defaults to retiring key!)
      const rotFile = spawnSync(
        process.execPath,
        [
          CLI_PATH, "key", "rotate",
          "--repo", "org/app", "--local", root,
          "--retiring", "mike-2026-01", "--new-key", "mike-2026-06", "--public-key", newPubPath,
          "--dry-run", "--json",
        ],
        { encoding: "utf8", env: { ...process.env, REPOMESH_SIGNING_KEY: k1.privatePem } },
      );
      assert.equal(rotFile.status, 0, rotFile.stderr);
      const rotJson = JSON.parse(rotFile.stdout);
      assert.equal(rotJson.event.type, "KeyRotation");
      assert.equal(rotJson.event.key.retiringKeyId, "mike-2026-01");
      assert.equal(rotJson.event.key.newKeyId, "mike-2026-06");
      assert.equal(rotJson.event.signature.keyId, "mike-2026-01");

      // key rotate with inline PEM passed to --public-key
      const rotPem = spawnSync(
        process.execPath,
        [
          CLI_PATH, "key", "rotate",
          "--repo", "org/app", "--local", root,
          "--retiring", "mike-2026-01", "--new-key", "mike-2026-07", "--public-key", k2.publicPem,
          "--dry-run", "--json",
        ],
        { encoding: "utf8", env: { ...process.env, REPOMESH_SIGNING_KEY: k1.privatePem } },
      );
      assert.equal(rotPem.status, 0, rotPem.stderr);

      // key revoke using README --key alias
      const rev = spawnSync(
        process.execPath,
        [
          CLI_PATH, "key", "revoke",
          "--repo", "org/app", "--local", root,
          "--key", "mike-2026-01", "--reason", "compromise",
          "--invalid-after", "2026-06-18T00:00:00Z",
          "--signing-key-id", "mike-surv",
          "--dry-run", "--json",
        ],
        { encoding: "utf8", env: { ...process.env, REPOMESH_SIGNING_KEY: k3.privatePem } },
      );
      assert.equal(rev.status, 0, rev.stderr);
      const revJson = JSON.parse(rev.stdout);
      assert.equal(revJson.event.type, "KeyRevocation");
      assert.equal(revJson.event.key.revokedKeyId, "mike-2026-01");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("R28: canonical schemas, profiles, and templates stay synced in packages/repomesh-cli", () => {
  it("packages/repomesh-cli includes verifier.policy.schema.json and matches root canonical files", () => {
    const policySchemaPath = path.join(PKG_ROOT, "schemas", "verifier.policy.schema.json");
    assert.equal(fs.existsSync(policySchemaPath), true, "verifier.policy.schema.json must be shipped in packages/repomesh-cli/schemas/");

    for (const dirName of ["schemas", "profiles", "templates"]) {
      const rootDir = path.join(REPO_ROOT, dirName);
      const pkgDir = path.join(PKG_ROOT, dirName);
      for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const rootContent = fs.readFileSync(path.join(rootDir, entry.name), "utf8");
        const pkgPath = path.join(pkgDir, entry.name);
        assert.equal(fs.existsSync(pkgPath), true, `missing synced asset: packages/repomesh-cli/${dirName}/${entry.name}`);
        const pkgContent = fs.readFileSync(pkgPath, "utf8");
        assert.equal(pkgContent, rootContent, `asset drifted from root: ${dirName}/${entry.name}`);
      }
    }
  });
});
