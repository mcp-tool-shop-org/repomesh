// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// doctor — Diagnose a local repo's RepoMesh integration.
// Validates node.json, profile, overrides (honoring overridesPath + profile thresholds),
// and broadcast workflow against schemas.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  isSafeRepoId,
  isSafeProfileId,
  resolveOverridesPath,
  checkOverridesAgainstProfile,
} from "./remote-defaults.mjs";
import { isPathInside } from "./verify/safe-json.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, "..");

function loadSchema(name) {
  const p = path.join(PKG_ROOT, "schemas", name);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function loadBundledProfile(profileId) {
  if (!isSafeProfileId(profileId)) return null;
  const profilesRoot = path.join(PKG_ROOT, "profiles");
  const p = path.resolve(profilesRoot, `${profileId}.json`);
  if (!isPathInside(profilesRoot, p) || !fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

export function runDoctorChecks({ dir, repo } = {}) {
  const target = dir || ".";

  // Fresh repo detection: if node.json doesn't exist, guide the user
  if (!fs.existsSync(path.join(target, "node.json"))) {
    return { ok: true, fresh: true, message: "No repomesh configuration found.", checks: [] };
  }

  const checks = [];
  let parsedProfile = null;
  let bundledProfileDef = null;

  function check(name, fn) {
    try {
      const result = fn();
      checks.push({ name, ...result });
    } catch (e) {
      checks.push({ name, ok: false, message: e.message });
    }
  }

  // 1. node.json
  check("node.json", () => {
    if (repo && !isSafeRepoId(repo)) {
      return { ok: false, message: `Invalid --repo "${repo}": must be org/repo without traversal segments` };
    }
    const p = path.join(target, "node.json");
    if (!fs.existsSync(p)) return { ok: false, message: "File not found" };
    const node = JSON.parse(fs.readFileSync(p, "utf8"));

    const schema = loadSchema("node.schema.json");
    if (schema) {
      const ajv = new Ajv2020({ allErrors: true });
      addFormats(ajv);
      const validate = ajv.compile(schema);
      if (!validate(node)) {
        return { ok: false, message: `Schema errors:\n${validate.errors.map(e => '  - ' + e.instancePath + ': ' + e.message).join('\n')}` };
      }
    }

    if (repo && node.id !== repo) {
      return { ok: false, message: `node.id="${node.id}" does not match --repo "${repo}"` };
    }

    const hasPublicKey = (node.maintainers || []).some(m => m.publicKey);
    return {
      ok: true,
      message: `id=${node.id}, kind=${node.kind}, maintainers=${(node.maintainers || []).length}`,
      warnings: !hasPublicKey ? ["No maintainer has a public key"] : [],
    };
  });

  // 2. repomesh.profile.json
  check("repomesh.profile.json", () => {
    const p = path.join(target, "repomesh.profile.json");
    if (!fs.existsSync(p)) return { ok: false, message: "File not found" };
    const profile = JSON.parse(fs.readFileSync(p, "utf8"));
    // Preserve parsed profile metadata before schema validation so check 3 still validates any
    // declared overridesPath fail-closed instead of silently falling back to the default file.
    if (profile && typeof profile === "object" && !Array.isArray(profile)) {
      parsedProfile = profile;
    }

    if (!isSafeProfileId(profile?.profileId)) {
      return { ok: false, message: `Invalid profileId "${profile?.profileId || ""}" (path traversal or unsupported characters)` };
    }

    const schema = loadSchema("repomesh.profile.schema.json");
    if (schema) {
      const ajv = new Ajv2020({ allErrors: true });
      addFormats(ajv);
      const validate = ajv.compile(schema);
      if (!validate(profile)) {
        return { ok: false, message: `Schema errors:\n${validate.errors.map(e => '  - ' + e.instancePath + ': ' + e.message).join('\n')}` };
      }
    }

    bundledProfileDef = loadBundledProfile(profile.profileId);

    return { ok: true, message: `profile=${profile.profileId}, version=${profile.profileVersion}` };
  });

  // 3. repomesh.overrides.json (honors custom overridesPath in repomesh.profile.json safely)
  check("repomesh.overrides.json", () => {
    const resolved = resolveOverridesPath(target, parsedProfile);
    if (!resolved.ok) {
      return { ok: false, message: resolved.reason };
    }
    const p = resolved.path;
    if (!fs.existsSync(p)) return { ok: true, message: "Not present (optional)" };
    const overrides = JSON.parse(fs.readFileSync(p, "utf8"));

    const schema = loadSchema("repomesh.overrides.schema.json");
    if (schema) {
      const ajv = new Ajv2020({ allErrors: true });
      addFormats(ajv);
      const validate = ajv.compile(schema);
      if (!validate(overrides)) {
        return { ok: false, message: `Schema errors:\n${validate.errors.map(e => '  - ' + e.instancePath + ': ' + e.message).join('\n')}` };
      }
    }

    const profileCheck = checkOverridesAgainstProfile(overrides, bundledProfileDef);
    if (!profileCheck.ok) {
      return { ok: false, message: profileCheck.errors.join("; "), warnings: profileCheck.warnings };
    }

    return {
      ok: true,
      message: `${Object.keys(overrides).length} override(s)`,
      ...(profileCheck.warnings.length ? { warnings: profileCheck.warnings } : {}),
    };
  });

  // 4. Broadcast workflow
  check("repomesh-broadcast.yml", () => {
    const p = path.join(target, ".github", "workflows", "repomesh-broadcast.yml");
    if (!fs.existsSync(p)) return { ok: false, message: "Workflow file not found" };
    const content = fs.readFileSync(p, "utf8");
    const hasKeyId = content.includes("REPOMESH_KEY_ID");
    const hasLedgerRepo = content.includes("REPOMESH_LEDGER_REPO");
    const warnings = [];
    if (!hasKeyId) warnings.push("Missing REPOMESH_KEY_ID env");
    if (!hasLedgerRepo) warnings.push("Missing REPOMESH_LEDGER_REPO env");
    return { ok: true, message: "Workflow present", warnings };
  });

  // 5. .gitignore has repomesh-keys/
  check(".gitignore (repomesh-keys/)", () => {
    const p = path.join(target, ".gitignore");
    if (!fs.existsSync(p)) return { ok: false, message: ".gitignore not found" };
    const content = fs.readFileSync(p, "utf8");
    if (!content.includes("repomesh-keys")) {
      return { ok: false, message: "repomesh-keys/ not in .gitignore — private keys may be committed!" };
    }
    return { ok: true, message: "repomesh-keys/ excluded" };
  });

  const allOk = checks.every(c => c.ok);
  return { ok: allOk, fresh: false, checks };
}

export async function doctor({ dir, repo, json } = {}) {
  const target = dir || ".";
  const report = runDoctorChecks({ dir: target, repo });

  if (report.fresh) {
    if (json) {
      console.log(JSON.stringify({ ok: true, fresh: true, message: report.message }));
    } else {
      console.log('\nNo repomesh configuration found. Run: npx repomesh init --repo <org/repo> to get started.\n');
    }
    return;
  }

  if (json) {
    console.log(JSON.stringify({ ok: report.ok, checks: report.checks }, null, 2));
  } else {
    console.log(`\nRepoMesh Doctor — ${path.resolve(target)}\n`);
    for (const c of report.checks) {
      const icon = c.ok ? "\u2705" : "\u274C";
      console.log(`  ${icon} ${c.name}: ${c.message}`);
      if (c.warnings?.length) {
        for (const w of c.warnings) console.log(`     \u26A0\uFE0F  ${w}`);
      }
    }
    console.log(`\n  ${report.ok ? "All checks passed." : "Some checks failed."}\n`);
  }

  if (!report.ok) process.exit(1);
}
