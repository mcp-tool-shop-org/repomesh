# Scorecard

> Score a repo before remediation. Fill this out first, then use SHIP_GATE.md to fix.

**Repo:** mcp-tool-shop-org/repomesh
**Date:** 2026-02-28
**Type tags:** `[all]` `[cli]` `[complex]`

## Pre-Remediation Assessment

| Category | Score | Notes |
|----------|-------|-------|
| A. Security | 6/10 | SECURITY.md was template; no threat model in README; no telemetry statement |
| B. Error Handling | 5/10 | CLI printed raw stacks on unhandled errors; exit codes only 0/1 |
| C. Operator Docs | 7/10 | README comprehensive; CHANGELOG empty template; handbook exists |
| D. Shipping Hygiene | 3/10 | No verify script; no version tags; deps vendored but no audit |
| E. Identity (soft) | 10/10 | Logo, translations, landing page, metadata all complete |
| **Overall** | **31/50** | |

## Key Gaps

1. SECURITY.md was boilerplate — no RepoMesh-specific scope or threat model
2. No verify script — no single-command validation pipeline
3. CLI error handling exposed raw stacks without --debug
4. CHANGELOG.md was empty template
5. No git tags or version tracking

## Remediation Priority

| Priority | Item | Estimated effort |
|----------|------|-----------------|
| 1 | Fill SECURITY.md + README threat model | 10 min |
| 2 | Create verify script + fix CLI errors | 10 min |
| 3 | Fill CHANGELOG + version bump to v1.0.0 | 5 min |

## Post-Remediation

| Category | Before | After |
|----------|--------|-------|
| A. Security | 6/10 | 10/10 |
| B. Error Handling | 5/10 | 9/10 |
| C. Operator Docs | 7/10 | 10/10 |
| D. Shipping Hygiene | 3/10 | 9/10 |
| E. Identity (soft) | 10/10 | 10/10 |
| **Overall** | **31/50** | **48/50** |

> **Security resolved (v2.0.0, 2026-06-14).** The cross-repo signer-forgery (TOOLS-001), missing
> attestation gate (CLI-001), unverified XRPL anchor (REG-001/TOOLS-002), and private-key logging
> (TOOLS-003) findings — plus six composed-system trust seams — are all closed in the v2.0.0 dogfood
> swarm: repo-bound signer resolution, profile-driven fail-closed attestation gate, real on-chain
> anchor verification (account allowlist + validated + tesSUCCESS), digest-bound assurance, and
> signature-verified scoring. Verified by a composed re-audit that converged at 0 CRITICAL + 0 HIGH
> (a fully internally-consistent forged anchor was rejected). `npx @mcptoolshop/shipcheck audit`
> passes all hard gates (100%, 19 checked / 0 unchecked). 414 tests, 0 fail.
>
> **CI & supply-chain posture (v2.5.4, 2026-12-29).** `ledger-ci.yml` enforces `validate-ledger`
> and `test` (ESLint 9, SPDX headers, 10 test suites under `c8` floors `>= 85%` lines / `>= 75%`
> branches, `atlas` check, and `npm audit --audit-level=high --omit=dev` across root, `anchor/xrpl`,
> and `ledger`). `pages-ci.yml` audits `site/` before building; `release.yml` enforces full lint,
> SPDX, and audit parity (root, `anchor/xrpl`, `ledger`, `site`) prior to npm OIDC publish and
> attaches Sigstore SLSA build provenance (`actions/attest-build-provenance`) to the pushed GHCR
> container image. `.github/dependabot.yml` intentionally sets `open-pull-requests-limit: 0` per
> org Scorecard policy (GitHub Dependabot security alerts remain active while automated routine
> version-update PRs are disabled).
