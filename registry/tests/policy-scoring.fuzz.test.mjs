// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Deterministic fast-check property fuzz suite for verifier.policy.json fail-closed scoring & isolation invariants.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import {
  RUN_ATTESTATION_TYPES,
  assuranceWeights,
  attestorGatedIntegrity,
  canNodeSignAttestations,
  integrityCheckWeights,
  intersectBundledTrust,
  isRegisteredCheck,
  nodeKindsForEvent,
  scoreableResults,
} from "../../verifiers/lib/policy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const SHIPPED_POLICY = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "verifier.policy.json"), "utf8"),
);

const RUN_SET = new Set(RUN_ATTESTATION_TYPES);
const NON_RUN_TYPES = [
  "license.audit",
  "security.scan",
  "repro.build",
  "sbom.present",
  "provenance.present",
  "signature.chain",
  "ledger.anchor",
  "attestation.dispute",
  "sbom",
  "provenance",
];

describe("policy-scoring fast-check fuzz properties", () => {
  it("governance nodes and trustedRunAttestors can NEVER sign any non-run attestation type", () => {
    const arbType = fc.oneof(
      fc.constantFrom(...NON_RUN_TYPES),
      fc.string({ minLength: 1, maxLength: 32 }).filter((s) => !RUN_SET.has(s)),
    );

    fc.assert(
      fc.property(
        fc.array(arbType, { minLength: 1, maxLength: 5 }),
        fc.boolean(),
        (nonRunTypes, mixWithRunType) => {
          const types = mixWithRunType
            ? [...nonRunTypes, RUN_ATTESTATION_TYPES[0]]
            : nonRunTypes;

          const govCheck = canNodeSignAttestations(
            SHIPPED_POLICY,
            "mcp-tool-shop-org/cognate",
            "governance",
            types,
          );
          assert.equal(govCheck.ok, false, `governance node must be refused for [${types.join(", ")}]`);

          const runNodeAsAttestor = canNodeSignAttestations(
            SHIPPED_POLICY,
            "mcp-tool-shop-org/cognate",
            "attestor",
            types,
          );
          assert.equal(runNodeAsAttestor.ok, false, "trustedRunAttestors member must be refused non-run types regardless of kind");
        },
      ),
      { seed: 424244, numRuns: 150 },
    );

    // Conversely, any non-empty subset of the 3 run types IS allowed for governance node
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...RUN_ATTESTATION_TYPES), { minLength: 1, maxLength: 4 }),
        (runTypes) => {
          const ok = canNodeSignAttestations(
            SHIPPED_POLICY,
            "mcp-tool-shop-org/cognate",
            "governance",
            runTypes,
          );
          assert.equal(ok.ok, true);
        },
      ),
      { seed: 424244, numRuns: 100 },
    );
  });

  it("intersectBundledTrust NEVER widens the bundled trusted set under arbitrary fetched lists (D12)", () => {
    const bundled = [
      "mcp-tool-shop-org/repomesh",
      "mcp-tool-shop-org/repomesh-license-verifier",
      "mcp-tool-shop-org/repomesh-security-verifier",
    ];
    const bundledSet = new Set(bundled);

    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant(undefined),
          fc.constant(null),
          fc.array(fc.oneof(fc.constantFrom(...bundled), fc.string({ minLength: 1, maxLength: 40 })), {
            minLength: 0,
            maxLength: 10,
          }),
        ),
        (fetched) => {
          const result = intersectBundledTrust(bundled, fetched);
          assert.ok(result.size > 0, "must never collapse to empty when bundled list is non-empty");
          for (const id of result) {
            assert.ok(bundledSet.has(id), `intersectBundledTrust widened trust with non-bundled node "${id}"`);
          }
        },
      ),
      { seed: 424244, numRuns: 200 },
    );
  });

  it("policy weight/gating resolvers never throw on arbitrary malformed JSON policies and keep numeric invariants", () => {
    fc.assert(
      fc.property(fc.jsonValue(), fc.string({ minLength: 1, maxLength: 24 }), (rawPolicy, checkKind) => {
        const aw = assuranceWeights(rawPolicy);
        for (const w of Object.values(aw)) {
          assert.ok(Number.isFinite(w.pass));
          assert.ok(Number.isFinite(w.warn));
          assert.ok(Number.isFinite(w.fail));
        }

        const iw = integrityCheckWeights(rawPolicy);
        for (const v of Object.values(iw)) {
          assert.ok(typeof v === "number");
        }

        assert.ok(attestorGatedIntegrity(rawPolicy) instanceof Set);
        assert.ok(scoreableResults(rawPolicy).size > 0);
        assert.ok(nodeKindsForEvent(rawPolicy, "AttestationPublished") instanceof Set);
        assert.equal(typeof isRegisteredCheck(rawPolicy, checkKind), "boolean");
      }),
      { seed: 424244, numRuns: 200 },
    );
  });
});
