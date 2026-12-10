<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.md">English</a>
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

Libere o livro-razão e o temporizador de confiança ancorado no XRPL para uma rede de repositórios: eventos assinados, manifestos de nós e verificação. Separado do armazenamento de eventos do Attestia.

## Coloque no sistema

Attestia, Cognate e RepoMesh são três produtos.

**RepoMesh** é a rede de lançamento: eventos assinados, manifestos de nós e um temporizador de confiança ancorado no XRPL. Ele mantém seu próprio livro-razão RFC 6962.

**Attestia** prova que um evento, uma transação ou uma transição de estado ocorreu e vincula essa prova a uma cadeia. O domínio que ele oferece é a verdade financeira: cofre pessoal, tesouraria da organização e registrum. Suas provas de Merkle não são este livro-razão.

**Cognate** é o domínio de governança de IA no armazenamento de eventos e nas provas de Merkle do Attestia. Ele chama RepoMesh quando precisa que um lançamento seja verificado. Ele não mantém um segundo armazenamento de eventos e não usa a árvore de Merkle do Attestia para esta rede.

## O que há de novo nas versões 2.4 e 2.5

**Versão 2.5.4.**

- **2.5.4: análise de código rigorosa, testes de segurança, limites mínimos de cobertura e governança SPDX.** Adicionado o arquivo plano ESLint 9 (`eslint.config.mjs`, 0 erros/avisos), 3 conjuntos de testes de segurança determinísticos `fast-check` (`ledger-schema`, `crypto-merkle`, `policy-scoring`), integrados os limites de cobertura `c8` V8 (`>= 85%` linhas, `>= 75%` ramificações em todos os 10 conjuntos de testes / 1.152 testes), aplicação do cabeçalho SPDX por arquivo (`scripts/check-spdx.mjs`), D6 `sha256` vinculação de hash em modelos de transmissão, `STGB-VER-004` tratamento da recuperação do SBOM e `MAINTAINERS.md` / `GOVERNANCE.md` / `CONTRIBUTING.md` / `ROADMAP.md`.
- **2.5.2–2.5.3: OpenSSF Painel de avaliação e reforço da cadeia de fornecimento.** Fixou todas as GitHub ações em hashes SHA de 40 caracteres, aplicou o escopo de nível superior `permissions: {}` em todos os fluxos de trabalho, fixou a `Dockerfile` imagem base, ativou a rastreabilidade da construção SLSA do Sigstore (`actions/attest-build-provenance`) e publicou o OpenSSF selo de Melhores Práticas (`#17688`).
- **2.5.1: reforço da verificação.** Quando um verificador assina mais de um resultado para a mesma verificação, todos os consumidores agora selecionam o resultado mais recente com base na posição no livro-razão, e não no carimbo de data/hora do próprio assinante. Um `verifier.policy.json` ausente ou malformado agora resulta em falha e é tratado como fechado, e qualquer tipo de verificação que a política não reconheça é tratado como fechado em todos os modos.
- **2.5.0: falha no envio de dados para o nó âncora, o envio é bloqueado.** `post-anchor.mjs` recusa-se a enviar dados e não estabelece qualquer conexão, a menos que a configuração indique `testnet` e a URL WebSocket seja um ponto de extremidade conhecido da testnet. Uma variável de ambiente sozinha não consegue alterar o envio de dados para a mainnet. Consulte [XRPL Anchoring (Testnet Guard)](#ancoragem-xrpl-testnet-guard).
- **2.5.0: um teste obrigatório.** `validate-ledger` e `test` são verificações obrigatórias em `main`, e `registry-ci.yml` agora é executado apenas após `ledger-ci` ser executado com sucesso em `main`.
- **2.4.0: executar as validações do Cognate.** O livro-razão aceita três novos tipos de validação: `run.preregistered`, `run.outcome` e `cognate.root.anchored`, cada um com um resumo `sha256` e um URI `urn:cognate:...`. Apenas um nó `governance`, tanto em `trustedAttestors` quanto em `trustedRunAttestors` (atualmente, `mcp-tool-shop-org/cognate`), pode assiná-los, e não pode assinar mais nada. Cada `run.outcome` deve referenciar um evento `run.preregistered` já presente no livro-razão.
- **2.4.0: o contrato de assinatura é verificado.** Uma assinatura Ed25519 deve ser aplicada sobre os 32 bytes brutos de `canonicalHash`. O validador rejeita e invalida qualquer assinatura feita sobre o texto JSON canónico ou sobre a sequência hexadecimal de 64 caracteres.

Consulte [CHANGELOG.md](CHANGELOG.md) para a lista completa.

## O que é isso?

RepoMesh transforma uma coleção de repositórios em uma rede cooperativa. Cada repositório é um **nó** com:

- Um **manifesto** (`node.json`) declarando o que ele fornece e consome
- **Eventos assinados** transmitidos para um livro-razão de apenas anexação
- Um **registro** que indexa todos os nós e capacidades
- Um **perfil** que define o que "concluído" significa para a confiança

Atualmente, uma organização GitHub, mcp-tool-shop-org, opera o log, os atestadores, a verificação de política e a âncora XRPL. Sete nós registrados não significam sete operadores. Uma testemunha independente seria uma parte que esta organização não opera.

A rede impõe três invariantes:

1. **Saídas determinísticas** — mesmas entradas, mesmos artefatos
2. **Proveniência verificável** — cada lançamento é assinado e atestado
3. **Contratos compostos** — as interfaces são versionadas e legíveis por máquina

## Início rápido (1 comando + 2 segredos)

```bash
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source
# JSON output for CI piping:
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source --json
```

Isso gera tudo o que você precisa:
- `node.json` — seu manifesto de nó
- `repomesh.profile.json` — seu perfil escolhido
- `.github/workflows/repomesh-broadcast.yml` — fluxo de trabalho de transmissão de lançamento
- Ed25519 par de chaves de assinatura (a chave privada permanece local)

Em seguida, adicione dois segredos ao seu repositório:
1. `REPOMESH_SIGNING_KEY` — sua chave privada PEM (impressa por init)
2. `REPOMESH_LEDGER_TOKEN` — GitHub PAT com `contents:write` + `pull-requests:write` neste repositório

Faça um lançamento. A confiança converge automaticamente.

### Flags da CLI

Todos os comandos aceitam: `--quiet`, `--verbose`, `--debug`, `--no-color`. O comando `init` também suporta `--json` para saída legível por máquina.

Os complementos de shell estão disponíveis:

```bash
repomesh completion bash >> ~/.bashrc
repomesh completion zsh >> ~/.zshrc
```

### Substituições de ambiente

| Variável | Finalidade |
|----------|---------|
| `REPOMESH_LEDGER_URL` | Substituir o endpoint do livro-razão |
| `REPOMESH_MANIFESTS_URL` | Substituir o endpoint dos manifestos |
| `REPOMESH_FETCH_TIMEOUT` | Tempo limite de busca em ms |

### Perfis

| Perfil | Evidência | Verificações de garantia | Usar quando |
|---------|----------|-----------------|----------|
| `baseline` | Opcional | Nenhum obrigatório | Ferramentas internas, experimentos |
| `open-source` | SBOM + proveniência | Auditoria de licença + verificação de segurança | Padrão para OSS |
| `regulated` | SBOM + proveniência | Licença + segurança + reprodutibilidade | Crítico para a conformidade |

### Verificar confiança

```bash
node registry/scripts/verify-trust.mjs --repo your-org/your-repo
```

Mostra a pontuação de integridade, a pontuação de garantia e as recomendações específicas do perfil.

### Substituições

Personalização por repositório sem bifurcar os verificadores:

```json
// repomesh.overrides.json
{
  "license": { "allowlistAdd": ["WTFPL"] },
  "security": { "ignoreVulns": [{ "id": "GHSA-xxx", "justification": "Not reachable" }] }
}
```

## Estrutura do repositório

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

## Participação manual (5 minutos)

### 1. Crie seu manifesto de nó

Adicione `node.json` à raiz do seu repositório:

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

### 2. Gere um par de chaves de assinatura

```bash
# Mint an ed25519 key and a paste-ready node.json maintainer block:
npx @mcptoolshop/repomesh keygen --repo <your-org>/<your-repo> --out repomesh-private.pem
```

`keygen` imprime a chave pública + um `keyId` pronto para ser adicionado à entrada de seus `node.json` mantenedores e
grava a chave privada (modo 0600) apenas onde você indicar `--out` — nunca em um caminho rastreado. Armazene-a como um
GitHub segredo do repositório (`REPOMESH_SIGNING_KEY`). (Equivalente manual: `openssl genpkey -algorithm ED25519 ...`.)

> **Registre ≥2 chaves para um nó crítico para a confiança** (TUF §6.1): uma única chave não pode assinar sua própria
> revogação se for comprometida. `repomesh init --second-key` registra um segundo mantenedor distinto, para que uma
> chave possa revogar a outra — `init` alerta quando um nó tem apenas uma chave ativa.

### 3. Registre-se na rede

Abra um PR para este repositório, adicionando o manifesto do seu nó:

```
ledger/nodes/<your-org>/<your-repo>/node.json
ledger/nodes/<your-org>/<your-repo>/repomesh.profile.json
```

### 4. Adicione o fluxo de trabalho de transmissão

Copie `templates/repomesh-broadcast.yml` para o `.github/workflows/` do seu repositório.
Defina o segredo `REPOMESH_LEDGER_TOKEN` (um PAT com permissões granulares com conteúdos:write + pull-requests:write neste repositório).

Cada lançamento agora transmitirá automaticamente um evento assinado `ReleasePublished` para o livro-razão.

## Regras do livro-razão

- **Apenas anexação** — as linhas existentes são imutáveis
- **Validação de esquema** — cada evento é validado em relação a `schemas/event.schema.json`
- **Validação de assinatura** — cada evento é assinado por um mantenedor de nó registrado
- **Único** — sem entradas `(repo, version, type)` duplicadas
- **Carimbo de data/hora consistente** — não mais do que 1 hora no futuro ou 1 ano no passado

## Tipos de eventos

O livro-razão atualmente emite os tipos de eventos **ativos** abaixo. O restante são **reservados / planejados** — o
esquema os aceita, mas nenhum nó os emite ainda. Listamos eles para que o roteiro seja visível sem
implicar cobertura que não existe (honestidade transparente para um produto de confiança).

**Ativos (emitidos hoje):**

| Tipo | Quando |
|------|------|
| `ReleasePublished` | Uma nova versão é lançada |
| `AttestationPublished` | Um atestador verifica um lançamento |
| `ledger.anchor` | O nó âncora sela uma partição (raiz Merkle + memorando XRPL) |
| `attestation.dispute` | Um nó confiável contesta uma atestação (rebaixa o veredicto) |
| `KeyRotation` | Uma chave de mantenedor é rotacionada para um sucessor (potencial — assinaturas passadas permanecem válidas) |
| `KeyRevocation` | Uma chave de mantenedor é revogada (comprometimento = invalidação retroativa, RFC 5280) |

`AttestationPublished` também carrega as atestações de execução do Cognate (`run.preregistered`, `run.outcome`,
`cognate.root.anchored`, desde a versão 2.4.0), assinadas apenas por seu `governance` nó.

**Reservados / planejados (ainda não emitidos):**

| Tipo | Significado pretendido |
|------|------------------|
| `BreakingChangeDetected` | Uma alteração incompatível é introduzida |
| `HealthCheckFailed` | Um nó falha em seus próprios testes de integridade |
| `DependencyVulnFound` | Uma vulnerabilidade é encontrada em dependências |
| `InterfaceUpdated` | Um esquema de interface é alterado |
| `PolicyViolation` | Uma política de rede é violada. `policy/scripts/check-policy.mjs` pode construir e assinar um; nenhum está no livro-razão ainda |

## Rotação e revogação de chaves

As chaves de mantenedor têm um ciclo de vida. Uma chave pode ser **rotacionada** para um sucessor ou **revogada**, e
a verificação é **sensível ao tempo**: uma assinatura é confiável apenas se a chave era válida no momento da assinatura — o tempo de fechamento da âncora XRPL, o mesmo relógio confiável que o livro-razão já usa.

```bash
# Rotate to a successor key (the retired key's past signatures stay valid)
npx @mcptoolshop/repomesh key rotate --repo your-org/your-repo \
  --retiring mike-2026-01 --new-key mike-2026-06 --public-key new.pem

# Revoke a compromised key (signatures at/after the invalidity date are rejected)
npx @mcptoolshop/repomesh key revoke --repo your-org/your-repo \
  --key mike-2026-01 --reason compromise --invalid-after 2026-06-18T00:00:00Z
```

- A **rotação de rotina** é *prospectiva* — as assinaturas passadas da chave desativada permanecem válidas; ela simplesmente
para de assinar novos lançamentos.
- O **comprometimento** é *retroativo* (RFC 5280 §5.3.2) — qualquer assinatura cujo tempo de ancoragem comprovável seja
em/após a data de invalidação é rejeitada, e uma assinatura que não pode ser comprovada como anterior a ela é
rejeitada.
- Uma chave sem **nenhum** campo de ciclo de vida é considerada como tendo sido criada no início (sempre válida), para que os nós existentes verifiquem
sem alterações.
- As revogações são eventos assinados `KeyRevocation`; um nó de chave única cuja única chave foi comprometida é
recuperado por um nó de **governança** (`trustedPolicy`) assinando a revogação. Os nós críticos para a confiança
devem registrar **≥2 chaves** (TUF §6.1).
- Mesmo contra um `node.json` adulterado, uma revogação é reimposta a partir dos eventos assinados e ancorados no XRPL — um manifesto despojado não pode reativar uma chave revogada. Consulte o [modelo de ameaças](docs/threat-model.md)
para o limite (verifique em relação ao livro-razão canônico; use `--anchored` para verificações sensíveis à revogação).

## Tipos de nós

| Tipo | Função |
|------|------|
| `registry` | Indexa nós e capacidades |
| `attestor` | Verifica alegações (compilações, conformidade) |
| `policy` | Aplica regras (pontuação, controle) |
| `oracle` | Fornece dados externos |
| `compute` | Realiza trabalho (transformações, compilações) |
| `settlement` | Finaliza o estado |
| `governance` | Toma decisões; desde a versão 2.4.0, assina as atestações de execução do Cognate e nada mais |
| `identity` | Emite/verifica credenciais |

## Estendendo a rede — o contrato do plugin verificador

Novos **tipos de verificação** e **nós verificadores** são adicionados editando dados, não código. O registro de tipos de verificação, pesos de pontuação e permissões de tipo de nó estão em
[`verifier.policy.json`](verifier.policy.json) (validação de esquema, falha segura). Adicionar uma verificação (por exemplo,
`sast.scan`) é uma edição de política de ~6 linhas + um `node.json`, revisada em um PR — nenhuma alteração de código.

A única invariante: **registrado ≠ confiável**. O registro permite que uma verificação participe; o crédito ainda
requer um consenso do conjunto confiável. Guia completo:
[docs/verifier-plugin-contract.md](docs/verifier-plugin-contract.md).

## Verificação pública

Qualquer pessoa pode verificar um lançamento com um único comando — **não é necessário clonar**, a CLI obtém o livro-razão público para você:

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

Isto verifica:
1. Se o evento `ReleasePublished` existe e está assinado (Ed25519) por uma chave registada no **próprio repositório** `node.json` — uma chave registada num repositório diferente não pode validá-lo.
2. Se o perfil de confiança do repositório é satisfatório: todas as atestações exigidas pelo perfil (SBOM, proveniência, licença, segurança) estão presentes, assinadas por um atestador de confiança e o seu resultado mais recente, de acordo com a posição no livro-razão, é `pass` (de acordo com `(check, signer)`, o evento com o índice de livro-razão mais elevado tem precedência; o timestamp do signatário é apenas um dado), com pelo menos um atestador **independente**. Uma versão que contenha apenas uma auto-assinatura e nenhuma atestação independente reporta `UNVERIFIED`, nunca `PASS`.
3. Com `--anchored`: a raiz de Merkle da partição é recalculada e comparada com o manifesto, e — quando a rede estiver acessível — a transação XRPL na cadeia é obtida e confirmada (`validated` + `tesSUCCESS`, a conta de assinatura está na lista de permissões de âncoras de confiança e a nota na cadeia está ligada à raiz/hash do manifesto/contagem local). Offline, reporta `XRPL NOT verified` em vez de uma transação falsa; `--anchored` rigoroso falha então (use `--anchored-or-local` para aceitar um manifesto verificado localmente sem a prova na cadeia).

Para os controlos de CI, escolha um formato de saída com `--format <text|json|sarif|markdown>` (`--json` é um alias para `--format json`):

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored --format json
```

O **código de saída** é derivado do resultado triplo, pelo que um passo de CI pode usá-lo diretamente:

| Saída | Resultado | Significado |
|------|---------|---------|
| `0` | PASS | Autêntico e confirmado (ou NÃO VERIFICADO quando atenuado por `--fail-on=fail`). |
| `1` | FAIL | Falha grave — assinatura falsificada/de repositório incorreto, atestador não autorizado ou uma verificação obrigatória falhou. |
| `3` | NÃO VERIFICADO | Suave — ainda não ancorado, sem testemunha independente ou uma verificação obrigatória em falta. |
| `2` | — | Erro de utilização ou falha interna. |

### Container

A mesma CLI é publicada como `ghcr.io/mcp-tool-shop-org/repomesh`, com a etiqueta da versão npm e o hash git. A imagem é executada como um utilizador não root. Não contém uma chave de carteira.

```bash
docker run --rm ghcr.io/mcp-tool-shop-org/repomesh verify-anchor --tx <TX_HASH>
```

Publicar uma âncora é um comando separado. `XRPL_SEED` é passado em tempo de execução:

```bash
docker run --rm -e XRPL_SEED --entrypoint node ghcr.io/mcp-tool-shop-org/repomesh \
  anchor/xrpl/scripts/post-anchor.mjs
```

O fluxo de trabalho diário cria esta imagem a partir do checkout e publica-a.

### Ancoragem XRPL (Testnet Guard)

A ancoragem em `anchor/xrpl/config.json` é **apenas para testnet** (`"network": "testnet"`). `anchor/xrpl/scripts/post-anchor.mjs` impõe um controlo de ponto final de falha (`assertPostingEndpoint`) antes de validar `XRPL_SEED` ou construir um `xrpl.Client`:

- **Controlo padrão da testnet:** a publicação é recusada (código de saída diferente de zero, nenhum socket aberto), a menos que `config.network === "testnet"` **e** a URL resolvida WebSocket (`process.env.XRPL_WS_URL || config.rippledUrl`) esteja em `KNOWN_TESTNET_WS_URLS` (`wss://s.altnet.rippletest.net:51233`, `wss://clio.altnet.rippletest.net:51233`, `wss://testnet.xrpl-labs.com`). Definir `XRPL_WS_URL` para uma URL da mainnet ou desconhecida é recusado imediatamente com uma mensagem que indica a rede e a URL resolvidas.
- **Opção de entrada na mainnet (desativada):** uma variável de ambiente sozinha nunca pode alterar a publicação para a mainnet. A opção de entrada na mainnet requer um commit revisto em `anchor/xrpl/config.json` que define `"network": "mainnet"`, `"allowMainnetPosting": true` e `"mainnetAllowedEndpoints": ["wss://..."]`, contendo o ponto final de destino `wss://`, após adicionar o endereço clássico da mainnet financiado ao limite da lista de permissões enviada (`packages/repomesh-cli/src/trusted-anchor-accounts.mjs`). Essa lista de permissões é um limite: uma configuração obtida pode remover uma conta e não pode adicionar uma.

`--fail-on <fail\|unverified>` define o rigor. O padrão `unverified` falha tanto em FAIL como em NÃO VERIFICADO; `--fail-on=fail` permite que NÃO VERIFICADO passe (saída 0, com um aviso) para a adoção do modo de aviso.

Verifique um lote inteiro numa única carga do livro-razão com `verify-all` e verifique offline contra uma cópia local com `--local`:

```bash
# Every release in the trust index, warn-mode
npx @mcptoolshop/repomesh verify-all --from-registry --fail-on fail

# Offline against a local ledger checkout
npx @mcptoolshop/repomesh verify-release --repo org/repo --version 1.0.0 --local ./repomesh
```

**Controle-o no CI** com a ação composta incluída — veja [Usando a ação GitHub](docs/verification.md#using-the-github-action):

```yaml
- uses: mcp-tool-shop-org/repomesh/.github/actions/verify@v1
  with:
    repo: ${{ github.repository }}
    version: ${{ github.event.release.tag_name }}
    anchored: "true"
```

Veja [docs/verification.md](docs/verification.md) para o guia completo de verificação, modelo de ameaças e conceitos-chave.

### Use-o como uma biblioteca

O motor de verificação é exportado como uma API programática estável — incorpore-o nas suas próprias ferramentas em vez de executar o CLI:

```js
import { verifyRelease, buildSarif, exitCodeForStatus } from "@mcptoolshop/repomesh";

const result = await verifyRelease({ repo: "org/repo", version: "1.0.0", local: "./repomesh" });
process.exitCode = exitCodeForStatus(result.status);
```

### Ponto final de estado da rede

O painel publica uma informação legível por máquina [`status.json`](https://mcp-tool-shop-org.github.io/repomesh/status.json) para polling externo — atualização do livro-razão (com um sinal de livro-razão congelado), contagens de resultados de confiança, partições ancoradas vs. pendentes e um resumo `ok`/`degraded` com razões.

### Insignias de confiança

Os repositórios podem incorporar insignias de confiança do registo:

```markdown
[![Integrity](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/integrity.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Assurance](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/assurance.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Anchored](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/anchored.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
```

## Confiança e Verificação

### Verifique uma versão

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

### Ateste uma versão

> Atestar e executar verificadores são tarefas do **operador** que atuam numa cópia deste livro-razão, pelo que são executadas a partir de um checkout. A verificação de uma versão não — use o comando `npx` acima.

```bash
node attestor/scripts/attest-release.mjs --scan-new  # process all unattested releases
node attestor/scripts/attest-release.mjs --scan-new --dry-run  # preview without writing
```

Verificações: `sbom.present`, `provenance.present`, `signature.chain`

### Execute verificadores

```bash
node verifiers/license/scripts/verify-license.mjs --scan-new
node verifiers/security/scripts/verify-security.mjs --scan-new
```

Os limites do verificador de segurança (número máximo de CVEs, severidades permitidas) são configurados através de `verifiers/security/config.json`.

### Execute verificações de política

```bash
node policy/scripts/check-policy.mjs
```

Verificações: monotonicidade semver, unicidade do hash do artefacto, capacidades necessárias.

## Segurança e Modelo de Ameaças

RepoMesh toca em **eventos do livro-razão** (JSON assinado), **manifestos de nó** (chaves públicas + capacidades), **índices do registo** (pontuações de confiança geradas automaticamente) e **testnet XRPL** (transações de âncora; a publicação recusa qualquer ponto final que não seja um ponto final conhecido da testnet). Não toca no código-fonte do repositório do membro, chaves privadas, credenciais do utilizador ou dados de navegação. As chaves de assinatura privadas nunca saem do executor de CI. O acesso à rede é limitado à API GitHub (criação de PR), testnet XRPL (ancoragem) e OSV.dev (pesquisas de vulnerabilidades). **Nenhuma telemetria** é coletada ou enviada — zero análises, zero relatórios de falhas, zero comunicação para casa. Veja [SECURITY.md](SECURITY.md) para o escopo completo, permissões necessárias e processo de relatório de vulnerabilidades, e o [modelo de ameaças](docs/threat-model.md) para o limite de confiança do ciclo de vida da chave (por que a autenticidade de `node.json` depende da sua origem e por que a verificação sensível à revogação deve usar `--anchored`).

Reforço:

- As chamadas de processos filhos que interpolam dados variáveis usam `execFileSync` com argumentos de matriz; as chamadas `execSync` restantes usam strings de comando estáticas e constantes — não há vetores de injeção de shell.
- O JSON do livro-razão e do registo é analisado dentro de `try`/`catch` com erros estruturados e numerados por linha; uma linha malformada é ignorada e apresentada, nunca causando a falha da ferramenta com uma pilha de erros bruta.
- A travessia de caminhos é evitada em todas as operações de arquivo (resolução + verificação de limites).
- Análise segura ReDoS em todo o código (sem expressões regulares ilimitadas).
- As chaves privadas PEM são excluídas através de `.gitignore`, nunca são impressas no stdout ou nos logs do CI e são gravadas com permissões apenas para o proprietário (`0600`).

## Testes

O conjunto completo de testes `node --test` abrange Ed25519 assinaturas, validação de esquema, integridade da árvore de Merkle (v1 + RFC-6962 v2), invariantes de anexação exclusiva, prevenção de travessia de caminhos, verificação de âncora, a lista de permissões do atestador confiável e validação de entrada em todas as camadas da CLI, livro-razão, âncora, verificador e ferramentas.

```bash
# Run lint, SPDX header verification, and all 10 test suites (including fast-check fuzzing) under c8 coverage floors:
npm run lint
npm run check:spdx
npm run test:coverage
```

O número de testes aumenta à medida que novos conjuntos são adicionados — execute o comando acima para obter o total atual, em vez de confiar em um número que pode ficar desatualizado.

O CI executa testes rigorosos ESLint 9 (`npm run lint`), verificação SPDX por arquivo (`node scripts/check-spdx.mjs`),
todos os 10 conjuntos de testes (incluindo 3 conjuntos de testes de fuzz determinísticos `fast-check`) sob `c8`, com cobertura combinada V8 nos níveis `--lines 85 --branches 75`, `validate-ledger` e `npm audit --audit-level=high --omit=dev`
para o diretório raiz, `anchor/xrpl` e `ledger` em cada pedido de extração (`ledger-ci.yml`, verificações obrigatórias `validate-ledger` e `test`).

## Licença

MIT

---

Criado por <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
