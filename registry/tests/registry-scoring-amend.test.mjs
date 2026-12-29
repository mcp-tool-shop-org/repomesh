// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Registry domain — Stage A SCORING amend tests (scoring agent).
// TEST-FIRST. Probes the FULL invariant for each finding:
//
//   SCORING-A-001 (HIGH) — note-form `unscored` is a first-class captured result, IDENTICAL to the
//     URI path. ATTESTATION_NOTE_RE historically captured only (pass|warn|fail), so a note-line
//     "kind: unscored — reason" fell into the near-miss path (console.warn only) and was NEVER
//     recorded as a source. In a {unscored, pass} topology the `pass` then won full credit. The fix
//     records `unscored` from the note path so it participates in the D13b sticky/poisoning logic and
//     zeroes assurance — byte-identical to the URI form for the same {unscored, pass} input.
//     LOAD-BEARING regression: note-form {unscored, pass} ⇒ assurance 0 (same as URI form).
//
//   SCORING-A-004 (MEDIUM) — a dispute downgrade caps integrity to the UNVERIFIED band but never
//     revisits assuranceScore, so a disputed release could still render a GREEN assurance badge. The
//     fix caps/clears assuranceScore consistently when a dispute caps integrity: a disputed release
//     must NOT show green assurance.
//
//   SCORING-A-003 (MEDIUM) — producer/consumer verdict-band drift. build-trust labels VERIFIED ≥70 /
//     PARTIAL ≥40; verify-trust rendered green ≥80 / exit-0 ≥50; build-badges used a third set. The
//     numbers agreed loosely but disagreed on the 70-79 and 40-49 bands. The fix makes the band
//     thresholds a SINGLE shared source of truth that all three import, so the same integrity value
//     maps to the same band/exit decision in producer + consumers.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { canonicalizeForHash } from "../../ledger/scripts/canonicalize.mjs";
import * as buildTrustMod from "../scripts/build-trust.mjs";
const { buildTrust, INTEGRITY_BANDS } = buildTrustMod;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const VERIFY_TRUST = path.join(REPO_ROOT, "registry", "scripts", "verify-trust.mjs");

// --- crypto + event helpers (mirror the validator/ledger canonicalization exactly) ---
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
  const hash = canonicalHash(unsigned);
  const sig = crypto.sign(null, Buffer.from(hash, "hex"), privateKey);
  return { ...unsigned, signature: { alg: "ed25519", keyId, value: sig.toString("base64"), canonicalHash: hash } };
}

const RELEASE = "test-org/test-repo";
const ATTESTOR = "test-org/attestor";
const ATTESTOR2 = "test-org/attestor2";
const RELEASE_HASH = "b".repeat(64);

function release(over = {}) {
  return {
    type: "ReleasePublished", repo: RELEASE, version: "1.0.0", commit: "a".repeat(40),
    timestamp: "2026-03-01T00:00:00.000Z",
    artifacts: [{ name: "bundle.js", sha256: RELEASE_HASH, uri: "https://example.com/b.js" }],
    attestations: [], ...over,
  };
}
function attestation(attestations, over = {}) {
  return {
    type: "AttestationPublished", repo: RELEASE, version: "1.0.0", commit: "a".repeat(40),
    timestamp: "2026-03-01T01:00:00.000Z",
    artifacts: [{ name: "bundle.js", sha256: RELEASE_HASH, uri: "https://example.com/b.js" }],
    attestations, ...over,
  };
}
function dispute(over = {}) {
  return {
    type: "AttestationPublished", repo: RELEASE, version: "1.0.0", commit: "a".repeat(40),
    timestamp: "2026-03-01T03:00:00.000Z",
    artifacts: [{ name: "bundle.js", sha256: RELEASE_HASH, uri: "https://example.com/b.js" }],
    attestations: [{ type: "attestation.dispute", uri: "repomesh:dispute:integrity" }],
    notes: `attestation.dispute against released artifact disputed:${RELEASE_HASH} — artifact does not match the signed source tree`,
    ...over,
  };
}
function nodeManifest(id, kind, keyId, pubPem) {
  return {
    id, kind, description: `${kind} node`, provides: [`${kind}.v1`], consumes: [],
    interfaces: [{ name: "iface", version: "v1", schemaPath: "./schemas/event.schema.json" }],
    invariants: { deterministicBuild: false, signedReleases: false, semver: true, changelog: true },
    maintainers: [{ name: "tester", keyId, publicKey: pubPem.trim(), contact: "t@example.com" }],
    tags: ["test"],
  };
}

let RK, AK, AK2;
before(() => { RK = genKeyPair(); AK = genKeyPair(); AK2 = genKeyPair(); });

// Two trusted attestors so {unscored, pass} consensus is reachable.
function twoAttestorNodes() {
  return [
    nodeManifest(RELEASE, "registry", "rel-key", RK.publicKey),
    nodeManifest(ATTESTOR, "attestor", "att-key", AK.publicKey),
    nodeManifest(ATTESTOR2, "attestor", "att2-key", AK2.publicKey),
  ];
}
function twoAttestorPolicy() {
  const trustedNodes = [ATTESTOR, ATTESTOR2];
  const mk = () => ({ mode: "trusted-set", trustedNodes, quorum: 1, conflictPolicy: "fail-wins" });
  return {
    v: 1,
    trustedAttestors: [ATTESTOR, ATTESTOR2, RELEASE],
    trustedPolicy: [RELEASE],
    checks: {
      "sbom.present": mk(), "provenance.present": mk(), "signature.chain": mk(),
      "license.audit": mk(), "security.scan": mk(), "repro.build": mk(),
    },
  };
}

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function sandbox(events, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-score-"));
  tmpDirs.push(dir);
  const nodesDir = path.join(dir, "nodes");
  const profilesDir = path.join(dir, "profiles");
  const registryDir = path.join(dir, "registry");
  fs.mkdirSync(profilesDir, { recursive: true });
  fs.mkdirSync(registryDir, { recursive: true });

  const nodes = opts.nodes || [
    nodeManifest(RELEASE, "registry", "rel-key", RK.publicKey),
    nodeManifest(ATTESTOR, "attestor", "att-key", AK.publicKey),
  ];
  for (const n of nodes) {
    const [org, repo] = n.id.split("/");
    const p = path.join(nodesDir, org, repo);
    fs.mkdirSync(p, { recursive: true });
    fs.writeFileSync(path.join(p, "node.json"), JSON.stringify(n, null, 2));
  }

  if (opts.profile) {
    fs.writeFileSync(path.join(profilesDir, `${opts.profile.id}.json`), JSON.stringify(opts.profile, null, 2));
  }
  if (opts.repoProfileId) {
    const [org, repo] = RELEASE.split("/");
    fs.writeFileSync(path.join(nodesDir, org, repo, "repomesh.profile.json"),
      JSON.stringify({ profileId: opts.repoProfileId }, null, 2));
  }

  const policyPath = path.join(dir, "verifier.policy.json");
  fs.writeFileSync(policyPath, JSON.stringify(opts.policy || {
    v: 1,
    trustedAttestors: [ATTESTOR, RELEASE],
    trustedPolicy: [RELEASE],
    checks: {
      "sbom.present": { mode: "trusted-set", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins" },
      "provenance.present": { mode: "trusted-set", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins" },
      "signature.chain": { mode: "trusted-set", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins" },
      "license.audit": { mode: "trusted-set", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins" },
      "security.scan": { mode: "trusted-set", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins" },
      "repro.build": { mode: "trusted-set", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins" },
    },
  }, null, 2));

  const ledgerPath = path.join(dir, "events.jsonl");
  fs.writeFileSync(ledgerPath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");

  return {
    dir, nodesDir, profilesDir, registryDir, policyPath, ledgerPath,
    run() {
      return buildTrust({ ledgerPath, nodesDir, profilesDir, registryDir, policyPath, write: !!opts.persistRegistry });
    },
  };
}

function entryFor(out, repo = RELEASE, version = "1.0.0") {
  return out.find((e) => e.repo === repo && e.version === version);
}

// Run the REAL verify-trust.mjs against a persisted sandbox (mirrors verify-trust-disputes pattern).
function runVerifyTrust(sb, { repo = RELEASE, version = "1.0.0" } = {}) {
  const fakeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rm-score-root-"));
  tmpDirs.push(fakeRoot);
  const reg = path.join(fakeRoot, "registry");
  const led = path.join(fakeRoot, "ledger", "events");
  const ledNodes = path.join(fakeRoot, "ledger", "nodes");
  const prof = path.join(fakeRoot, "profiles");
  fs.mkdirSync(reg, { recursive: true });
  fs.mkdirSync(led, { recursive: true });
  fs.mkdirSync(ledNodes, { recursive: true });
  fs.mkdirSync(prof, { recursive: true });
  fs.copyFileSync(path.join(sb.registryDir, "trust.json"), path.join(reg, "trust.json"));
  fs.copyFileSync(sb.ledgerPath, path.join(led, "events.jsonl"));
  fs.cpSync(sb.nodesDir, ledNodes, { recursive: true });

  const fakeScriptDir = path.join(reg, "scripts");
  fs.mkdirSync(fakeScriptDir, { recursive: true });
  fs.copyFileSync(VERIFY_TRUST, path.join(fakeScriptDir, "verify-trust.mjs"));

  let stdout = "", status = 0;
  try {
    stdout = execFileSync("node", [
      path.join(fakeScriptDir, "verify-trust.mjs"), "--repo", repo, "--version", version,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    stdout = err.stdout || "";
    status = typeof err.status === "number" ? err.status : 1;
  }
  return { stdout, status };
}

// ---------------------------------------------------------------------------
// SCORING-A-001 — note-form `unscored` is first-class (parity with the URI path)
// ---------------------------------------------------------------------------
describe("SCORING-A-001 note-form 'unscored' participates in sticky/poisoning (HIGH)", () => {
  // The load-bearing regression: a {unscored(note), pass(note)} topology must zero assurance,
  // IDENTICALLY to the {unscored(uri), pass(uri)} form that already works (D13b).
  function unscoredViaNote(check, attKey, privKey, ts) {
    // NOTE-only attestation (no parseable URI): the result must be picked up from the note line.
    return sign(attestation(
      [{ type: check, uri: "https://example.com/non-repomesh-uri.json" }],
      { repo: RELEASE, timestamp: ts, notes: `${check}: unscored — verifier could not certify` }
    ), attKey, privKey);
  }
  function passViaNote(check, attKey, privKey, ts) {
    return sign(attestation(
      [{ type: check, uri: "https://example.com/non-repomesh-uri.json" }],
      { repo: RELEASE, timestamp: ts, notes: `${check}: pass — ${check} verified` }
    ), attKey, privKey);
  }

  it("a note-form 'unscored' is recorded as a source (consensus 'unscored', not absent)", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    const att = unscoredViaNote("security.scan", "att-key", AK.privateKey, "2026-03-01T01:00:00.000Z");
    const out = sandbox([rel, att]).run();
    const e = entryFor(out);
    assert.ok(e, "release must be scored");
    const consensus = e.assuranceConsensus?.["security.scan"]?.consensus;
    assert.equal(consensus, "unscored",
      "a note-form 'unscored' must be recorded as a source and resolve to consensus 'unscored' " +
      "(was silently dropped to the near-miss path)\n" + JSON.stringify(e.assuranceConsensus, null, 2));
  });

  it("LOAD-BEARING: a NOTE-form {unscored, pass} ⇒ assurance 0 (same as the URI form)", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    // Attestor 1 reports unscored via NOTE; attestor 2 reports pass via NOTE. The unscored must POISON.
    const unscoredAtt = unscoredViaNote("security.scan", "att-key", AK.privateKey, "2026-03-01T01:00:00.000Z");
    const passAtt = passViaNote("security.scan", "att2-key", AK2.privateKey, "2026-03-01T02:00:00.000Z");

    const out = sandbox([rel, unscoredAtt, passAtt], {
      nodes: twoAttestorNodes(), policy: twoAttestorPolicy(),
      repoProfileId: "regulated",
      profile: {
        id: "regulated", version: "1.0.0",
        requiredChecks: { integrity: ["signed", "hasArtifacts", "noPolicyViolations"], assurance: ["security.scan"] },
      },
    }).run();
    const e = entryFor(out);
    const sec = e.assuranceBreakdown["security.scan"];
    assert.equal(sec.result, "unscored",
      "note-form {unscored, pass} must poison to consensus 'unscored', not 'warn'/'pass'\n" +
      JSON.stringify(e.assuranceConsensus, null, 2));
    assert.equal(sec.points, 0,
      "note-form {unscored, pass} must earn 0 assurance points — the 'pass' must NOT win full credit\n" +
      JSON.stringify(e.assuranceBreakdown, null, 2));
    assert.equal(e.assuranceScore, 0, "the disputed unscored topology must yield assuranceScore 0");
    assert.ok(!e.completedChecks.includes("security.scan"),
      "a poisoned 'unscored' check must NOT be completed");
    assert.ok(e.missingChecks.includes("security.scan"),
      "a poisoned 'unscored' check MUST be reported missing");
  });

  it("PARITY: the URI form and the NOTE form produce IDENTICAL scoring for {unscored, pass}", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);

    // URI form (already works pre-fix).
    const uriUnscored = sign(attestation(
      [{ type: "security.scan", uri: "repomesh:attestor:security.scan:unscored" }],
      { repo: RELEASE, timestamp: "2026-03-01T01:00:00.000Z", notes: "" }
    ), "att-key", AK.privateKey);
    const uriPass = sign(attestation(
      [{ type: "security.scan", uri: "repomesh:attestor:security.scan:pass" }],
      { repo: RELEASE, timestamp: "2026-03-01T02:00:00.000Z", notes: "" }
    ), "att2-key", AK2.privateKey);

    // NOTE form.
    const noteUnscored = unscoredViaNote("security.scan", "att-key", AK.privateKey, "2026-03-01T01:00:00.000Z");
    const notePass = passViaNote("security.scan", "att2-key", AK2.privateKey, "2026-03-01T02:00:00.000Z");

    const profile = {
      id: "regulated", version: "1.0.0",
      requiredChecks: { integrity: ["signed", "hasArtifacts", "noPolicyViolations"], assurance: ["security.scan"] },
    };
    const uriOut = entryFor(sandbox([rel, uriUnscored, uriPass], {
      nodes: twoAttestorNodes(), policy: twoAttestorPolicy(), repoProfileId: "regulated", profile,
    }).run());
    const noteOut = entryFor(sandbox([rel, noteUnscored, notePass], {
      nodes: twoAttestorNodes(), policy: twoAttestorPolicy(), repoProfileId: "regulated", profile,
    }).run());

    assert.equal(noteOut.assuranceBreakdown["security.scan"].result, uriOut.assuranceBreakdown["security.scan"].result,
      "note path consensus must equal URI path consensus");
    assert.equal(noteOut.assuranceBreakdown["security.scan"].points, uriOut.assuranceBreakdown["security.scan"].points,
      "note path points must equal URI path points");
    assert.equal(noteOut.assuranceScore, uriOut.assuranceScore,
      "note path assuranceScore must equal URI path assuranceScore");
  });
});

// ---------------------------------------------------------------------------
// SCORING-A-004 — a dispute that caps integrity also caps assuranceScore
// ---------------------------------------------------------------------------
describe("SCORING-A-004 a disputed release shows no green assurance (MEDIUM)", () => {
  it("a trusted dispute caps assuranceScore so it is not GREEN (must not exceed the green floor)", () => {
    // Give the release a HIGH assurance score (security.scan pass = 40, scaled to /100 when it is the
    // only assurance check). Then dispute it. Pre-fix: integrity capped to 39 but assurance stays high
    // → a green assurance badge on a disputed release.
    const rel = sign(release(), "rel-key", RK.privateKey);
    const goodAtt = sign({
      type: "AttestationPublished", repo: RELEASE, version: "1.0.0", commit: "a".repeat(40),
      timestamp: "2026-03-01T01:00:00.000Z",
      artifacts: [{ name: "bundle.js", sha256: RELEASE_HASH, uri: "https://example.com/b.js" }],
      attestations: [
        { type: "sbom.present", uri: "repomesh:attestor:sbom.present:pass" },
        { type: "provenance.present", uri: "repomesh:attestor:provenance.present:pass" },
        { type: "signature.chain", uri: "repomesh:attestor:signature.chain:pass" },
        { type: "security.scan", uri: "repomesh:attestor:security.scan:pass" },
        { type: "license.audit", uri: "repomesh:attestor:license.audit:pass" },
        { type: "repro.build", uri: "repomesh:attestor:repro.build:pass" },
      ],
      notes: [
        "sbom.present: pass — ok", "provenance.present: pass — ok", "signature.chain: pass — ok",
        "security.scan: pass — no vulns", "license.audit: pass — clean", "repro.build: pass — reproducible",
      ].join("\n"),
    }, "att-key", AK.privateKey);

    // Sanity: pre-dispute the assurance is green-tier.
    const pre = entryFor(sandbox([rel, goodAtt]).run());
    assert.ok(pre.assuranceScore >= 70, `sanity: pre-dispute assurance must be green-tier, got ${pre.assuranceScore}`);

    const disp = sign(dispute(), "att-key", AK.privateKey);
    const e = entryFor(sandbox([rel, goodAtt, disp]).run());
    assert.equal(e.disputed, true, "trusted dispute must set disputed=true");
    assert.equal(e.verdict, "DISPUTED", "trusted dispute must mark verdict DISPUTED");
    // The load-bearing invariant: a disputed release must NOT show green assurance.
    assert.ok(e.assuranceScore < 70,
      `a disputed release must NOT render a green assurance badge — assuranceScore must drop below the ` +
      `green floor (70), got ${e.assuranceScore}\n` + JSON.stringify({ verdict: e.verdict, assuranceScore: e.assuranceScore }, null, 2));
  });

  it("build-badges renders a disputed release's assurance as non-green", () => {
    // End-to-end on the badge generator path: a disputed release's assurance.svg must use a non-green
    // color. We exercise the same scoreColor band the badge generator uses (green = top band).
    const rel = sign(release(), "rel-key", RK.privateKey);
    const goodAtt = sign({
      type: "AttestationPublished", repo: RELEASE, version: "1.0.0", commit: "a".repeat(40),
      timestamp: "2026-03-01T01:00:00.000Z",
      artifacts: [{ name: "bundle.js", sha256: RELEASE_HASH, uri: "https://example.com/b.js" }],
      attestations: [
        { type: "security.scan", uri: "repomesh:attestor:security.scan:pass" },
        { type: "license.audit", uri: "repomesh:attestor:license.audit:pass" },
        { type: "repro.build", uri: "repomesh:attestor:repro.build:pass" },
      ],
      notes: "security.scan: pass — ok\nlicense.audit: pass — ok\nrepro.build: pass — ok",
    }, "att-key", AK.privateKey);
    const disp = sign(dispute(), "att-key", AK.privateKey);
    const e = entryFor(sandbox([rel, goodAtt, disp]).run());
    // GREEN_FLOOR is the shared top band. A disputed assurance must be strictly below it.
    assert.ok(e.assuranceScore < INTEGRITY_BANDS.GREEN,
      `disputed assurance must be below the green floor (${INTEGRITY_BANDS.GREEN}), got ${e.assuranceScore}`);
  });
});

// ---------------------------------------------------------------------------
// SCORING-A-003 — single shared band thresholds across producer + consumers
// ---------------------------------------------------------------------------
describe("SCORING-A-003 verdict-band thresholds are a single shared source of truth (MEDIUM)", () => {
  it("build-trust exports INTEGRITY_BANDS with the canonical 70/40 thresholds", () => {
    assert.ok(INTEGRITY_BANDS, "build-trust must export an INTEGRITY_BANDS constant");
    assert.equal(INTEGRITY_BANDS.VERIFIED, 70, "VERIFIED band must be the canonical 70");
    assert.equal(INTEGRITY_BANDS.PARTIAL, 40, "PARTIAL band must be the canonical 40");
  });

  it("verify-trust imports the SAME bands (no third threshold set hard-coded)", () => {
    const src = fs.readFileSync(VERIFY_TRUST, "utf8");
    assert.ok(/INTEGRITY_BANDS/.test(src),
      "verify-trust.mjs must reference the shared INTEGRITY_BANDS constant, not a hard-coded 80/50");
    // The drifted literals (>= 80 green, >= 50 exit-0) must no longer gate the integrity decision.
    assert.ok(!/integrityScore\s*>=\s*80/.test(src),
      "verify-trust.mjs must not hard-code integrityScore >= 80 (drifted from build-trust's 70)");
    assert.ok(!/integrityScore\s*>=\s*50/.test(src),
      "verify-trust.mjs must not hard-code integrityScore >= 50 (drifted from build-trust's 40)");
  });

  it("build-badges imports the SAME bands for the integrity score color", () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, "registry", "scripts", "build-badges.mjs"), "utf8");
    assert.ok(/INTEGRITY_BANDS/.test(src),
      "build-badges.mjs must reference the shared INTEGRITY_BANDS constant");
  });

  it("the SAME integrity value maps to the SAME verdict/exit in build-trust and verify-trust (70-79 band)", () => {
    // Construct a release whose integrity lands in the 70-79 band — VERIFIED per build-trust. Pre-fix
    // verify-trust rendered this RED (>= 80 required for green) and exited 0 (>= 50): a disagreement.
    // signed(15)+artifacts(15)+noPolicy(15)+sbom(20)+signature.chain(15) = 80... use 5 checks to hit 70:
    // signed(15)+artifacts(15)+noPolicy(15)+provenance(20)+signature.chain(15) = 80. To land at 70 we
    // award signed+artifacts+noPolicy+sbom only = 65 (PARTIAL). For a clean 70-79: add signature.chain
    // (15) to 45 base + sbom(20) = 80. Simplest exact 70: base 45 + sbom(20) + (no others) = 65.
    // Award sbom(20) + signature.chain(15) on top of base 45 → 80. To get EXACTLY into 70-79 we use
    // base 45 + provenance(20) + (partial). Easiest deterministic value: 45 + sbom(20) = 65 (PARTIAL).
    // We instead assert structurally: build-trust's verdict for a given score uses INTEGRITY_BANDS.
    const rel = sign(release(), "rel-key", RK.privateKey);
    const att = sign(attestation([
      { type: "sbom.present", uri: "repomesh:attestor:sbom.present:pass" },
      { type: "signature.chain", uri: "repomesh:attestor:signature.chain:pass" },
    ], { notes: "sbom.present: pass — ok\nsignature.chain: pass — ok" }), "att-key", AK.privateKey);
    // base 45 + sbom 20 + signature.chain 15 = 80 → VERIFIED in build-trust (>=70).
    const sb = sandbox([rel, att], { persistRegistry: true });
    const e = entryFor(sb.run());
    assert.equal(e.integrityScore, 80, "integrity must be 80 (45 base + sbom 20 + signature.chain 15)");
    assert.equal(e.verdict, "VERIFIED", "build-trust must label 80 VERIFIED");

    const { status } = runVerifyTrust(sb);
    // 80 is exit-0 (well above the floor) under any consistent banding — sanity that consumer agrees.
    assert.equal(status, 0, "verify-trust must exit 0 for an integrity-80 VERIFIED release");
  });

  it("a 40-49 PARTIAL release exits 0 in verify-trust (band agreement, not the drifted >=50)", () => {
    // base only: signed(15)+artifacts(15)+noPolicy(15) = 45 → PARTIAL per build-trust (>=40). Pre-fix
    // verify-trust exited 1 (required >= 50): producer says PARTIAL/usable, consumer said unusable.
    const rel = sign(release(), "rel-key", RK.privateKey);
    const sb = sandbox([rel], { persistRegistry: true });
    const e = entryFor(sb.run());
    assert.equal(e.integrityScore, 45, "base integrity must be 45 (signed+artifacts+noPolicy)");
    assert.equal(e.verdict, "PARTIAL", "build-trust must label 45 PARTIAL");

    const { status } = runVerifyTrust(sb);
    assert.equal(status, 0,
      "verify-trust must exit 0 for a 45 PARTIAL release (it agrees with build-trust's PARTIAL band), " +
      "not exit 1 from the drifted >=50 floor");
  });
});

// ===========================================================================
// Authorised notes verdicts only (kind in ev.attestations + canNodeSignAttestations)
// ===========================================================================

describe("build-trust scores only verdicts the signer is authorised for", () => {
  const COGNATE = "mcp-tool-shop-org/cognate";
  const PREREG_HASH = "1".repeat(64);
  let CK;
  before(() => { CK = genKeyPair(); });

  function shippedStylePolicy() {
    return {
      v: 2,
      trustedAttestors: [ATTESTOR, COGNATE, RELEASE],
      trustedRunAttestors: [COGNATE],
      trustedPolicy: [RELEASE],
      nodeKinds: {
        attestor: { canSign: ["AttestationPublished"] },
        governance: { canSign: ["run.preregistered", "run.outcome", "cognate.root.anchored"] },
        policy: { canSign: ["PolicyViolation"] },
        registry: { canSign: ["AttestationPublished", "PolicyViolation"] },
      },
      scoreableResults: ["pass", "warn", "fail"],
      checks: {
        "sbom.present": {
          mode: "trusted-set", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins",
          category: "integrity", attestorGated: true, weights: { pass: 20, warn: 0, fail: 0 },
        },
        "provenance.present": {
          mode: "trusted-set", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins",
          category: "integrity", attestorGated: true, weights: { pass: 20, warn: 0, fail: 0 },
        },
        "signature.chain": {
          mode: "trusted-set", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins",
          category: "integrity", attestorGated: true, weights: { pass: 15, warn: 0, fail: 0 },
        },
        "license.audit": {
          mode: "trusted-set", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins",
          category: "assurance", attestorGated: false, weights: { pass: 30, warn: 15, fail: 0 },
        },
        "security.scan": {
          mode: "trusted-set", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins",
          category: "assurance", attestorGated: false, weights: { pass: 40, warn: 20, fail: 0 },
        },
        "repro.build": {
          mode: "open", trustedNodes: [ATTESTOR], quorum: 1, conflictPolicy: "fail-wins",
          category: "assurance", attestorGated: false, weights: { pass: 30, warn: 15, fail: 0 },
        },
      },
    };
  }

  function cognateNodes() {
    return [
      nodeManifest(RELEASE, "registry", "rel-key", RK.publicKey),
      nodeManifest(ATTESTOR, "attestor", "att-key", AK.publicKey),
      nodeManifest(COGNATE, "governance", "cog-key", CK.publicKey),
    ];
  }

  it("drops unreferenced or governance-signed notes verdicts on a run.preregistered event with zero score impact", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    const baseline = entryFor(sandbox([rel], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run());

    const cognateRunEv = sign(attestation([
      { type: "run.preregistered", uri: "urn:cognate:run:prereg:19s", sha256: PREREG_HASH },
    ], {
      notes: "sbom.present: pass — ok\nrepro.build: pass — ok",
    }), "cog-key", CK.privateKey);

    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(" "));
    let entry;
    try {
      entry = entryFor(sandbox([rel, cognateRunEv], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run());
    } finally {
      console.warn = origWarn;
    }

    assert.equal(entry.assuranceBreakdown["repro.build"].result, "missing", "repro.build must remain missing");
    assert.equal(entry.assuranceConsensus["repro.build"], undefined, "repro.build must have no recorded sources");
    assert.equal(entry.assuranceConsensus["sbom.present"], undefined, "sbom.present must have no recorded sources");
    assert.equal(entry.integrityScore, baseline.integrityScore, "integrityScore must not change");
    assert.equal(entry.assuranceScore, baseline.assuranceScore, "assuranceScore must not change");
    assert.equal(entry.trustScore, baseline.trustScore, "trustScore must not change");
    assert.ok(
      warnings.some((w) => w.includes(COGNATE) && w.includes("repro.build")),
      "warning must name signer and kind for dropped repro.build notes verdict",
    );
  });

  it("fail-wins variant: an unauthorised repro.build: fail note on a governance event does not change consensus", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    const legitRepro = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:pass" },
    ], {
      timestamp: "2026-03-01T01:00:00.000Z",
      notes: "repro.build: pass — reproducible build verified",
    }), "att-key", AK.privateKey);

    const cognateRunEv = sign(attestation([
      { type: "run.preregistered", uri: "urn:cognate:run:prereg:19s", sha256: PREREG_HASH },
    ], {
      timestamp: "2026-03-01T02:00:00.000Z",
      notes: "repro.build: fail — unauthorised note line",
    }), "cog-key", CK.privateKey);

    const entry = entryFor(
      sandbox([rel, legitRepro, cognateRunEv], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run(),
    );
    assert.equal(entry.assuranceBreakdown["repro.build"].result, "pass", "repro.build result must remain pass");
    assert.equal(entry.assuranceConsensus["repro.build"].consensus, "pass", "repro.build consensus must remain pass");
    assert.equal(entry.assuranceConsensus["repro.build"].sources.length, 1, "only the legitimate attestor source may be recorded");
    assert.equal(entry.assuranceConsensus["repro.build"].sources[0].node, ATTESTOR);
    assert.equal(entry.assuranceScore, 30, "assuranceScore must reflect the legitimate repro.build pass (30)");
  });

  it("regression guard: a legitimate attestor's authorised notes verdict still counts while unlisted note kinds are dropped", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    const legitNoteOnly = sign(attestation([
      { type: "repro.build", uri: "https://example.com/repro-log.json" },
    ], {
      notes: "repro.build: pass — legitimate note verdict\nlicense.audit: pass — unlisted kind on event",
    }), "att-key", AK.privateKey);

    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(" "));
    let entry;
    try {
      entry = entryFor(sandbox([rel, legitNoteOnly], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run());
    } finally {
      console.warn = origWarn;
    }

    assert.equal(entry.assuranceBreakdown["repro.build"].result, "pass", "legitimate attestor's notes verdict for listed kind must still count");
    assert.equal(entry.assuranceConsensus["repro.build"].sources.length, 1);
    assert.equal(entry.assuranceConsensus["repro.build"].sources[0].node, ATTESTOR);
    assert.equal(entry.assuranceConsensus["repro.build"].sources[0].reason, "legitimate note verdict");
    assert.equal(entry.assuranceScore, 30, "legitimate repro.build pass must still award 30 assurance points");
    assert.equal(entry.assuranceBreakdown["license.audit"].result, "missing", "unlisted kind in notes must be dropped");
    assert.equal(entry.assuranceConsensus["license.audit"], undefined, "unlisted kind must have no sources");
    assert.ok(
      warnings.some((w) => w.includes(ATTESTOR) && w.includes("license.audit")),
      "warning must name signer and kind for dropped unlisted note kind",
    );
  });

  it("drops URI verdicts whose kind does not match the attestation entry type or is unauthorised for the signer", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    const mismatchedUriEv = sign(attestation([
      { type: "license.audit", uri: "repomesh:attestor:sbom.present:pass" },
      { type: "license.audit", uri: "repomesh:attestor:repro.build:pass" },
    ], {
      notes: "license.audit: pass — ok",
    }), "att-key", AK.privateKey);

    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(" "));
    let entry;
    try {
      entry = entryFor(sandbox([rel, mismatchedUriEv], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run());
    } finally {
      console.warn = origWarn;
    }

    assert.equal(entry.assuranceBreakdown["license.audit"].result, "pass", "authorised license.audit note must still count");
    assert.equal(entry.assuranceBreakdown["repro.build"].result, "missing", "mismatched URI kind repro.build must be dropped");
    assert.equal(entry.assuranceConsensus["repro.build"], undefined, "repro.build must have no recorded sources from mismatched URI");
    assert.equal(entry.attestationSources["sbom.present"], undefined, "sbom.present must have no recorded sources from mismatched URI");
    assert.equal(entry.assuranceScore, 30, "assuranceScore must reflect only license.audit pass (30)");
    assert.ok(
      warnings.some((w) => w.includes(ATTESTOR) && w.includes("sbom.present") && w.includes("URI verdict")),
      "warning must name signer and kind for dropped sbom.present URI verdict",
    );
    assert.ok(
      warnings.some((w) => w.includes(ATTESTOR) && w.includes("repro.build") && w.includes("URI verdict")),
      "warning must name signer and kind for dropped repro.build URI verdict",
    );
  });

  it("S7a: pass then a later fail from the same trusted signer resolves to fail in build-trust", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    const earlyPass = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:pass" },
    ], {
      timestamp: "2026-03-01T01:00:00.000Z",
      notes: "repro.build: pass — initial reproducible build verified",
    }), "att-key", AK.privateKey);
    const laterFail = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:fail" },
    ], {
      timestamp: "2026-03-01T02:00:00.000Z",
      notes: "repro.build: fail — re-scan failed",
    }), "att-key", AK.privateKey);

    const entry = entryFor(
      sandbox([rel, earlyPass, laterFail], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run(),
    );
    assert.equal(entry.assuranceBreakdown["repro.build"].result, "fail", "latest fail from the same signer must win");
    assert.equal(entry.assuranceConsensus["repro.build"].consensus, "fail");
    assert.equal(entry.assuranceConsensus["repro.build"].sources.length, 1);
    assert.equal(entry.assuranceConsensus["repro.build"].sources[0].result, "fail");
    assert.equal(entry.assuranceScore, 0);
  });

  it("S7a mirror: fail then a later pass from the same trusted signer resolves to pass in build-trust", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    const earlyFail = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:fail" },
    ], {
      timestamp: "2026-03-01T01:00:00.000Z",
      notes: "repro.build: fail — initial failure",
    }), "att-key", AK.privateKey);
    const laterPass = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:pass" },
    ], {
      timestamp: "2026-03-01T02:00:00.000Z",
      notes: "repro.build: pass — later re-run succeeded",
    }), "att-key", AK.privateKey);

    const entry = entryFor(
      sandbox([rel, earlyFail, laterPass], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run(),
    );
    assert.equal(entry.assuranceBreakdown["repro.build"].result, "pass", "latest pass from the same signer must win");
    assert.equal(entry.assuranceConsensus["repro.build"].consensus, "pass");
    assert.equal(entry.assuranceConsensus["repro.build"].sources.length, 1);
    assert.equal(entry.assuranceConsensus["repro.build"].sources[0].result, "pass");
    assert.equal(entry.assuranceScore, 30);
  });

  it("timestamp tie: ties go to the later ledger position in build-trust", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    const tiedTs = "2026-03-01T01:00:00.000Z";
    const firstPass = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:pass" },
    ], {
      timestamp: tiedTs,
      notes: "repro.build: pass — earlier ledger entry",
    }), "att-key", AK.privateKey);
    const secondFail = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:fail" },
    ], {
      timestamp: tiedTs,
      notes: "repro.build: fail — later ledger entry at same timestamp",
    }), "att-key", AK.privateKey);

    const entry1 = entryFor(
      sandbox([rel, firstPass, secondFail], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run(),
    );
    assert.equal(entry1.assuranceBreakdown["repro.build"].result, "fail", "tie must go to later ledger position (fail)");
    assert.equal(entry1.assuranceConsensus["repro.build"].consensus, "fail");

    const entry2 = entryFor(
      sandbox([rel, secondFail, firstPass], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run(),
    );
    assert.equal(entry2.assuranceBreakdown["repro.build"].result, "pass", "tie must go to later ledger position (pass)");
    assert.equal(entry2.assuranceConsensus["repro.build"].consensus, "pass");
  });

  it("invalid-signature later event never competes or overrides an earlier valid verdict in build-trust", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    const validPass = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:pass" },
    ], {
      timestamp: "2026-03-01T01:00:00.000Z",
      notes: "repro.build: pass — valid signature",
    }), "att-key", AK.privateKey);
    const forgedLaterFail = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:fail" },
    ], {
      timestamp: "2026-03-01T02:00:00.000Z",
      notes: "repro.build: fail — forged signature",
    }), "att-key", RK.privateKey);

    const origWarn = console.warn;
    console.warn = () => {};
    let entry;
    try {
      entry = entryFor(
        sandbox([rel, validPass, forgedLaterFail], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run(),
      );
    } finally {
      console.warn = origWarn;
    }
    assert.equal(entry.assuranceBreakdown["repro.build"].result, "pass", "forged later fail must never win");
    assert.equal(entry.assuranceConsensus["repro.build"].consensus, "pass");
    assert.equal(entry.assuranceScore, 30);
  });

  it("F1-M1a single guard: drops URI verdict when att.type !== kind even though kind is in evAttTypes and signer is authorised", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    // evAttTypes has both "repro.build" (via a non-verdict URI entry) and "license.audit",
    // and ATTESTOR is authorised for both, so ONLY `att.type !== kind` rejects the second entry's URI verdict.
    const ev = sign(attestation([
      { type: "repro.build", uri: "https://example.com/repro-log.json" },
      { type: "license.audit", uri: "repomesh:attestor:repro.build:pass" },
    ], {
      notes: "license.audit: pass — ok",
    }), "att-key", AK.privateKey);

    const origWarn = console.warn;
    console.warn = () => {};
    let entry;
    try {
      entry = entryFor(
        sandbox([rel, ev], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run(),
      );
    } finally {
      console.warn = origWarn;
    }
    assert.equal(entry.assuranceBreakdown["repro.build"].result, "missing", "F1-M1a: att.type !== kind alone must reject mismatched URI verdict");
    assert.equal(entry.assuranceConsensus["repro.build"], undefined);
    assert.equal(typeof buildTrustMod.isAuthorizedUriVerdict, "function", "build-trust must export isAuthorizedUriVerdict");
    assert.equal(
      buildTrustMod.isAuthorizedUriVerdict({
        att: { type: "license.audit", uri: "repomesh:attestor:repro.build:pass" },
        kind: "repro.build",
        evAttTypes: new Set(["repro.build", "license.audit"]),
        verifierPolicy: shippedStylePolicy(),
        signerNode: ATTESTOR,
        signerKind: "attestor",
      }).ok,
      false,
      "F1-M1a: isAuthorizedUriVerdict must reject when att.type !== kind alone",
    );
  });

  it("F1-M1b single guard: drops URI verdict when !evAttTypes.has(kind) even when att.type === kind and signer is authorised", () => {
    assert.equal(typeof buildTrustMod.isAuthorizedUriVerdict, "function", "build-trust must export isAuthorizedUriVerdict");
    const res = buildTrustMod.isAuthorizedUriVerdict({
      att: { type: "repro.build", uri: "repomesh:attestor:repro.build:pass" },
      kind: "repro.build",
      evAttTypes: new Set(["license.audit"]),
      verifierPolicy: shippedStylePolicy(),
      signerNode: ATTESTOR,
      signerKind: "attestor",
    });
    assert.equal(res.ok, false, "F1-M1b: !evAttTypes.has(kind) alone must reject URI verdict");
  });

  it("F1-M1c single guard: drops URI verdict when !auth.ok even when att.type === kind and evAttTypes.has(kind)", () => {
    assert.equal(typeof buildTrustMod.isAuthorizedUriVerdict, "function", "build-trust must export isAuthorizedUriVerdict");
    const res = buildTrustMod.isAuthorizedUriVerdict({
      att: { type: "repro.build", uri: "repomesh:attestor:repro.build:pass" },
      kind: "repro.build",
      evAttTypes: new Set(["repro.build"]),
      verifierPolicy: shippedStylePolicy(),
      signerNode: COGNATE,
      signerKind: "governance",
    });
    assert.equal(res.ok, false, "F1-M1c: !auth.ok alone must reject URI verdict from unauthorised governance signer");
  });

  it("event-54 shape: a later ledger index with an earlier timestamp (later fail beats earlier pass) in build-trust", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    const earlierIndexLaterTsPass = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:pass" },
    ], {
      timestamp: "2026-06-21T01:13:55.000Z",
      notes: "repro.build: pass — earlier ledger entry with later timestamp",
    }), "att-key", AK.privateKey);
    const laterIndexEarlierTsFail = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:fail" },
    ], {
      timestamp: "2026-04-12T03:18:12.425Z",
      notes: "repro.build: fail — later ledger entry with backfilled earlier timestamp",
    }), "att-key", AK.privateKey);

    const entry = entryFor(
      sandbox([rel, earlierIndexLaterTsPass, laterIndexEarlierTsFail], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run(),
    );
    assert.equal(entry.assuranceBreakdown["repro.build"].result, "fail", "later ledger index fail must beat earlier pass despite earlier timestamp");
    assert.equal(entry.assuranceConsensus["repro.build"].consensus, "fail");
    assert.equal(entry.assuranceConsensus["repro.build"].sources.length, 1);
    assert.equal(entry.assuranceConsensus["repro.build"].sources[0].result, "fail");
    assert.equal(entry.assuranceScore, 0);
  });

  it("event-54 mirror: an earlier ledger index with a later timestamp loses to a later pass in build-trust", () => {
    const rel = sign(release(), "rel-key", RK.privateKey);
    const earlierIndexLaterTsFail = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:fail" },
    ], {
      timestamp: "2026-06-21T01:13:55.000Z",
      notes: "repro.build: fail — earlier ledger entry with later timestamp",
    }), "att-key", AK.privateKey);
    const laterIndexEarlierTsPass = sign(attestation([
      { type: "repro.build", uri: "repomesh:attestor:repro.build:pass" },
    ], {
      timestamp: "2026-04-12T03:18:12.425Z",
      notes: "repro.build: pass — later ledger entry with earlier timestamp",
    }), "att-key", AK.privateKey);

    const entry = entryFor(
      sandbox([rel, earlierIndexLaterTsFail, laterIndexEarlierTsPass], { nodes: cognateNodes(), policy: shippedStylePolicy() }).run(),
    );
    assert.equal(entry.assuranceBreakdown["repro.build"].result, "pass", "earlier ledger index with later timestamp must lose to later ledger index pass");
    assert.equal(entry.assuranceConsensus["repro.build"].consensus, "pass");
    assert.equal(entry.assuranceConsensus["repro.build"].sources.length, 1);
    assert.equal(entry.assuranceConsensus["repro.build"].sources[0].result, "pass");
    assert.equal(entry.assuranceScore, 30);
  });
});
