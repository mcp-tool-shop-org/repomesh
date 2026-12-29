# RepoMesh Verifier-Plugin Contract

How **check kinds**, **verifier nodes**, and **node-kind permissions** are configured and extended
across [`verifier.policy.json`](../verifier.policy.json) (validated against
[`schemas/verifier.policy.schema.json`](../schemas/verifier.policy.schema.json)),
[`schemas/event.schema.json`](../schemas/event.schema.json), and the published CLI's bundled trust
ceilings (`packages/repomesh-cli/src/remote-defaults.mjs`).

> **The one invariant: registered ≠ trusted.** Registering a check kind (or a verifier node) lets it
> *participate*. It does not, by itself, earn any trust credit. Credit requires a **trusted-set
> consensus pass** for that check. A registered-but-untrusted attestation scores zero; an
> *unregistered* kind scores zero and is flagged `registered: false`.

## The check-kinds registry

Each entry under `checks` declares one check kind (e.g. `license.audit`, `sbom.present`):

```jsonc
"security.scan": {
  "category": "assurance",                 // integrity | assurance (which score it contributes to)
  "weights": { "pass": 40, "warn": 20, "fail": 0 },  // points; integrity kinds declare only `pass`
  "mode": "trusted-set",                   // open | trusted-set
  "trustedNodes": [                        // (trusted-set) only these nodes' attestations count
    "mcp-tool-shop-org/repomesh",
    "mcp-tool-shop-org/repomesh-security-verifier"
  ],
  "quorum": 1,                             // agreeing trusted attestations required
  "conflictPolicy": "fail-wins",           // how to fold conflicting results (see conflictPolicies)
  "attestorGated": true                    // (integrity only) a release cannot self-grant this
}
```

- **`mode: open`** — any node may attest this kind; the result is folded by `conflictPolicy`.
- **`mode: trusted-set`** — only nodes in `trustedNodes` count. This is how *registered ≠ trusted* is
  enforced per-check: a node can attest, but unless it's in the set its attestation earns nothing.
- **`conflictPolicy`** — a name in the `conflictPolicies` map. `fail-wins` (any trusted `fail` →
  `fail`), `majority`, or `quorum-pass`.

### What is data-only vs. what requires schema and CLI updates

1. **Data-only via [`verifier.policy.json`](../verifier.policy.json) (no code change):**
   - Tuning scoring `weights`, `quorum`, `conflictPolicy`, `mode`, or `profileOverrides` for existing
     check kinds.
   - Narrowing `trustedAttestors`, `trustedRunAttestors`, or per-check `trustedNodes` (intersection
     against the CLI's bundled ceiling).
   - `registry-ci.yml` watches `verifier.policy.json`, so policy PRs trigger derived registry
     rebuilds automatically once `ledger-ci` passes.

2. **Adding a brand-new check kind (e.g. `sast.scan`) requires schema + policy + CLI ceiling updates:**
   - **Closed 16-value event schema enum:** [`schemas/event.schema.json`](../schemas/event.schema.json)
     (and its CLI mirror `packages/repomesh-cli/schemas/event.schema.json`) restricts
     `attestations[].type` to a closed 16-value enum:
     - Evidence/reports: `sbom`, `provenance`, `contract-report`, `policy-report`
     - Integrity checks: `sbom.present`, `provenance.present`, `signature.chain`
     - Assurance/network checks: `license.audit`, `security.scan`, `repro.build`, `policy.check`,
       `ledger.anchor`, `attestation.dispute`
     - Governance run attestations: `run.preregistered`, `run.outcome`, `cognate.root.anchored`
     Any new check kind (such as `sast.scan`) is rejected by `validate-ledger` until it is added to
     both event schema files.
   - **Policy entry & verifier manifest:** Register the verifier's `ledger/nodes/<org>/<repo>/node.json`,
     add it to `trustedAttestors`, and add the check entry under `checks` in `verifier.policy.json`.
   - **Published CLI ceilings (`packages/repomesh-cli/src/remote-defaults.mjs`):** The published CLI
     hardcodes non-widening ceilings so a remote `verifier.policy.json` can only narrow trust:
     - `BUNDLED_TRUSTED_ATTESTORS` (5 release/anchor attestor nodes)
     - `BUNDLED_TRUSTED_RUN_ATTESTORS` (`mcp-tool-shop-org/cognate`)
     - `BUNDLED_ATTESTOR_KINDS` (`attestor`, `registry`, `governance`)
     - `BUNDLED_CHECK_POLICIES` (the 6 release checks: `license.audit`, `security.scan`, `repro.build`,
       `sbom.present`, `provenance.present`, `signature.chain`). Any check kind absent from
       `BUNDLED_CHECK_POLICIES` fails closed to `{ mode: "trusted-set", trustedNodes: [] }` in the CLI.
     Therefore, onboarding a new external verifier node or check kind that third-party CLI users must
     trust requires updating `packages/repomesh-cli/src/remote-defaults.mjs` and publishing a new
     `@mcptoolshop/repomesh` CLI release.

## The node-kinds permission map

`nodeKinds` declares which **node kind** may sign which **event or run-attestation type**:

```jsonc
"nodeKinds": {
  "attestor":   { "canSign": ["AttestationPublished"] },
  "registry":   { "canSign": ["AttestationPublished", "PolicyViolation"] },
  "policy":     { "canSign": ["PolicyViolation"] },
  "governance": { "canSign": ["run.preregistered", "run.outcome", "cognate.root.anchored"] }
}
```

- A signer whose node `kind` is not permitted for the event type is rejected at validation. Absent
  `nodeKinds` falls back to the built-in map (`attestor`/`registry` → `AttestationPublished`,
  `policy`/`registry` → `PolicyViolation`).
- **`governance` node permissions & `trustedRunAttestors`:** A `governance` node (listed in both
  `trustedAttestors` and `trustedRunAttestors`, currently `mcp-tool-shop-org/cognate`) is strictly
  scoped to signing the three Cognate run attestation types (`run.preregistered`, `run.outcome`,
  `cognate.root.anchored`) carrying `sha256` digests and `urn:cognate:...` URIs. It may **never**
  sign `ReleasePublished`, release-assurance attestations, or XRPL anchor events, and every
  `run.outcome` must reference an already-present `run.preregistered` event on the ledger.

> **Bundled ceiling (CLI).** The published CLI carries non-removable bundled allowlists and check
> policies (`BUNDLED_TRUSTED_ATTESTORS`, `BUNDLED_TRUSTED_RUN_ATTESTORS`, `BUNDLED_ATTESTOR_KINDS`,
> `BUNDLED_CHECK_POLICIES` in `packages/repomesh-cli/src/remote-defaults.mjs`). A
> `verifier.policy.json` fetched from a remote source can only **narrow** trust via intersection,
> never widen it. Expanding trusted attestors, check kinds, or node kinds for third-party CLI
> verification deliberately requires a reviewed CLI release.

## Backward compatibility (v1 → v2)

`verifier.policy.json` is at `v: 2`. Every v2 field (`nodeKinds`, `scoreableResults`, per-check
`category` / `weights` / `attestorGated`) is **optional**: a v1 policy — or a v2 policy that omits a
field — resolves, *per field*, to the historical hardcoded default. The committed v2 policy's values
mirror those defaults exactly, so scoring and validation are byte-identical to pre-#7. The only hard
requirement the schema enforces is the `trustedAttestors` allowlist.

## See also

- [`verifier.policy.json`](../verifier.policy.json) — the live policy
- [Threat model](./threat-model.md) — trust boundaries, tamper-evidence, separation of duties
- [Verification guide](./verification.md) — how a consumer verifies a release
