#!/usr/bin/env node
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh Anchor Index — Generates registry/anchors.json
// Maps partitions to XRPL tx hashes and release canonicalHashes to partitions.

import fs from "node:fs";
import path from "node:path";
// SEAM-PARSE-001: the ONE canonical anchor-note metadata parser (replaces this file's old non-greedy
// trailing-JSON regex). build-anchors keeps its own format-drift warning when the parser returns null.
import { parseAnchorPartitionMeta } from "../../verifiers/lib/anchor-notes.mjs";
// STGB-TRUST-004: atomic temp-file + rename write so a crash mid-write can't tear anchors.json.
import { writeJsonAtomic } from "../../verifiers/lib/common.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");

function readEvents(ledgerPath) {
  if (!fs.existsSync(ledgerPath)) return [];
  return fs.readFileSync(ledgerPath, "utf8")
    .split("\n").filter(l => l.trim().length > 0).map(l => JSON.parse(l));
}

function getPartitionEvents(events, partitionId) {
  if (partitionId === "all" || partitionId === "genesis") return events;
  if (partitionId.startsWith("since:")) {
    const sinceTs = partitionId.slice(6);
    const idx = events.findIndex(ev =>
      ev.type === "AttestationPublished" &&
      ev.timestamp === sinceTs &&
      (ev.attestations || []).some(a => a.type === "ledger.anchor")
    );
    return idx >= 0 ? events.slice(idx + 1) : events;
  }
  return events.filter(ev => ev.timestamp?.startsWith(partitionId));
}

// Prioritize partitions with a real on-chain XRPL txHash over unanchored local manifests
// (such as "2026-02-28" or "all") so alphabetically earlier unanchored manifests never
// shadow an on-chain anchor record for the same release leaf.
export function selectReleaseAnchors(events, partitionLeaves) {
  const ordered = [
    ...partitionLeaves.filter(({ p }) => Boolean(p?.txHash)),
    ...partitionLeaves.filter(({ p }) => !p?.txHash),
  ];
  const releaseAnchors = {};
  for (const ev of events) {
    if (ev?.type !== "ReleasePublished") continue;
    const hash = ev.signature?.canonicalHash;
    if (!hash) continue;

    for (const { p, leaves } of ordered) {
      if (leaves.has(hash)) {
        const key = `${ev.repo}@${ev.version}`;
        releaseAnchors[key] = {
          repo: ev.repo,
          version: ev.version,
          canonicalHash: hash,
          partitionId: p.partitionId,
          root: p.root,
          manifestHash: p.manifestHash,
          txHash: p.txHash,
          network: p.network,
        };
        break;
      }
    }
  }
  return releaseAnchors;
}

export function buildAnchors({ root = ROOT, write = true } = {}) {
  const ledgerPath = path.join(root, "ledger", "events", "events.jsonl");
  const manifestsDir = path.join(root, "anchor", "xrpl", "manifests");
  const registryDir = path.join(root, "registry");
  const events = readEvents(ledgerPath);

  // 1. Build partition index from manifests
  const partitions = [];
  if (fs.existsSync(manifestsDir)) {
    for (const file of fs.readdirSync(manifestsDir).sort()) {
      if (!file.endsWith(".json")) continue;
      const manifest = JSON.parse(fs.readFileSync(path.join(manifestsDir, file), "utf8"));

      // ANC-004: bind anchor -> manifest on manifestHash ONLY. The Merkle root is shared across
      // partitions that cover the same leaves (genesis / date / all all share one root), so matching
      // on root would bind a single on-chain txHash to several distinct manifests. manifestHash is the
      // unique partition identity. If no on-chain memo carries this manifestHash, txHash stays null.
      let txHash = null;
      let walletAddress = null;
      for (const ev of events) {
        if (ev.type !== "AttestationPublished") continue;
        if (!(ev.attestations || []).some(a => a.type === "ledger.anchor")) continue;
        const notes = ev.notes || "";
        // SEAM-PARSE-001: canonical parse. ANC-B08: a ledger.anchor attestation whose notes carry no
        // parseable trailing JSON metadata block is a near-miss (format drift) — without this warning
        // the anchor would silently never bind a txHash to its manifest. Make the drift visible.
        const meta = parseAnchorPartitionMeta(notes);
        if (!meta) {
          console.warn(
            `Warning: ledger.anchor attestation at ${ev.timestamp} has no parseable trailing JSON ` +
            `metadata block in notes — cannot bind a txHash. notes=${JSON.stringify((notes || "").slice(0, 120))}`
          );
          continue;
        }
        if (meta.manifestHash === manifest.manifestHash) {
          txHash = meta.txHash || null;
          walletAddress = meta.walletAddress || null;
          break;
        }
      }

      partitions.push({
        partitionId: manifest.partitionId,
        root: manifest.root,
        manifestHash: manifest.manifestHash,
        prev: manifest.prev,
        range: manifest.range,
        count: manifest.count,
        network: manifest.network,
        txHash,
        walletAddress,
        manifestFile: file,
      });
    }
  }

  // 2. Build release -> partition mapping (prefer committed range/count bounds over unbounded slices)
  const allLeafHashes = events
    .map(e => e.signature?.canonicalHash)
    .filter(h => typeof h === "string" && /^[0-9a-fA-F]{64}$/.test(h));

  function leavesForPartition(p) {
    if (Array.isArray(p.range) && p.range.length === 2 && Number.isInteger(p.count) && p.count > 0) {
      const start = allLeafHashes.indexOf(p.range[0]);
      if (start !== -1) {
        const slice = allLeafHashes.slice(start, start + p.count);
        if (slice.length === p.count && slice[slice.length - 1] === p.range[1]) {
          return slice;
        }
      }
    }
    return getPartitionEvents(events, p.partitionId)
      .map(e => e.signature?.canonicalHash)
      .filter(h => typeof h === "string" && /^[0-9a-fA-F]{64}$/.test(h));
  }

  const partitionLeaves = partitions.map(p => ({ p, leaves: new Set(leavesForPartition(p)) }));
  const releaseAnchors = selectReleaseAnchors(events, partitionLeaves);
  const output = { partitions, releaseAnchors };

  if (write) {
    // STGB-TRUST-004: atomic write (same /100 2-space-indent + trailing-newline output as before).
    writeJsonAtomic(path.join(registryDir, "anchors.json"), JSON.stringify(output, null, 2) + "\n");
  }
  return output;
}

const INVOKED_AS_SCRIPT =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.dirname, "build-anchors.mjs");

if (INVOKED_AS_SCRIPT) {
  const output = buildAnchors({ root: ROOT, write: true });
  const onChainCount = Object.values(output.releaseAnchors).filter(r => Boolean(r?.txHash)).length;
  console.log(
    `Anchor index built: ${output.partitions.length} partition(s), ` +
    `${Object.keys(output.releaseAnchors).length} mapped release(s) (${onChainCount} on-chain).`
  );
}
