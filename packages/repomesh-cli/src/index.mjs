// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// @mcptoolshop/repomesh — STABLE PROGRAMMATIC API (the library surface).
//
// This is the package's public, semver-stable entry point. The published `exports` map in
// package.json points at the built copy of this file (dist/index.mjs — the build copies src/ to
// dist/ verbatim, see scripts/build.mjs). Programmatic library consumers should import the
// non-exiting computation functions:
//
//     import {
//       computeVerifyResult,
//       computeVerifyAllResult,
//       createVerifyContext,
//       exitCodeForStatus,
//     } from "@mcptoolshop/repomesh";
//
// while `verifyRelease` and `verifyAll` remain the CLI command wrappers that format output and
// terminate the process via `process.exit(...)`.
//
// STABILITY CONTRACT
//   Everything RE-EXPORTED here is part of the public API and follows semver: breaking changes to
//   any of these signatures require a MAJOR bump. The underlying src/verify/* modules are internal
//   implementation detail — import from "@mcptoolshop/repomesh", NOT from deep paths. Symbols not
//   surfaced here (internal helpers, the CLI emit/arg plumbing) are explicitly NOT part of the API.
//
// This module only RE-EXPORTS; it owns no logic of its own. The single source of truth for each
// function stays in its home module so the CLI and the library never diverge.

// --- Core verification engine ---------------------------------------------------------------
//   computeVerifyResult(args)    -> non-exiting programmatic verifier; returns { result, status, exitCode, failOn }.
//   verifyRelease(args)          -> CLI handler: formats output and calls process.exit(exitCode).
export { verifyRelease, computeVerifyResult } from "./verify/verify-release.mjs";

//   computeVerifyAllResult(args) -> non-exiting programmatic batch verifier (one ledger load, shared context).
//   verifyAll(args)              -> CLI handler: formats batch output and calls process.exit(exitCode).
export { verifyAll, computeVerifyAllResult } from "./verify/verify-all.mjs";

//   createVerifyContext(opts?)   -> shared per-run cache + pooled XRPL WebSocket client (call await ctx.close() in finally).
export { createVerifyContext } from "./verify/verify-context.mjs";

// --- Output / exit-code contract ------------------------------------------------------------
//   buildSarif(results)          -> SARIF 2.1.0 envelope (single result or array). [] -> empty run.
//   exitCodeForStatus(status, failOn?) -> the FC1 exit-code map (PASS 0 / FAIL 1 / ERROR 2 / UNVERIFIED 3).
export { buildSarif, exitCodeForStatus } from "./verify/format.mjs";

// --- Key-lifecycle trust predicate (the shared stable secret, contract §5) ------------------
//   isKeyValidForSignature(maintainer, trustedTime) -> { valid, reason }  (PURE).
//   keyWindow(maintainer)        -> the normalized key window  (PURE).
export { isKeyValidForSignature, keyWindow } from "./verify/key-window.mjs";

// --- On-chain anchor verification -----------------------------------------------------------
//   verifyAnchorTx({ tx, network, ... }) -> verify an XRPL anchor transaction; returns a result
//   object (never exits) so a library consumer can compose it.
export { verifyAnchorTx } from "./verify/verify-anchor.mjs";
