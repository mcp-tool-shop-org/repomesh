# repomesh: how it works

Mapped at 2027-01-02 from commit 6dd020f by Atlas 1.28.0.

## What this is

18 parts, mostly JavaScript (221 files), Astro (3), CSS (3), TypeScript (3) and shell (1). Work enters through 12 doors; the busiest is ledger-ci, which reaches 11 parts. It publishes @mcptoolshop/repomesh to npm and a container image. It deploys a site to GitHub Pages. People run repomesh. People import @mcptoolshop/repomesh. Other repositories use the RepoMesh verify-release action.

## What changed since 2027-01-02 (63072cb)

- .github/workflows/repomesh-broadcast.yml is now also read by verifiers/tests/wave-aw-repro-network-and-sbom.test.mjs.
- packages/repomesh-cli/ is now also read by verifiers/tests/wave-aw-repro-network-and-sbom.test.mjs.
- packages/repomesh-cli/src/init.mjs is now also read by verifiers/tests/wave-aw-repro-network-and-sbom.test.mjs.
- And 3 more new writers and readers of places.
- 1 file added and 8 changed content, across 5 parts.

## What comes in

1. **ledger-ci.** On a pull request; on a push to main touching 18 paths; or by hand. Runs ledger/scripts/validate-ledger.mjs, packages/repomesh-cli/scripts/build.mjs, scripts/check-spdx.mjs and 147 more; checks anchor/, attestor/, eslint.config.mjs and 191 more.
2. **Release.** When a release is published; or by hand. Runs packages/repomesh-cli/scripts/build.mjs; packs anchor/xrpl/config.json, anchor/xrpl/package-lock.json, anchor/xrpl/package.json and 78 more into an image. On a release event, it also runs packages/repomesh-cli/tests/.
3. **anchor-xrpl.** On a schedule (`0 0 * * 1`), Monday at 00:00 UTC; or by hand. Runs anchor/xrpl/scripts/compute-root.mjs, anchor/xrpl/scripts/emit-anchor-event.mjs, packages/repomesh-cli/scripts/build.mjs and 3 more; packs anchor/xrpl/config.json, anchor/xrpl/package-lock.json, anchor/xrpl/package.json and 78 more into an image.
4. **attestor-ci.** On a schedule (`0 6 * * 1`), Monday at 06:00 UTC; or by hand. Runs anchor/xrpl/scripts/compute-root.mjs, attestor/scripts/attest-release.mjs, policy/scripts/check-policy.mjs and 5 more; checks LICENSE.
5. **pages-ci.** On a pull request to main touching 6 paths; on a push to main touching 6 paths; or by hand. Runs pages/build-metrics.mjs, pages/build-pages.mjs, pages/build-stats.mjs and 7 more.
6. **registry-ci.** When the workflow ledger-ci completes; or by hand. Runs registry/scripts/build-anchors.mjs, registry/scripts/build-badges.mjs, registry/scripts/build-dependencies.mjs and 4 more.
7. **xrpl-watch.** On a schedule (`0 12 * * 1`), Monday at 12:00 UTC; or by hand. Runs anchor/xrpl/scripts/watch.mjs.
8. **repomesh-broadcast.** When a release is published; or by hand. Runs packages/repomesh-cli/scripts/build.mjs.
9. **OpenSSF Scorecard.** On a `branch_protection_rule` event; on a schedule (`23 20 * * 5`), Friday at 20:23 UTC; or by hand. Runs no file this map can see.
10. **@mcptoolshop/repomesh** (the package people import). Loads packages/repomesh-cli/dist/index.d.ts, built from a source this map cannot place.
11. **RepoMesh verify-release** (an action other repositories use). Runs no file this map can see.
12. **repomesh** (a command people run). Runs packages/repomesh-cli/dist/cli.mjs, built from a source this map cannot place.

## What happens through ledger-ci

1. The workflow runs ledger/scripts/validate-ledger.mjs and ledger/tests/ in ledger, packages/repomesh-cli/scripts/build.mjs and packages/repomesh-cli/tests/ in repomesh-cli, scripts/check-spdx.mjs and scripts/tests/ in scripts, anchor/xrpl/tests/ in anchor, attestor/tests/ in attestor, and 71 files in 5 more parts; it checks anchor/ in anchor, attestor/ in attestor, ledger/ in ledger, pages/ in pages, policy/ in policy, and 163 files in 6 more parts.
   1. Inside ledger/scripts/validate-ledger.mjs, `resolveTrustedKey` does, in order: `path-safety.mjs` (verifiers, 4 steps) and `canNodeSignAttestations`.
2. It writes to ledger/events/events.jsonl, packages/repomesh-cli/profiles/, packages/repomesh-cli/schemas/, packages/repomesh-cli/templates/, registry/anchors.json, registry/capabilities.json, registry/nodes.json and registry/trust.json.
3. It also writes to packages/repomesh-cli/dist/ and pages/out/, which are not tracked.
4. It runs git.

## Who reads the results

- **ledger/events/events.jsonl** is read by .github/workflows/repomesh-broadcast.yml, anchor/xrpl/scripts/compute-root.mjs, anchor/xrpl/scripts/verify-anchor.mjs, attestor/scripts/attest-release.mjs, ledger/scripts/validate-ledger.mjs, ledger/scripts/verify-release.mjs, packages/repomesh-cli/src/verify/verify-all.mjs, pages/build-status.mjs, policy/scripts/check-policy.mjs, registry (4 files), scripts/ci/event-path-guard.mjs and tools/verify-release.mjs, and by 10 tests.
- **packages/repomesh-cli/** is read by 6 tests.
- **registry/** is read by packages/repomesh-cli/src/verify/verify-all.mjs, pages (5 files), scripts/ci/event-path-guard.mjs and scripts/verify.sh (found by text), and by 3 tests.

## The other doors

**Release** runs packages/repomesh-cli/scripts/build.mjs, packs anchor/xrpl/config.json, anchor/xrpl/package-lock.json, anchor/xrpl/package.json and 78 more into an image, runs packages/repomesh-cli/tests/ on a release event, reaches ledger, pages, registry, tools and verifiers, writes to packages/repomesh-cli/profiles/, packages/repomesh-cli/schemas/ and packages/repomesh-cli/templates/, and to packages/repomesh-cli/dist/, which is not tracked, writes to ledger/events/events.jsonl on a release event, publishes a container image, and publishes @mcptoolshop/repomesh to npm on a release event.

**anchor-xrpl** runs anchor/xrpl/scripts/compute-root.mjs, anchor/xrpl/scripts/emit-anchor-event.mjs, packages/repomesh-cli/scripts/build.mjs and 3 more, packs anchor/xrpl/config.json, anchor/xrpl/package-lock.json, anchor/xrpl/package.json and 78 more into an image, reaches ledger, pages, tools and verifiers, writes to anchor/xrpl/manifests/, ledger/events/events.jsonl, packages/repomesh-cli/profiles/, packages/repomesh-cli/schemas/, packages/repomesh-cli/templates/, registry/anchors.json, registry/capabilities.json, registry/nodes.json, registry/trust.json and registry/verifiers.json, and to anchor/xrpl/partition-root.json and packages/repomesh-cli/dist/, which are not tracked, commits anchor/xrpl/manifests/*.json, ledger/events/events.jsonl, registry/anchors.json, registry/trust.json and registry/verifiers.json, then pushes to a branch for review, never to main, opens an issue when it fails, and opens a pull request.

**attestor-ci** runs anchor/xrpl/scripts/compute-root.mjs, attestor/scripts/attest-release.mjs, policy/scripts/check-policy.mjs and 5 more, checks LICENSE, reaches ledger, writes to anchor/xrpl/manifests/, ledger/events/events.jsonl, registry/anchors.json, registry/capabilities.json, registry/nodes.json, registry/trust.json and registry/verifiers.json, and to anchor/xrpl/partition-root.json, which is not tracked, commits anchor/xrpl/manifests/all.json, ledger/events/events.jsonl, registry/trust.json and registry/verifiers.json, then pushes to a branch for review, never to main, runs git, opens an issue when it fails, and opens a pull request.

**pages-ci** runs pages/build-metrics.mjs, pages/build-pages.mjs, pages/build-stats.mjs and 7 more, reaches anchor, ledger and verifiers, writes to registry/anchors.json, registry/capabilities.json, registry/nodes.json and registry/trust.json, and to pages/out/, registry/metrics.json, registry/timeline.json and 2 more places, which are not tracked, and deploys the site on a push to main or by hand.

**registry-ci** runs registry/scripts/build-anchors.mjs, registry/scripts/build-badges.mjs, registry/scripts/build-dependencies.mjs and 4 more, reaches ledger and verifiers, writes to registry/anchors.json, registry/capabilities.json, registry/dependencies.json, registry/nodes.json, registry/trust.json and registry/verifiers.json, commits registry/anchors.json, registry/badges/ (written by people), registry/capabilities.json, registry/dependencies.json, registry/nodes.json, registry/snippets/ (written by people), registry/trust.json and registry/verifiers.json, then pushes to a branch for review, never to main, and opens a pull request.

**xrpl-watch** runs anchor/xrpl/scripts/watch.mjs, reaches repomesh-cli, and opens an issue.

**repomesh-broadcast** runs packages/repomesh-cli/scripts/build.mjs, writes to packages/repomesh-cli/profiles/, packages/repomesh-cli/schemas/ and packages/repomesh-cli/templates/, and to packages/repomesh-cli/dist/, which is not tracked, commits into a clone of mcp-tool-shop-org/repomesh and pushes there, uploads attestation.sigstore.json, provenance.json, sbom.json and files named at run time to the release, and opens a pull request.

**OpenSSF Scorecard** runs no file this map can see and uploads a SARIF report to code scanning.

**@mcptoolshop/repomesh** (the package people import) loads packages/repomesh-cli/dist/index.d.ts, built from a source this map cannot place.

**RepoMesh verify-release** (an action other repositories use) runs no file this map can see and uploads a SARIF report to code scanning.

**repomesh** (a command people run) runs packages/repomesh-cli/dist/cli.mjs, built from a source this map cannot place.

## What breaks what

- **verifiers** is imported by 5 parts (anchor, attestor, ledger, registry, tools), and by 1 more only from tests; it sits on the path of 6 doors.
- **anchor** is imported by 2 parts (pages, tools), and by 1 more only from tests; it sits on the path of 6 doors.
- **repomesh-cli** is imported by 2 parts (anchor, tools), and by 2 more only from tests; it sits on the path of 5 doors.
- **ledger** is imported by 1 part (registry), and by 1 more only from tests; it sits on the path of 6 doors.
- **registry** is run as a child process by 2 parts (repomesh-cli, tools) and sits on the path of 6 doors.
- **pages** is run as a child process by 2 parts (repomesh-cli, tools) and sits on the path of 4 doors.
- **ledger/events/events.jsonl** is written by .github, attestor and repomesh-cli, and read by .github, anchor, attestor, ledger, pages, policy, registry, repomesh-cli, scripts and tools, and by 9 tests; a hand edit reaches every reader.
- **registry/trust.json** is written by verifiers and read by pages, registry, repomesh-cli, scripts and verifiers, and by 1 test; a hand edit reaches every reader.

## What tends to change together

- **packages/repomesh-cli/src/verify/key-window.mjs** and **verifiers/lib/key-window.mjs** changed together in 5 of 5 commits, and the repomesh-cli part and the verifiers part import each other.
- **registry/scripts/build-trust.mjs** and **tools/verify-release.mjs** changed together in 5 of 5 commits, and the tools part imports the registry part.
- **packages/repomesh-cli/src/remote-defaults.mjs** and **packages/repomesh-cli/src/verify/verify-release.mjs** changed together in 5 of 7 commits, inside the repomesh-cli part.
- **packages/repomesh-cli/src/verify/key-window.mjs** and **packages/repomesh-cli/src/verify/verify-release.mjs** changed together in 5 of 7 commits, inside the repomesh-cli part.
- **packages/repomesh-cli/src/verify/verify-release.mjs** and **registry/scripts/build-trust.mjs** changed together in 5 of 7 commits, though neither part imports the other.

Confidence is low: fewer than 25 source files reach 10 revisions in the window.

Window: 180 days; a pair counts from 3 shared commits, since 0 source files reach 10 revisions; the floor rises to 10 when 25 do.

## What no test touches

Every code part is imported by at least one test.

## Written but never read

- **registry/capabilities.json** is written by verifiers/lib/common.mjs and read by nothing else in this repository.
- **registry/dependencies.json** is written by registry/scripts/build-dependencies.mjs and read by nothing else in this repository.

## Helpers that look duplicated

These are candidates from names and call order, not a judgement.

- **__deriveLegacyForTests** is exported by packages/repomesh-cli/src/verify/key-window.mjs (repomesh-cli) and verifiers/lib/key-window.mjs (verifiers); the two look alike.
- **createAnchorTrustContext** is exported by packages/repomesh-cli/src/verify/key-window.mjs (repomesh-cli) and verifiers/lib/key-window.mjs (verifiers); the two look alike.
- **deriveKeyWindowConstraints** is exported by packages/repomesh-cli/src/verify/key-window.mjs (repomesh-cli) and verifiers/lib/key-window.mjs (verifiers); the two look alike.
- **isBundledTrustedAnchorEvent** is exported by packages/repomesh-cli/src/verify/key-window.mjs (repomesh-cli) and verifiers/lib/key-window.mjs (verifiers); the two look alike.
- **isKeyValidForSignature** is exported by packages/repomesh-cli/src/verify/key-window.mjs (repomesh-cli) and verifiers/lib/key-window.mjs (verifiers); the two look alike.

And 14 more pairs.

## Generated, never hand-edited

- **anchor/xrpl/manifests/** is written by anchor/xrpl/scripts/compute-root.mjs.
- **anchor/xrpl/manifests/all.json** is written by .github/workflows/attestor-ci.yml.
- **ledger/events/events.jsonl** is written by .github/workflows/anchor-xrpl.yml, .github/workflows/attestor-ci.yml, attestor/scripts/emit-key-event.mjs and packages/repomesh-cli/src/key/rotate-revoke.mjs.
- **packages/repomesh-cli/profiles/** is written by packages/repomesh-cli/scripts/build.mjs.
- **packages/repomesh-cli/schemas/** is written by packages/repomesh-cli/scripts/build.mjs.
- **packages/repomesh-cli/templates/** is written by packages/repomesh-cli/scripts/build.mjs.
- **registry/anchors.json** is written by verifiers/lib/common.mjs.
- **registry/capabilities.json** is written by verifiers/lib/common.mjs.
- **registry/dependencies.json** is written by registry/scripts/build-dependencies.mjs.
- **registry/nodes.json** is written by verifiers/lib/common.mjs.
- **registry/trust.json** is written by verifiers/lib/common.mjs.
- **registry/verifiers.json** is written by registry/scripts/build-verifiers.mjs.

## Hand-authored

People write .github/, assets/, docs/, profiles/, the repository root, schemas/, scripts/, site/ and templates/; 8 writes with paths built at run time may land here.

## Where to start

.github/workflows/ledger-ci.yml → ledger/scripts/validate-ledger.mjs → verifiers/lib/path-safety.mjs

Read those in order to follow one pull request end to end.

## What this map cannot see

- 109 imports could not be resolved: `attestor/tests/emit-key-event.test.mjs` imports a path built at run time, twice; `packages/repomesh-cli/tests/anchor-leaf-window.test.mjs` imports a path built at run time; `packages/repomesh-cli/tests/anchor-prev-chain.test.mjs` imports a path built at run time, twice; and 104 more.
- 8 writes and 40 reads use paths built at run time and are not named here.
- 23 writes go to places this repository does not track, so they are not listed as generated.
- 57 writes and 178 reads go to a path their caller passes, not to this repository.
- 2 writes and 11 reads go to the directory the command is run in (.repomesh-tmp, anchor/ and ledger/) or a path their caller passes, not to this repository.
- 10 reads go to the directory the command is run in, not to this repository.
- 8 reads go to a temporary directory, not to this repository.
- 28 commands are built at run time and not followed, 26 of them in tests.
- Readers marked (found by text) come from scanning unparsed files.
- Statistics confidence is low: fewer than 25 source files reach 10 revisions in the window.

Regenerate with `npx --yes @dogfood-lab/atlas map`.
