# Contributing to RepoMesh

Thank you for contributing to **RepoMesh** (`@mcptoolshop/repomesh`).

## Prerequisites

- **Node.js** `>= 22`
- **npm** (lockfiles pinned at root, `ledger/`, and `anchor/xrpl/`)

## Local Setup & Verification

```bash
npm ci
npm --prefix anchor/xrpl ci
npm --prefix ledger ci
npm --prefix packages/repomesh-cli run build
npm run lint
node scripts/check-spdx.mjs
npm run test:coverage
npm --prefix ledger run validate:ledger
npx --yes @dogfood-lab/atlas@1.28.0 check
```

## Good First Issues & Onboarding External Nodes

- Look for issues labeled **`good first issue`** for self-contained starter tasks.
- To register a repository or onboard an external verifier/witness node, follow [docs/verifier-plugin-contract.md](docs/verifier-plugin-contract.md) and provision dual Ed25519 keys per TUF §6.1 (`npx @mcptoolshop/repomesh keygen` + `init --second-key`).

## Pull Request Guidelines

1. Keep changes focused and backed by unit or `fast-check` property tests.
2. Sign off commits with the Developer Certificate of Origin (`git commit -s`).
3. Ensure every new `.mjs` file starts with the standard Copyright + `SPDX-License-Identifier: MIT` header (or run `node scripts/check-spdx.mjs --write`).
4. Never commit private keys (`*.pem`), seeds, or secrets.
5. Follow the review checklist in [GOVERNANCE.md](GOVERNANCE.md).

## Security Vulnerabilities

Do **not** report security vulnerabilities via public GitHub issues. Follow [SECURITY.md](SECURITY.md) for private disclosure.
