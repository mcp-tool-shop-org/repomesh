# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [2.6.0] - 2026-12-29

### Added

- **Programmatic batch verification & shared context (`@mcptoolshop/repomesh`):** Exported non-exiting `computeVerifyAllResult()` and `createVerifyContext()` (with pooled XRPL client and hoisted immutability/key-window caches), shipped bundled TypeScript definitions (`dist/index.d.ts`), added CLI flag aliases, bounded historical XRPL anchor partitions, and added `profileOverrides` with traversal guards (`357` CLI tests; [#201](https://github.com/mcp-tool-shop-org/repomesh/pull/201)).
- **GHCR SLSA build provenance & release CI parity (`release.yml`, `pages-ci.yml`):** Added full pre-publish CI parity checks and GHCR `actions/attest-build-provenance` signing in `release.yml`, plus a fail-closed site audit gate in `pages-ci.yml` ([#199](https://github.com/mcp-tool-shop-org/repomesh/pull/199)).

### Security

- **Verifiers, anchor index, profiles & ledger hardening:** Added `profile-resolver.mjs`, verified `anchor-index.mjs`, SSRF + 10 MiB streaming cap in `fetch-sbom.mjs`, unscannable-SBOM `unscored` downgrade, hardened `verify-repro.mjs` with live-pinned `node:22-bookworm` and `0` `verifiers/` advisories, `path-safety.mjs` + synced CLI schemas, eager manifest validation (repaired `cognate/node.json`), and fail-closed `overridesPath` in `doctor.mjs` (`1,270` tests, `89.86%` lines / `80.12%` branches; [#202](https://github.com/mcp-tool-shop-org/repomesh/pull/202)).
- **Workflow & action hardening:** Added `persist-credentials: false` across all 12 checkouts, pinned `cli-version` and wired `format` in `.github/actions/verify/action.yml`, added `verifier.policy.json` to `registry-ci`, and cleared all Astro `site/` dependency advisories (`css-what@8.1.0`, `domutils@4.1.2`, `postcss-selector-parser@7.2.1` -> `0` vulnerabilities) ([#199](https://github.com/mcp-tool-shop-org/repomesh/pull/199), [#200](https://github.com/mcp-tool-shop-org/repomesh/pull/200)).

### Fixed

- **WCAG 2.2 AA pages & site accessibility (`pages/`, `site/`):** Fixed light/dark contrast, mobile reflow, ARIA semantics, and keyboard scrollability across all 26+ `pages/` and Astro `site/` views (`76/76` tests; [#200](https://github.com/mcp-tool-shop-org/repomesh/pull/200)).
- **Documentation reconciliation:** Aligned CLI, JSON schema, governance, and security documentation with live code ([#199](https://github.com/mcp-tool-shop-org/repomesh/pull/199)).

## [2.5.4] - 2026-12-10

### Security & Governance

- **Per-verifier attribution, digest binding, and automated manifest sync** ([#184](https://github.com/mcp-tool-shop-org/repomesh/pull/184)):
  - Regenerated `anchor/xrpl/manifests/all.json`, `registry/trust.json`, and `registry/verifiers.json` inside `attestor-ci.yml` and `anchor-xrpl.yml` so automated ledger PRs never drift.
  - Added per-verifier `REPOMESH_KEY_ID` attribution across `attestor-ci.yml` and `ledger.anchor` tracking in `registry/scripts/build-verifiers.mjs`.
  - Added D6 `sha256` digest binding for SBOM and provenance attestations across `.github/workflows/repomesh-broadcast.yml`, `templates/repomesh-broadcast.yml`, and `packages/repomesh-cli/templates/repomesh-broadcast.yml`.
- **Verifier resilience & XRPL baseline sync** ([#185](https://github.com/mcp-tool-shop-org/repomesh/pull/185)):
  - Added `STGB-VER-004` fail-closed SBOM fetch error handling in `verifiers/license/scripts/verify-license.mjs`.
  - Updated `anchor/xrpl/watch-baseline.json` to `rippled 3.5.0` with `BatchV1_1` (`batchEnabled: true`).
- **Per-file SPDX headers & governance documentation** ([#190](https://github.com/mcp-tool-shop-org/repomesh/pull/190)):
  - Added `scripts/check-spdx.mjs` (`npm run check:spdx`) enforcing `Copyright (c) 2026 MCP Tool Shop` and `SPDX-License-Identifier: MIT` across all tracked `.mjs` files in `ledger-ci.yml`.
  - Added `MAINTAINERS.md`, `GOVERNANCE.md`, `CONTRIBUTING.md`, and `ROADMAP.md` for OpenSSF Silver/Gold & OSPS Baseline Level 2 readiness.

### Quality & Tests

- **Strict ESLint 9, `fast-check` fuzzing, and `c8` coverage floors** ([#189](https://github.com/mcp-tool-shop-org/repomesh/pull/189)):
  - Added flat `eslint.config.mjs` (`npm run lint`, 0 errors / 0 warnings) wired into `ledger-ci.yml`.
  - Added 3 deterministic `fast-check` property-based fuzz suites (`ledger-schema`, `crypto-merkle`, `policy-scoring`).
  - Ratcheted CI coverage measurement from unmerged `57%` lines to merged V8 `c8` floors of **`85%` lines and `75%` branches** across all 10 test directories (`1,152` tests).

### Docs

- Updated `README.md`, Starlight handbook (`whats-new.md`, `index.md`), and all 7 translated READMEs for `v2.5.4`.

## [2.5.3] - 2026-12-08

### Security

- **OpenSSF Scorecard & Best Practices completion**:
  - Added the OpenSSF Scorecard badge and OpenSSF Best Practices Passing badge (`#17688`) to `README.md`.
  - Quiet Dependabot automated pull requests (`open-pull-requests-limit: 0`) across `.github/dependabot.yml` ecosystems while keeping supply-chain pinning and CI checks intact.

## [2.5.2] - 2026-12-07

### Security

- **OpenSSF Scorecard CI and supply-chain hardening**:
  - Removed the `workflow_run.head_sha` checkout ref in `.github/workflows/registry-ci.yml` so `registry-ci` always checks out the trusted default branch (`main`) commit while retaining `fetch-depth: 0` for path-gate diffing.
  - Enforced least-privilege top-level `permissions: {}` across all GitHub Actions workflows (`anchor-xrpl.yml`, `attestor-ci.yml`, `ledger-ci.yml`, `pages-ci.yml`, `registry-ci.yml`, `release.yml`, `repomesh-broadcast.yml`, `xrpl-watch.yml`, `scorecard.yml`), scoping write permissions strictly to the exact jobs that require them (`issues: write` on failure-alert jobs, `pages: write` on Pages deploy, `packages: write` on GHCR publish, `contents: write` + `id-token: write` + `attestations: write` on release broadcast).
  - Pinned all GitHub Actions in workflows, broadcast templates, and `.github/actions/verify/action.yml` to immutable 40-character commit SHAs, pinned `Dockerfile` base image `node:22-bookworm-slim` to its multi-arch OCI digest, removed unpinned `|| npm install` fallbacks in `attestor-ci.yml` and `ledger-ci.yml`, and switched `release.yml` to Node 24 LTS (bundling npm >= 11.5 natively for OIDC Trusted Publishing without an unpinned `npm install npm@latest` sandbox).
  - Added SHA-pinned `actions/attest-build-provenance` (v4.2.2) in `.github/workflows/repomesh-broadcast.yml` to generate and upload a Sigstore build provenance bundle (`attestation.sigstore.json`) alongside `sbom.json` and `provenance.json` on GitHub Releases.
- **Code-owner merge control setup, event-path lint, detector follow-ups, threat model, and token guidance**: added `.github/CODEOWNERS` (`* @mcp-tool-shop` with `/ledger/events/events.jsonl`, `/anchor/xrpl/manifests/all.json`, and `/registry/trust.json` left unowned so event-only PRs do not require owner review) with a parity check against broadcast workflows; added `scripts/ci/event-path-guard.mjs` + `scripts/tests/event-path-guard.test.mjs` strictly as an offline lint helper run inside `ledger-ci` `test` (not a merge control, with no admin exemption); extended `ledger/tests/broadcast-event-manifest.test.mjs` to catch quoted `run`/`script` keys, bare `github`/`inputs` context references, inline flow values on `run`/`script`/`with`/`steps`, explicit block indentation indicators (`|2`), and sibling `env:` keys after one-line `- run:` steps; documented in `docs/threat-model.md` that code-owner review with a `main` ruleset admin bypass and a dedicated non-admin ledger token is the intended merge control (not yet configured in repository settings); and updated least-privilege `REPOMESH_LEDGER_TOKEN` setup guidance in `docs/handbook.md`.
- **Broadcast workflow expression safety and threat model**: moved tag/version expressions (`inputs.version || github.ref_name` / `github.ref_name`) out of `run:` scripts into step `env:` across `.github/workflows/repomesh-broadcast.yml`, `templates/repomesh-broadcast.yml`, and `packages/repomesh-cli/templates/repomesh-broadcast.yml`, validated `VERSION` as semver at the start of `Upload attestation assets` and `Append to ledger via PR` with `--` before `gh` positional arguments, expanded untrusted-expression (`run:`/`script:`, flow-mapping rejection) and step-`env:` regression checks in `ledger/tests/broadcast-event-manifest.test.mjs`, and documented the adopter broadcast cloned-script execution trust edge, unverified GitHub settings, and unmitigated token-escalation risks in `docs/threat-model.md`.

### Fixed

- **Broadcast workflow manifest regeneration**: `repomesh-broadcast` (`.github/workflows/repomesh-broadcast.yml` and both broadcast workflow templates) now regenerates `anchor/xrpl/manifests/all.json` (`compute-root.mjs --all`) and `registry/trust.json` (`build-trust.mjs`) in the same commit as the appended release event, preventing ledger drift-guard and trust-index regression failures on automated event PRs.
- **Ledger backfill (`2.5.0`, `2.5.1`)**: recorded the signed `ReleasePublished` events for `2.5.0` and `2.5.1` in `ledger/events/events.jsonl` and updated `anchor/xrpl/manifests/all.json` and `registry/trust.json` to match.

## [2.5.1] - 2026-11-07

Hardening release. No new features; the fixes below tighten how release verification reads verdicts, policy and anchor events.

### Fixed

- **Per-signer latest verdict selection**: `registry/scripts/build-trust.mjs`, `packages/repomesh-cli/src/verify/verify-release.mjs`, and `tools/verify-release.mjs` share `selectLatestVerdictPerSigner` in `verifiers/lib/key-window.mjs` (and its CLI mirror) so that per `(check, signer)` all three consumers select the same latest verdict and events with an invalid signature never compete.
- **Ledger-position ordering for per-signer verdicts**: `selectLatestVerdictPerSigner` orders duplicate verdicts per `(check, signer)` by greater ledger index (position in `events.jsonl`) rather than the signer's self-asserted `timestamp` (which is retained as data only), and fails closed when a candidate lacks a valid non-negative integer ledger index.
- **Policy shape validation**: `packages/repomesh-cli` (for both `--local` and fetched `verifier.policy.json` in remote mode) and `tools/verify-release.mjs` validate `verifier.policy.json` with `validateVerifierPolicyShape` in `packages/repomesh-cli/src/remote-defaults.mjs`, failing closed for `trusted-set` checks and surfacing a structured `policyError` when the file is missing, unreadable, or does not match the policy schema.
- **Unbundled check types closed**: `resolveCheckPolicy` in `packages/repomesh-cli/src/remote-defaults.mjs` and the independence counters in `packages/repomesh-cli/src/verify/verify-release.mjs` and `tools/verify-release.mjs` resolve any check type outside `BUNDLED_CHECK_POLICIES` as closed across remote, `--local`, and `tools` modes.
- **Anchor canonical hash verification**: `isBundledTrustedAnchorEvent` in `verifiers/lib/key-window.mjs` (and its CLI mirror) recomputes the canonical SHA-256 hash of the anchor event and prior key-lifecycle events before signature verification so every caller enforces payload integrity.

## [2.5.0] - 2026-10-25

### Docs

- **Release docs.** The README and handbook say what is new in 2.4 and 2.5, list Cognate's run attestations, note that `check-policy.mjs` can build a `PolicyViolation` though none is on the ledger yet, and describe the CI test gate. The handbook's node-kind table now follows `verifier.policy.json`, and a new page covers 2.4 and 2.5. The README tagline and the landing page match the repository description.

### Added

- **CI test and coverage gate (`ledger-ci.yml`, `registry-ci.yml`)**: `ledger-ci.yml` runs all 9 repository `node --test` suites with `--experimental-test-coverage` (`--test-coverage-lines=57`) and production `npm audit --audit-level=high` on every pull request and paths-gated push to `main`; `registry-ci.yml` now runs as a `workflow_run` follower only after `ledger-ci` succeeds on a same-repo `main` push and diffs registry paths against the prior successful run.
- **Fail-closed XRPL testnet guard (`anchor/xrpl/scripts/post-anchor.mjs`)**: exports `KNOWN_TESTNET_WS_URLS`, `normalizeWsUrl`, `assertPostingEndpoint`, and `connectValidatedClient`, with offline unit and subprocess tests in `anchor/xrpl/tests/testnet-guard.test.mjs`.

### Security

- **Anchor key lifecycle windows**: `isBundledTrustedAnchorEvent` in `verifiers/lib/key-window.mjs` (and its CLI mirror) validates the anchor signer's maintainer entry with `isKeyValidForSignature` and enforces ledger order against `KeyRotation` and `KeyRevocation` events before accepting an anchor event as a trusted clock across `validate-ledger.mjs`, `ledger/scripts/verify-release.mjs`, `attestor/scripts/attest-release.mjs`, and `packages/repomesh-cli/src/verify/verify-release.mjs` (in both `--local` and remote mode, failing closed when events or nodes needed to place and judge the anchor cannot be loaded), while `isKeyValidForSignature` treats any revocation boundary with no explicit prospective reason (`rotation` or `retirement`) as a compromise.
- **Authorised verdicts and anchor trust**: `build-trust` scores only verdicts whose check kind appears in `ev.attestations` and is authorised for the signer via `canNodeSignAttestations`, and `build-trust`, `packages/repomesh-cli` (in both remote and `--local` modes via `BUNDLED_CHECK_POLICIES` and `resolveCheckPolicy`, where a local policy may only narrow a check's `trustedNodes` by intersection), and `tools/verify-release.mjs` (failing closed for every `trusted-set` check with a structured `policyError` when `verifier.policy.json` is missing or unreadable) count a verdict for a check only from a signer allowed for that check under `isSignerTrustedForCheck`; `validate-ledger.mjs`, `ledger/scripts/verify-release.mjs`, and `attestor/scripts/attest-release.mjs` call the shared `isBundledTrustedAnchorEvent` helper with signature verification so `governance` nodes and untrusted anchors are excluded from anchor trust across all three paths.
- **Fail-closed XRPL anchor posting**: `post-anchor.mjs` refuses to post and opens no `xrpl.Client` connection unless `config.network === "testnet"` and the resolved WebSocket URL (`XRPL_WS_URL` or `config.rippledUrl`) is on `KNOWN_TESTNET_WS_URLS`. Mainnet posting cannot be triggered by an environment variable alone and requires both `allowMainnetPosting: true` and `mainnetAllowedEndpoints` in committed `anchor/xrpl/config.json`.

## [2.4.0] - 2026-10-24

Not published separately; these changes ship in 2.5.0.

### Added

- **Run event attestation types (`run.preregistered`, `run.outcome`, `cognate.root.anchored`)** in `schemas/event.schema.json` (and the CLI schema mirror), requiring `sha256` digests and structured `urn:cognate:...` URIs, with cross-event enforcement in `validate-ledger.mjs` that every `run.outcome` references a prior `run.preregistered` event.
- **Scoped `governance` attestor kind** in `verifier.policy.json` (`nodeKinds.governance`), `remote-defaults.mjs`, `validate-ledger.mjs`, and `build-trust.mjs`, authorizing `mcp-tool-shop-org/cognate` exclusively for the three run attestation types (never `ReleasePublished` or release attestations) while keeping the bundled trusted release-attestor ceiling narrow (D12).
- **Explicit Ed25519 32-byte raw signing contract check** in `validate-ledger.mjs` (`Buffer.from(canonicalHash, "hex")`), diagnosing and refusing signatures computed over UTF-8 canonical JSON or 64-byte ASCII hex strings.

## [2.3.3] - 2026-10-14

### Changed

- Test fixtures build fake credentials at runtime so secret scanners do not flag them.

## [2.3.2] - 2026-10-01

### Changed
- The public description, README, and handbook state RepoMesh's job: the release ledger and XRPL trust clock, separate from Attestia's event store. Cognate is the AI governance domain that calls both.

## [2.3.1] - 2026-09-23

Current XRPL client, a published container image, and two CI fixes. The anchor network stays testnet.

### Added
- **Container image** `ghcr.io/mcp-tool-shop-org/repomesh` (Node 22, non-root). Default command is the CLI. `XRPL_SEED` is runtime-only. Published beside the npm package.
- **`xrpl-watch`** compares the latest rippled release and the Batch/Sponsor enabled flags to `anchor/xrpl/watch-baseline.json` and opens an issue on a change.

### Changed
- **xrpl.js 5.3.0**, with an explicit `ed25519` seed algorithm so the current account does not change. The derived address must match `postingAccount`.
- **Anchor allowlist is a ceiling** in the shipped CLI. Config may drop an account and may not add one.
- Explorer links follow the network on the anchor. CLI engines require Node 22.

### Fixed
- Attestor CI no longer commits a blank line on a warnings-only policy run, and a real policy exit 2 is appended instead of treated as a crash.
- An idle XRPL anchor epoch (no new events) exits 0.

## [2.3.0] - 2026-06-21

The **verifier-plugin contract** (#7) — extend the trust network with new check kinds + verifier nodes
by editing data, not code. Additive; existing scoring + validation byte-identical.

### Added
- **Data-driven check-kinds registry** — per-check weights, attestor-gated set, scoreable-results, and
  the node-kind→event-type permission map move from hardcoded constants into `verifier.policy.json`
  (v2). Adding a check kind / verifier is a ~6-line policy edit + a `node.json`, no code change. Guide:
  [docs/verifier-plugin-contract.md](https://github.com/mcp-tool-shop-org/repomesh/blob/main/docs/verifier-plugin-contract.md).
- **`registered ≠ trusted`** made explicit — an unregistered check kind earns zero and is flagged; a
  registered kind still needs a trusted-set consensus pass.
- **`schemas/verifier.policy.schema.json`** — the policy is schema-validated (v1 + v2); the ledger
  validator **fails closed** on a malformed trust policy.

### Compatibility
- `verifier.policy.json` → `v: 2`; every v2 field optional, per-field fallback to the pre-#7 default. A
  v1 policy is unchanged. `trust.json` regenerates byte-identical to the prior release.

## [2.2.0] - 2026-06-21

Dogfood-swarm release: a full health pass (bug/security → proactive → humanization → visual) plus an
adopter/operator feature pass. Additive — existing ledger and node data verify unchanged. Tests 709 → 912.

### Added
- **Programmatic library API** — `import { verifyRelease, computeVerifyResult, verifyAll, buildSarif, exitCodeForStatus, isKeyValidForSignature, verifyAnchorTx } from "@mcptoolshop/repomesh"`. Usable as a library, not only a CLI.
- **`repomesh keygen`** + `init --second-key` — mint distinct ed25519 maintainer keys (secret never written to a tracked path) with a TUF §6.1 ≥2-key separation-of-duties advisory for single-key nodes.
- **`status.json`** — a machine-readable network-health endpoint on the dashboard (ledger freshness + frozen-ledger signal, trust-verdict counts, anchored-vs-pending partitions, `ok`/`degraded` rollup).

### Fixed
- **Ledger tamper-evidence covered only the first 8 of 47 events.** `validate-ledger` now verifies v1 **and** v2 (RFC-6962) manifests; a whole-ledger `all.json` is committed and kept current by the anchor cron; `verify-release` recomputes the committed roots — so a reordered or truncated ledger (e.g. a dropped `KeyRevocation`) is caught locally.
- **The trust dashboard showed "Anchored on XRPL" for releases never posted on-chain** — "Anchored" now requires a real on-chain `txHash`; otherwise "Pending anchor".
- **The two `verify-release` copies disagreed** on a failing non-required attestation — now identical.
- **`PolicyViolation` events could never schema-validate** (enforcement was silently inert) — fixed at the emitter.
- **Uniform exit-code contract** (0/1/2/3): usage errors + XRPL outages no longer report as a trust FAIL to CI gates; enum flags validated; remote trust fetches require `https`; remote-without-`--anchored` warns on revocation-sensitive verification.
- **Anchor write-path legibility** — network-aware explorer URIs, structured errors, on-chain close-time in the receipt.

### Security
- **Key-window predicate fails closed** on a non-usable signature time; `revocationReason` canonicalized (a mis-cased `"Compromise"` can no longer dodge the compromise gate).
- `docs/threat-model.md` documents two-layer tamper-evidence (local-evident vs on-chain-proof), the offline-vs-online clock ceiling, and the trust-root separation-of-duties posture.

### Ops / CI
- Daily anchor cron auto-merges on green + staleness andon (the anchor PRs had piled up unmerged, freezing the ledger — the root cause of the coverage gap above); attestor-ci verifier fail-open closed; both crons escalate failures to a deduped tracking issue.

## [2.1.0] - 2026-06-14

Time-aware key rotation and revocation. Closes a live trust bug: key resolution was **untimed**, so a
compromised-but-still-listed key scored full integrity and verified `VALID`. Additive and
version-dispatched — keys with no lifecycle fields are grandfathered, so existing ledger and node data
verifies unchanged. Tests 414 → 709 (0 fail).

### Added

- **Windowed maintainer keys** — optional `validFrom` / `validUntil` / `revokedAt` / `revocationReason`
  / `invalidAfter` (RFC 5280 invalidity date) fields on `node.json` maintainers.
- **`KeyRotation` / `KeyRevocation` events** + `repomesh key rotate|revoke` commands that build, sign,
  append the event, and apply the matching `node.json` window edit. `validate-ledger` validates these
  events and binds `node.json` window state to them.
- **[Threat model](docs/threat-model.md)** documenting the `node.json` trust boundary and the
  `--anchored` recommendation for revocation-sensitive verification.

### Security

- **Time-aware key resolution at all eleven verification sites.** After resolving a key by `keyId`, the
  verifier checks the signature's trusted time (XRPL anchor close-time → bundled-trusted anchor event →
  self-asserted) against the key's window. A compromised key with a proper revocation no longer verifies.
- **Routine rotation is prospective; compromise is retroactive** (RFC 5280 §5.3.2) — a compromised key
  is distrusted for any signature not provably anchored before the invalidity date.
- **Tamper-resistant against a stripped `node.json`** — key windows are re-derived from the signed,
  XRPL-anchored events (order-aware) and merged most-restrictively, so a tampered `node.json` can only
  add restriction, never revive a revoked key (including in the event-authorization path).

### Notes

- Non-destructive: window-less keys grandfather as always-valid; all existing events keep verifying.
- Verified across three cross-family (`glm-4.6` / `gpt-oss`) adversarial passes plus forged-window,
  node.json-strip, and ordering-exploit probes.

## [2.0.0] - 2026-06-14

A full trust-correctness hardening pass plus a verifier-fleet humanization and adoption layer. The
trust model is materially stronger and now **fail-closed**, and the verification surface is legible
and CI-friendly. Implemented via version-dispatch, so existing committed ledger and anchor data keeps
verifying unchanged. Tests 58 → 414 (0 fail).

### Breaking

- **Verification is now fail-closed.** `verify-release` returns `UNVERIFIED` (never `PASS`) for a
  self-signed, wrong-repo-signed, non-allowlisted-attestor, or failed-attestation release, and strict
  `--anchored` fails when the on-chain anchor cannot be verified. Exit codes are tri-state — PASS=0,
  FAIL=1, UNVERIFIED=3 (was: any failure = 1). Gate incrementally with `--fail-on <fail|unverified>`.
- **Attestor authorization enforced.** Only nodes in the trusted-attestor allowlist
  (`verifier.policy.json`) of the correct kind can produce trust-bearing attestations — enforced in
  the CLI, at ledger ingress, and in the registry scorer.
- **Assurance scoring is stricter.** A verifier that could not run scores `unscored` = 0 credit (was
  `warn` = partial credit); a missing/unverified SBOM digest earns no credit; repo overrides can no
  longer raise a failing check's weight or drop critical/high from the fail set.

### Security

- Repo-bound signer resolution (release keys resolve only from the releasing repo's `node.json`).
- Real XRPL anchor verification: trusted-account allowlist + `validated` + `tesSUCCESS` + on-chain
  memo binding; the Merkle root is recomputed from the manifest's pinned range+count window.
- OSV CVSS-vector severity decoding so a known critical CVE actually fails; SBOM digest binding.
- `build-trust` verifies every event signature before scoring; signed disputes from trusted nodes
  downgrade a release; RFC-6962 (v2) Merkle, version-dispatched alongside legacy v1.

### Added

- **GitHub Action** release-gate wrapper (`.github/actions/verify`) — gate a release on its trust
  chain in one step via the pinned published CLI; tri-state verdict → job result, markdown summary,
  optional SARIF upload.
- **`verify-all`** batch verification (one ledger load) · **`--format <text|json|sarif|markdown>`** ·
  **`--local [dir]`** offline verification · **/repos Trust Index** browse page · per-version
  **badge proof-chain** pages · **OSV result cache** with bounded concurrency.

### Changed

- Every non-`pass` verdict now carries a machine-readable `reason` + a human fix-hint. Graceful
  degradation throughout (fetch timeouts, partial-failure tolerance, friendly network/purged-tx
  guidance, no raw stack traces).
- Onboarding + verification docs use `npx @mcptoolshop/repomesh` — no clone required to verify.
- Event-type docs marked *reserved / planned (not yet emitted)* to match the live ledger.

## [1.0.0] - 2026-02-28

### Added

- **Append-only ledger** with Ed25519-signed events and JSON Schema validation
- **Node registration** system with manifests, keypairs, and capability declarations
- **Trust profiles** (baseline, open-source, regulated) with profile-aware scoring
- **Universal attestor** for SBOM, provenance, and signature chain verification
- **Independent verifiers** for license compliance (SPDX) and security scanning (OSV.dev)
- **Reproducibility verifier** framework (`repro.build` checks)
- **Multi-dimensional trust scoring** with integrity and assurance dimensions
- **XRPL anchoring** — Merkle roots posted to testnet with chainable partitions
- **Release verification** CLI (`verify-release --anchored`) covering signatures, attestations, and anchor inclusion
- **Multi-attestor consensus** with configurable thresholds and dispute tracking
- **Network health** dashboard with verifier status, pending attestations, and anchor coverage
- **CLI tool** (`tools/repomesh.mjs`) with init, verify-release, keygen, register-node, build-pages, build-badges, build-snippets
- **Trust badges** (SVG) for integrity, assurance, and anchored status
- **Public verification docs** with step-by-step guide and verification notebook
- **Adoption layer** — one-command init, coaching output, override system
- **Policy engine** — semver monotonicity, hash uniqueness, required capability checks
- **Registry explorer** — static Pages site with trust index, anchor explorer, and live dashboard
- **Astro landing page** via @mcptoolshop/site-theme with live network stats
- **Network dashboard** with SVG trust rings, stat cards, sparklines, timeline strip, and explore tiles
- **Handbook** — 10-section operator guide (docs/handbook.md)
- **Translations** — 7 languages (es, fr, hi, it, ja, pt-BR, zh)
