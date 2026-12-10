// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Deterministic fast-check property fuzz suite for Ed25519 signatures and RFC-6962 Merkle trees.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fc from "fast-check";
import {
  merkleRootHex,
  merkleRootHexV2,
  merkleRootForAlgo,
  merkleManifest,
} from "../scripts/merkle.mjs";

const LEAF_ARB = fc
  .uint8Array({ minLength: 32, maxLength: 32 })
  .map((b) => Buffer.from(b).toString("hex"));

describe("crypto-merkle fast-check fuzz properties", () => {
  it("RFC-6962 merkleRootHexV2 is deterministic, 64-hex, domain-separated, and sensitive to any leaf bit-flip", () => {
    fc.assert(
      fc.property(fc.array(LEAF_ARB, { minLength: 1, maxLength: 16 }), fc.nat(), (leaves, rawIdx) => {
        const root1 = merkleRootHexV2(leaves);
        const root2 = merkleRootHexV2([...leaves]);
        assert.equal(root1, root2);
        assert.match(root1, /^[0-9a-f]{64}$/);

        // Single-leaf domain separation: v2 root MUST NOT equal raw leaf
        if (leaves.length === 1) {
          assert.notEqual(root1, leaves[0]);
        }

        // CVE-2012-2459 dup-last resistance for odd leaf counts
        if (leaves.length % 2 === 1) {
          const dupLast = [...leaves, leaves[leaves.length - 1]];
          assert.notEqual(merkleRootHexV2(dupLast), root1);
        }

        // Flip 1 nibble in a leaf and confirm the Merkle root changes
        const idx = rawIdx % leaves.length;
        const orig = leaves[idx];
        const flippedNibble = orig[0] === "0" ? "1" : "0";
        const mutated = [...leaves];
        mutated[idx] = flippedNibble + orig.slice(1);
        assert.notEqual(merkleRootHexV2(mutated), root1);
      }),
      { seed: 424243, numRuns: 150 },
    );
  });

  it("merkleRootForAlgo fails closed on arbitrary unknown algorithms and rejects malformed leaves", () => {
    fc.assert(
      fc.property(
        LEAF_ARB,
        fc.string({ minLength: 1, maxLength: 32 }).filter((s) => s !== "sha256-merkle-v1" && s !== "sha256-merkle-v2"),
        (leaf, badAlgo) => {
          assert.throws(() => merkleRootForAlgo([leaf], badAlgo), /Unknown merkle algo/);
          const m = merkleManifest([leaf], "sha256-merkle-v2");
          assert.equal(m.root, merkleRootHexV2([leaf]));
          assert.equal(m.leafCount, 1);
          assert.equal(merkleRootHex([leaf]), leaf);
        },
      ),
      { seed: 424243, numRuns: 100 },
    );

    fc.assert(
      fc.property(
        fc.string().filter((s) => !/^[0-9a-fA-F]{64}$/.test(s)),
        (badLeaf) => {
          assert.throws(() => merkleRootHexV2([badLeaf]), /Invalid leaf/);
        },
      ),
      { seed: 424243, numRuns: 100 },
    );
  });

  it("Ed25519 signature over 32-byte canonical digest verifies cleanly and rejects any 1-bit tamper", () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        fc.integer({ min: 0, max: 63 }),
        fc.integer({ min: 0, max: 31 }),
        (digestArr, sigByteIdx, msgByteIdx) => {
          const digest = Buffer.from(digestArr);
          const sig = crypto.sign(null, digest, privateKey);
          assert.equal(crypto.verify(null, digest, publicKey, sig), true);

          // Tamper 1 bit in signature
          const badSig = Buffer.from(sig);
          badSig[sigByteIdx] ^= 0x01;
          assert.equal(crypto.verify(null, digest, publicKey, badSig), false);

          // Tamper 1 bit in digest
          const badDigest = Buffer.from(digest);
          badDigest[msgByteIdx] ^= 0x01;
          assert.equal(crypto.verify(null, badDigest, publicKey, sig), false);
        },
      ),
      { seed: 424243, numRuns: 150 },
    );
  });
});
