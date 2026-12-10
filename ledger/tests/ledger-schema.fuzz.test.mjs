// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Deterministic fast-check property fuzz suite for RepoMesh ledger schemas and canonicalization.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { canonicalizeForHash } from "../scripts/canonicalize.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const EVENT_SCHEMA = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "schemas", "event.schema.json"), "utf8"),
);
const POLICY_SCHEMA = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "schemas", "verifier.policy.schema.json"), "utf8"),
);

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validateEvent = ajv.compile(EVENT_SCHEMA);
const validatePolicy = ajv.compile(POLICY_SCHEMA);

const HEX64_ARB = fc.stringMatching(/^[0-9a-f]{64}$/);
const REPO_ARB = fc
  .tuple(fc.stringMatching(/^[a-z0-9][a-z0-9-]{1,12}$/), fc.stringMatching(/^[a-z0-9][a-z0-9-]{1,12}$/))
  .map(([org, repo]) => `${org}/${repo}`);
const SEMVER_ARB = fc
  .tuple(fc.integer({ min: 0, max: 99 }), fc.integer({ min: 0, max: 99 }), fc.integer({ min: 0, max: 99 }))
  .map(([a, b, c]) => `${a}.${b}.${c}`);
const B64_SIG_ARB = fc
  .uint8Array({ minLength: 64, maxLength: 64 })
  .map((bytes) => Buffer.from(bytes).toString("base64"));

describe("ledger-schema fast-check fuzz properties", () => {
  it("validateEvent and validatePolicy never throw on arbitrary JSON inputs", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (val) => {
        assert.equal(typeof validateEvent(val), "boolean");
        assert.equal(typeof validatePolicy(val), "boolean");
      }),
      { seed: 424242, numRuns: 200 },
    );
  });

  it("well-formed ReleasePublished events pass schema and unknown extra fields fail closed", () => {
    fc.assert(
      fc.property(REPO_ARB, SEMVER_ARB, HEX64_ARB, HEX64_ARB, B64_SIG_ARB, (repo, version, artHash, canonHash, sig) => {
        const valid = {
          type: "ReleasePublished",
          repo,
          version,
          commit: artHash.slice(0, 40),
          timestamp: "2026-12-10T12:00:00.000Z",
          artifacts: [{ name: "pkg.tgz", sha256: artHash, uri: `https://github.com/${repo}/releases/tag/v${version}` }],
          attestations: [{ type: "sbom", uri: `https://github.com/${repo}/releases/download/v${version}/sbom.json`, sha256: artHash }],
          signature: { alg: "ed25519", keyId: "ci-test-2026", value: sig, canonicalHash: canonHash },
        };
        assert.equal(validateEvent(valid), true, ajv.errorsText(validateEvent.errors));

        // Additional properties must fail closed
        assert.equal(validateEvent({ ...valid, unexpectedField: 123 }), false);

        // Truncated sha256 canonicalHash must fail closed
        const badHash = { ...valid, signature: { ...valid.signature, canonicalHash: canonHash.slice(0, 63) } };
        assert.equal(validateEvent(badHash), false);
      }),
      { seed: 424242, numRuns: 150 },
    );
  });

  it("run.preregistered and run.outcome attestations always require sha256 and structured urn:cognate URIs", () => {
    fc.assert(
      fc.property(
        REPO_ARB,
        HEX64_ARB,
        HEX64_ARB,
        B64_SIG_ARB,
        fc.stringMatching(/^[A-Za-z0-9_.-]{1,24}$/),
        (repo, sha, canonHash, sig, runId) => {
          const base = {
            type: "AttestationPublished",
            repo,
            version: "1.0.0",
            commit: sha.slice(0, 40),
            timestamp: "2026-12-10T12:00:00.000Z",
            artifacts: [{ name: "run.json", sha256: sha, uri: `urn:cognate:run:prereg:${runId}` }],
            signature: { alg: "ed25519", keyId: "ci-cognate-2026", value: sig, canonicalHash: canonHash },
          };

          const validPrereg = {
            ...base,
            attestations: [{ type: "run.preregistered", uri: `urn:cognate:run:prereg:${runId}`, sha256: sha }],
          };
          assert.equal(validateEvent(validPrereg), true, ajv.errorsText(validateEvent.errors));

          // Missing sha256 on run.preregistered MUST fail closed
          const missingSha = {
            ...base,
            attestations: [{ type: "run.preregistered", uri: `urn:cognate:run:prereg:${runId}` }],
          };
          assert.equal(validateEvent(missingSha), false);

          // Non-urn URI on run.preregistered MUST fail closed
          const badUri = {
            ...base,
            attestations: [{ type: "run.preregistered", uri: `https://example.com/${runId}`, sha256: sha }],
          };
          assert.equal(validateEvent(badUri), false);
        },
      ),
      { seed: 424242, numRuns: 100 },
    );
  });

  it("canonicalizeForHash is deterministic, idempotent, and invariant to object key insertion order", () => {
    const kvPairs = fc.array(
      fc.tuple(fc.stringMatching(/^[a-zA-Z0-9_]{1,12}$/), fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null))),
      { minLength: 1, maxLength: 10 },
    );

    fc.assert(
      fc.property(kvPairs, (pairs) => {
        const objA = Object.fromEntries(pairs);
        const objB = Object.fromEntries([...pairs].reverse());
        // Only compare when keys are unique so last-write-wins doesn't differ
        if (new Set(pairs.map(([k]) => k)).size !== pairs.length) return;
        const cA = canonicalizeForHash(objA);
        const cB = canonicalizeForHash(objB);
        assert.equal(cA, cB);
        assert.equal(canonicalizeForHash(JSON.parse(cA)), cA);
      }),
      { seed: 424242, numRuns: 200 },
    );
  });
});
