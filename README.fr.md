<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/repomesh/readme.png" width="500" alt="RepoMesh">
</p>

<p align="center">
  <a href="https://github.com/mcp-tool-shop-org/repomesh/actions/workflows/ledger-ci.yml"><img src="https://github.com/mcp-tool-shop-org/repomesh/actions/workflows/ledger-ci.yml/badge.svg" alt="Ledger CI"></a>
  <a href="https://github.com/mcp-tool-shop-org/repomesh/actions/workflows/registry-ci.yml"><img src="https://github.com/mcp-tool-shop-org/repomesh/actions/workflows/registry-ci.yml/badge.svg" alt="Registry CI"></a>
  <a href="https://www.npmjs.com/package/@mcptoolshop/repomesh"><img src="https://img.shields.io/npm/v/@mcptoolshop/repomesh" alt="npm version"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/mcp-tool-shop-org/repomesh"><img src="https://api.scorecard.dev/projects/github.com/mcp-tool-shop-org/repomesh/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/17688"><img src="https://www.bestpractices.dev/projects/17688/badge" alt="OpenSSF Best Practices"></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License"></a>
  <a href="https://mcp-tool-shop-org.github.io/repomesh/"><img src="https://img.shields.io/badge/Trust_Index-live-blue" alt="Trust Index"></a>
  <a href="https://mcp-tool-shop-org.github.io/repomesh/"><img src="https://img.shields.io/badge/Landing_Page-live-blue" alt="Landing Page"></a>
</p>

Publiez le grand livre et l’horloge de confiance ancrée sur XRPL pour un réseau de référentiels : événements signés, manifestes de nœuds et vérification. Séparez-le du magasin d’événements d’Attestia.

## Place dans le système

Attestia, Cognate et RepoMesh sont trois produits.

**RepoMesh** est le réseau de publication : événements signés, manifestes de nœuds et une horloge de confiance ancrée sur XRPL. Il conserve son propre grand livre RFC 6962.

**Attestia** prouve qu’un événement, une transaction ou une transition d’état s’est produit, et lie cette preuve à une chaîne. Le domaine qu’il prend en charge est la vérité financière : coffre-fort personnel, trésorerie d’organisation et registrum. Ses preuves Merkle ne sont pas ce grand livre.

**Cognate** est le domaine de gouvernance de l’IA sur le magasin d’événements et les preuves Merkle d’Attestia. Il appelle RepoMesh lorsqu’il a besoin qu’une publication soit vérifiée. Il ne conserve pas un deuxième magasin d’événements et n’utilise pas l’arbre Merkle d’Attestia pour ce réseau.

## Quoi de neuf dans les versions 2.4 et 2.5

**Version 2.5.4.**

- **2.5.4 : linting strict, fuzzing, seuils de couverture et gouvernance SPDX.** Ajout d’un ESLint 9 (`eslint.config.mjs`, 0 erreurs/avertissements), 3 suites de fuzzing déterministes `fast-check` (`ledger-schema`, `crypto-merkle`, `policy-scoring`), fusion de `c8` V8 seuils de couverture (`>= 85%` lignes, `>= 75%` branches dans les 10 suites de tests / 1 152 tests), application par fichier de l’en-tête SPDX (`scripts/check-spdx.mjs`), liaison du hachage D6 `sha256` dans les modèles de diffusion, gestion de la récupération de SBOM `STGB-VER-004` et `MAINTAINERS.md` / `GOVERNANCE.md` / `CONTRIBUTING.md` / `ROADMAP.md`.
- **2.5.2–2.5.3 : OpenSSF Scorecard et renforcement de la chaîne d’approvisionnement.** Tous les GitHub Actions sont fixés à des SHA de 40 caractères, le `permissions: {}` de niveau supérieur est limité dans chaque flux de travail, le hachage de l’image de base `Dockerfile` est fixé, la provenance de la construction Sigstore SLSA est activée (`actions/attest-build-provenance`) et le badge OpenSSF des meilleures pratiques est publié (`#17688`).
- **2.5.1 : renforcement de la vérification.** Lorsqu’un vérificateur signe plus d’un verdict pour la même vérification, chaque consommateur sélectionne désormais le dernier en fonction de la position dans le grand livre, et non en fonction de l’horodatage du signataire. Un `verifier.policy.json` manquant ou malformé entraîne désormais un échec, et tout type de vérification que la stratégie ne reconnaît pas est traité comme étant terminé dans tous les modes.
- **2.5.0 : l’échec de la publication d’un ancrage entraîne un arrêt.** `post-anchor.mjs` refuse de publier et n’ouvre aucune connexion, à moins que la configuration n’indique `testnet` et que l’URL WebSocket soit un point de terminaison de testnet connu. Une simple variable d’environnement ne peut pas modifier la publication vers le réseau principal. Voir [Ancrage XRPL (garde du testnet)](#ancrage-xrpl-testnet-guard).
- **2.5.0 : une porte de test obligatoire.** `validate-ledger` et `test` sont des vérifications obligatoires sur `main`, et `registry-ci.yml` ne s’exécute désormais qu’après que `ledger-ci` a réussi sur `main`.
- **2.4.0 : exécution des attestations à partir de Cognate.** Le grand livre accepte trois nouveaux types d’attestation, `run.preregistered`, `run.outcome` et `cognate.root.anchored`, chacun avec un hachage `sha256` et un URI `urn:cognate:...`. Seul un nœud `governance` sur `trustedAttestors` et `trustedRunAttestors` (aujourd’hui, `mcp-tool-shop-org/cognate`) peut les signer, et il ne peut rien d’autre. Chaque `run.outcome` doit faire référence à un événement `run.preregistered` déjà présent dans le grand livre.
- **2.4.0 : le contrat de signature est vérifié.** Une signature Ed25519 doit porter sur les 32 octets bruts de `canonicalHash`. Le validateur nomme et refuse une signature effectuée sur le texte JSON canonique ou sur la chaîne hexadécimale de 64 caractères.

Voir [CHANGELOG.md](CHANGELOG.md) pour la liste complète.

## Qu’est-ce que c’est ?

RepoMesh transforme un ensemble de référentiels en un réseau coopératif. Chaque référentiel est un **nœud** avec :

- Un **manifeste** (`node.json`) qui déclare ce qu’il fournit et consomme
- Des **événements signés** diffusés vers un grand livre en annexe
- Un **registre** qui indexe tous les nœuds et toutes les capacités
- Un **profil** qui définit ce que signifie « terminé » pour la confiance

Aujourd’hui, une seule organisation GitHub, mcp-tool-shop-org, exploite le journal, les attestateurs, la vérification de la stratégie et l’ancrage XRPL. Sept nœuds enregistrés ne représentent pas sept opérateurs. Un témoin indépendant serait une partie que cette organisation n’exploite pas.

Le réseau applique trois invariants :

1. **Sorties déterministes** — mêmes entrées, mêmes artefacts
2. **Provenance vérifiable** — chaque publication est signée et attestée
3. **Contrats composables** — les interfaces sont versionnées et lisibles par machine

## Démarrage rapide (1 commande + 2 secrets)

```bash
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source
# JSON output for CI piping:
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source --json
```

Cela génère tout ce dont vous avez besoin :
- `node.json` — votre manifeste de nœud
- `repomesh.profile.json` — votre profil choisi
- `.github/workflows/repomesh-broadcast.yml` — flux de travail de diffusion de la publication
- Ed25519 paire de clés de signature (la clé privée reste locale)

Ajoutez ensuite deux secrets à votre référentiel :
1. `REPOMESH_SIGNING_KEY` — votre clé privée PEM (affichée par init)
2. `REPOMESH_LEDGER_TOKEN` — GitHub PAT avec `contents:write` + `pull-requests:write` sur ce référentiel

Effectuez une publication. La confiance converge automatiquement.

### Arguments de ligne de commande

Toutes les commandes acceptent : `--quiet`, `--verbose`, `--debug`, `--no-color`. La commande `init` prend également en charge `--json` pour une sortie lisible par machine.

Les complétions de shell sont disponibles :

```bash
repomesh completion bash >> ~/.bashrc
repomesh completion zsh >> ~/.zshrc
```

### Remplacements d’environnement

| Variable | Objectif |
|----------|---------|
| `REPOMESH_LEDGER_URL` | Remplacer le point de terminaison du grand livre |
| `REPOMESH_MANIFESTS_URL` | Remplacer le point de terminaison des manifestes |
| `REPOMESH_FETCH_TIMEOUT` | Délai d’attente en ms |

### Profils

| Profil | Preuve | Vérifications d’assurance | Utiliser quand |
|---------|----------|-----------------|----------|
| `baseline` | Facultatif | Aucun requis | Outils internes, expériences |
| `open-source` | SBOM + provenance | Audit de licence + analyse de sécurité | Par défaut pour OSS |
| `regulated` | SBOM + provenance | Licence + sécurité + reproductibilité | Essentiel pour la conformité |

### Vérifier la confiance

```bash
node registry/scripts/verify-trust.mjs --repo your-org/your-repo
```

Affiche le score d’intégrité, le score d’assurance et les recommandations tenant compte du profil.

### Remplacements

Personnalisation par référentiel sans forker les vérificateurs :

```json
// repomesh.overrides.json
{
  "license": { "allowlistAdd": ["WTFPL"] },
  "security": { "ignoreVulns": [{ "id": "GHSA-xxx", "justification": "Not reachable" }] }
}
```

## Structure du référentiel

```
repomesh/
  profiles/                   # Trust profiles (baseline, open-source, regulated)
  schemas/                    # Source of truth for all schemas
  ledger/                     # Append-only signed event log
    events/events.jsonl       # The ledger itself
    nodes/                    # Registered node manifests + profiles
    scripts/                  # Validation + verification tooling
  attestor/                   # Universal attestor (sbom, provenance, sig chain)
  verifiers/                  # Independent verifier nodes, operated by the same organization today
    license/                  # License compliance scanner
    security/                 # Vulnerability scanner (OSV.dev)
  anchor/xrpl/               # XRPL anchoring (Merkle roots + testnet posting)
    manifests/                # Committed partition manifests (append-only)
    scripts/                  # compute-root, post-anchor, verify-anchor
  policy/                     # Network policy checks (semver, hash uniqueness)
  registry/                   # Network index (auto-generated from ledger)
    nodes.json                # All registered nodes
    trust.json                # Trust scores per release (integrity + assurance)
    anchors.json              # Anchor index (partitions + release anchoring)
    badges/                   # SVG trust badges per repo
    snippets/                 # Markdown verification snippets per repo
  pages/                      # Static site generator (GitHub Pages)
  docs/                       # Public verification docs
  tools/                      # Developer UX tools
    repomesh.mjs              # CLI entrypoint
  templates/                  # Workflow templates for joining
```

## Rejoindre manuellement (5 minutes)

### 1. Créez votre manifeste de nœud

Ajoutez `node.json` à la racine de votre référentiel :

```json
{
  "id": "your-org/your-repo",
  "kind": "compute",
  "description": "What your repo does",
  "provides": ["your.capability.v1"],
  "consumes": [],
  "interfaces": [
    { "name": "your-interface", "version": "v1", "schemaPath": "./schemas/your.v1.json" }
  ],
  "invariants": {
    "deterministicBuild": true,
    "signedReleases": true,
    "semver": true,
    "changelog": true
  },
  "maintainers": [
    { "name": "your-name", "contact": "https://github.com/your-org", "keyId": "ci-yourrepo-2026", "publicKey": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----" }
  ]
}
```

### 2. Générez une paire de clés de signature

```bash
# Mint an ed25519 key and a paste-ready node.json maintainer block:
npx @mcptoolshop/repomesh keygen --repo <your-org>/<your-repo> --out repomesh-private.pem
```

`keygen` affiche la clé publique + une `keyId` prête à être ajoutée à la liste des mainteneurs de votre `node.json`, et
écrit la clé privée (mode 0600) uniquement à l’endroit que vous spécifiez avec `--out` — jamais dans un chemin suivi. Stockez-la comme un
GitHub secret du dépôt (`REPOMESH_SIGNING_KEY`). (Équivalent manuel : `openssl genpkey -algorithm ED25519 ...`.)

> **Enregistrez au moins 2 clés pour un nœud essentiel pour la confiance** (TUF § 6.1) : une seule clé ne peut pas signer sa propre
> révocation en cas de compromission. `repomesh init --second-key` enregistre un deuxième mainteneur distinct afin qu’une
> clé puisse révoquer l’autre — `init` avertit lorsqu’un nœud n’a qu’une seule clé active.

### 3. Enregistrez-vous auprès du réseau

Ouvrez une demande de fusion (PR) vers ce dépôt en y ajoutant le manifeste de votre nœud :

```
ledger/nodes/<your-org>/<your-repo>/node.json
ledger/nodes/<your-org>/<your-repo>/repomesh.profile.json
```

### 4. Ajoutez le flux de travail de diffusion

Copiez `templates/repomesh-broadcast.yml` dans le `.github/workflows/` de votre dépôt.
Définissez le secret `REPOMESH_LEDGER_TOKEN` (un jeton PAT précis avec les autorisations suivantes : contents:write + pull-requests:write sur ce dépôt).

Chaque version diffusera désormais automatiquement un événement `ReleasePublished` signé vers le registre.

## Règles du registre

- **Ajout uniquement** — les lignes existantes sont immuables
- **Conforme au schéma** — chaque événement est validé par rapport à `schemas/event.schema.json`
- **Signature valide** — chaque événement est signé par un mainteneur de nœud enregistré
- **Unique** — aucune entrée `(repo, version, type)` en double
- **Horodatage correct** — pas plus d’une heure dans le futur ou d’un an dans le passé

## Types d’événements

Le registre émet actuellement les types d’événements « actifs » suivants. Le reste sont « réservés / prévus » — le
schéma les accepte, mais aucun nœud ne les émet encore. Nous les listons afin que la feuille de route soit visible sans
impliquer une couverture qui n’existe pas (honnêteté de façade pour un produit de confiance).

**Actifs (émis aujourd’hui) :**

| Type | Quand |
|------|------|
| `ReleasePublished` | Une nouvelle version est publiée |
| `AttestationPublished` | Un attestateur vérifie une version |
| `ledger.anchor` | Le nœud d’ancrage scelle une partition (racine Merkle + mémorandum XRPL) |
| `attestation.dispute` | Un nœud de confiance conteste une attestation (rétrograde le verdict) |
| `KeyRotation` | Une clé de mainteneur est remplacée par une clé suivante (prospectif — les signatures passées restent valides) |
| `KeyRevocation` | Une clé de mainteneur est révoquée (compromission = invalidité rétroactive, RFC 5280) |

`AttestationPublished` contient également les attestations d’exécution de Cognate (`run.preregistered`, `run.outcome`,
`cognate.root.anchored`, depuis la version 2.4.0), signées uniquement par son `governance` nœud.

**Réservés / prévus (pas encore émis) :**

| Type | Signification prévue |
|------|------------------|
| `BreakingChangeDetected` | Une modification importante est introduite |
| `HealthCheckFailed` | Un nœud échoue à ses propres contrôles d’intégrité |
| `DependencyVulnFound` | Une vulnérabilité est détectée dans les dépendances |
| `InterfaceUpdated` | Un schéma d’interface est modifié |
| `PolicyViolation` | Une politique de réseau est violée. `policy/scripts/check-policy.mjs` peut en construire et en signer une ; aucune n’est encore présente dans le registre |

## Rotation et révocation des clés

Les clés de mainteneur ont un cycle de vie. Une clé peut être **remplacée** par une clé suivante ou **révoquée**, et
la vérification est **sensible au temps** : une signature est considérée comme fiable uniquement si la clé était valide au moment de la signature — l’heure de fermeture de l’ancrage XRPL, le même horloge de confiance que le registre utilise déjà.

```bash
# Rotate to a successor key (the retired key's past signatures stay valid)
npx @mcptoolshop/repomesh key rotate --repo your-org/your-repo \
  --retiring mike-2026-01 --new-key mike-2026-06 --public-key new.pem

# Revoke a compromised key (signatures at/after the invalidity date are rejected)
npx @mcptoolshop/repomesh key revoke --repo your-org/your-repo \
  --key mike-2026-01 --reason compromise --invalid-after 2026-06-18T00:00:00Z
```

- La **rotation de routine** est *prospective* — les signatures passées de la clé retirée restent valides ; elle cesse simplement de signer les nouvelles versions.
- La **compromission** est *rétroactive* (RFC 5280 § 5.3.2) — toute signature dont l’heure d’ancrage prouvable est au moment de la date d’invalidité ou après est rejetée, et une signature dont il ne peut être prouvé qu’elle est antérieure à cette date est rejetée.
- Une clé **sans** champs de cycle de vie est conservée (toujours valide), de sorte que les nœuds existants effectuent une vérification sans modification.
- Les révocations sont des événements `KeyRevocation` signés ; un nœud à clé unique dont la seule clé est compromise est
restauré par un nœud de **gouvernance** (`trustedPolicy`) qui signe la révocation. Les nœuds essentiels pour la confiance
doivent enregistrer **au moins 2 clés** (TUF § 6.1).
- Même en cas de manipulation du `node.json`, une révocation est réimposée à partir des événements signés et ancrés sur XRPL — un manifeste supprimé ne peut pas réactiver une clé révoquée. Voir le [modèle de menace](docs/threat-model.md)
pour la limite (vérifier par rapport au registre canonique ; utiliser `--anchored` pour les vérifications sensibles à la révocation).

## Types de nœuds

| Type | Rôle |
|------|------|
| `registry` | Indexe les nœuds et les capacités |
| `attestor` | Vérifie les revendications (constructions, conformité) |
| `policy` | Applique les règles (notation, filtrage) |
| `oracle` | Fournit des données externes |
| `compute` | Effectue des tâches (transformations, constructions) |
| `settlement` | Finalise l’état |
| `governance` | Prend des décisions ; depuis la version 2.4.0, signe les attestations d’exécution de Cognate et rien d’autre |
| `identity` | Émet/vérifie les informations d’identification |

## Extension du réseau — le contrat du plugin de vérification

De nouveaux **types de vérification** et **nœuds de vérification** sont ajoutés en modifiant les données, et non le code. Le registre des types de vérification, les pondérations de notation et les autorisations des types de nœuds sont stockés dans
[`verifier.policy.json`](verifier.policy.json) (validé par un schéma, en cas d’échec, le système se ferme). L’ajout d’une vérification (par exemple,
`sast.scan`) consiste en une modification de politique d’environ 6 lignes + un `node.json`, examinée dans une demande de fusion — aucune modification du code.

La seule constante : **enregistré ≠ fiable**. L’enregistrement permet à une vérification de participer ; le crédit nécessite toujours un consensus de l’ensemble de confiance. Guide complet :
[docs/verifier-plugin-contract.md](docs/verifier-plugin-contract.md).

## Vérification publique

N’importe qui peut vérifier une version avec une seule commande — **aucune copie n’est requise**, l’interface de ligne de commande récupère le registre public pour vous :

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

Cette opération vérifie :
1. L’existence de l’événement `ReleasePublished` et sa signature (Ed25519) par une clé enregistrée pour **le dépôt en question** `node.json` — une clé enregistrée pour un autre dépôt ne peut pas le valider.
2. La conformité du profil de confiance du dépôt : toutes les attestations requises par le profil (SBOM, provenance, licence, sécurité) sont présentes, signées par un attesteur de confiance, et leur dernier résultat, en fonction de la position dans le registre, est `pass` (selon `(check, signer)`, l’événement avec l’index de registre le plus élevé est pris en compte ; l’horodatage du signataire ne sert que de données), avec au moins un attesteur **indépendant**. Une publication contenant uniquement une auto-signature et aucune attestation indépendante signale `UNVERIFIED`, jamais `PASS`.
3. Avec `--anchored` : la racine de Merkle de la partition est recalculée et mise en correspondance avec le manifeste, et — lorsque le réseau est accessible — la transaction XRPL en chaîne est récupérée et validée (`validated` + `tesSUCCESS`, le compte de signature figure dans la liste blanche des ancres de confiance, et le mémo en chaîne est lié à la racine/au hachage du manifeste/au nombre local). Hors ligne, il signale `XRPL NOT verified` au lieu d’une transaction falsifiée ; une vérification stricte `--anchored` échoue alors (utilisez `--anchored-or-local` pour accepter un manifeste vérifié localement sans la preuve en chaîne).

Pour les étapes CI, choisissez un format de sortie avec `--format <text|json|sarif|markdown>` (`--json` est un alias pour `--format json`) :

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored --format json
```

Le **code de sortie** est dérivé du verdict à trois états, de sorte qu’une étape CI peut s’y référer directement :

| Sortie | Verdict | Signification |
|------|---------|---------|
| `0` | RÉUSSI | Authentique et validé (ou NON VÉRIFIÉ lorsque cela est autorisé par `--fail-on=fail`). |
| `1` | ÉCHEC | Échec critique — signature falsifiée/provenant d’un mauvais dépôt, attesteur non autorisé ou une vérification requise a échoué. |
| `3` | NON VÉRIFIÉ | Partiel — pas encore ancré, pas de témoin indépendant ou une vérification requise est manquante. |
| `2` | — | Erreur d’utilisation ou plantage interne. |

### Conteneur

La même CLI est publiée sous la forme `ghcr.io/mcp-tool-shop-org/repomesh`, avec l’étiquette de la version npm et le hachage Git. L’image s’exécute en tant qu’utilisateur non root. Elle ne contient pas de clé de portefeuille.

```bash
docker run --rm ghcr.io/mcp-tool-shop-org/repomesh verify-anchor --tx <TX_HASH>
```

La publication d’une ancre est une commande distincte. `XRPL_SEED` est transmis lors de l’exécution :

```bash
docker run --rm -e XRPL_SEED --entrypoint node ghcr.io/mcp-tool-shop-org/repomesh \
  anchor/xrpl/scripts/post-anchor.mjs
```

Le flux de travail quotidien crée cette image à partir de l’extraction et la publie avec.

### Ancrage XRPL (Testnet Guard)

L’ancrage dans `anchor/xrpl/config.json` est **réservé au testnet** (`"network": "testnet"`). `anchor/xrpl/scripts/post-anchor.mjs` applique une protection de point de terminaison à échec par défaut (`assertPostingEndpoint`) avant de valider `XRPL_SEED` ou de construire une `xrpl.Client` :

- **Vérification par défaut du testnet :** la publication est refusée (code de sortie non nul, aucun socket ouvert) à moins que `config.network === "testnet"` **et** l’URL résolue WebSocket (`process.env.XRPL_WS_URL || config.rippledUrl`) ne figurent dans `KNOWN_TESTNET_WS_URLS` (`wss://s.altnet.rippletest.net:51233`, `wss://clio.altnet.rippletest.net:51233`, `wss://testnet.xrpl-labs.com`). Définir `XRPL_WS_URL` sur une URL du mainnet ou inconnue est immédiatement refusé avec un message indiquant à la fois le réseau résolu et l’URL résolue.
- **Activation du mainnet (désactivée) :** une variable d’environnement seule ne peut jamais modifier la publication vers le mainnet. L’activation du mainnet nécessite un commit examiné dans `anchor/xrpl/config.json` définissant `"network": "mainnet"`, `"allowMainnetPosting": true` et `"mainnetAllowedEndpoints": ["wss://..."]`, contenant le point de terminaison cible `wss://`, après avoir ajouté l’adresse classique financée du mainnet à la limite supérieure de la liste blanche fournie (`packages/repomesh-cli/src/trusted-anchor-accounts.mjs`). Cette liste blanche est une limite supérieure : une configuration récupérée peut supprimer un compte, mais ne peut pas en ajouter un.

`--fail-on <fail\|unverified>` définit le niveau de rigueur. Par défaut, `unverified` échoue à la fois sur FAIL et NON VÉRIFIÉ ; `--fail-on=fail` autorise le passage de NON VÉRIFIÉ (code de sortie 0, avec un avertissement) pour une adoption en mode avertissement.

Vérifiez un ensemble complet en une seule opération de chargement du registre avec `verify-all` et vérifiez hors ligne par rapport à un clone local avec `--local` :

```bash
# Every release in the trust index, warn-mode
npx @mcptoolshop/repomesh verify-all --from-registry --fail-on fail

# Offline against a local ledger checkout
npx @mcptoolshop/repomesh verify-release --repo org/repo --version 1.0.0 --local ./repomesh
```

**Intégrez-le dans CI** avec l’action composite fournie — voir [Utilisation de l’action GitHub](docs/verification.md#using-the-github-action) :

```yaml
- uses: mcp-tool-shop-org/repomesh/.github/actions/verify@v1
  with:
    repo: ${{ github.repository }}
    version: ${{ github.event.release.tag_name }}
    anchored: "true"
```

Voir [docs/verification.md](docs/verification.md) pour le guide de vérification complet, le modèle de menace et les concepts clés.

### Utilisez-le comme une bibliothèque

Le moteur de vérification est exporté sous la forme d’une API programmatique stable — intégrez-le dans vos propres outils au lieu d’exécuter des commandes via la CLI :

```js
import { verifyRelease, buildSarif, exitCodeForStatus } from "@mcptoolshop/repomesh";

const result = await verifyRelease({ repo: "org/repo", version: "1.0.0", local: "./repomesh" });
process.exitCode = exitCodeForStatus(result.status);
```

### Point de terminaison d’état du réseau

Le tableau de bord publie un fichier lisible par machine [`status.json`](https://mcp-tool-shop-org.github.io/repomesh/status.json) pour un sondage externe — fraîcheur du registre (avec un signal de registre gelé), nombre de verdicts de confiance, partitions ancrées par rapport aux partitions en attente, et un résumé `ok`/`degraded` avec les raisons.

### Badges de confiance

Les dépôts peuvent intégrer des badges de confiance du registre :

```markdown
[![Integrity](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/integrity.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Assurance](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/assurance.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Anchored](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/anchored.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
```

## Confiance et vérification

### Vérifiez une publication

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

### Attestez une publication

> L’attestation et l’exécution des vérificateurs sont des tâches **d’opérateur** qui agissent sur un clone de ce registre, elles s’exécutent donc à partir d’une extraction. La vérification d’une publication ne l’est pas — utilisez la commande `npx` ci-dessus.

```bash
node attestor/scripts/attest-release.mjs --scan-new  # process all unattested releases
node attestor/scripts/attest-release.mjs --scan-new --dry-run  # preview without writing
```

Vérifications : `sbom.present`, `provenance.present`, `signature.chain`

### Exécutez les vérificateurs

```bash
node verifiers/license/scripts/verify-license.mjs --scan-new
node verifiers/security/scripts/verify-security.mjs --scan-new
```

Les seuils des vérificateurs de sécurité (nombre maximal de CVE, sévérités autorisées) sont configurés via `verifiers/security/config.json`.

### Exécutez les vérifications de stratégie

```bash
node policy/scripts/check-policy.mjs
```

Vérifications : monotonicité semver, unicité du hachage des artefacts, capacités requises.

## Sécurité et modèle de menace

RepoMesh touche aux **événements du registre** (JSON signé), aux **manifestes de nœud** (clés publiques + capacités), aux **index du registre** (scores de confiance générés automatiquement) et à **XRPL testnet** (transactions d’ancrage ; la publication refuse tout point de terminaison qui n’est pas un point de terminaison de testnet connu). Il ne touche **pas** au code source du dépôt membre, aux clés privées, aux informations d’identification de l’utilisateur ou aux données de navigation. Les clés de signature privées ne quittent jamais l’exécuteur CI. L’accès au réseau est limité à l’API GitHub (création de PR), au XRPL testnet (ancrage) et à OSV.dev (recherches de vulnérabilités). **Aucune télémétrie** n’est collectée ou envoyée — aucune analyse, aucun rapport de plantage, aucune communication vers le domicile. Voir [SECURITY.md](SECURITY.md) pour la portée complète, les autorisations requises et le processus de signalement des vulnérabilités, et le [modèle de menace](docs/threat-model.md) pour la limite de confiance du cycle de vie des clés (pourquoi l’authenticité de `node.json` dépend de sa source, et pourquoi la vérification sensible à la révocation doit utiliser `--anchored`).

Renforcement :

- Les appels de processus enfants qui interpolent des données variables utilisent `execFileSync` avec des arguments de tableau ; les appels `execSync` restants utilisent des chaînes de commandes statiques et constantes, ce qui évite les risques d’injection de commandes shell.
- Le JSON du registre et du grand livre est analysé dans `try`/`catch`, avec des erreurs structurées et numérotées par ligne ; une ligne malformée est ignorée et signalée, ce qui évite que l’outil ne plante en affichant une pile d’erreurs brute.
- La traversée de chemin est empêchée pour toutes les opérations sur les fichiers (résolution + vérification des limites).
- Analyse sécurisée ReDoS dans tous les cas (pas d’expressions régulières non limitées).
- Les clés privées PEM sont exclues via `.gitignore`, ne sont jamais affichées dans la sortie standard ou les journaux CI, et sont écrites avec des permissions d’accès uniquement pour le propriétaire (`0600`).

## Tests

L’ensemble complet de tests `node --test` couvre Ed25519 signatures, la validation du schéma, l’intégrité de l’arbre de Merkle (v1 + RFC-6962 v2), les invariants d’ajout uniquement, la prévention de la traversée de chemin, la vérification des ancres, la liste blanche des attestations de confiance et la validation des entrées dans les différentes couches : CLI, grand livre, ancres, vérificateur et outils.

```bash
# Run lint, SPDX header verification, and all 10 test suites (including fast-check fuzzing) under c8 coverage floors:
npm run lint
npm run check:spdx
npm run test:coverage
```

Le nombre de tests augmente à mesure que de nouveaux ensembles de tests sont ajoutés. Exécutez la commande ci-dessus pour obtenir le nombre total actuel, plutôt que de vous fier à un nombre qui pourrait devenir obsolète.

Les exécutions CI effectuent des tests stricts ESLint 9 (`npm run lint`), une vérification SPDX par fichier (`node scripts/check-spdx.mjs`),
l’ensemble des 10 suites de tests (y compris 3 suites de fuzzing déterministes `fast-check`) sous `c8`, avec des seuils de couverture fusionnés V8 (`--lines 85 --branches 75`, `validate-ledger` et `npm audit --audit-level=high --omit=dev`)
pour la racine, `anchor/xrpl` et `ledger` pour chaque demande de fusion (`ledger-ci.yml`, vérifications requises `validate-ledger` et `test`).

## Licence

MIT

---

Créé par <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
