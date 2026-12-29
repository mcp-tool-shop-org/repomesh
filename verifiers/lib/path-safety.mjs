// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh — strict repoId / profileId validation and directory-containment path helpers.
//
// Prevents path traversal via dot-only segments (".", ".."), unallowlisted profile IDs,
// or relative/absolute overridesPath escapes across verifiers, registry, ledger, attestor,
// and tools. All regexes are strictly linear-time (no nested quantifiers or backtracking).

import path from "node:path";

export const ALLOWED_PROFILE_IDS = Object.freeze(["baseline", "open-source", "regulated"]);
export const ALLOWED_PROFILE_ID_SET = new Set(ALLOWED_PROFILE_IDS);

// Linear-time strict org/repo pattern: each segment uses [A-Za-z0-9_.-] and MUST contain
// at least one non-dot character [A-Za-z0-9_-], so ".", "..", "..." etc. are all rejected.
export const STRICT_REPO_ID_RE =
  /^\.*[A-Za-z0-9_-][A-Za-z0-9_.-]*\/\.*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

const SAFE_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const SAFE_PROFILE_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

export class PathTraversalError extends Error {
  constructor(message) {
    super(message);
    this.name = "PathTraversalError";
    this.code = "REPOMESH_PATH_TRAVERSAL";
  }
}

export function isSafeSegment(segment) {
  if (typeof segment !== "string" || segment.length === 0) return false;
  if (!SAFE_SEGMENT_RE.test(segment)) return false;
  // Reject dot-only segments (".", "..", "...") that can traverse or collapse paths.
  for (let i = 0; i < segment.length; i++) {
    if (segment[i] !== ".") return true;
  }
  return false;
}

export function parseRepoId(repoId) {
  if (typeof repoId !== "string") return null;
  const parts = repoId.split("/");
  if (parts.length !== 2) return null;
  const [org, repo] = parts;
  if (!isSafeSegment(org) || !isSafeSegment(repo)) return null;
  return { org, repo };
}

export function isValidRepoId(repoId) {
  return parseRepoId(repoId) !== null;
}

export function isValidProfileId(profileId, { allowlist = ALLOWED_PROFILE_ID_SET } = {}) {
  if (typeof profileId !== "string" || profileId.length === 0) return false;
  if (!SAFE_PROFILE_SLUG_RE.test(profileId)) return false;
  if (allowlist) {
    if (allowlist instanceof Set) return allowlist.has(profileId);
    if (Array.isArray(allowlist)) return allowlist.includes(profileId);
  }
  return true;
}

function assertRelativeSegment(seg) {
  if (typeof seg !== "string" || seg.length === 0) {
    throw new PathTraversalError("Path segment must be a non-empty string");
  }
  if (seg.includes("\0")) {
    throw new PathTraversalError("Path segment must not contain NUL bytes");
  }
  // Reject POSIX absolute, Windows drive-letter, UNC, or backslash-escaped paths.
  if (path.isAbsolute(seg) || seg.startsWith("/") || seg.startsWith("\\") || /^[A-Za-z]:/.test(seg)) {
    throw new PathTraversalError(`Absolute path is not allowed: "${seg}"`);
  }
  if (seg.includes("\\")) {
    throw new PathTraversalError(`Backslash separator is not allowed in relative path: "${seg}"`);
  }
}

export function resolveContainedPath(baseDir, ...segments) {
  const base = path.resolve(baseDir);
  for (const seg of segments) {
    assertRelativeSegment(seg);
  }
  const target = path.resolve(base, ...segments);
  const prefix = base.endsWith(path.sep) ? base : base + path.sep;
  if (!target.startsWith(prefix)) {
    throw new PathTraversalError(`Resolved path "${target}" escapes base directory "${base}"`);
  }
  return target;
}

export function resolveNodeDir(nodesDir, repoId) {
  const parsed = parseRepoId(repoId);
  if (!parsed) {
    throw new PathTraversalError(`Invalid repoId "${String(repoId)}" (expected org/repo without dot-only segments)`);
  }
  return resolveContainedPath(nodesDir, parsed.org, parsed.repo);
}

export function resolveNodeFile(nodesDir, repoId, relFile) {
  const nodeDir = resolveNodeDir(nodesDir, repoId);
  return resolveContainedPath(nodeDir, relFile);
}

export function resolveProfileFile(profilesDir, profileId, opts = {}) {
  if (!isValidProfileId(profileId, opts)) {
    throw new PathTraversalError(
      `Invalid or unallowlisted profileId "${String(profileId)}" (allowed: ${ALLOWED_PROFILE_IDS.join(", ")})`
    );
  }
  return resolveContainedPath(profilesDir, `${profileId}.json`);
}
