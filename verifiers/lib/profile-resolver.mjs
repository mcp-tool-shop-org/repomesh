// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh — shared profile, overridesPath, threshold-strictness, and policy profileOverrides resolver.
//
// Single source of truth used by build-trust.mjs, verify-security.mjs, verify-license.mjs, and
// load-overrides.mjs so profile thresholds, safe overridesPath resolution, monotonic override
// strictness enforcement, and verifier.policy.json profileOverrides stay aligned across every layer.

import fs from "node:fs";
import path from "node:path";
import {
  ALLOWED_PROFILE_ID_SET,
  isValidProfileId,
  parseRepoId,
  resolveContainedPath,
  resolveNodeDir,
  resolveProfileFile,
} from "./path-safety.mjs";

export const THRESHOLD_STRICTNESS = Object.freeze({ fail: 0, warn: 1, pass: 2 });
export const SELF_APPLICABLE_TREAT_UNKNOWN = new Set(["warn", "fail"]);
export const SECURITY_SEVERITY_ORDER = Object.freeze(["critical", "high", "moderate", "low"]);

export function defaultNodesDir(root = process.cwd()) {
  return path.join(root, "ledger", "nodes");
}

export function defaultProfilesDir(root = process.cwd()) {
  return path.join(root, "profiles");
}

// Read a repo's repomesh.profile.json safely (returns null when absent or invalid repoId unless throwOnInvalidRepo).
export function loadRepoProfile(repoId, { nodesDir = defaultNodesDir(), throwOnInvalid = false } = {}) {
  if (!parseRepoId(repoId)) {
    if (throwOnInvalid) {
      resolveNodeDir(nodesDir, repoId);
    }
    return null;
  }
  const nodeDir = resolveNodeDir(nodesDir, repoId);
  const profilePath = resolveContainedPath(nodeDir, "repomesh.profile.json");
  if (!fs.existsSync(profilePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(profilePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (e) {
    if (throwOnInvalid) throw e;
    return null;
  }
}

// Load a canonical profile definition from profilesDir (rejects traversal and unallowlisted IDs).
export function loadProfileDefinition(
  profileId,
  { profilesDir = defaultProfilesDir(), allowlist = ALLOWED_PROFILE_ID_SET, throwOnInvalid = false } = {}
) {
  if (!isValidProfileId(profileId, { allowlist })) {
    if (throwOnInvalid) {
      resolveProfileFile(profilesDir, profileId, { allowlist });
    }
    return null;
  }
  const p = resolveProfileFile(profilesDir, profileId, { allowlist });
  if (!fs.existsSync(p)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (e) {
    if (throwOnInvalid) throw e;
    return null;
  }
}

// Resolve a repo's overrides file path safely inside its node snapshot directory.
// Honors repomesh.profile.json's `overridesPath` (default: "repomesh.overrides.json") and rejects
// any absolute path, backslash, or `..` traversal escaping the node snapshot directory.
export function resolveOverridesFilePath(repoId, repoProfile, { nodesDir = defaultNodesDir(), overridesPath } = {}) {
  const nodeDir = resolveNodeDir(nodesDir, repoId);
  const rel = overridesPath !== undefined
    ? overridesPath
    : (repoProfile && typeof repoProfile.overridesPath === "string" && repoProfile.overridesPath.trim().length > 0
      ? repoProfile.overridesPath.trim()
      : "repomesh.overrides.json");
  return resolveContainedPath(nodeDir, rel);
}

// Monotonic strictness enforcement against real override schema keys:
//   - overrides.license.treatUnknownAs     vs profileDef.thresholds.licenseTreatUnknownAs
//   - overrides.security.failOnSeverities  vs profileDef.thresholds.securityFailOn
// A repo override may only tighten (or preserve) profile thresholds, never weaken them.
export function enforceProfileOverrideStrictness(repoOverrides, profileDef) {
  if (!repoOverrides || typeof repoOverrides !== "object") return repoOverrides;
  const sanitized = JSON.parse(JSON.stringify(repoOverrides));
  const profileThresholds = profileDef?.thresholds || {};
  const profileLabel = profileDef?.id || "profile";

  // 1. Real schema key: license.treatUnknownAs (plus self-applied "pass" ban, SEC-009).
  if (sanitized.license && typeof sanitized.license.treatUnknownAs === "string") {
    const overrideVal = sanitized.license.treatUnknownAs;
    if (!SELF_APPLICABLE_TREAT_UNKNOWN.has(overrideVal)) {
      console.warn(
        `Warning: repo override license.treatUnknownAs="${overrideVal}" is not self-applicable ` +
        `(only warn/fail permitted from repo overrides). Ignoring override.`
      );
      delete sanitized.license.treatUnknownAs;
    } else if (profileThresholds.licenseTreatUnknownAs) {
      const profileLevel = THRESHOLD_STRICTNESS[profileThresholds.licenseTreatUnknownAs];
      const overrideLevel = THRESHOLD_STRICTNESS[overrideVal];
      if (profileLevel !== undefined && overrideLevel !== undefined && overrideLevel > profileLevel) {
        console.warn(
          `Warning: repo override license.treatUnknownAs="${overrideVal}" ` +
          `is weaker than profile "${profileLabel}" requirement "${profileThresholds.licenseTreatUnknownAs}". Ignoring override.`
        );
        delete sanitized.license.treatUnknownAs;
      }
    }
  }

  // 2. Real schema key: security.failOnSeverities — must be a superset of profile.thresholds.securityFailOn.
  if (
    Array.isArray(sanitized.security?.failOnSeverities) &&
    Array.isArray(profileThresholds.securityFailOn)
  ) {
    const overrideSet = new Set(sanitized.security.failOnSeverities);
    const removed = profileThresholds.securityFailOn.filter((s) => !overrideSet.has(s));
    if (removed.length > 0) {
      console.warn(
        `Warning: repo override security.failOnSeverities omits profile-required severities [${removed.join(", ")}] ` +
        `from profile "${profileLabel}". Restoring profile requirements.`
      );
      sanitized.security.failOnSeverities = [
        ...new Set([...sanitized.security.failOnSeverities, ...profileThresholds.securityFailOn]),
      ];
    }
  }

  return sanitized;
}

// Resolve per-check policy with verifier.policy.json `profileOverrides[profileId][kind]` merged in.
export function resolveCheckPolicyForProfile(verifierPolicy, kind, profileId) {
  const base = verifierPolicy?.checks?.[kind] || null;
  const override =
    profileId &&
    verifierPolicy?.profileOverrides &&
    typeof verifierPolicy.profileOverrides === "object" &&
    verifierPolicy.profileOverrides[profileId] &&
    typeof verifierPolicy.profileOverrides[profileId] === "object"
      ? verifierPolicy.profileOverrides[profileId][kind] || null
      : null;

  if (!base && !override) return null;
  if (!override) return base;
  return { ...(base || {}), ...override };
}

// Compute effective `treatUnknownAs` for verify-license:
//   profile threshold (governance) sets the floor; repo override may only tighten ({warn, fail}).
export function resolveEffectiveLicenseTreatUnknown(baseTreatUnknownAs, profileDef, licenseOverrides) {
  const profileLevel = profileDef?.thresholds?.licenseTreatUnknownAs;
  // Governance profile overrides base config default when declared.
  let effective = profileLevel || baseTreatUnknownAs || "warn";

  const requested = licenseOverrides?.treatUnknownAs;
  if (requested) {
    if (!SELF_APPLICABLE_TREAT_UNKNOWN.has(requested)) {
      console.warn(
        `[license] Ignoring self-applied treatUnknownAs='${requested}' ` +
        `(only ${[...SELF_APPLICABLE_TREAT_UNKNOWN].join("/")} permitted from repo overrides; ` +
        `'pass' requires governance/profile).`
      );
    } else {
      const effRank = THRESHOLD_STRICTNESS[effective];
      const reqRank = THRESHOLD_STRICTNESS[requested];
      if (effRank !== undefined && reqRank !== undefined && reqRank > effRank) {
        console.warn(
          `[license] Ignoring self-applied treatUnknownAs='${requested}' ` +
          `(weaker than required '${effective}'${profileDef?.id ? ` for profile "${profileDef.id}"` : ""}).`
        );
      } else {
        effective = requested;
      }
    }
  }
  return effective;
}

// Compute effective failing severities for verify-security:
//   When the repo's governance profile declares `thresholds.securityFailOn`, that profile sets
//   the base floor (mirroring resolveEffectiveLicenseTreatUnknown) instead of unioning the
//   verifier config's default `severityThreshold` onto baseline/open-source profiles.
//   Always retains ["critical", "high", "unknown"] (D15 / SEC-001) and unions any repo overrides.
export function resolveEffectiveSecurityFailSeverities(severityThreshold, securityOverrides, profileDef) {
  const thresholdFloor = (threshold) => {
    const idx = SECURITY_SEVERITY_ORDER.indexOf(threshold);
    return idx < 0 ? ["critical", "high"] : SECURITY_SEVERITY_ORDER.slice(0, idx + 1);
  };
  const hasProfileFloor =
    Array.isArray(profileDef?.thresholds?.securityFailOn) &&
    profileDef.thresholds.securityFailOn.length > 0;
  const base = hasProfileFloor
    ? [...profileDef.thresholds.securityFailOn, "critical", "high"]
    : thresholdFloor(severityThreshold || "moderate");
  const overrideThresholdReq =
    hasProfileFloor && typeof securityOverrides?.severityThreshold === "string"
      ? thresholdFloor(securityOverrides.severityThreshold)
      : [];
  const overrideReq = Array.isArray(securityOverrides?.failOnSeverities)
    ? securityOverrides.failOnSeverities
    : [];
  return new Set([...base, ...overrideThresholdReq, ...overrideReq, "unknown"]);
}
