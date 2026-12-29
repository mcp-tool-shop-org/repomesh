---
title: What's new
description: What changed in RepoMesh 2.4 and 2.5.
sidebar:
  order: 5
---

This page covers the 2.4–2.6 releases through **2.6.0**. The full list is in the repository's [CHANGELOG.md](https://github.com/mcp-tool-shop-org/repomesh/blob/main/CHANGELOG.md).

## 2.6.0: programmatic batch API, bundled TypeScript types, verifier hardening & WCAG 2.2 AA

- **Programmatic batch API & bundled types (`@mcptoolshop/repomesh`):** Exported non-exiting `computeVerifyAllResult()` and `createVerifyContext()` (pooled XRPL client + hoisted immutability/key-window caches), bundled `dist/index.d.ts`, bounded historical XRPL anchor partitions, added `profileOverrides` with path-traversal guards, and added CLI flag aliases ([#201](https://github.com/mcp-tool-shop-org/repomesh/pull/201)).
- **Verifiers, anchor index & ledger hardening:** Added `profile-resolver.mjs`, verified `anchor-index.mjs`, SSRF + 10 MiB streaming cap in `fetch-sbom.mjs`, unscannable-SBOM `unscored` downgrade, hardened `verify-repro.mjs`, `path-safety.mjs`, eager manifest validation, and fail-closed `overridesPath` in `doctor.mjs` (`1,270` tests, `89.86%` lines / `80.12%` branches; [#202](https://github.com/mcp-tool-shop-org/repomesh/pull/202)).
- **WCAG 2.2 AA pages/site & supply-chain parity:** Fixed contrast, ARIA, keyboard scrollability, and mobile reflow across all 26+ `pages/` and Astro `site/` views with `0` site advisories, enforced `persist-credentials: false` across all 12 checkouts, and added release CI parity + GHCR SLSA build provenance ([#199](https://github.com/mcp-tool-shop-org/repomesh/pull/199), [#200](https://github.com/mcp-tool-shop-org/repomesh/pull/200)).

## 2.5.4: strict linting, fuzzing, coverage floors, and SPDX governance

- **Strict ESLint 9 (`eslint.config.mjs`)** wired into `ledger-ci.yml` with zero errors and zero warnings across every tracked `.mjs` module.
- **Property-based fuzzing (`fast-check`)**: 3 seeded fuzz suites covering ledger schema validation, Ed25519/Merkle proofs, and policy scoring.
- **Merged V8 coverage floors via `c8`**: ratcheted from unmerged `57%` lines to **`85%` lines and `75%` branches** across all 10 test suites (`1,152` passing tests).
- **Per-verifier attribution & D6 digest binding**: `attestor-ci.yml` and `anchor-xrpl.yml` regenerate `all.json`, `trust.json`, and `verifiers.json` together, attribute attestations with per-verifier `REPOMESH_KEY_ID`, and bind SBOM/provenance artifacts by SHA-256 digest in broadcast templates.
- **Verifier hardening & XRPL baseline sync**: `STGB-VER-004` fail-closed SBOM fetch handling in `verify-license.mjs` and `rippled 3.5.0` (`BatchV1_1`) watch baseline.
- **SPDX & governance**: CI-enforced per-file Copyright + `SPDX-License-Identifier: MIT` headers (`scripts/check-spdx.mjs`) plus `MAINTAINERS.md`, `GOVERNANCE.md`, `CONTRIBUTING.md`, and `ROADMAP.md`.

## 2.5.2–2.5.3: OpenSSF Scorecard & supply-chain hardening

- Pinned all GitHub Actions to 40-character commit SHAs, enforced top-level `permissions: {}` across every workflow, digest-pinned the `Dockerfile` base image, switched `release.yml` to Node 24 OIDC Trusted Publishing, and added Sigstore SLSA build provenance (`actions/attest-build-provenance`).

## 2.5.1: verification hardening

- When a verifier signs more than one verdict for the same check, the registry and both verify commands pick the latest by position on the ledger, not by the signer's own timestamp.
- A missing, unreadable or malformed `verifier.policy.json` now fails closed and reports a structured `policyError`.
- Check types the policy does not know are treated as closed in remote, `--local` and `tools` modes.
- Anchor events are re-hashed and checked before their signature is trusted.

## 2.5.0: anchor posting fails closed

Anchoring is testnet only, and `anchor/xrpl/scripts/post-anchor.mjs` now enforces that before it reads `XRPL_SEED` or opens an `xrpl.Client` connection.

- Posting is refused, with a non-zero exit and no socket opened, unless `config.network` is `"testnet"` **and** the WebSocket URL is on `KNOWN_TESTNET_WS_URLS`. The URL is `XRPL_WS_URL` if set, otherwise `config.rippledUrl`.
- The known testnet endpoints are `wss://s.altnet.rippletest.net:51233`, `wss://clio.altnet.rippletest.net:51233` and `wss://testnet.xrpl-labs.com`.
- Pointing `XRPL_WS_URL` at mainnet or an unknown URL is refused at once. The message names both the network and the URL it resolved.
- An environment variable alone can never switch posting to mainnet. That would take a reviewed commit to `anchor/xrpl/config.json` setting `"network": "mainnet"`, `"allowMainnetPosting": true` and a `mainnetAllowedEndpoints` list holding the endpoint. The funded address would also have to be added to the CLI's shipped allowlist ceiling. Neither has been done.

The guard's functions (`KNOWN_TESTNET_WS_URLS`, `normalizeWsUrl`, `assertPostingEndpoint`, `connectValidatedClient`) are exported and tested offline in `anchor/xrpl/tests/testnet-guard.test.mjs`.

## 2.5.0: a required test gate

`ledger-ci.yml` runs strict ESLint 9 (`npm run lint`), per-file SPDX verification (`node scripts/check-spdx.mjs`), and all 10 `node --test` suites (including 3 `fast-check` fuzz suites) on every pull request and on pushes to `main` that touch code. It measures merged V8 coverage via `c8` against floors of **85% lines and 75% branches**, then runs `npm audit --audit-level=high --omit=dev` for the root, `anchor/xrpl` and `ledger`. Its `validate-ledger` and `test` jobs are required checks on `main`, and `registry-ci.yml` follows `ledger-ci` via `workflow_run` only after a green push on `main`.

## 2.4.0: run attestations from Cognate

Cognate, the AI governance product, records experiment runs here. `AttestationPublished` events can now carry three attestation types:

| Type | URI | Digest |
|---|---|---|
| `run.preregistered` | `urn:cognate:run:prereg:<runId>` | `sha256` of the pre-registration |
| `run.outcome` | `urn:cognate:run:outcome:<runId>`, optionally ending `:prereg:<sha256>` | `sha256` of the outcome |
| `cognate.root.anchored` | `urn:cognate:root:anchored:<partitionId>` | `sha256` of the root |

The ledger validator checks across events: every `run.outcome` must reference a `runId` that already has a `run.preregistered` on the ledger, and a linked pre-registration hash must match it.

Only a `governance` node on both `trustedAttestors` and `trustedRunAttestors` may sign these, and that kind may sign nothing else: not `ReleasePublished`, and not release attestations. Today the list holds one node, `mcp-tool-shop-org/cognate`.

## 2.4.0: the signing contract is checked

An Ed25519 signature must be over the 32 raw bytes of `canonicalHash` (`Buffer.from(canonicalHash, "hex")`). The validator now recognises the two common mistakes, a signature over the canonical JSON text or over the 64-character hex string, says which one it found and refuses the event.
