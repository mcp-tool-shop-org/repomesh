# Maintainers

This document lists the maintainers of **RepoMesh** (`mcp-tool-shop-org/repomesh`) and the roles with privileged access to repository and release infrastructure (OSPS-GV-01.01, OSPS-GV-01.02).

## Active Maintainers

| Maintainer | GitHub Handle | Role | Scope |
| --- | --- | --- | --- |
| Mike Frilot | `@mcp-tool-shop` | Lead Maintainer & Release Manager | Ledger governance, `verifier.policy.json`, npm/GHCR publishing, XRPL anchor keys |

## Sensitive Resource Access (OSPS-GV-01.01)

| Resource | Authorized Role(s) | Authentication & Safeguards |
| --- | --- | --- |
| GitHub repository `mcp-tool-shop-org/repomesh` (Admin / Settings / Branch Protection) | Organization Owners / Lead Maintainer | Mandatory GitHub 2FA (`require_2FA`), protected `main` with required status checks (`validate-ledger`, `test`) |
| npm package `@mcptoolshop/repomesh` | GitHub Actions OIDC Trusted Publishing (`release.yml`) | Short-lived OIDC tokens; no long-lived npm tokens stored in repo |
| Container image `ghcr.io/mcp-tool-shop-org/repomesh` | GitHub Actions `GITHUB_TOKEN` (`release.yml`) | Scoped job-level `packages: write`, top-level `permissions: {}` |
| Signing secrets (`REPOMESH_SIGNING_KEY`, `XRPL_SEED`, `REPOMESH_LEDGER_TOKEN`) | Organization Owners via GitHub Actions Secrets | Least-privilege workflow scoping; private keys never committed (`*.pem` gitignored, `0600` locally) |
| External Verifier & Witness Nodes | Independent Partner Operators | Operator-owned dual Ed25519 keys (TUF §6.1); private keys remain exclusively in the partner's own repository secrets |

## Two-Factor Authentication Requirement (`require_2FA`)

All maintainers, collaborators with write access, and organization members in `mcp-tool-shop-org` **must** have Two-Factor Authentication (2FA) enabled on their GitHub accounts (hardware security key or TOTP). Organization-level 2FA enforcement is active.

## Becoming a Maintainer & External Witness Onboarding

Contributors who demonstrate sustained, high-craft contributions—or unaffiliated partner organizations operating an independent verifier/witness node per [docs/verifier-plugin-contract.md](docs/verifier-plugin-contract.md)—may be nominated as co-maintainers to strengthen multi-party decentralization (`bus_factor >= 2` and non-author peer review). See [GOVERNANCE.md](GOVERNANCE.md) for the decision process and emeritus policy.
