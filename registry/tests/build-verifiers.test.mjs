// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checksForNode, lastRunForVerifier, buildVerifiers } from "../scripts/build-verifiers.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");

describe("build-verifiers checks and lastRun attribution", () => {
  it("recognizes ledger.anchor.v1 on the XRPL anchor verifier node", () => {
    const anchorNode = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "ledger/nodes/mcp-tool-shop-org/repomesh-xrpl-anchor/node.json"), "utf8"),
    );
    assert.deepEqual(checksForNode(anchorNode), ["ledger.anchor"]);
  });

  it("attributes lastRun to the verifier node whose keyId signed a matching attestation type", () => {
    const licenseNode = {
      id: "mcp-tool-shop-org/repomesh-license-verifier",
      kind: "attestor",
      provides: ["license.audit.v1"],
      maintainers: [{ keyId: "ci-repomesh-license-verifier-2026" }],
    };
    const anchorNode = {
      id: "mcp-tool-shop-org/repomesh-xrpl-anchor",
      kind: "attestor",
      provides: ["ledger.anchor.v1"],
      maintainers: [{ keyId: "ci-repomesh-xrpl-anchor-2026" }],
    };

    const events = [
      {
        type: "AttestationPublished",
        timestamp: "2026-12-01T00:00:00.000Z",
        attestations: [{ type: "license.audit", uri: "repomesh:attestor:license.audit:pass" }],
        signature: { keyId: "ci-repomesh-2026" },
      },
      {
        type: "AttestationPublished",
        timestamp: "2026-12-09T06:00:00.000Z",
        attestations: [{ type: "license.audit", uri: "repomesh:attestor:license.audit:pass" }],
        signature: { keyId: "ci-repomesh-license-verifier-2026" },
      },
      {
        type: "AttestationPublished",
        timestamp: "2026-12-10T00:00:00.000Z",
        attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:ABC123" }],
        signature: { keyId: "ci-repomesh-xrpl-anchor-2026" },
      },
    ];

    assert.equal(lastRunForVerifier(licenseNode, events), "2026-12-09T06:00:00.000Z");
    assert.equal(lastRunForVerifier(anchorNode, events), "2026-12-10T00:00:00.000Z");
  });

  it("does not attribute events signed by a different keyId or unrelated attestation type", () => {
    const licenseNode = {
      id: "mcp-tool-shop-org/repomesh-license-verifier",
      kind: "attestor",
      provides: ["license.audit.v1"],
      maintainers: [{ keyId: "ci-repomesh-license-verifier-2026" }],
    };
    const events = [
      {
        type: "AttestationPublished",
        timestamp: "2026-12-01T00:00:00.000Z",
        attestations: [{ type: "license.audit", uri: "repomesh:attestor:license.audit:pass" }],
        signature: { keyId: "ci-repomesh-2026" },
      },
      {
        type: "AttestationPublished",
        timestamp: "2026-12-09T06:00:00.000Z",
        attestations: [{ type: "security.scan", uri: "repomesh:attestor:security.scan:pass" }],
        signature: { keyId: "ci-repomesh-license-verifier-2026" },
      },
    ];
    assert.equal(lastRunForVerifier(licenseNode, events), null);
  });

  it("buildVerifiers produces all 4 verifier entries with non-empty checks including ledger.anchor", () => {
    const out = buildVerifiers({ root: REPO_ROOT, write: false });
    const anchor = out.verifiers.find((v) => v.id === "mcp-tool-shop-org/repomesh-xrpl-anchor");
    assert.ok(anchor, "repomesh-xrpl-anchor must be present in verifiers output");
    assert.deepEqual(anchor.checks, ["ledger.anchor"]);
    for (const v of out.verifiers) {
      assert.ok(v.checks.length > 0, `verifier ${v.id} must declare at least one check`);
    }
  });
});
