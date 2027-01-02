// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// init — Generate onboarding files for a repo joining RepoMesh.
// Works standalone (from npm install) — uses packaged templates/profiles.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { clean } from "./log.mjs";
import { isSafeRepoId } from "./remote-defaults.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, "..");
const NODE_SCHEMA_PATH = path.join(PKG_ROOT, "schemas", "node.schema.json");
const KEY_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,118}[a-z0-9]$/;
const CAPABILITY_PATTERN = "^[a-z][a-z0-9-]*(\\.[a-z][a-z0-9-]*)*\\.v[0-9]+$";

// Normalize an arbitrary repo name into a schema-valid capability id matching
// ^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*\.v[0-9]+$ (mirrors tools/init-node.mjs).
export function normalizeCapability(repoName, version = 1) {
  let slug = String(repoName || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug || !/^[a-z]/.test(slug)) slug = `node-${slug}`.replace(/-+$/g, "");
  const v = Number.isInteger(version) && version >= 0 ? version : 1;
  return `${slug}.v${v}`;
}

// Normalize the default maintainer keyId derived from repoName so mixed-case or
// punctuation-heavy repo names still match node.schema.json's maintainer.keyId pattern.
export function normalizeDefaultKeyId(repoName, year = new Date().getFullYear()) {
  const keyIdSlug = String(repoName || "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "") || "node";
  return `ci-${keyIdSlug}-${year}`;
}

// Validate a node manifest against the packaged node.schema.json. Returns null when valid,
// or a human-readable error string describing schema violations.
export function validateNodeJson(nodeJson) {
  let schema;
  try {
    schema = JSON.parse(fs.readFileSync(NODE_SCHEMA_PATH, "utf8"));
  } catch (e) {
    console.error(`Warning: could not load node schema for validation (${e.message}); skipping schema check.`);
    return null;
  }
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  if (validate(nodeJson)) return null;
  return (validate.errors || [])
    .map(e => `${e.instancePath || "/"} ${e.message}`)
    .join("; ");
}

// Wrap console output through clean() for --no-color / NO_COLOR support.
function out(msg) { console.log(clean(msg)); }
function err(msg) { console.error(clean(msg)); }

// deriveKeygenAdvisory(node) — the TUF §6.1 separation-of-duties (SoD) recommendation.
//
// Trust-critical nodes SHOULD register >=2 maintainer keys so one key can sign the OTHER key's
// revocation (no single key is both the only signer and the only thing that can revoke itself —
// the untimed-key trust footgun). Single-key stays ALLOWED (node.schema.json maintainers minItems:1)
// — this is a clear ADVISORY, never a hard error.
//
// A REVOKED key does not count toward the threshold: a node with one active + one revoked key still
// has only ONE usable signer, so the advisory still fires.
//
// returns: { advise: boolean, activeKeyCount: number, message: string }
export function deriveKeygenAdvisory(node) {
  const maintainers = Array.isArray(node?.maintainers) ? node.maintainers : [];
  const active = maintainers.filter((m) => m && m.keyId && !m.revokedAt);
  const activeKeyCount = active.length;
  const advise = activeKeyCount < 2;
  const message = advise
    ? `⚠ Separation of duties (TUF §6.1): this node has ${activeKeyCount} active maintainer key${activeKeyCount === 1 ? "" : "s"}. ` +
      `Trust-critical nodes should register at least 2 keys so one can sign the other's revocation. ` +
      `Mint a second distinct key: npx @mcptoolshop/repomesh keygen --repo <org/repo>`
    : `✅ Separation of duties: ${activeKeyCount} active maintainer keys registered (>=2 recommended).`;
  return { advise, activeKeyCount, message };
}

export async function init({ repo, profile, dir, keyId, secondKey, secondKeyId, noPr, json }) {
  if (!isSafeRepoId(repo)) {
    console.error(`Error: --repo must be org/repo format (no path traversal). Got: "${repo || ""}". Example: mcp-tool-shop-org/my-tool`);
    process.exit(1);
  }
  const [org, repoName] = repo.split("/");

  const profileId = profile || "open-source";
  const validProfiles = ["baseline", "open-source", "regulated"];
  if (!validProfiles.includes(profileId)) {
    console.error(`Error: Invalid profile: ${profileId}. Choose: ${validProfiles.join(", ")}`);
    process.exit(1);
  }

  const target = dir || ".";
  const resolvedKeyId = keyId || normalizeDefaultKeyId(repoName);
  const ledger = "mcp-tool-shop-org/repomesh";

  if (!KEY_ID_PATTERN.test(resolvedKeyId)) {
    console.error(
      `Error: Invalid --key-id "${resolvedKeyId}". Must match ${KEY_ID_PATTERN} ` +
      `(lowercase alphanumerics plus . _ -, 2-120 chars, e.g. ${normalizeDefaultKeyId(repoName)}).`
    );
    process.exit(1);
  }

  if (!json) {
    out(`\nRepoMesh Init`);
    out(`  Repo:    ${repo}`);
    out(`  Profile: ${profileId}`);
    out(`  KeyId:   ${resolvedKeyId}`);
    out(`  Target:  ${path.resolve(target)}`);
    out('');
  }

  // 1. Generate keypair
  const keysDir = path.join(target, "repomesh-keys", `${org}-${repoName}`);
  fs.mkdirSync(keysDir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(keysDir, 0o700); } catch { /* non-POSIX */ }
  const privatePath = path.join(keysDir, "private.pem");
  const publicPath = path.join(keysDir, "public.pem");

  // Security: use Node.js crypto instead of shelling out to openssl (avoids command injection via paths)
  try {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const privatePem = privateKey.export({ type: "pkcs8", format: "pem" });
    const publicPem = publicKey.export({ type: "spki", format: "pem" });
    fs.writeFileSync(privatePath, privatePem, { encoding: "utf8", mode: 0o600 });
    try { fs.chmodSync(privatePath, 0o600); } catch { /* non-POSIX */ }
    fs.writeFileSync(publicPath, publicPem, "utf8");
    if (!json) out(`\u2705 Generated Ed25519 keypair in ${keysDir}`);
  } catch (e) {
    console.error(`Error: keypair generation failed: ${e.message}`);
    process.exit(2);
  }

  const publicKeyPem = fs.readFileSync(publicPath, "utf8").trim();

  // 2. Create node.json
  const nodeJsonPath = path.join(target, "node.json");
  let nodeJson;

  if (fs.existsSync(nodeJsonPath)) {
    if (!json) out(`\u2705 Existing node.json found, validating...`);
    try {
      nodeJson = JSON.parse(fs.readFileSync(nodeJsonPath, "utf8"));
    } catch (e) {
      console.error(`Error: Invalid JSON in ${nodeJsonPath}: ${e.message}`);
      process.exit(1);
    }
    const maintainer = nodeJson.maintainers?.find(m => m.keyId === resolvedKeyId);
    if (!maintainer) {
      nodeJson.maintainers = nodeJson.maintainers || [];
      nodeJson.maintainers.push({ name: org, keyId: resolvedKeyId, publicKey: publicKeyPem, contact: "" });
      fs.writeFileSync(nodeJsonPath, JSON.stringify(nodeJson, null, 2) + "\n", "utf8");
      if (!json) out(`  Added maintainer with keyId=${resolvedKeyId}`);
    }
  } else {
    const capability = normalizeCapability(repoName, 1);
    const schemaSlug = capability.replace(/\.v\d+$/, "");
    nodeJson = {
      id: repo,
      kind: "compute",
      description: `${repo} \u2014 RepoMesh node (edit this description)`,
      provides: [capability],
      consumes: [],
      interfaces: [{ name: `${repoName}-cli`, version: "v1", schemaPath: `./schemas/${schemaSlug}.v1.json` }],
      invariants: { deterministicBuild: true, signedReleases: true, semver: true, changelog: true },
      maintainers: [{ name: org, keyId: resolvedKeyId, publicKey: publicKeyPem, contact: "" }],
    };
    const validationError = validateNodeJson(nodeJson);
    if (validationError) {
      console.error(
        `Error: Generated node.json is schema-invalid and was NOT written: ${validationError}\n` +
        `  Hint: capability ids must match ${CAPABILITY_PATTERN}.`
      );
      process.exit(1);
    }
    fs.writeFileSync(nodeJsonPath, JSON.stringify(nodeJson, null, 2) + "\n", "utf8");
    if (!json) {
      out(`\u2705 Created node.json (schema-valid)`);
      out(`  \u2192 Edit the "description", "provides", and "interfaces" fields`);
    }
  }

  // 2a. Optional SECOND key (separation of duties, TUF §6.1). Mints a DISTINCT ed25519 key and
  // registers it as a second maintainer so one key can sign the other's revocation. The second
  // private key is written into the SAME gitignored keys dir (repomesh-keys/, added to .gitignore
  // in step 7) with 0600 perms — never to a git-tracked path.
  let secondKeyResult = null;
  if (secondKey) {
    const { generateKeyMaterial } = await import("./key/keygen.mjs");
    // Default keyId derived + distinct from the first; explicit --second-keyid wins.
    const mat = generateKeyMaterial({ repo, keyId: secondKeyId, name: org, suffix: "signer-b" });
    if (nodeJson.maintainers?.some(m => m.keyId === mat.keyId)) {
      console.error(`Error: --second-keyid "${mat.keyId}" already exists in node.json maintainers (must be DISTINCT).`);
      process.exit(2);
    }
    nodeJson.maintainers = nodeJson.maintainers || [];
    nodeJson.maintainers.push(mat.maintainer);
    fs.writeFileSync(nodeJsonPath, JSON.stringify(nodeJson, null, 2) + "\n", "utf8");
    const secondPrivPath = path.join(keysDir, `private.${mat.keyId}.pem`);
    fs.writeFileSync(secondPrivPath, mat.privateKey + "\n", { encoding: "utf8", mode: 0o600 });
    try { fs.chmodSync(secondPrivPath, 0o600); } catch { /* non-POSIX */ }
    secondKeyResult = { keyId: mat.keyId, privatePath: secondPrivPath };
    if (!json) {
      out(`✅ Registered SECOND maintainer key (separation of duties): keyId=${mat.keyId}`);
      out(`  Private key -> ${secondPrivPath} (gitignored, 0600). Move it to a SEPARATE secret store from the first.`);
    }
  }

  // 2b. Separation-of-duties advisory (TUF §6.1) — surfaced after node.json is settled so it
  // reflects the actual registered key count (a single-key node gets the >=2-key recommendation).
  const sod = deriveKeygenAdvisory(nodeJson);
  if (!json && sod.advise) {
    err('');
    err(sod.message);
  }

  // 3. Create profile + overrides
  const profileJsonPath = path.join(target, "repomesh.profile.json");
  fs.writeFileSync(profileJsonPath, JSON.stringify({ profileId, profileVersion: "v1", overridesPath: "repomesh.overrides.json" }, null, 2) + "\n", "utf8");
  if (!json) out(`\u2705 Created repomesh.profile.json (profile: ${profileId})`);

  const overridesJsonPath = path.join(target, "repomesh.overrides.json");
  if (!fs.existsSync(overridesJsonPath)) {
    fs.writeFileSync(overridesJsonPath, "{}\n", "utf8");
    if (!json) out(`\u2705 Created repomesh.overrides.json (empty)`);
  }

  // 4. Create broadcast workflow from packaged template
  const workflowDir = path.join(target, ".github", "workflows");
  const workflowPath = path.join(workflowDir, "repomesh-broadcast.yml");
  const templatePath = path.join(PKG_ROOT, "templates", "repomesh-broadcast.yml");

  // Security: validate values before injecting into YAML template (prevents template injection)
  const safePattern = /^[a-zA-Z0-9._/-]+$/;
  if (!safePattern.test(resolvedKeyId)) {
    console.error(`Error: keyId contains invalid characters: ${resolvedKeyId}`);
    process.exit(1);
  }
  if (!safePattern.test(ledger)) {
    console.error(`Error: ledger contains invalid characters: ${ledger}`);
    process.exit(1);
  }

  let workflowContent;
  if (fs.existsSync(templatePath)) {
    workflowContent = fs.readFileSync(templatePath, "utf8");
    workflowContent = workflowContent.replace(/REPOMESH_KEY_ID:\s*"[^"]*"/, () => `REPOMESH_KEY_ID: "${resolvedKeyId}"`);
    workflowContent = workflowContent.replace(/REPOMESH_LEDGER_REPO:\s*"[^"]*"/, () => `REPOMESH_LEDGER_REPO: "${ledger}"`);
  } else {
    workflowContent = generateMinimalBroadcast(resolvedKeyId, ledger);
  }

  fs.mkdirSync(workflowDir, { recursive: true });
  fs.writeFileSync(workflowPath, workflowContent, "utf8");
  if (!json) out(`\u2705 Created .github/workflows/repomesh-broadcast.yml`);

  // 5. Print secrets checklist
  const privateKeyPem = fs.readFileSync(privatePath, "utf8").trim();
  if (!json) {
    err('\n\u26A0 SECURITY: The private key below is shown ONCE. Save it securely. DO NOT commit or share it.\n');
    out(`\n${"=".repeat(60)}`);
    out(`  ADD THESE SECRETS TO ${repo}`);
    out(`${"=".repeat(60)}`);
    out(`\n  Secret 1: REPOMESH_SIGNING_KEY`);
    out(`  Value:\n\n  ${privateKeyPem.split("\n").join("\n  ")}\n`);
    out(`  Secret 2: REPOMESH_LEDGER_TOKEN`);
    out(`  Value: GitHub PAT (fine-grained) with these scopes on ${ledger}:`);
    out(`    Required scopes: repo (Full control), workflow (Update workflows), read:org`);
    out(`    \u2022 Contents: Read and write`);
    out(`    \u2022 Pull requests: Read and write`);
    out(`\n  Create at: https://github.com/settings/tokens?type=beta`);
    out(`${"=".repeat(60)}`);
    err('TIP: Add your keys directory to .gitignore immediately.');
  }

  // 6. Register (PR) — only if not --no-pr and gh is available
  if (!noPr && !json) {
    out(`\n\u2192 To register with the RepoMesh network, open a PR adding your node manifest to:`);
    out(`  ledger/nodes/${org}/${repoName}/node.json`);
    out(`  ledger/nodes/${org}/${repoName}/repomesh.profile.json`);
    out(`\n  Or run from inside a RepoMesh checkout:`);
    out(`  node tools/repomesh.mjs register-node --repo ${repo} --node-json ${nodeJsonPath}`);
  }

  // 7. .gitignore for private keys
  const gitignorePath = path.join(target, ".gitignore");
  const gitignoreEntry = "repomesh-keys/";
  if (fs.existsSync(gitignorePath)) {
    const content = fs.readFileSync(gitignorePath, "utf8");
    if (!content.includes(gitignoreEntry)) {
      fs.appendFileSync(gitignorePath, `\n# RepoMesh private keys (NEVER commit)\n${gitignoreEntry}\n`, "utf8");
      if (!json) out(`\u2705 Added repomesh-keys/ to .gitignore`);
    }
  } else {
    fs.writeFileSync(gitignorePath, `# RepoMesh private keys (NEVER commit)\n${gitignoreEntry}\n`, "utf8");
    if (!json) out(`\u2705 Created .gitignore with repomesh-keys/`);
  }

  // 8. Next steps or JSON summary
  if (json) {
    console.log(JSON.stringify({
      repo,
      profile: profileId,
      keyId: resolvedKeyId,
      nodeJsonPath: path.resolve(nodeJsonPath),
      keyCount: sod.activeKeyCount,
      sodAdvisory: sod.advise,
      secondKeyId: secondKeyResult ? secondKeyResult.keyId : null,
      secondKeyPrivatePath: secondKeyResult ? path.resolve(secondKeyResult.privatePath) : null,
    }));
  } else {
    out(`\n${"=".repeat(60)}`);
    out(`  NEXT STEPS`);
    out(`${"=".repeat(60)}`);
    out(`  1. Add the two secrets above to ${repo}`);
    out(`  2. Edit node.json: description, provides, interfaces`);
    out(`  3. Commit: git add node.json repomesh.profile.json repomesh.overrides.json .github/workflows/repomesh-broadcast.yml`);
    out(`  4. Cut a release (e.g., v1.0.0)`);
    out(`  5. Trust converges automatically within one attestor cycle`);
    out(`\n  Check trust:`);
    out(`    npx @mcptoolshop/repomesh verify-release --repo ${repo} --version 1.0.0`);
    out(`${"=".repeat(60)}\n`);
  }
}

function generateMinimalBroadcast(keyId, ledgerRepo) {
  return `# RepoMesh Broadcast — Release -> Ledger PR
# Generated by: npx @mcptoolshop/repomesh init
name: repomesh-broadcast

on:
  release:
    types: [published]

env:
  REPOMESH_KEY_ID: "${keyId}"
  REPOMESH_LEDGER_REPO: "${ledgerRepo}"

jobs:
  broadcast:
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npm run build
      - name: Hash artifacts
        run: |
          mkdir -p /tmp/repomesh
          sha256sum package.json > /tmp/repomesh/artifact-hashes.txt
      - name: Generate SBOM
        run: |
          rm -f /tmp/repomesh/sbom.json /tmp/repomesh/sbom-hash.txt
          if (npm sbom --sbom-format cyclonedx > /tmp/repomesh/sbom.json && [ -s /tmp/repomesh/sbom.json ]) || (npm sbom --workspaces --sbom-format cyclonedx > /tmp/repomesh/sbom.json && [ -s /tmp/repomesh/sbom.json ]); then
            sha256sum /tmp/repomesh/sbom.json | awk '{print $1}' > /tmp/repomesh/sbom-hash.txt
          else
            rm -f /tmp/repomesh/sbom.json /tmp/repomesh/sbom-hash.txt
            echo "::warning::SBOM generation failed; omitting SBOM attestation instead of fabricating an empty SBOM." >&2
          fi
      - name: Broadcast to ledger
        env:
          SIGNING_KEY: \${{ secrets.REPOMESH_SIGNING_KEY }}
          GH_TOKEN: \${{ secrets.REPOMESH_LEDGER_TOKEN }}
        run: echo "See templates/repomesh-broadcast.yml for full implementation"
`;
}
