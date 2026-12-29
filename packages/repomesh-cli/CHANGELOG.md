# Changelog

## [Unreleased]

## [2.6.0] - 2026-12-29

### Added

- Exported non-exiting `computeVerifyAllResult()` and `createVerifyContext()` (pooled XRPL client + hoisted immutability/key-window caches), shipped bundled `dist/index.d.ts`, bounded historical XRPL anchor partitions, added `profileOverrides` with path-traversal guards, and added CLI flag aliases ([#201](https://github.com/mcp-tool-shop-org/repomesh/pull/201)).

### Security & Fixed

- Synced `schemas/verifier.policy.schema.json` and CLI schemas, added `path-safety.mjs` and fail-closed `overridesPath` checks in `doctor.mjs`, and hardened verifiers, anchor indexing, and release workflows (`1,270` workspace tests; [#199](https://github.com/mcp-tool-shop-org/repomesh/pull/199)–[#202](https://github.com/mcp-tool-shop-org/repomesh/pull/202)).

## [2.5.4] - 2026-12-10

### Security & Quality

- Bound SBOM and provenance attestations by D6 `sha256` digest in the bundled `repomesh-broadcast.yml` template ([#184](https://github.com/mcp-tool-shop-org/repomesh/pull/184)).
- Added strict ESLint 9, 3 deterministic `fast-check` fuzz suites, merged `c8` `85%` line / `75%` branch CI coverage floors, per-file SPDX header enforcement (`scripts/check-spdx.mjs`), and `MAINTAINERS.md` / `GOVERNANCE.md` / `CONTRIBUTING.md` / `ROADMAP.md` ([#189](https://github.com/mcp-tool-shop-org/repomesh/pull/189), [#190](https://github.com/mcp-tool-shop-org/repomesh/pull/190)).

## [2.5.3] - 2026-12-08

### Security

- Added OpenSSF Scorecard and OpenSSF Best Practices Passing (`#17688`) badges and set `open-pull-requests-limit: 0` in `.github/dependabot.yml`.

## [2.5.2] - 2026-12-07

### Security

- Hardened GitHub Actions workflows, broadcast templates, and `Dockerfile` for OpenSSF Scorecard (least-privilege `permissions: {}` at top level, SHA-pinned actions and base image digest, lockfile-only `npm ci`, trusted `main` checkout in `registry-ci.yml`, Node 24 LTS OIDC npm publish without unpinned `npm install`, and Sigstore build provenance attestation upload on releases).
- Hardened the bundled `repomesh-broadcast.yml` template with top-level `permissions: {}`, SHA-pinned actions, step-`env:` version validation, and automatic `all.json` + `trust.json` regeneration.

## [2.5.1] - 2026-11-07

### Fixed

- `repomesh verify-release` picks the latest verdict per signer by ledger position, not by the signer's own timestamp, and ignores events with an invalid signature.
- A missing or malformed `verifier.policy.json` fails closed (remote and `--local`) and reports a structured `policyError`.
- Check types outside the bundled policies are treated as closed in every mode.
- Anchor events are re-hashed before their signature is trusted.

## [2.5.0] - 2026-10-25

### Added

- **CI test and coverage gate (`ledger-ci.yml`)**: runs all 9 repository `node --test` suites with `--experimental-test-coverage` (`--test-coverage-lines=57`) and production `npm audit --audit-level=high` on every pull request and paths-gated push to `main`.
- **Fail-closed XRPL testnet guard (`anchor/xrpl/scripts/post-anchor.mjs`)**: exports `KNOWN_TESTNET_WS_URLS`, `normalizeWsUrl`, `assertPostingEndpoint`, and `connectValidatedClient`, with offline unit and subprocess tests in `anchor/xrpl/tests/testnet-guard.test.mjs`.

### Security

- **Fail-closed XRPL anchor posting**: `post-anchor.mjs` refuses to post and opens no `xrpl.Client` connection unless `config.network === "testnet"` and the resolved WebSocket URL (`XRPL_WS_URL` or `config.rippledUrl`) is on `KNOWN_TESTNET_WS_URLS`. Mainnet posting cannot be triggered by an environment variable alone and requires both `allowMainnetPosting: true` and `mainnetAllowedEndpoints` in committed `anchor/xrpl/config.json`.

## [2.4.0] - 2026-10-24

Not published separately; these changes ship in 2.5.0.

### Added

- **Run event attestation types (`run.preregistered`, `run.outcome`, `cognate.root.anchored`)** in `schemas/event.schema.json` requiring `sha256` digests and structured `urn:cognate:...` URIs, with cross-event `run.outcome` to `run.preregistered` verification in `validate-ledger.mjs`.
- **Scoped `governance` attestor kind** in `remote-defaults.mjs`, `verify-release.mjs`, `validate-ledger.mjs`, and `build-trust.mjs`, authorizing `mcp-tool-shop-org/cognate` (`BUNDLED_TRUSTED_RUN_ATTESTORS`) exclusively for run attestation types while keeping `BUNDLED_TRUSTED_ATTESTORS` narrow under D12.
- **Explicit Ed25519 32-byte raw signing contract check** (`Buffer.from(canonicalHash, "hex")`) in `validate-ledger.mjs`, diagnosing and refusing signatures over UTF-8 canonical JSON or 64-byte ASCII hex.

## [2.3.3] - 2026-10-14

### Changed

- Test fixtures build fake credentials at runtime so secret scanners do not flag them.

## [2.3.2] - 2026-10-01

### Changed
- The public description, README, and handbook state RepoMesh's job: the release ledger and XRPL trust clock, separate from Attestia's event store. Cognate is the AI governance domain that calls both.

## [2.3.1] - 2026-09-23

Current XRPL client, a published container image, and two CI fixes. The anchor network stays testnet.

### Added
- **Container image** `ghcr.io/mcp-tool-shop-org/repomesh` (Node 22, non-root). The default command is the CLI. Posting an anchor requires `XRPL_SEED` at runtime. `release.yml` pushes the image next to the npm publish.
- **`xrpl-watch`** reads the latest rippled release, the connected server build, and whether Batch or Sponsor is enabled. It opens an issue when that differs from `anchor/xrpl/watch-baseline.json`. It does not submit those transaction types.

### Changed
- **xrpl.js 5.3.0.** `Wallet.fromSeed` is called with `seedAlgorithm` (`ed25519` for the current account). The derived address must match `postingAccount` or the post exits before it connects.
- **Shipped anchor allowlist is a ceiling.** A fetched `config.json` may drop an account. It may not add one.
- **Explorer links follow the anchor network** (`testnet.xrpl.org` or `livenet.xrpl.org`).
- **Node 22** is the CLI engines floor, matching CI and xrpl.js 5.
- Verify action pin is `2.3.1`.

### Fixed
- **Attestor CI** treated a warnings-only policy run as a commit of a blank line, and treated a real policy exit 2 as a crash. Warnings write an empty file. Exit 2 still appends `PolicyViolation` events.
- **Idle anchor epochs** (no new ledger events) finish green. The post, emit, and append steps run only when there is a root to publish.

## [2.3.0] - 2026-06-21

The **verifier-plugin contract** (#7). The trust network can now be extended with new check kinds and
verifier nodes by editing data, not code. Additive — existing scoring + validation are byte-identical.

### Added
- **Data-driven check-kinds registry.** Per-check scoring weights, the attestor-gated set, the
  scoreable-results set, and the node-kind→event-type permission map now live in `verifier.policy.json`
  (v2) instead of hardcoded constants. Adding a check kind (e.g. `sast.scan`) or a verifier node is a
  ~6-line policy edit + a `node.json`, reviewed in a PR — no code change. See
  [docs/verifier-plugin-contract.md](https://github.com/mcp-tool-shop-org/repomesh/blob/main/docs/verifier-plugin-contract.md).
- **`registered ≠ trusted`** is now explicit: an attestation of an unregistered check kind earns zero
  and is flagged `registered: false` (never silently mixed in); a registered kind still requires a
  trusted-set consensus pass to earn credit.
- **`schemas/verifier.policy.schema.json`** — the policy is schema-validated (v1 + v2); the ledger
  validator **fails closed** on a malformed trust policy rather than silently trusting it.

### Compatibility
- `verifier.policy.json` is now `v: 2`; every v2 field is optional and falls back, per field, to the
  exact pre-#7 default. A v1 policy behaves unchanged. Verified: `trust.json` regenerates
  byte-identical to the prior release.

## [2.2.0] - 2026-06-21

Dogfood-swarm release: a full health pass (bug/security → proactive → humanization → visual) plus an
adopter/operator feature pass. Additive — existing ledger and node data verify unchanged. Tests 709 → 912.

### Added
- **Programmatic library API** — `import { verifyRelease, computeVerifyResult, verifyAll, buildSarif, exitCodeForStatus, isKeyValidForSignature, verifyAnchorTx } from "@mcptoolshop/repomesh"`. repomesh is now usable as a library, not only a CLI.
- **`repomesh keygen`** — mint a distinct ed25519 maintainer key (paste-ready node.json block; the private key is never written to a tracked path). `repomesh init --second-key` registers a second key, and a TUF §6.1 advisory nudges single-key nodes toward the ≥2-key separation-of-duties posture.
- **`status.json`** — a machine-readable network-health endpoint on the dashboard (ledger freshness + a frozen-ledger signal, trust-verdict counts, anchored-vs-pending partitions, an `ok`/`degraded` rollup with reasons).

### Fixed
- **Ledger tamper-evidence covered only the first 8 of 47 events.** `validate-ledger` skipped v2 (RFC-6962) manifests and only the genesis partition was committed. It now verifies v1 **and** v2 manifests, a whole-ledger `all.json` is committed and kept current by the anchor cron, and `verify-release` recomputes the committed roots — so a reordered or truncated ledger (e.g. a dropped `KeyRevocation`) is caught locally.
- **The trust dashboard showed "Anchored on XRPL" for releases never posted on-chain.** "Anchored" now requires a real on-chain `txHash`; an un-posted partition renders an honest "Pending anchor".
- **The two `verify-release` copies disagreed** on a failing non-required attestation — now identical.
- **`PolicyViolation` events could never schema-validate** (the enforcement path was silently inert) — fixed at the emitter.
- **Uniform exit-code contract** (0 pass / 1 trust-FAIL / 2 operator-or-environment error / 3 unverified): a usage typo or an XRPL outage no longer reports as a trust failure to CI gates. Enum flags are validated, remote trust fetches require `https`, and a warning fires when verifying revocation-sensitive material in remote mode without `--anchored`.
- **Anchor write-path legibility** — network-aware explorer URIs (no testnet links baked into mainnet records), structured connect/seed/sign errors, and the on-chain close-time surfaced in the receipt.

### Security
- **Key-window predicate fails closed** on a non-usable (NaN/Invalid-Date) signature time, and `revocationReason` is canonicalized so a mis-cased `"Compromise"` can no longer take the prospective branch and dodge the compromise gate.
- `docs/threat-model.md` documents the two-layer tamper-evidence model (local tamper-evident vs on-chain tamper-proof), the offline-vs-online clock provability ceiling, and the trust-root separation-of-duties posture.

## [2.1.0] - 2026-06-14

### Added
- **`repomesh key rotate` / `repomesh key revoke`** — sign + append a `KeyRotation`/`KeyRevocation`
  event and apply the matching `node.json` maintainer-window edit (`--dry-run` supported).
- Windowed maintainer keys (`validFrom`/`validUntil`/`revokedAt`/`revocationReason`/`invalidAfter`).

### Security
- **Time-aware key resolution.** `verify-release` now rejects a signature whose XRPL-anchored trusted
  time falls outside the signing key's validity window — a compromised-but-still-listed key with a
  proper revocation no longer verifies. Routine rotation is prospective; compromise is retroactive
  (RFC 5280 §5.3.2, demands a provable anchored time before the invalidity date).
- **Stripped-`node.json` resistance.** Key windows are re-derived (order-aware) from the signed,
  anchored `KeyRotation`/`KeyRevocation` events and merged most-restrictively, so a tampered manifest
  cannot revive a revoked key. See `docs/threat-model.md`; use `--anchored` for revocation-sensitive
  verification.
- Grandfathered (window-less) keys verify byte-identical to before.

## [2.0.0] - 2026-06-14

### Breaking
- **Verification is fail-closed.** `verify-release` returns `UNVERIFIED` (never `PASS`) for a
  self-signed, wrong-repo-signed, non-allowlisted-attestor, or failed-attestation release; strict
  `--anchored` fails when the on-chain anchor cannot be verified.
- **Tri-state exit codes:** PASS=0, FAIL=1, UNVERIFIED=3 (was: any failure = 1). Gate incrementally
  with `--fail-on <fail|unverified>` (default `unverified`).

### Security
- Repo-bound signer resolution (release keys resolve only from the releasing repo's `node.json`).
- Real XRPL anchor verification: trusted-account allowlist + `validated` + `tesSUCCESS` + on-chain
  memo binding; the Merkle root is recomputed from the manifest's pinned window.
- Bundled trusted-attestor allowlist floor — a fetched policy may narrow it but never widen it.

### Added
- `--local [dir]` offline verification (the documented flag is now implemented).
- `--format <text|json|sarif|markdown>` (`--json` is an alias for `--format json`).
- `verify-all` — batch verification from a manifest or the registry, with one ledger load.
- Every non-`pass` verdict carries a machine-readable `reason` + a human fix-hint.
- RFC-6962 (v2) Merkle verification, version-dispatched alongside legacy v1.

### Changed
- Docs use `npx @mcptoolshop/repomesh` — no clone required to verify a release.

## [1.1.0] - 2026-03-28

### Security
- Eliminated all command injection vectors (execSync → execFileSync with array args)
- Path traversal prevention on all user-controlled paths (resolve + startsWith)
- ReDoS-safe JSON extraction (regex replaced with lastIndexOf + slice)
- Added .gitignore entries for PEM key files
- CI workflows: explicit permissions, separated git commit/push steps

### Added
- `--quiet`, `--verbose`, `--debug`, `--no-color` global CLI flags
- `--json` output for `init` command
- `repomesh completion bash|zsh` for shell completion
- Env var overrides: `REPOMESH_LEDGER_URL`, `REPOMESH_MANIFESTS_URL`, `REPOMESH_FETCH_TIMEOUT`
- Attestor `--dry-run` flag
- Security verifier config file (`verifiers/security/config.json`)
- Profile override validation (prevents weakening regulated profiles)
- 58 tests across 3 suites (20 CLI + 27 ledger + 11 tools)

### Improved
- All JSON.parse calls wrapped in try-catch with descriptive errors
- Network retry feedback visible to users (not just debug mode)
- Progress indicators for all multi-step operations
- Actionable error hints (suggests next steps, not just failure messages)
- Fresh repo detection in `doctor` command
- Timeouts on XRPL (60s), HTTP (configurable), git clone (30s)
- Signal handlers for temp directory cleanup
- GitHub API retry with exponential backoff

## [1.0.0] - 2026-02-28

### Added

- `verify-release` — verify any release's trust chain from anywhere (no clone required)
- `verify-anchor` — verify XRPL anchor transactions
- `init` — one-command onboarding for repos joining the network
- `doctor` — diagnose a local repo's RepoMesh integration
- Remote verification via raw GitHub URLs (standalone mode)
- Local file access when run inside a RepoMesh checkout (dev mode)
- Packaged schemas, profiles, and workflow templates
