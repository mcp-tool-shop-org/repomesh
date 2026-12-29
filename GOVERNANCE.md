# Governance

This document describes how **RepoMesh** (`mcp-tool-shop-org/repomesh`) is governed, reviewed, licensed, and verified (OSPS-GV-01.02, OSPS-LE-01.01).

## Core Architectural Governance Principles

1. **Registered ≠ Trusted:** Any repository may register a `node.json` manifest via pull request, but trust credit requires consensus from nodes listed in `verifier.policy.json` (`trustedAttestors` / `checks.*.trustedNodes`).
2. **Fail-Closed Ledger & Policy Enforcement:** `ledger/events/events.jsonl` is strictly append-only and validated in CI (`validate-ledger`, `immutability-coverage.test.mjs`, and `verifier.policy.schema.json`).
3. **Multi-Party Witness Goal:** While `mcp-tool-shop-org` currently operates the initial verifier and anchor nodes, the network contract (`docs/verifier-plugin-contract.md`) is explicitly designed for unaffiliated external operators to join with independent dual TUF Ed25519 keys (`npx @mcptoolshop/repomesh keygen` + `init --second-key`) so full regulated assurance requires multi-operator attestation.

## Decision-Making & Roles

- **Lead Maintainer:** Holds final decision authority on breaking schema changes, `verifier.policy.json` trust-set modifications, key revocations under `trustedPolicy`, and releases.
- **Co-Maintainers (as onboarded):** Share pull-request review, issue triage, security remediation, and non-author peer approval responsibilities.
- **Emeritus Process:** Maintainers inactive for 12+ months or stepping down move to Emeritus status, with privileged repository/secret access revoked promptly.

## Code Review Standards (`code_review_standards`)

Every pull request targeting `main` must pass all automated gates and review checks:

- [ ] `npm run lint` passes (strict ESLint across all `.mjs` modules)
- [ ] `node scripts/check-spdx.mjs` passes (per-file `Copyright` + `SPDX-License-Identifier: MIT` headers)
- [ ] `npm run test:coverage` passes (all 10 test directories including deterministic `fast-check` fuzz suites; merged V8 coverage `>= 85%` lines and `>= 75%` branches)
- [ ] `npm --prefix ledger run validate:ledger` passes (append-only, Ed25519 signatures, schema, RFC-6962 Merkle manifests)
- [ ] `npx --yes @dogfood-lab/atlas@1.28.0 check` passes
- [ ] `npm audit --audit-level=high --omit=dev` (root, `anchor/xrpl`, `ledger`) and `npm audit --audit-level=high --prefix site` (`pages-ci.yml` / `release.yml`) report zero high/critical advisories
- [ ] Non-author peer review is required once `>= 2` active maintainers are onboarded (targeting `>= 50%` non-author review for OpenSSF Silver/Gold)

## Licensing & Developer Certificate of Origin (OSPS-LE-01.01)

- RepoMesh is licensed under the [MIT License](LICENSE).
- Every tracked `.mjs` source file carries `Copyright (c) 2026 MCP Tool Shop` and `SPDX-License-Identifier: MIT`, verified in CI.
- Contributors are encouraged to certify their right to submit contributions under the **Developer Certificate of Origin (DCO 1.1)** by signing off commits (`git commit -s`, adding `Signed-off-by: Name <email>`). DCO sign-off is currently a contributor convention; automated CI enforcement is tracked on [ROADMAP.md](ROADMAP.md) and is not yet a blocking `ledger-ci` check.

## Reproducible Builds & Provenance Verification (`build_reproducible`)

Releases are built from lockfile-pinned dependencies (`package-lock.json`, `anchor/xrpl/package-lock.json`, `ledger/package-lock.json`, `site/package-lock.json`) and digest-pinned container bases (`Dockerfile`). `release.yml` enforces lint, SPDX, test, and dependency audit parity before publishing `@mcptoolshop/repomesh` via npm OIDC trusted publishing with Sigstore provenance, and attaches Sigstore SLSA build provenance (`actions/attest-build-provenance`, `push-to-registry: true`) to the pushed `ghcr.io/mcp-tool-shop-org/repomesh` container image alongside CycloneDX SBOMs (`sbom.json`) from `repomesh-broadcast.yml`. Per org Scorecard policy, `.github/dependabot.yml` intentionally sets `open-pull-requests-limit: 0` (GitHub security alerts remain active; routine version-update PRs are disabled so dependency bumps are reviewed and tested manually).

```bash
# 1. Verify published release integrity and XRPL anchor inclusion
npx @mcptoolshop/repomesh verify-release \
  --repo mcp-tool-shop-org/repomesh \
  --version <version> \
  --anchored

# 2. Rebuild the CLI tarball deterministically from a tagged checkout
npm ci
npm --prefix packages/repomesh-cli run build
npm pack -w @mcptoolshop/repomesh
sha256sum mcptoolshop-repomesh-*.tgz
```

Compare the resulting SHA-256 digest against the signed `ReleasePublished` event in `ledger/events/events.jsonl` and the `repro.build` verifier output in `verifiers/repro/scripts/verify-repro.mjs`.
