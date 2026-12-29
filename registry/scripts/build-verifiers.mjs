#!/usr/bin/env node
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh Verifier Index — Generates registry/verifiers.json
// Lists attestor nodes, their checks, last run times, and per-release coverage.
// Phase 6: includes profile-aware expected/completed/missing checks per repo.

import fs from "node:fs";
import path from "node:path";
import {
  isValidProfileId,
  isValidRepoId,
  resolveNodeFile,
  resolveProfileFile,
} from "../../verifiers/lib/path-safety.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");

// Known assurance check types (per-release coverage table).
// TODO: Eventually make this config-driven (e.g. loaded from a verifier-registry.json)
// so new check types can be added without code changes.
export const ASSURANCE_CHECKS = Object.freeze(["license.audit", "security.scan", "repro.build"]);

// Verifier check kinds tracked for node capabilities and lastRun attribution (includes ledger.anchor
// for the XRPL anchor attestor node, which does not score per-release assurance coverage).
export const VERIFIER_CHECKS = Object.freeze([...ASSURANCE_CHECKS, "ledger.anchor"]);

export function checksForNode(node) {
  const checks = [];
  for (const cap of node.provides || []) {
    for (const check of VERIFIER_CHECKS) {
      if (cap.startsWith(check)) checks.push(check);
    }
  }
  return [...new Set(checks)];
}

export function lastRunForVerifier(node, events) {
  const keyIds = new Set((node.maintainers || []).map(m => m.keyId).filter(Boolean));
  let last = null;
  for (const ev of events) {
    if (ev?.type !== "AttestationPublished") continue;
    if (!keyIds.has(ev?.signature?.keyId)) continue;
    // Check that this event contains attestation types the verifier provides
    const nodeChecks = checksForNode(node);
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
  const profilesDir = path.join(root, "profiles");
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

  const loadRepoProfile = (repoId) => {
    if (!isValidRepoId(repoId)) return null;
    let profilePath;
    try {
      profilePath = resolveNodeFile(nodesDir, repoId, "repomesh.profile.json");
    } catch { return null; }
    if (!fs.existsSync(profilePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(profilePath, "utf8"));
    } catch { return null; }
  };

  const loadProfileDef = (profileId) => {
    if (!isValidProfileId(profileId)) return null;
    let p;
    try {
      p = resolveProfileFile(profilesDir, profileId);
    } catch { return null; }
    if (!fs.existsSync(p)) return null;
    try {
      return JSON.parse(fs.readFileSync(p, "utf8"));
    } catch { return null; }
  };

  const allNodes = walkNodes();
  const events = readEvents();

  // Only attestor nodes
  const verifierNodes = allNodes.filter(n => n.kind === "attestor");

  // Build coverage map: per (repo, version), which assurance checks completed
  const coverage = {};
  for (const ev of events) {
    if (ev?.type !== "AttestationPublished") continue;
    const repo = ev.repo;
    const version = ev.version;
    const ats = Array.isArray(ev.attestations) ? ev.attestations : [];
    const types = ats.map(a => a?.type).filter(Boolean);

    if (!coverage[repo]) coverage[repo] = {};
    if (!coverage[repo][version]) coverage[repo][version] = { completed: [], expected: [], missing: [] };

    for (const t of types) {
      if (ASSURANCE_CHECKS.includes(t) && !coverage[repo][version].completed.includes(t)) {
        coverage[repo][version].completed.push(t);
      }
    }
  }

  // Add expected/missing from profiles
  const reposSeen = new Set();
  for (const ev of events) {
    if (ev?.type !== "ReleasePublished") continue;
    const key = `${ev.repo}|${ev.version}`;
    if (reposSeen.has(key)) continue;
    reposSeen.add(key);

    if (!coverage[ev.repo]) coverage[ev.repo] = {};
    if (!coverage[ev.repo][ev.version]) coverage[ev.repo][ev.version] = { completed: [], expected: [], missing: [] };

    const repoProfile = loadRepoProfile(ev.repo);
    const profileDef = repoProfile?.profileId ? loadProfileDef(repoProfile.profileId) : null;
    const expected = profileDef?.requiredChecks?.assurance || [];

    coverage[ev.repo][ev.version].expected = expected;
    coverage[ev.repo][ev.version].missing = expected.filter(
      c => !coverage[ev.repo][ev.version].completed.includes(c)
    );
  }

  const output = {
    verifiers: verifierNodes.map(n => ({
      id: n.id,
      description: n.description || "",
      checks: checksForNode(n),
      lastRun: lastRunForVerifier(n, events)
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
