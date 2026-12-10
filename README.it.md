<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

Rilascia il registro e l'orologio di fiducia ancorato a XRPL per una rete di repository: eventi firmati, manifesti dei nodi e verifica. Separato dall'archivio eventi di Attestia.

## Posiziona nel sistema

Attestia, Cognate e RepoMesh sono tre prodotti.

**RepoMesh** è la rete di rilascio: eventi firmati, manifesti dei nodi e un orologio di fiducia ancorato a XRPL. Mantiene il proprio registro RFC 6962.

**Attestia** dimostra che un evento, una transazione o una transizione di stato si sono verificati e lega tale prova a una catena. Il dominio che offre è la verità finanziaria: portafoglio personale, tesoreria dell'organizzazione e registro. Le sue prove Merkle non sono questo registro.

**Cognate** è il dominio di governance AI sull'archivio eventi e sulle prove Merkle di Attestia. Chiama RepoMesh quando ha bisogno che un rilascio venga verificato. Non mantiene un secondo archivio eventi e non utilizza l'albero Merkle di Attestia per questa rete.

## Cosa c'è di nuovo nelle versioni 2.4 e 2.5

**Versione 2.5.4.**

- **2.5.4: linting rigoroso, fuzzing, soglie di copertura e governance SPDX.** Aggiunto flat ESLint 9 (`eslint.config.mjs`, 0 errori/avvisi), 3 suite di fuzz deterministiche `fast-check` (`ledger-schema`, `crypto-merkle`, `policy-scoring`), unite `c8` V8 soglie di copertura (`>= 85%` righe, `>= 75%` rami in tutte le 10 suite di test / 1.152 test), applicazione dell'intestazione SPDX per file (`scripts/check-spdx.mjs`), D6 `sha256` binding del digest nei modelli di trasmissione, `STGB-VER-004` gestione del recupero SBOM e `MAINTAINERS.md` / `GOVERNANCE.md` / `CONTRIBUTING.md` / `ROADMAP.md`.
- **2.5.2–2.5.3: OpenSSF Scorecard e rafforzamento della supply chain.** Tutti i GitHub Actions sono stati fissati a SHA di 40 caratteri, l'ambito del livello superiore `permissions: {}` è stato definito in ogni flusso di lavoro, il digest ha fissato l'immagine di base `Dockerfile`, è stata abilitata la provenienza della build Sigstore SLSA (`actions/attest-build-provenance`) ed è stato pubblicato il badge OpenSSF Best Practices (`#17688`).
- **2.5.1: rafforzamento della verifica.** Quando un verificatore firma più di un verdetto per la stessa verifica, ogni utente ora seleziona l'ultimo in base alla posizione nel registro, non in base al timestamp del firmatario. Un `verifier.policy.json` mancante o malformato ora fallisce, e qualsiasi tipo di verifica che la policy non riconosce viene trattato come fallito in ogni modalità.
- **2.5.0: il fallimento della pubblicazione dell'ancora.** `post-anchor.mjs` rifiuta di pubblicare e non apre alcuna connessione, a meno che la configurazione non indichi `testnet` e l'URL WebSocket sia un endpoint di testnet noto. Una variabile d'ambiente da sola non può modificare la pubblicazione sulla mainnet. Vedi [XRPL Anchoring (Testnet Guard)](#ancoraggio-xrpl-testnet-guard).
- **2.5.0: un gate di test obbligatorio.** `validate-ledger` e `test` sono verifiche obbligatorie su `main`, e `registry-ci.yml` ora viene eseguito solo dopo che `ledger-ci` ha avuto successo su `main`.
- **2.4.0: esegui le attestazioni da Cognate.** Il registro accetta tre nuovi tipi di attestazione, `run.preregistered`, `run.outcome` e `cognate.root.anchored`, ciascuno con un digest `sha256` e un URI `urn:cognate:...`. Solo un nodo `governance` sia su `trustedAttestors` che su `trustedRunAttestors` (oggi, `mcp-tool-shop-org/cognate`) può firmarli e non può firmare altro. Ogni `run.outcome` deve fare riferimento a un evento `run.preregistered` già presente nel registro.
- **2.4.0: il contratto di firma viene verificato.** Una firma Ed25519 deve essere sui 32 byte grezzi di `canonicalHash`. Il validatore rifiuta una firma creata sul testo JSON canonico o sulla stringa esadecimale di 64 caratteri.

Consulta [CHANGELOG.md](CHANGELOG.md) per l'elenco completo.

## Cos'è questo?

RepoMesh trasforma una raccolta di repository in una rete cooperativa. Ogni repository è un **nodo** con:

- Un **manifesto** (`node.json`) che dichiara cosa fornisce e cosa utilizza
- **Eventi firmati** trasmessi a un registro in append-only
- Un **registro** che indicizza tutti i nodi e le capacità
- Un **profilo** che definisce cosa significa "completato" per la fiducia

Oggi, un'unica organizzazione GitHub, mcp-tool-shop-org, gestisce il log, gli attestatori, il controllo delle policy e l'ancora XRPL. Sette nodi registrati non significano sette operatori. Un testimone indipendente sarebbe una parte che questa organizzazione non gestisce.

La rete applica tre invarianti:

1. **Output deterministici:** stessi input, stessi artefatti
2. **Provenienza verificabile:** ogni rilascio è firmato e attestato
3. **Contratti componibili:** le interfacce sono versionate e leggibili dalle macchine

## Avvio rapido (1 comando + 2 segreti)

```bash
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source
# JSON output for CI piping:
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source --json
```

Questo genera tutto ciò di cui hai bisogno:
- `node.json`: il tuo manifesto del nodo
- `repomesh.profile.json`: il tuo profilo scelto
- `.github/workflows/repomesh-broadcast.yml`: flusso di lavoro di trasmissione del rilascio
- Ed25519: coppia di chiavi di firma (la chiave privata rimane locale)

Quindi, aggiungi due segreti al tuo repository:
1. `REPOMESH_SIGNING_KEY`: la tua chiave privata PEM (stampata da init)
2. `REPOMESH_LEDGER_TOKEN`: GitHub PAT con `contents:write` + `pull-requests:write` su questo repository

Esegui un rilascio. La fiducia converge automaticamente.

### Flag della CLI

Tutti i comandi accettano: `--quiet`, `--verbose`, `--debug`, `--no-color`. Il comando `init` supporta anche `--json` per un output leggibile dalle macchine.

Sono disponibili completamenti della shell:

```bash
repomesh completion bash >> ~/.bashrc
repomesh completion zsh >> ~/.zshrc
```

### Override dell'ambiente

| Variabile | Scopo |
|----------|---------|
| `REPOMESH_LEDGER_URL` | Override dell'endpoint del registro |
| `REPOMESH_MANIFESTS_URL` | Override dell'endpoint dei manifesti |
| `REPOMESH_FETCH_TIMEOUT` | Timeout di recupero in ms |

### Profili

| Profilo | Evidenza | Controlli di garanzia | Utilizzo |
|---------|----------|-----------------|----------|
| `baseline` | Facoltativo | Nessuno richiesto | Strumenti interni, esperimenti |
| `open-source` | SBOM + provenienza | Audit delle licenze + scansione della sicurezza | Predefinito per OSS |
| `regulated` | SBOM + provenienza | Licenza + sicurezza + riproducibilità | Critico per la conformità |

### Verifica la fiducia

```bash
node registry/scripts/verify-trust.mjs --repo your-org/your-repo
```

Mostra il punteggio di integrità, il punteggio di garanzia e le raccomandazioni specifiche del profilo.

### Override

Personalizzazione per repository senza creare fork dei verificatori:

```json
// repomesh.overrides.json
{
  "license": { "allowlistAdd": ["WTFPL"] },
  "security": { "ignoreVulns": [{ "id": "GHSA-xxx", "justification": "Not reachable" }] }
}
```

## Struttura del repository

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

## Unione manuale (5 minuti)

### 1. Crea il tuo manifesto del nodo

Aggiungi `node.json` alla radice del tuo repository:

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

### 2. Genera una coppia di chiavi di firma

```bash
# Mint an ed25519 key and a paste-ready node.json maintainer block:
npx @mcptoolshop/repomesh keygen --repo <your-org>/<your-repo> --out repomesh-private.pem
```

`keygen` stampa la chiave pubblica + un `keyId` pronto per essere aggiunto alla voce dei manutentori del tuo `node.json` e
scrive la chiave privata (modalità 0600) solo dove indichi con `--out`, mai in un percorso tracciato. Salvala come
un segreto del GitHub repository (`REPOMESH_SIGNING_KEY`). (Equivalente manuale: `openssl genpkey -algorithm ED25519 ...`.)

> **Registra ≥2 chiavi per un nodo critico per l'affidabilità** (TUF §6.1): una singola chiave non può firmare la propria
> revoca in caso di compromissione. `repomesh init --second-key` registra una seconda chiave distinta, in modo che
> una chiave possa revocare l'altra; `init` avvisa quando un nodo ha solo una chiave attiva.

### 3. Registrati con la rete

Apri una PR per questo repository aggiungendo il manifest del tuo nodo:

```
ledger/nodes/<your-org>/<your-repo>/node.json
ledger/nodes/<your-org>/<your-repo>/repomesh.profile.json
```

### 4. Aggiungi il flusso di lavoro di trasmissione

Copia `templates/repomesh-broadcast.yml` nel `.github/workflows/` del tuo repository.
Imposta il segreto `REPOMESH_LEDGER_TOKEN` (un PAT con autorizzazioni granulari con contenuti:write + pull-requests:write su questo repository).

Ogni rilascio trasmetterà automaticamente un evento firmato `ReleasePublished` al registro.

## Regole del registro

- **Solo aggiunta** — le righe esistenti sono immutabili
- **Conforme allo schema** — ogni evento viene convalidato rispetto a `schemas/event.schema.json`
- **Firma valida** — ogni evento è firmato da un manutentore del nodo registrato
- **Unico** — nessuna voce `(repo, version, type)` duplicata
- **Timestamp corretto** — non più di 1 ora nel futuro o 1 anno nel passato

## Tipi di evento

Attualmente, il registro emette i seguenti tipi di evento **attivi**. Il resto sono **riservati / pianificati**: lo
schema li accetta, ma nessun nodo li emette ancora. Li elenchiamo in modo che la roadmap sia visibile senza
implicare una copertura che non esiste (onestà di base per un prodotto di fiducia).

**Attivi (emessi oggi):**

| Tipo | Quando |
|------|------|
| `ReleasePublished` | Viene rilasciata una nuova versione |
| `AttestationPublished` | Un attestatore verifica un rilascio |
| `ledger.anchor` | Il nodo di ancoraggio sigilla una partizione (radice Merkle + memo XRPL) |
| `attestation.dispute` | Un nodo affidabile contesta un'attestazione (abbassa il verdetto) |
| `KeyRotation` | Una chiave di manutentore viene ruotata su un successore (prospettiva: le firme passate rimangono valide) |
| `KeyRevocation` | Una chiave di manutentore viene revocata (compromissione = invalidità retroattiva, RFC 5280) |

`AttestationPublished` contiene anche le attestazioni di esecuzione di Cognate (`run.preregistered`, `run.outcome`,
`cognate.root.anchored`, a partire dalla versione 2.4.0), firmate solo dal suo `governance` nodo.

**Riservati / pianificati (non ancora emessi):**

| Tipo | Significato previsto |
|------|------------------|
| `BreakingChangeDetected` | Viene introdotta una modifica incompatibile |
| `HealthCheckFailed` | Un nodo non supera i propri controlli di integrità |
| `DependencyVulnFound` | Viene rilevata una vulnerabilità nelle dipendenze |
| `InterfaceUpdated` | Viene modificato uno schema di interfaccia |
| `PolicyViolation` | Viene violata una politica di rete. `policy/scripts/check-policy.mjs` può crearne e firmarne una; nessuna è ancora presente nel registro |

## Rotazione e revoca delle chiavi

Le chiavi di manutentore hanno un ciclo di vita. Una chiave può essere **ruotata** su un successore o **revocata** e
la verifica è **sensibile al tempo**: una firma è considerata valida solo se la chiave era valida al momento della firma, ovvero l'orario di chiusura dell'ancora XRPL, lo stesso orologio affidabile che il registro utilizza già.

```bash
# Rotate to a successor key (the retired key's past signatures stay valid)
npx @mcptoolshop/repomesh key rotate --repo your-org/your-repo \
  --retiring mike-2026-01 --new-key mike-2026-06 --public-key new.pem

# Revoke a compromised key (signatures at/after the invalidity date are rejected)
npx @mcptoolshop/repomesh key revoke --repo your-org/your-repo \
  --key mike-2026-01 --reason compromise --invalid-after 2026-06-18T00:00:00Z
```

- La **rotazione di routine** è *prospettica*: le firme passate della chiave ritirata rimangono valide; semplicemente
smette di firmare nuovi rilasci.
- La **compromissione** è *retroattiva* (RFC 5280 §5.3.2): qualsiasi firma il cui tempo di ancoraggio dimostrabile è
alla/dopo la data di invalidità viene rifiutata e una firma che non può essere dimostrata essere antecedente a tale data viene
rifiutata.
- Una chiave **senza** campi del ciclo di vita è considerata "ereditata" (sempre valida), quindi i nodi esistenti continuano a verificarla
senza modifiche.
- Le revoche sono eventi firmati `KeyRevocation`; un nodo a chiave singola la cui unica chiave è compromessa viene
ripristinato da un nodo di **governance** (`trustedPolicy`) che firma la revoca. I nodi critici per l'affidabilità
dovrebbero registrare **≥2 chiavi** (TUF §6.1).
- Anche in caso di manomissione del `node.json`, una revoca viene reintrodotta dagli eventi firmati e ancorati su XRPL: un manifest modificato non può ripristinare una chiave revocata. Consulta il [modello di minaccia](docs/threat-model.md)
per i limiti (verifica rispetto al registro canonico; utilizza `--anchored` per i controlli sensibili alla revoca).

## Tipi di nodo

| Tipo | Ruolo |
|------|------|
| `registry` | Indicizza i nodi e le capacità |
| `attestor` | Verifica le affermazioni (build, conformità) |
| `policy` | Applica le regole (punteggio, controllo) |
| `oracle` | Fornisce dati esterni |
| `compute` | Svolge il lavoro (trasformazioni, build) |
| `settlement` | Finalizza lo stato |
| `governance` | Prende decisioni; a partire dalla versione 2.4.0, firma le attestazioni di esecuzione di Cognate e nient'altro |
| `identity` | Emette/verifica le credenziali |

## Estende la rete: il contratto verifier-plugin

Nuovi **tipi di controllo** e **nodi verifier** vengono aggiunti modificando i dati, non il codice. Il registro dei tipi di controllo, i pesi di punteggio e le autorizzazioni dei tipi di nodo sono disponibili in
[`verifier.policy.json`](verifier.policy.json) (convalidato in base allo schema, fallimento in caso di errore). L'aggiunta di un controllo (ad esempio,
`sast.scan`) è una modifica di policy di circa 6 righe + un `node.json`, esaminata in una PR: nessuna modifica del codice.

L'unica invariante: **registrato ≠ affidabile**. La registrazione consente a un controllo di partecipare; il credito richiede comunque un consenso da parte di un insieme affidabile. Guida completa:
[docs/verifier-plugin-contract.md](docs/verifier-plugin-contract.md).

## Verifica pubblica

Chiunque può verificare un rilascio con un singolo comando: **non è richiesta alcuna clonazione**, la CLI recupera il registro pubblico per te:

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

Questo controlla:
1. Se l'evento `ReleasePublished` esiste ed è firmato (Ed25519) da una chiave registrata per **quello specifico repository** `node.json`: una chiave registrata per un repository diverso non può convalidarlo.
2. Se il profilo di fiducia del repository è soddisfacente: tutte le attestazioni richieste dal profilo (SBOM, provenienza, licenza, sicurezza) sono presenti, firmate da un attestatore affidabile e il loro risultato più recente, in base alla posizione nel registro, è `pass` (in base a `(check, signer)`, l'evento con l'indice di registro più alto ha la precedenza; il timestamp del firmatario è solo un dato), con almeno un attestatore **indipendente**. Un rilascio con solo una firma interna e senza attestazioni indipendenti segnala `UNVERIFIED`, mai `PASS`.
3. Con `--anchored`: la radice Merkle della partizione viene ricalcolata e confrontata con il manifesto e, quando la rete è raggiungibile, la transazione XRPL sulla blockchain viene recuperata e verificata (`validated` + `tesSUCCESS`, l'account di firma è presente nella lista di controllo degli ancoraggi affidabili e la nota sulla blockchain si riferisce alla radice/hash del manifesto locale/conteggio). In modalità offline, segnala `XRPL NOT verified` anziché una transazione falsa; `--anchored` rigoroso fallisce quindi (utilizzare `--anchored-or-local` per accettare un manifesto verificato localmente senza la prova sulla blockchain).

Per i controlli CI, scegliere un formato di output con `--format <text|json|sarif|markdown>` (`--json` è un alias per `--format json`):

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored --format json
```

Il **codice di uscita** deriva dal verdetto a tre stati, quindi un passaggio CI può basarsi su di esso direttamente:

| Uscita | Verdetto | Significato |
|------|---------|---------|
| `0` | PASS | Autentico e affidabile (o NON VERIFICATO quando è stato allentato da `--fail-on=fail`). |
| `1` | FAIL | Errore grave: firma contraffatta/proveniente da un repository errato, attestatore non presente nella lista di controllo o un controllo obbligatorio non è riuscito. |
| `3` | NON VERIFICATO | Minore: non ancora ancorato, nessun testimone indipendente o un controllo obbligatorio mancante. |
| `2` | — | Errore di utilizzo o arresto anomalo interno. |

### Contenitore

Lo stesso CLI viene pubblicato come `ghcr.io/mcp-tool-shop-org/repomesh`, con l'etichetta della versione npm e l'hash Git. L'immagine viene eseguita come utente non root. Non contiene una chiave di portafoglio.

```bash
docker run --rm ghcr.io/mcp-tool-shop-org/repomesh verify-anchor --tx <TX_HASH>
```

L'aggiunta di un ancoraggio è un comando separato. `XRPL_SEED` viene passato in fase di esecuzione:

```bash
docker run --rm -e XRPL_SEED --entrypoint node ghcr.io/mcp-tool-shop-org/repomesh \
  anchor/xrpl/scripts/post-anchor.mjs
```

Il flusso di lavoro giornaliero crea questa immagine dal checkout e la pubblica.

### Ancoraggio XRPL (Testnet Guard)

L'ancoraggio in `anchor/xrpl/config.json` è **solo per la testnet** (`"network": "testnet"`). `anchor/xrpl/scripts/post-anchor.mjs` applica una protezione di endpoint fail-closed (`assertPostingEndpoint`) prima di convalidare `XRPL_SEED` o costruire un `xrpl.Client`:

- **Controllo predefinito della testnet:** la pubblicazione viene rifiutata (codice di uscita diverso da zero, nessun socket aperto) a meno che `config.network === "testnet"` **e** l'URL risolto WebSocket (`process.env.XRPL_WS_URL || config.rippledUrl`) non siano presenti in `KNOWN_TESTNET_WS_URLS` (`wss://s.altnet.rippletest.net:51233`, `wss://clio.altnet.rippletest.net:51233`, `wss://testnet.xrpl-labs.com`). L'impostazione di `XRPL_WS_URL` su un URL della mainnet o sconosciuto viene rifiutata immediatamente con un messaggio che indica sia la rete risolta che l'URL risolto.
- **Inclusione opzionale della mainnet (disabilitata):** una variabile d'ambiente da sola non può mai modificare la pubblicazione per la mainnet. L'inclusione nella mainnet richiede un commit revisionato in `anchor/xrpl/config.json` che imposta `"network": "mainnet"`, `"allowMainnetPosting": true` e `"mainnetAllowedEndpoints": ["wss://..."]` contenenti l'endpoint di destinazione `wss://`, dopo aver aggiunto l'indirizzo classico della mainnet finanziato alla soglia della lista di controllo fornita (`packages/repomesh-cli/src/trusted-anchor-accounts.mjs`). Tale lista di controllo è una soglia: una configurazione recuperata può rimuovere un account, ma non può aggiungerne uno.

`--fail-on <fail\|unverified>` imposta il livello di rigore. Il valore predefinito `unverified` fallisce sia con FAIL che con UNVERIFIED; `--fail-on=fail` consente a UNVERIFIED di passare (uscita 0, con un avviso) per l'adozione della modalità di avviso.

Verificare un intero batch in un unico caricamento del registro con `verify-all` e verificare offline rispetto a una copia locale con `--local`:

```bash
# Every release in the trust index, warn-mode
npx @mcptoolshop/repomesh verify-all --from-registry --fail-on fail

# Offline against a local ledger checkout
npx @mcptoolshop/repomesh verify-release --repo org/repo --version 1.0.0 --local ./repomesh
```

**Implementarlo nel CI** con l'azione composita inclusa: vedere [Utilizzo dell'azione GitHub](docs/verification.md#using-the-github-action):

```yaml
- uses: mcp-tool-shop-org/repomesh/.github/actions/verify@v1
  with:
    repo: ${{ github.repository }}
    version: ${{ github.event.release.tag_name }}
    anchored: "true"
```

Vedere [docs/verification.md](docs/verification.md) per la guida completa alla verifica, il modello di minaccia e i concetti chiave.

### Utilizzarlo come libreria

Il motore di verifica viene esportato come un'API programmatica stabile: incorporalo nei tuoi strumenti invece di eseguire il CLI:

```js
import { verifyRelease, buildSarif, exitCodeForStatus } from "@mcptoolshop/repomesh";

const result = await verifyRelease({ repo: "org/repo", version: "1.0.0", local: "./repomesh" });
process.exitCode = exitCodeForStatus(result.status);
```

### Endpoint dello stato della rete

Il dashboard pubblica un formato leggibile dalla macchina [`status.json`](https://mcp-tool-shop-org.github.io/repomesh/status.json) per il polling esterno: aggiornamento del registro (con un segnale di registro congelato), conteggi dei verdetti di fiducia, partizioni ancorate rispetto a quelle in sospeso e un rollup `ok`/`degraded` con le motivazioni.

### Badge di fiducia

I repository possono incorporare badge di fiducia dal registro:

```markdown
[![Integrity](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/integrity.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Assurance](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/assurance.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Anchored](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/anchored.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
```

## Fiducia e verifica

### Verificare un rilascio

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

### Attestare un rilascio

> L'attestazione e l'esecuzione dei verificatori sono attività dell'**operatore** che agiscono su una copia di questo registro, quindi vengono eseguite da un checkout. La verifica di un rilascio non lo fa: utilizzare il comando `npx` sopra.

```bash
node attestor/scripts/attest-release.mjs --scan-new  # process all unattested releases
node attestor/scripts/attest-release.mjs --scan-new --dry-run  # preview without writing
```

Controlli: `sbom.present`, `provenance.present`, `signature.chain`

### Eseguire i verificatori

```bash
node verifiers/license/scripts/verify-license.mjs --scan-new
node verifiers/security/scripts/verify-security.mjs --scan-new
```

Le soglie del verificatore di sicurezza (CVE massime, gravità consentite) sono configurate tramite `verifiers/security/config.json`.

### Eseguire i controlli delle policy

```bash
node policy/scripts/check-policy.mjs
```

Controlli: monotonicità semver, unicità dell'hash degli artefatti, funzionalità richieste.

## Sicurezza e modello di minaccia

RepoMesh accede agli **eventi del registro** (JSON firmati), ai **manifesti dei nodi** (chiavi pubbliche + funzionalità), agli **indici del registro** (punteggi di fiducia generati automaticamente) e alla **testnet XRPL** (transazioni di ancoraggio; la pubblicazione rifiuta qualsiasi endpoint che non sia un endpoint di testnet noto). **Non** accede al codice sorgente del repository membro, alle chiavi private, alle credenziali dell'utente o ai dati di navigazione. Le chiavi di firma private non lasciano mai l'ambiente di esecuzione CI. L'accesso alla rete è limitato all'API GitHub (creazione di PR), alla testnet XRPL (ancoraggio) e a OSV.dev (ricerca di vulnerabilità). **Non vengono raccolti o inviati dati di telemetria**: zero analisi, zero segnalazioni di arresti anomali, zero comunicazioni verso casa. Vedere [SECURITY.md](SECURITY.md) per l'ambito completo, le autorizzazioni richieste e il processo di segnalazione delle vulnerabilità, e il [modello di minaccia](docs/threat-model.md) per il limite di fiducia del ciclo di vita della chiave (perché l'autenticità di `node.json` dipende dalla sua origine e perché la verifica sensibile alla revoca dovrebbe utilizzare `--anchored`).

Rafforzamento:

- Le chiamate ai processi figlio che interpolano dati variabili utilizzano `execFileSync` con argomenti di tipo array; le restanti chiamate `execSync` utilizzano stringhe di comando statiche e costanti, evitando così vulnerabilità di tipo shell injection.
- Il JSON del registro e dell'elenco viene analizzato all'interno di `try`/`catch`, con errori strutturati e numerati per riga; una riga non valida viene ignorata e segnalata, senza mai causare l'arresto anomalo dello strumento con un errore di stack non elaborato.
- La traversia del percorso viene impedita in tutte le operazioni sui file (risoluzione + controllo dei limiti).
- Analisi sicura ReDoS in ogni fase (nessuna espressione regolare non delimitata).
- Le chiavi private PEM vengono escluse tramite `.gitignore`, non vengono mai stampate su stdout o nei log CI e vengono scritte con permessi riservati al proprietario (`0600`).

## Test

La suite completa `node --test` copre Ed25519 firme, la convalida dello schema, l'integrità dell'albero di Merkle (v1 + RFC-6962 v2), le invarianti di tipo append-only, la prevenzione della traversia del percorso, la verifica dell'ancora, la lista di controllo degli attestatori affidabili e la convalida degli input in tutti i livelli: CLI, registro, ancora, verificatore e strumenti.

```bash
# Run lint, SPDX header verification, and all 10 test suites (including fast-check fuzzing) under c8 coverage floors:
npm run lint
npm run check:spdx
npm run test:coverage
```

Il numero di test aumenta con l'aggiunta di nuove suite: eseguire il comando sopra per ottenere il totale corrente, anziché affidarsi a un numero che potrebbe diventare obsoleto.

Le esecuzioni CI eseguono controlli rigorosi ESLint 9 (`npm run lint`), la verifica SPDX per singolo file (`node scripts/check-spdx.mjs`), tutte le 10 suite di test (incluse 3 suite di fuzzing deterministiche `fast-check`) sotto `c8`, con soglie di copertura combinate V8 (`--lines 85 --branches 75`, `validate-ledger` e `npm audit --audit-level=high --omit=dev`) per la radice, `anchor/xrpl` e `ledger` per ogni richiesta di pull (`ledger-ci.yml`, controlli obbligatori `validate-ledger` e `test`).

## Licenza

MIT

---

Realizzato da <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
