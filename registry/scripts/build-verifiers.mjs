#!/usr/bin/env node
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh Verifier Index — Generates registry/verifiers.json
// Lists attestor nodes, their checks, last run times, and per-release coverage.
// Phase 6: includes profile-aware expected/completed/missing checks per repo.

import fs from "node:fs";
import path from "node:path";
import { assuranceWeights } from "../../verifiers/lib/policy.mjs";
import { buildTrust } from "./build-trust.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");

// Default assurance check types (v1 fallback when verifier.policy.json omits v2 check definitions).
export const ASSURANCE_CHECKS = Object.freeze(["license.audit", "security.scan", "repro.build"]);

// Verifier check kinds tracked for node capabilities and lastRun attribution (includes ledger.anchor
// for the XRPL anchor attestor node, which does not score per-release assurance coverage).
export const VERIFIER_CHECKS = Object.freeze([...ASSURANCE_CHECKS, "ledger.anchor"]);

function resolveAssuranceCheckList(root) {
  const policyPath = path.join(root, "verifier.policy.json");
  if (!fs.existsSync(policyPath)) return [...ASSURANCE_CHECKS];
  try {
    const policy = JSON.parse(fs.readFileSync(policyPath, "utf8"));
    const keys = Object.keys(assuranceWeights(policy));
    return keys.length > 0 ? keys : [...ASSURANCE_CHECKS];
  } catch {
    return [...ASSURANCE_CHECKS];
  }
}

export function checksForNode(node, checkList = VERIFIER_CHECKS) {
  const checks = [];
  for (const cap of node.provides || []) {
    for (const check of checkList) {
      if (cap.startsWith(check)) checks.push(check);
    }
  }
  return [...new Set(checks)];
}

export function lastRunForVerifier(node, events, checkList = VERIFIER_CHECKS) {
  const keyIds = new Set((node.maintainers || []).map(m => m.keyId).filter(Boolean));
  const nodeChecks = checksForNode(node, checkList);
  let last = null;
  for (const ev of events) {
    if (ev?.type !== "AttestationPublished") continue;
    if (!keyIds.has(ev?.signature?.keyId)) continue;
    // Check that this event contains attestation types the verifier provides
    const evTypes = (ev.attestations || []).map(a => a.type);
    const isRelevant = nodeChecks.some(c => evTypes.includes(c));
    if (!isRelevant) continue;

    const ts = ev.timestamp ? new Date(ev.timestamp).getTime() : 0;
    if (!last || ts > last.ts) last = { ts, timestamp: ev.timestamp };
  }
  return last?.timestamp || null;
}

export function buildVerifiers({ root = ROOT, write = true } = {}) {
  const nodesDir = path.join(root, "ledger", "nodes");
  const ledgerPath = path.join(root, "ledger", "events", "events.jsonl");
  const registryDir = path.join(root, "registry");

  const readEvents = () => {
    if (!fs.existsSync(ledgerPath)) return [];
    return fs.readFileSync(ledgerPath, "utf8")
      .split("\n")
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l));
  };

  const walkNodes = () => {
    const nodes = [];
    if (!fs.existsSync(nodesDir)) return nodes;
    const orgs = fs.readdirSync(nodesDir, { withFileTypes: true })
      .filter((d) => d.isDirectory()).map((d) => d.name);
    for (const org of orgs) {
      const orgDir = path.join(nodesDir, org);
      const repos = fs.readdirSync(orgDir, { withFileTypes: true })
        .filter((d) => d.isDirectory()).map((d) => d.name);
      for (const repo of repos) {
        const p = path.join(orgDir, repo, "node.json");
        if (fs.existsSync(p)) {
          nodes.push(JSON.parse(fs.readFileSync(p, "utf8")));
        }
      }
    }
    return nodes;
  };

  const allNodes = walkNodes();
  const events = readEvents();
  const assuranceChecks = resolveAssuranceCheckList(root);
  const assuranceCheckSet = new Set(assuranceChecks);
  const verifierCheckList = [...new Set([...assuranceChecks, "ledger.anchor"])];

  // Only attestor nodes
  const verifierNodes = allNodes.filter(n => n.kind === "attestor");

  // Derive release assurance coverage directly from buildTrust() so verifiers.json strictly
  // agrees with trust.json: only actual ReleasePublished entries appear (no non-release anchor
  // versions), and only signature-verified, policy-trusted, scoreable checks count as completed
  // (excluding unscored and untrusted attestations).
  const trustEntries = buildTrust({ root, write: false });
  const coverage = {};
  for (const entry of trustEntries) {
    if (!coverage[entry.repo]) coverage[entry.repo] = {};
    const expected = (entry.expectedChecks || []).filter(c => assuranceCheckSet.has(c));
    const completed = (entry.completedChecks || []).filter(c => assuranceCheckSet.has(c));
    const missing = expected.filter(c => !completed.includes(c));
    coverage[entry.repo][entry.version] = { completed, expected, missing };
  }

  const output = {
    verifiers: verifierNodes.map(n => ({
      id: n.id,
      description: n.description || "",
      checks: checksForNode(n, verifierCheckList),
      lastRun: lastRunForVerifier(n, events, verifierCheckList)
    })),
    coverage
  };

  if (write) {
    fs.mkdirSync(registryDir, { recursive: true });
    fs.writeFileSync(
      path.join(registryDir, "verifiers.json"),
      JSON.stringify(output, null, 2) + "\n",
      "utf8"
    );
  }

  return output;
}

const INVOKED_AS_SCRIPT =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.dirname, "build-verifiers.mjs");

if (INVOKED_AS_SCRIPT) {
  const output = buildVerifiers({ root: ROOT, write: true });
  console.log(`Verifier index built: ${output.verifiers.length} verifier(s), ${Object.keys(output.coverage).length} repo(s) covered.`);
  for (const v of output.verifiers) {
    console.log(`  ${v.id}: checks=[${v.checks.join(", ")}], lastRun=${v.lastRun || "never"}`);
  }
  for (const [repo, versions] of Object.entries(output.coverage)) {
    for (const [version, data] of Object.entries(versions)) {
      if (data.expected.length > 0 && data.missing.length > 0) {
        console.log(`  ${repo}@${version}: missing ${data.missing.join(", ")}`);
      }
    }
  }
}
