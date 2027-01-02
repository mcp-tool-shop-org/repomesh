// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checksForNode, lastRunForVerifier, buildVerifiers } from "../scripts/build-verifiers.mjs";
import { buildTrust } from "../scripts/build-trust.mjs";
import { buildAnchors, selectReleaseAnchors } from "../scripts/build-anchors.mjs";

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

  it("[e8895e7b] verifier coverage excludes non-release anchor entries and unscored checks, matching trust.json", () => {
    const out = buildVerifiers({ root: REPO_ROOT, write: false });
    const trust = buildTrust({ root: REPO_ROOT, write: false });

    // Every (repo, version) in coverage must correspond to a real ReleasePublished in trust.json
    const trustMap = new Map(trust.map((e) => [`${e.repo}@${e.version}`, e]));
    let covCount = 0;
    for (const [repo, versions] of Object.entries(out.coverage)) {
      for (const [version, data] of Object.entries(versions)) {
        covCount++;
        assert.ok(!version.startsWith("0.0.0-"), `non-release anchor version leaked into coverage: ${repo}@${version}`);
        const entry = trustMap.get(`${repo}@${version}`);
        assert.ok(entry, `coverage entry ${repo}@${version} must exist in trust.json`);
        for (const check of data.completed) {
          assert.ok(
            (entry.completedChecks || []).includes(check),
            `${repo}@${version}: verifier index marked ${check} completed but trust.json did not`,
          );
        }
      }
    }
    assert.equal(covCount, trust.length, "coverage entry count must match trust.json releases");
  });

  it("[30b49259] selectReleaseAnchors prioritizes on-chain XRPL txHash over alphabetically earlier unanchored manifests", () => {
    const leaf = "a".repeat(64);
    const events = [
      {
        type: "ReleasePublished",
        repo: "acme/tool",
        version: "1.0.0",
        signature: { canonicalHash: leaf },
      },
    ];
    const partitionLeaves = [
      {
        p: { partitionId: "2026-02-28", root: "1".repeat(64), manifestHash: "2".repeat(64), txHash: null, network: "testnet" },
        leaves: new Set([leaf]),
      },
      {
        p: { partitionId: "all", root: "3".repeat(64), manifestHash: "4".repeat(64), txHash: null, network: "testnet" },
        leaves: new Set([leaf]),
      },
      {
        p: { partitionId: "genesis", root: "1".repeat(64), manifestHash: "5".repeat(64), txHash: "ONCHAIN_TX_HASH", network: "testnet" },
        leaves: new Set([leaf]),
      },
    ];
    const selected = selectReleaseAnchors(events, partitionLeaves);
    assert.equal(selected["acme/tool@1.0.0"].partitionId, "genesis");
    assert.equal(selected["acme/tool@1.0.0"].txHash, "ONCHAIN_TX_HASH");

    // Live repo check: anchored partitions (genesis/since:*) must not be shadowed by unanchored 2026-02-28/all
    const live = buildAnchors({ root: REPO_ROOT, write: false });
    const onChainMapped = Object.values(live.releaseAnchors).filter((r) => Boolean(r?.txHash));
    assert.ok(onChainMapped.length > 0, "live repo releases covered by XRPL partitions must bind to their on-chain txHash");
  });
});
