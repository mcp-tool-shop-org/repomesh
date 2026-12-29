#!/usr/bin/env node
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Builds registry/nodes.json and registry/capabilities.json
// from ledger/nodes/**/node.json manifests with eager schema + invariant validation (R02/R19/R26).

import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "../../verifiers/lib/common.mjs";
import { validateNodeManifest } from "../../verifiers/lib/load-overrides.mjs";
import { isSafeSegment, resolveContainedPath } from "../../verifiers/lib/path-safety.mjs";

export { validateNodeManifest };

const DEFAULT_ROOT = path.resolve(import.meta.dirname, "..", "..");
const FIXTURE_DIRS = new Set(["a", "fixtures", "__fixtures__", "test", "tests", "example", "examples"]);

export function walkValidatedNodeJsons(nodesDir, schemaPath) {
  const results = [];
  if (!fs.existsSync(nodesDir)) return results;

  const orgs = fs.readdirSync(nodesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !FIXTURE_DIRS.has(d.name))
    .map((d) => d.name)
    .sort();

  for (const org of orgs) {
    if (!isSafeSegment(org)) {
      throw new Error(`Unsafe org directory segment "${org}" under ${nodesDir}`);
    }
    const orgDir = resolveContainedPath(nodesDir, org);
    const repos = fs.readdirSync(orgDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !FIXTURE_DIRS.has(d.name))
      .map((d) => d.name)
      .sort();

    for (const repo of repos) {
      if (!isSafeSegment(repo)) {
        throw new Error(`Unsafe repo directory segment "${repo}" under ${orgDir}`);
      }
      const nodeJsonPath = resolveContainedPath(orgDir, repo, "node.json");
      if (!fs.existsSync(nodeJsonPath)) continue;

      let manifest;
      try {
        manifest = JSON.parse(fs.readFileSync(nodeJsonPath, "utf8"));
      } catch (e) {
        throw new Error(`Invalid JSON in ${nodeJsonPath}: ${e.message}`);
      }

      validateNodeManifest(manifest, `${org}/${repo}`, schemaPath);
      results.push(manifest);
    }
  }
  return results;
}

export function buildRegistry({ root = DEFAULT_ROOT, write = true } = {}) {
  const nodesDir = path.join(root, "ledger", "nodes");
  const registryDir = path.join(root, "registry");
  const schemaPath = path.join(root, "schemas", "node.schema.json");

  const nodes = walkValidatedNodeJsons(nodesDir, schemaPath);

  const nodesIndex = nodes.map((n) => ({
    id: n.id,
    kind: n.kind,
    description: n.description || "",
    provides: n.provides || [],
    consumes: n.consumes || [],
    tags: n.tags || [],
    homepage: n.homepage || "",
  }));

  const capabilities = {};
  for (const node of nodes) {
    for (const cap of node.provides || []) {
      if (!capabilities[cap]) capabilities[cap] = [];
      capabilities[cap].push(node.id);
    }
  }

  if (write) {
    writeJsonAtomic(path.join(registryDir, "nodes.json"), JSON.stringify(nodesIndex, null, 2) + "\n");
    writeJsonAtomic(path.join(registryDir, "capabilities.json"), JSON.stringify(capabilities, null, 2) + "\n");
  }

  return { nodesIndex, capabilities };
}

const INVOKED_AS_SCRIPT =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.dirname, "build-registry.mjs");

if (INVOKED_AS_SCRIPT) {
  const { nodesIndex, capabilities } = buildRegistry({ root: DEFAULT_ROOT, write: true });
  console.log(`Registry built: ${nodesIndex.length} node(s), ${Object.keys(capabilities).length} capability(ies).`);
}
