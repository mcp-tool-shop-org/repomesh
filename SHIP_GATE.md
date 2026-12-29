# Ship Gate

> No repo is "done" until every applicable line is checked.
> Copy this into your repo root. Check items off per-release.

**Tags:** `[all]` every repo · `[npm]` `[pypi]` `[vsix]` `[desktop]` `[container]` published artifacts · `[mcp]` MCP servers · `[cli]` CLI tools

---

## A. Security Baseline

- [x] `[all]` SECURITY.md exists (report email, supported versions, response timeline) (2026-02-28)
- [x] `[all]` README includes threat model paragraph (data touched, data NOT touched, permissions required) (2026-02-28)
- [x] `[all]` No secrets, tokens, or credentials in source or diagnostics output (2026-02-28)
- [x] `[all]` No telemetry by default — state it explicitly even if obvious (2026-02-28)

### Default safety posture

- [ ] `[cli|mcp|desktop]` SKIP: `init` writes only the files the operator asked for in the working directory. `verify-*` is read-only. Spending XRP is `post-anchor.mjs`, which requires `XRPL_SEED` and refuses to submit unless the derived address matches `postingAccount`.
- [ ] `[cli|mcp|desktop]` SKIP: file operations stay within the repo working directory
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[mcp]` SKIP: not an MCP server

## B. Error Handling

- [x] `[all]` Errors follow the Structured Error Shape: `code`, `message`, `hint`, `cause?`, `retryable?` (2026-02-28)
- [x] `[cli]` Exit codes: 0 PASS (or UNVERIFIED with `--fail-on=fail`) · 1 trust FAIL · 2 usage/operator/runtime error · 3 UNVERIFIED (2026-12-29)
- [x] `[cli]` No raw stack traces without `--debug` (2026-02-28)
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[mcp]` SKIP: not an MCP server
- [ ] `[desktop]` SKIP: not a desktop app
- [ ] `[vscode]` SKIP: not a VS Code extension

## C. Operator Docs

- [x] `[all]` README is current: what it does, install, usage, supported platforms + runtime versions (2026-02-28)
- [x] `[all]` CHANGELOG.md (Keep a Changelog format) (2026-02-28)
- [x] `[all]` LICENSE file present and repo states support status (2026-02-28)
- [x] `[cli]` `--help` output accurate for all commands and flags (2026-02-28)
- [x] `[cli|mcp|desktop]` Logging levels: `--quiet`, `--verbose`, `--debug` (2026-09-23). Signing keys and `XRPL_SEED` are read from the environment and are not written to logs.
- [ ] `[mcp]` SKIP: not an MCP server
- [x] `[complex]` HANDBOOK.md: daily ops, warn/critical response, recovery procedures (2026-02-28)

## D. Shipping Hygiene

- [x] `[all]` Verification scripts exist: `npm run lint`, `npm run check:spdx`, `npm run test:coverage`, and `npm --prefix ledger run validate:ledger` (2026-12-29)
- [x] `[all]` Version in manifest matches git tag (2026-02-28)
- [x] `[all]` Dependency scanning runs in CI — `ledger-ci.yml` audits root/`anchor/xrpl`/`ledger`, `pages-ci.yml` audits `site`, and `release.yml` audits root/`anchor/xrpl`/`ledger`/`site` before npm OIDC publish + GHCR Sigstore provenance (2026-12-29)
- [x] `[all]` `.github/dependabot.yml` covers npm (`/`, `/anchor/xrpl`, `/site`) and `github-actions` (`/`) with `open-pull-requests-limit: 0` per org Scorecard policy (GitHub Dependabot security alerts active; routine version-update PRs intentionally disabled) (2026-12-29)
- [x] `[npm]` `npm pack --dry-run` includes dist/, README.md, CHANGELOG.md, LICENSE (2026-09-23)
- [x] `[npm]` `engines.node` is `>=22` (2026-09-23)
- [x] `[npm]` Lockfiles committed (`package-lock.json`, `anchor/xrpl/package-lock.json`, `ledger/package-lock.json`, `site/package-lock.json`) (2026-12-29)
- [ ] `[vsix]` SKIP: not a VS Code extension
- [ ] `[desktop]` SKIP: not a desktop app

## E. Identity (soft gate — does not block ship)

- [x] `[all]` Logo in README header (2026-02-28)
- [x] `[all]` Translations (polyglot-mcp, 8 languages) (2026-02-28)
- [x] `[org]` Landing page (@mcptoolshop/site-theme) (2026-02-28)
- [x] `[all]` GitHub repo metadata: description, homepage, topics (2026-02-28)

---

## Gate Rules

**Hard gate (A–D):** Must pass before any version is tagged or published.
If a section doesn't apply, mark `SKIP:` with justification — don't leave it unchecked.

**Soft gate (E):** Should be done. Product ships without it, but isn't "whole."

**Checking off:**
```
- [x] `[all]` SECURITY.md exists (2026-02-27)
```

**Skipping:**
```
- [ ] `[pypi]` SKIP: not a Python project
```
