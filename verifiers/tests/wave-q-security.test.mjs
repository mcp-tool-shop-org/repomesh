// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Wave Q security regression tests:
//   - ca7165ce: cross-repo revoked governance keys cannot authorize rotations/revocations
//     for other repositories in deriveKeyWindowConstraints (even with stripped node.json).
//   - 80e0011f: isBundledTrustedAnchorEvent merges allConstraints (not only priorConstraints)
//     so a later compromise revocation invalidates the anchor even with stripped node.json.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  deriveKeyWindowConstraints,
  isBundledTrustedAnchorEvent,
} from "../lib/key-window.mjs";
import {
  deriveKeyWindowConstraints as cliDeriveKeyWindowConstraints,
  isBundledTrustedAnchorEvent as cliIsBundledTrustedAnchorEvent,
} from "../../packages/repomesh-cli/src/verify/key-window.mjs";

function genKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    publicPem: publicKey.export({ type: "spki", format: "pem" }).toString().trim(),
    privateKey,
  };
}

function canonicalize(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function signEvent(body, keyId, privateKey) {
  const copy = JSON.parse(JSON.stringify(body));
  delete copy.signature;
  const canonicalHash = crypto.createHash("sha256").update(canonicalize(copy), "utf8").digest("hex");
  const value = crypto.sign(null, Buffer.from(canonicalHash, "hex"), privateKey).toString("base64");
  return {
    ...copy,
    signature: { alg: "ed25519", keyId, value, canonicalHash },
  };
}

function verifySig(pem, ev) {
  return crypto.verify(
    null,
    Buffer.from(ev.signature.canonicalHash, "hex"),
    pem,
    Buffer.from(ev.signature.value, "base64"),
  );
}

for (const [label, deriveFn, anchorTrustFn] of [
  ["verifiers/lib/key-window.mjs", deriveKeyWindowConstraints, isBundledTrustedAnchorEvent],
  ["packages/repomesh-cli/src/verify/key-window.mjs", cliDeriveKeyWindowConstraints, cliIsBundledTrustedAnchorEvent],
]) {
  describe(`Wave Q ca7165ce — cross-repo governance revocation (${label})`, () => {
    it("blocks a compromise-revoked trustedPolicy key (with stripped node.json) from authorizing another repo's key rotation or revocation", () => {
      const govK1 = genKeypair();
      const govK2 = genKeypair();
      const appK1 = genKeypair();
      const appK2 = genKeypair();

      // Stripped node manifests: no window fields on govK1 even though it was compromise-revoked earlier.
      const nodes = new Map([
        [
          "org/gov",
          {
            id: "org/gov",
            kind: "policy",
            maintainers: [
              { name: "gov", keyId: "gov-k1", publicKey: govK1.publicPem },
              { name: "gov", keyId: "gov-k2", publicKey: govK2.publicPem },
            ],
          },
        ],
        [
          "org/app",
          {
            id: "org/app",
            kind: "compute",
            maintainers: [
              { name: "app", keyId: "app-k1", publicKey: appK1.publicPem },
              { name: "app", keyId: "app-k2", publicKey: appK2.publicPem },
            ],
          },
        ],
      ]);

      // Event 1: gov-k2 compromise-revokes gov-k1 on org/gov.
      const revokeGovK1 = signEvent(
        {
          type: "KeyRevocation",
          repo: "org/gov",
          timestamp: "2026-05-10T00:00:00.000Z",
          key: {
            action: "revoke",
            revokedKeyId: "gov-k1",
            reason: "compromise",
            invalidAfter: "2026-05-09T00:00:00.000Z",
          },
        },
        "gov-k2",
        govK2.privateKey,
      );

      // Event 2: compromised gov-k1 tries to forge a KeyRotation on org/app.
      const forgedRotate = signEvent(
        {
          type: "KeyRotation",
          repo: "org/app",
          timestamp: "2026-05-12T00:00:00.000Z",
          key: {
            action: "rotate",
            retiringKeyId: "app-k1",
            newKeyId: "app-k2",
            newPublicKey: appK2.publicPem,
            effectiveAt: "2026-05-12T00:00:00.000Z",
          },
        },
        "gov-k1",
        govK1.privateKey,
      );

      // Event 3: compromised gov-k1 tries to forge a KeyRevocation on org/app.
      const forgedRevoke = signEvent(
        {
          type: "KeyRevocation",
          repo: "org/app",
          timestamp: "2026-05-13T00:00:00.000Z",
          key: {
            action: "revoke",
            revokedKeyId: "app-k1",
            reason: "compromise",
            invalidAfter: "2026-05-01T00:00:00.000Z",
          },
        },
        "gov-k1",
        govK1.privateKey,
      );

      const trustedPolicy = new Set(["org/gov"]);
      const opts = {
        verifySignature(ev) {
          const sigKeyId = ev.signature.keyId;
          for (const repoId of [ev.repo, ...trustedPolicy]) {
            const m = (nodes.get(repoId)?.maintainers || []).find((x) => x.keyId === sigKeyId);
            if (m && verifySig(m.publicKey, ev)) {
              return { ok: true, signerKeyId: sigKeyId, signerNodeRepo: repoId };
            }
          }
          return { ok: false, signerKeyId: null, signerNodeRepo: null };
        },
        getMaintainer(keyId, nodeRepo) {
          return (nodes.get(nodeRepo)?.maintainers || []).find((x) => x.keyId === keyId) ?? null;
        },
        timeOf(ev) {
          return { time: new Date(ev.timestamp), provable: false, source: "self" };
        },
        trustedPolicy,
      };

      const derived = deriveFn([revokeGovK1, forgedRotate, forgedRevoke], "org/app", opts);
      assert.equal(derived.size, 0, "revoked governance key must not produce any constraints for org/app");
      assert.equal(derived.has("gov-k1"), false, "governance repo constraints must not leak into target repo map");
    });

    it("still allows an unrevoked trustedPolicy key to authorize another repo's key revocation", () => {
      const govK2 = genKeypair();
      const appK1 = genKeypair();

      const nodes = new Map([
        ["org/gov", { id: "org/gov", kind: "policy", maintainers: [{ name: "gov", keyId: "gov-k2", publicKey: govK2.publicPem }] }],
        ["org/app", { id: "org/app", kind: "compute", maintainers: [{ name: "app", keyId: "app-k1", publicKey: appK1.publicPem }] }],
      ]);

      const legitRevoke = signEvent(
        {
          type: "KeyRevocation",
          repo: "org/app",
          timestamp: "2026-05-13T00:00:00.000Z",
          key: {
            action: "revoke",
            revokedKeyId: "app-k1",
            reason: "compromise",
            invalidAfter: "2026-05-01T00:00:00.000Z",
          },
        },
        "gov-k2",
        govK2.privateKey,
      );

      const trustedPolicy = new Set(["org/gov"]);
      const derived = deriveFn([legitRevoke], "org/app", {
        verifySignature(ev) {
          const sigKeyId = ev.signature.keyId;
          for (const repoId of [ev.repo, ...trustedPolicy]) {
            const m = (nodes.get(repoId)?.maintainers || []).find((x) => x.keyId === sigKeyId);
            if (m && verifySig(m.publicKey, ev)) {
              return { ok: true, signerKeyId: sigKeyId, signerNodeRepo: repoId };
            }
          }
          return { ok: false, signerKeyId: null, signerNodeRepo: null };
        },
        getMaintainer(keyId, nodeRepo) {
          return (nodes.get(nodeRepo)?.maintainers || []).find((x) => x.keyId === keyId) ?? null;
        },
        timeOf(ev) {
          return { time: new Date(ev.timestamp), provable: false, source: "self" };
        },
        trustedPolicy,
      });

      assert.equal(derived.get("app-k1")?.revocationReason, "compromise");
    });
  });

  describe(`Wave Q 80e0011f — anchor trust enforces later key revocations (${label})`, () => {
    it("rejects an anchor event whose signing key is compromise-revoked in a LATER ledger event even with stripped node.json", () => {
      const anchorK1 = genKeypair();
      const anchorK2 = genKeypair();

      const nodes = new Map([
        [
          "mcp-tool-shop-org/repomesh-xrpl-anchor",
          {
            id: "mcp-tool-shop-org/repomesh-xrpl-anchor",
            kind: "attestor",
            maintainers: [
              // Window fields stripped — looks grandfathered in node.json.
              { name: "anchor", keyId: "anchor-k1", publicKey: anchorK1.publicPem },
              { name: "anchor", keyId: "anchor-k2", publicKey: anchorK2.publicPem },
            ],
          },
        ],
      ]);

      const anchorEv = signEvent(
        {
          type: "AttestationPublished",
          repo: "mcp-tool-shop-org/repomesh-xrpl-anchor",
          version: "0.0.0-anchor",
          timestamp: "2026-05-10T00:00:00.000Z",
          attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:AAAA" }],
          notes: "Anchor",
        },
        "anchor-k1",
        anchorK1.privateKey,
      );

      // Later in the ledger, anchor-k2 compromise-revokes anchor-k1.
      const laterRevoke = signEvent(
        {
          type: "KeyRevocation",
          repo: "mcp-tool-shop-org/repomesh-xrpl-anchor",
          timestamp: "2026-05-15T00:00:00.000Z",
          key: {
            action: "revoke",
            revokedKeyId: "anchor-k1",
            reason: "compromise",
            invalidAfter: "2026-05-09T00:00:00.000Z",
          },
        },
        "anchor-k2",
        anchorK2.privateKey,
      );

      const trusted = anchorTrustFn(anchorEv, {
        trustedAttestors: ["mcp-tool-shop-org/repomesh-xrpl-anchor"],
        trustedRunAttestors: [],
        trustedPolicy: [],
        events: [anchorEv, laterRevoke],
        loadNode: (id) => nodes.get(id) ?? null,
      });
      assert.equal(trusted, false, "compromise-revoked anchor key must not be trusted even if revoked after anchor");
    });

    it("still accepts an anchor event whose signing key is routinely rotated in a LATER ledger event (effectiveAt > anchor time)", () => {
      const anchorK1 = genKeypair();
      const anchorK2 = genKeypair();

      const nodes = new Map([
        [
          "mcp-tool-shop-org/repomesh-xrpl-anchor",
          {
            id: "mcp-tool-shop-org/repomesh-xrpl-anchor",
            kind: "attestor",
            maintainers: [
              {
                name: "anchor",
                keyId: "anchor-k1",
                publicKey: anchorK1.publicPem,
                validUntil: "2026-05-20T00:00:00.000Z",
                revokedAt: "2026-05-20T00:00:00.000Z",
                revocationReason: "rotation",
              },
              {
                name: "anchor",
                keyId: "anchor-k2",
                publicKey: anchorK2.publicPem,
                validFrom: "2026-05-20T00:00:00.000Z",
              },
            ],
          },
        ],
      ]);

      const anchorEv = signEvent(
        {
          type: "AttestationPublished",
          repo: "mcp-tool-shop-org/repomesh-xrpl-anchor",
          version: "0.0.0-anchor",
          timestamp: "2026-05-10T00:00:00.000Z",
          attestations: [{ type: "ledger.anchor", uri: "xrpl:tx:BBBB" }],
          notes: "Anchor",
        },
        "anchor-k1",
        anchorK1.privateKey,
      );

      const laterRotate = signEvent(
        {
          type: "KeyRotation",
          repo: "mcp-tool-shop-org/repomesh-xrpl-anchor",
          timestamp: "2026-05-19T00:00:00.000Z",
          key: {
            action: "rotate",
            retiringKeyId: "anchor-k1",
            newKeyId: "anchor-k2",
            newPublicKey: anchorK2.publicPem,
            effectiveAt: "2026-05-20T00:00:00.000Z",
          },
        },
        "anchor-k1",
        anchorK1.privateKey,
      );

      const trusted = anchorTrustFn(anchorEv, {
        trustedAttestors: ["mcp-tool-shop-org/repomesh-xrpl-anchor"],
        trustedRunAttestors: [],
        trustedPolicy: [],
        events: [anchorEv, laterRotate],
        loadNode: (id) => nodes.get(id) ?? null,
      });
      assert.equal(trusted, true, "legitimate later routine rotation must not invalidate an earlier anchor");
    });
  });
}
