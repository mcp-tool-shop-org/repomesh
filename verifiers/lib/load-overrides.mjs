// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh Verifier — overrides loader with schema validation (SEC-003, SEC-009, R12, R26).
//
// Per-repo overrides (`ledger/nodes/<org>/<repo>/repomesh.overrides.json`, or the custom
// `overridesPath` declared in `repomesh.profile.json`) are attacker-influenceable (a repo
// maintainer controls their own node tree). Before any verifier honors an override:
//   1. `repo` MUST pass strict repoId validation (rejecting `.` / `..` dot-only segments).
//   2. `overridesPath` MUST resolve strictly inside the repo's node snapshot directory.
//   3. The file MUST validate against schemas/repomesh.overrides.schema.json.
// On any validation or path-traversal failure we REJECT the override (throw) rather than
// silently returning null — a malformed or escaping override must never be treated as
// "no override" nor honored blindly.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  isValidRepoId,
  resolveContainedPath,
  resolveNodeDir,
} from "./path-safety.mjs";
import {
  enforceProfileOverrideStrictness,
  resolveOverridesFilePath,
} from "./profile-resolver.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const SCHEMA_PATH = path.join(ROOT, "schemas", "repomesh.overrides.schema.json");

// Defense-in-depth caps (SEC-003): bound list sizes so a hostile override file cannot
// blow up memory or hide an unbounded suppression list.
export const MAX_IGNORE_VULNS = 200;
export const MAX_ALLOWLIST_ENTRIES = 500;

let _validate = null;
function getValidator() {
  if (_validate) return _validate;
  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf8"));
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  _validate = ajv.compile(schema);
  return _validate;
}

export class OverridesValidationError extends Error {
  constructor(message, repo, errors) {
    super(message);
    this.name = "OverridesValidationError";
    this.code = "REPOMESH_OVERRIDES_INVALID";
    this.repo = repo;
    this.errors = errors || null;
  }
}

function resolveOverridesPathSafe(repo, { baseDir, repoProfile, overridesPath } = {}) {
  const nodesDir = baseDir || path.join(process.cwd(), "ledger", "nodes");
  let profile = repoProfile || null;

  // If no explicit overridesPath/repoProfile was provided, check repomesh.profile.json in the
  // node snapshot directory so custom overridesPath declarations are honored automatically.
  if (overridesPath === undefined && !profile) {
    try {
      const nodeDir = resolveNodeDir(nodesDir, repo);
      const profileFile = resolveContainedPath(nodeDir, "repomesh.profile.json");
      if (fs.existsSync(profileFile)) {
        const parsed = JSON.parse(fs.readFileSync(profileFile, "utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          profile = parsed;
        }
      }
    } catch (e) {
      throw new OverridesValidationError(
        `Failed to read profile metadata for ${repo}: ${e.message}`,
        repo
      );
    }
  }

  try {
    return resolveOverridesFilePath(repo, profile, { nodesDir, overridesPath });
  } catch (e) {
    throw new OverridesValidationError(
      `Invalid overrides path for ${repo}: ${e.message}`,
      repo
    );
  }
}

// Load + schema-validate the FULL overrides object for a repo.
// Returns null when the file does not exist (genuinely no override).
// Throws OverridesValidationError on malformed JSON, schema-invalid contents,
// malformed repo id (including `.` / `..`), or path-traversal overridesPath.
// When `profileDef` is supplied, also enforces monotonic profile threshold strictness.
export function loadValidatedOverrides(
  repo,
  { baseDir, repoProfile, overridesPath, profileDef } = {}
) {
  if (!isValidRepoId(repo)) {
    throw new OverridesValidationError(`Invalid repo id "${repo}" (expected org/repo)`, repo);
  }
  const p = resolveOverridesPathSafe(repo, { baseDir, repoProfile, overridesPath });
  if (!fs.existsSync(p)) return null;

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (e) {
    throw new OverridesValidationError(
      `Overrides for ${repo} are not valid JSON (${p}): ${e.message}`,
      repo
    );
  }

  const validate = getValidator();
  if (!validate(raw)) {
    const msg = (validate.errors || [])
      .map(err => `${err.instancePath || "/"} ${err.message}`)
      .join("; ");
    throw new OverridesValidationError(
      `Overrides for ${repo} failed schema validation (${p}): ${msg}`,
      repo,
      validate.errors
    );
  }

  // Enforce caps the schema does not express (SEC-003 size bound).
  if (raw.security?.ignoreVulns && raw.security.ignoreVulns.length > MAX_IGNORE_VULNS) {
    throw new OverridesValidationError(
      `Overrides for ${repo}: security.ignoreVulns exceeds cap of ${MAX_IGNORE_VULNS}`,
      repo
    );
  }
  const allowAdd = raw.license?.allowlistAdd?.length || 0;
  const allowRemove = raw.license?.allowlistRemove?.length || 0;
  if (allowAdd > MAX_ALLOWLIST_ENTRIES || allowRemove > MAX_ALLOWLIST_ENTRIES) {
    throw new OverridesValidationError(
      `Overrides for ${repo}: license allowlist override exceeds cap of ${MAX_ALLOWLIST_ENTRIES}`,
      repo
    );
  }

  return profileDef ? enforceProfileOverrideStrictness(raw, profileDef) : raw;
}

const _nodeValidators = new Map();
function getNodeManifestValidator(schemaPath) {
  const resolved = path.resolve(schemaPath || path.join(ROOT, "schemas", "node.schema.json"));
  let entry = _nodeValidators.get(resolved);
  if (!entry) {
    const schema = JSON.parse(fs.readFileSync(resolved, "utf8"));
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    entry = { ajv, validate: ajv.compile(schema) };
    _nodeValidators.set(resolved, entry);
  }
  return entry;
}

// Eager schema + governance + PEM validation for ledger/nodes/<org>/<repo>/node.json (R02/R19).
export function validateNodeManifest(manifest, expectedId, schemaPath) {
  const { ajv, validate } = getNodeManifestValidator(schemaPath);
  if (!validate(manifest)) {
    throw new Error(
      `Node manifest ${expectedId} failed schema validation: ${ajv.errorsText(validate.errors)}`
    );
  }
  if (manifest.id !== expectedId) {
    throw new Error(
      `Node manifest id "${manifest.id}" does not match directory path "${expectedId}"`
    );
  }
  if (manifest.kind === "governance" && manifest.invariants?.signedReleases === true) {
    throw new Error(
      `Governance node "${manifest.id}" must set invariants.signedReleases=false ` +
      `(governance nodes may only sign run attestation types, not releases)`
    );
  }
  for (const m of manifest.maintainers || []) {
    if (!m?.publicKey || !String(m.publicKey).includes("BEGIN PUBLIC KEY")) {
      throw new Error(
        `Node manifest "${manifest.id}" maintainer "${m?.keyId || "(unknown)"}" must carry a PEM publicKey`
      );
    }
  }
}
