# RepoMesh Roadmap

This roadmap describes what **RepoMesh** (`@mcptoolshop/repomesh`) intends to deliver over the next 12 months—and what remains explicitly out of scope.

## Current Baseline (`v2.5.4`)

- Append-only RFC 6962 release ledger (`ledger/events/events.jsonl`) with Ed25519 signature verification and TUF dual-key lifecycle controls.
- Multi-verifier trust scoring (`sbom.present`, `provenance.present`, `signature.chain`, `license.audit`, `security.scan`, `repro.build`) with D6 SHA-256 digest binding and per-verifier `REPOMESH_KEY_ID` attribution.
- XRPL Testnet anchoring (`anchor/xrpl`) with fail-closed testnet guard (`post-anchor.mjs`) and automated `xrpl-watch` drift monitoring (`rippled 3.5.0`).
- CI enforcement: strict ESLint 9 (`eslint.config.mjs`), per-file SPDX header gate (`scripts/check-spdx.mjs`), 10 `node --test` suites including 3 deterministic `fast-check` fuzz suites, and merged `c8` coverage floors (`>= 85%` lines, `>= 75%` branches).
- OpenSSF Best Practices Passing (`100%`), Silver (`98%`), and OSPS Baseline Level 2 (`95%`) posture.

## Near-Term (Q1–Q2 2027)

1. **Multi-Party External Witness Onboarding (`bus_factor >= 2`):**
   - Onboard at least one unaffiliated partner organization running an independent verifier node with operator-owned dual TUF Ed25519 keys per [docs/verifier-plugin-contract.md](docs/verifier-plugin-contract.md).
   - Raise `profileOverrides.regulated.<kind>.quorum` from `1` to `2` once two distinct operators are actively attesting.
2. **Signed Git Tags & Automated DCO Gate:**
   - Enable GPG/SSH-signed release tags (`version_tags_signed`) and automated commit sign-off verification (`OSPS-LE-01.01`) in `ledger-ci.yml`.
3. **Coverage Ratchet Toward Gold (`90%` lines / `80%` branches):**
   - Close remaining branch coverage gaps across `anchor/xrpl`, `attestor`, and `verifiers` to raise CI floors from `85% / 75%` to `90% / 80%`.

## Medium-Term (Q3–Q4 2027)

4. **VEX & SLSA v1.1 Attestation Integration:**
   - Support optional CycloneDX/OpenVEX non-exploitability feeds (`OSPS-VM-04.02`) alongside OSV vulnerability lookups in `verifiers/security`.
5. **Cryptographic Agility (`v2` Envelope Preparation):**
   - Formalize multi-algorithm signature/digest negotiation in `schemas/event.schema.json` so future post-quantum or alternative curves can roll out without breaking v1 ledger replay.
6. **Mainnet Anchor Readiness Review (Gated):**
   - Evaluate XRPL Mainnet anchoring only after multi-operator witness quorum is active and an independent external security audit signs off on key custody and fee/reserve governance.

## Explicit Non-Goals

- **Not a centralized SaaS database or hosted registry.** Ledger and registry state remain flat, git-reviewable, offline-verifiable artifacts.
- **Not a replacement for Attestia's event store.** RepoMesh tracks software release provenance and network trust; Attestia owns financial/domain event proofs.
- **No implicit trust on registration.** Adding a `node.json` manifest never grants trust score credit without trusted-set verifier consensus.
- **No telemetry or phone-home.** CLI and verifier tools never collect analytics or transmit operator metadata.
