<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.md">English</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

发布用于仓库网络的账本和基于 XRPL 的信任时钟：签名事件、节点清单和验证。与 Attestia 的事件存储分开。

## 放置在系统中

Attestia、Cognate 和 RepoMesh 是三个产品。

**RepoMesh** 是发布网络：签名事件、节点清单和基于 XRPL 的信任时钟。它维护自己的 RFC 6962 账本。

**Attestia** 证明某个事件、事务或状态转换已经发生，并将该证明与链绑定。它提供的领域是金融真相：个人保险库、组织金库和注册表。它的 Merkle 证明不是此账本。

**Cognate** 是 Attestia 事件存储和 Merkle 证明中的 AI 治理领域。当它需要检查发布时，它会调用 RepoMesh。它不维护第二个事件存储，并且它不使用 Attestia 的 Merkle 树来处理此网络。

## 2.4 和 2.5 版本的新内容

**版本 2.5.4。**

- **2.5.4：严格的 linting、模糊测试、覆盖率下限和 SPDX 治理。** 添加了扁平 ESLint 9（`eslint.config.mjs`，0 个错误/警告）、3 个确定性 `fast-check` 模糊测试套件（`ledger-schema`、`crypto-merkle`、`policy-scoring`）、合并了 `c8` V8 覆盖率门控（`>= 85%` 行、所有 10 个测试套件/1,152 个测试中的 `>= 75%` 个分支）、每个文件的 SPDX 标头强制执行（`scripts/check-spdx.mjs`）、D6 `sha256` 摘要绑定在广播模板中、`STGB-VER-004` SBOM 获取处理以及 `MAINTAINERS.md` / `GOVERNANCE.md` / `CONTRIBUTING.md` / `ROADMAP.md`。
- **2.5.2–2.5.3：OpenSSF Scorecard 和供应链强化。** 将所有 GitHub Actions 固定到 40 个字符的 SHA，在每个工作流程中限定了顶级 `permissions: {}`，摘要固定了 `Dockerfile` 基础镜像，启用了 Sigstore SLSA 构建溯源（`actions/attest-build-provenance`），并发布了 OpenSSF 最佳实践徽章（`#17688`）。
- **2.5.1：验证强化。** 当验证者对同一检查签名超过一个结果时，每个消费者现在都根据账本位置（而不是签名者自己的时间戳）选择最新的结果。缺少或格式错误的 `verifier.policy.json` 现在会导致验证失败，并且策略不识别的任何检查类型都会在所有模式下被视为失败。
- **2.5.0：锚点发布失败。** `post-anchor.mjs` 拒绝发布，并且除非配置中指定 `testnet` 并且 WebSocket URL 是已知的测试网络端点，否则不会打开任何连接。单独的环境变量无法将发布切换到主网。请参阅 [XRPL Anchoring (Testnet Guard)](#xrpl-锚定测试网保护)。
- **2.5.0：必需的测试门控。** `validate-ledger` 和 `test` 是 `main` 上的必需检查，并且 `registry-ci.yml` 现在仅在 `ledger-ci` 在 `main` 上成功后运行。
- **2.4.0：从 Cognate 运行证明。** 账本接受三种新的证明类型，分别是 `run.preregistered`、`run.outcome` 和 `cognate.root.anchored`，每种类型都具有 `sha256` 摘要和 `urn:cognate:...` URI。只有 `governance` 节点才能在 `trustedAttestors` 和 `trustedRunAttestors`（今天，`mcp-tool-shop-org/cognate`）上对它们进行签名，并且它不能对其他内容进行签名。每个 `run.outcome` 必须引用账本上已有的 `run.preregistered` 事件。
- **2.4.0：检查签名协议。** Ed25519 签名必须是对 `canonicalHash` 的 32 个原始字节的签名。验证器会拒绝对规范 JSON 文本或对 64 个字符的十六进制字符串进行签名的签名。

有关完整列表，请参阅 [CHANGELOG.md](CHANGELOG.md)。

## 这是什么？

RepoMesh 将一组仓库转换为一个协作网络。每个仓库都是一个 **节点**，具有：

- 一个 **清单**（`node.json`），声明它提供的内容和消耗的内容
- **签名事件**，广播到仅追加的账本
- 一个 **注册表**，索引所有节点和功能
- 一个 **配置文件**，定义“完成”对信任的含义

今天，一个 GitHub 组织，mcp-tool-shop-org，运行日志、证明者、策略检查和 XRPL 锚点。七个已注册的节点并不代表七个操作员。一个独立的见证者将是一个该组织不运营的实体。

该网络强制执行三个不变性：

1. **确定性输出**——相同的输入，相同的工件
2. **可验证的溯源**——每个发布都经过签名和证明
3. **可组合的协议**——接口已进行版本控制且可供机器读取

## 快速入门（1 个命令 + 2 个密钥）

```bash
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source
# JSON output for CI piping:
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source --json
```

这将生成您需要的一切：
- `node.json`——您的节点清单
- `repomesh.profile.json`——您选择的配置文件
- `.github/workflows/repomesh-broadcast.yml`——发布广播工作流程
- Ed25519 签名密钥对（私钥保留在本地）

然后将两个密钥添加到您的仓库中：
1. `REPOMESH_SIGNING_KEY`——您的私钥 PEM（由 init 打印）
2. `REPOMESH_LEDGER_TOKEN`——GitHub PAT，具有此仓库上的 `contents:write` + `pull-requests:write` 权限

发布一个版本。信任会自动收敛。

### CLI 标志

所有命令都接受：`--quiet`、`--verbose`、`--debug`、`--no-color`。 `init` 命令还支持 `--json`，以获得可供机器读取的输出。

提供 shell 补全：

```bash
repomesh completion bash >> ~/.bashrc
repomesh completion zsh >> ~/.zshrc
```

### 环境变量覆盖

| 变量 | 目的 |
|----------|---------|
| `REPOMESH_LEDGER_URL` | 覆盖账本端点 |
| `REPOMESH_MANIFESTS_URL` | 覆盖清单端点 |
| `REPOMESH_FETCH_TIMEOUT` | 以毫秒为单位的获取超时 |

### 配置文件

| 配置文件 | 证据 | 保证检查 | 使用时 |
|---------|----------|-----------------|----------|
| `baseline` | 可选 | 不需要 | 内部工具、实验 |
| `open-source` | SBOM + 溯源 | 许可证审核 + 安全扫描 | OSS 的默认设置 |
| `regulated` | SBOM + 溯源 | 许可证 + 安全 + 可重现性 | 对合规性至关重要 |

### 检查信任

```bash
node registry/scripts/verify-trust.mjs --repo your-org/your-repo
```

显示完整性得分、保证得分以及基于配置文件的建议。

### 覆盖

无需分叉验证器即可进行每个仓库的自定义：

```json
// repomesh.overrides.json
{
  "license": { "allowlistAdd": ["WTFPL"] },
  "security": { "ignoreVulns": [{ "id": "GHSA-xxx", "justification": "Not reachable" }] }
}
```

## 仓库结构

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

## 手动加入（5 分钟）

### 1. 创建您的节点清单

将 `node.json` 添加到您的仓库根目录：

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

### 2. 生成一个签名密钥对

```bash
# Mint an ed25519 key and a paste-ready node.json maintainer block:
npx @mcptoolshop/repomesh keygen --repo <your-org>/<your-repo> --out repomesh-private.pem
```

`keygen` 打印公钥 + 一个 `keyId`，可以直接放入您的 `node.json` 维护者条目中，并且
仅将私钥（模式 0600）写入您指定的 `--out` 位置——绝不会写入已跟踪的路径。将其存储为
GitHub 仓库密钥（`REPOMESH_SIGNING_KEY`）。（手动操作等效：`openssl genpkey -algorithm ED25519 ...`。）

> **为对信任至关重要的节点注册 ≥2 个密钥**（TUF §6.1）：单个密钥无法在被攻破后对其自身的撤销进行签名。`repomesh init --second-key` 注册一个不同的第二个维护者，以便一个
> 密钥可以撤销另一个密钥——`init` 警告当一个节点只有 1 个活动密钥时。

### 3. 向网络注册

向此仓库发起一个 PR，添加您的节点清单：

```
ledger/nodes/<your-org>/<your-repo>/node.json
ledger/nodes/<your-org>/<your-repo>/repomesh.profile.json
```

### 4. 添加广播工作流

将 `templates/repomesh-broadcast.yml` 复制到您的仓库的 `.github/workflows/` 中。
设置 `REPOMESH_LEDGER_TOKEN` 密钥（一个细粒度的 PAT，具有对该仓库的 contents:write + pull-requests:write 权限）。

现在，每次发布都会自动向账本广播一个已签名的 `ReleasePublished` 事件。

## 账本规则

- **仅追加**——现有的条目是不可变的
- **模式有效**——每个事件都必须符合 `schemas/event.schema.json` 模式
- **签名有效**——每个事件都必须由已注册的节点维护者签名
- **唯一**——不允许有重复的 `(repo, version, type)` 条目
- **时间戳合理**——不得超过未来 1 小时或过去 1 年

## 事件类型

账本当前会发出以下 **活动** 事件类型。其余的都是 **保留/计划中**——
模式接受它们，但目前没有任何节点发出它们。我们列出它们，以便让路线图可见，而不会暗示不存在的覆盖范围（对信任产品而言，这是诚实的做法）。

**活动（今天发出）：**

| 类型 | 时间 |
|------|------|
| `ReleasePublished` | 发布新版本 |
| `AttestationPublished` | 证明者验证发布 |
| `ledger.anchor` | 锚节点密封分区（Merkle 根 + XRPL 备忘录） |
| `attestation.dispute` | 受信任的节点对证明提出异议（降低判决结果） |
| `KeyRotation` | 维护者密钥轮换到继任者（预期——过去的签名仍然有效） |
| `KeyRevocation` | 维护者密钥被撤销（被攻破 = 具有追溯性的无效性，RFC 5280） |

`AttestationPublished` 还承载 Cognate 的运行证明（`run.preregistered`、`run.outcome`、
`cognate.root.anchored`，自 2.4.0 以来），仅由其 `governance` 节点签名。

**保留/计划中（尚未发出）：**

| 类型 | 预期含义 |
|------|------------------|
| `BreakingChangeDetected` | 引入了破坏性更改 |
| `HealthCheckFailed` | 节点未能通过自身的健康检查 |
| `DependencyVulnFound` | 在依赖项中发现了漏洞 |
| `InterfaceUpdated` | 接口模式已更改 |
| `PolicyViolation` | 违反了网络策略。`policy/scripts/check-policy.mjs` 可以构建并签名一个；目前还没有任何内容在账本上。 |

## 密钥轮换和撤销

维护者密钥具有生命周期。密钥可以轮换到继任者或撤销，并且
验证是 **基于时间的**：只有当密钥在签名的时间点有效时，签名才会被信任——XRPL 锚定关闭时间，这是账本已经使用的相同的受信任时钟。

```bash
# Rotate to a successor key (the retired key's past signatures stay valid)
npx @mcptoolshop/repomesh key rotate --repo your-org/your-repo \
  --retiring mike-2026-01 --new-key mike-2026-06 --public-key new.pem

# Revoke a compromised key (signatures at/after the invalidity date are rejected)
npx @mcptoolshop/repomesh key revoke --repo your-org/your-repo \
  --key mike-2026-01 --reason compromise --invalid-after 2026-06-18T00:00:00Z
```

- **常规轮换**是 *预期的*——已退役密钥的过去签名仍然有效；它只是停止对新发布进行签名。
- **被攻破**是 *具有追溯性的*（RFC 5280 §5.3.2）——任何其可证明的锚定时间在或在无效日期之后签名的签名都会被拒绝，并且无法证明其时间早于该日期的签名也会被拒绝。
- 具有 **无** 生命周期字段的密钥将被保留（始终有效），因此现有的节点会验证未更改的内容。
- 撤销是已签名的 `KeyRevocation` 事件；单个密钥节点（其唯一密钥被攻破）可以通过 **治理**（`trustedPolicy`）节点签名撤销事件来恢复。对信任至关重要的节点应注册 **≥2 个密钥**（TUF §6.1）。
- 即使在篡改了 `node.json` 的情况下，撤销也会从已签名的、XRPL 锚定的事件中重新强制执行——剥离的清单无法恢复已撤销的密钥。请参见 [威胁模型](docs/threat-model.md)，了解边界（与规范账本进行验证；对于对撤销敏感的检查，请使用 `--anchored`）。

## 节点类型

| 类型 | 角色 |
|------|------|
| `registry` | 索引节点和功能 |
| `attestor` | 验证声明（构建、合规性） |
| `policy` | 强制执行规则（评分、门控） |
| `oracle` | 提供外部数据 |
| `compute` | 执行工作（转换、构建） |
| `settlement` | 最终确定状态 |
| `governance` | 做出决策；自 2.4.0 以来，签名 Cognate 的运行证明，不执行其他任何操作 |
| `identity` | 颁发/验证凭据 |

## 扩展网络——验证器插件协议

新的 **检查类型**和 **验证器节点**是通过编辑数据而不是代码来添加的。检查类型注册表、评分权重和节点类型权限位于
[`verifier.policy.json`](verifier.policy.json)（模式验证，失败时关闭）。添加检查（例如，
`sast.scan`）是一个大约 6 行的策略编辑 + 一个 `node.json`，并在 PR 中进行审核——无需进行代码更改。

唯一的不变性：**已注册 ≠ 受信任。** 注册允许检查参与；信用仍然需要受信任集合的共识通过。完整指南：
[docs/verifier-plugin-contract.md](docs/verifier-plugin-contract.md)。

## 公共验证

任何人都可以使用一个命令来验证发布——**无需克隆**，CLI 会为您获取公共账本：

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

这会检查：
1. `ReleasePublished` 事件是否存在，并且是否由注册到**该仓库**的密钥 (`node.json`) 进行了签名 (Ed25519)——注册到不同仓库的密钥无法验证它。
2. 仓库的信任配置是否满足：每个配置要求的证明（SBOM、来源、许可证、安全性）都存在，由受信任的证明者签名，并且其最新的结果（按账本位置）为 `pass`（根据 `(check, signer)`，账本索引较高的事件获胜；签名者的时间戳仅为数据），并且至少有一个**独立的**证明者。仅包含自签名且没有独立证明的发布会报告 `UNVERIFIED`，而不是 `PASS`。
3. 使用 `--anchored`：重新计算分区的 Merkle 根，并与清单进行匹配，并且——当网络可访问时——获取链上 XRPL 交易并进行断言（`validated` + `tesSUCCESS`，签名帐户位于受信任的锚点允许列表中，并且链上备忘录与本地根/清单哈希/计数绑定）。在离线状态下，它会报告 `XRPL NOT verified`，而不是虚假的交易；严格的 `--anchored` 随后会失败（使用 `--anchored-or-local` 以接受本地验证的清单，而无需链上证明）。

对于 CI 门控，选择一种具有 `--format <text|json|sarif|markdown>` 的输出格式（`--json` 是 `--format json` 的别名）：

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored --format json
```

**退出代码**是从三态判决派生的，因此 CI 步骤可以直接对其进行门控：

| 退出 | 判决 | 含义 |
|------|---------|---------|
| `0` | PASS | 真实且有保证（或在 `--fail-on=fail` 放宽时为 UNVERIFIED）。 |
| `1` | FAIL | 严重错误——伪造/错误的仓库签名、不在允许列表中的证明者，或必需的检查失败。 |
| `3` | UNVERIFIED | 轻微——尚未锚定、没有独立的见证者，或缺少必需的检查。 |
| `2` | — | 用法错误或内部崩溃。 |

### 容器

相同的 CLI 以 `ghcr.io/mcp-tool-shop-org/repomesh` 的形式发布，并标记了 npm 版本和 git sha。该镜像以非 root 用户的身份运行。它不包含钱包种子。

```bash
docker run --rm ghcr.io/mcp-tool-shop-org/repomesh verify-anchor --tx <TX_HASH>
```

发布锚点是一个单独的命令。在运行时传递 `XRPL_SEED`：

```bash
docker run --rm -e XRPL_SEED --entrypoint node ghcr.io/mcp-tool-shop-org/repomesh \
  anchor/xrpl/scripts/post-anchor.mjs
```

每日工作流程会从检出内容构建此镜像，并使用它进行发布。

### XRPL 锚定（测试网保护）

在 `anchor/xrpl/config.json` 中进行锚定是**仅限测试网**（`"network": "testnet"`）。`anchor/xrpl/scripts/post-anchor.mjs` 强制执行一个失败关闭的端点保护（`assertPostingEndpoint`），然后再验证 `XRPL_SEED` 或构建 `xrpl.Client`：

- **默认测试网检查：**除非 `config.network === "testnet"` **并且**解析后的 WebSocket URL（`process.env.XRPL_WS_URL || config.rippledUrl`）位于 `KNOWN_TESTNET_WS_URLS`（`wss://s.altnet.rippletest.net:51233`、`wss://clio.altnet.rippletest.net:51233`、`wss://testnet.xrpl-labs.com`）中，否则拒绝发布（非零退出代码，不打开套接字）。如果将 `XRPL_WS_URL` 设置为主网或未知 URL，则会立即拒绝，并显示一条消息，其中包含已解析的网络和已解析的 URL。
- **主网选择（已禁用）：**仅凭环境变量永远无法将发布切换到主网。选择主网需要对 `anchor/xrpl/config.json` 中的已审核的提交进行设置，以设置 `"network": "mainnet"`、`"allowMainnetPosting": true` 和 `"mainnetAllowedEndpoints": ["wss://..."]`，其中包含目标 `wss://` 端点，然后在已发布的允许列表上限（`packages/repomesh-cli/src/trusted-anchor-accounts.mjs`）中添加已资助的主网经典地址。该允许列表是一个上限：获取的配置可以删除一个帐户，但不能添加一个帐户。

`--fail-on <fail\|unverified>` 设置严格性。默认 `unverified` 在 FAIL 和 UNVERIFIED 时都会失败；`--fail-on=fail` 允许 UNVERIFIED 通过（退出代码为 0，并显示警告），用于警告模式采用。

使用 `verify-all` 一次加载整个批次到账本中进行验证，并使用 `--local` 针对本地克隆进行离线验证：

```bash
# Every release in the trust index, warn-mode
npx @mcptoolshop/repomesh verify-all --from-registry --fail-on fail

# Offline against a local ledger checkout
npx @mcptoolshop/repomesh verify-release --repo org/repo --version 1.0.0 --local ./repomesh
```

使用捆绑的复合操作在 CI 中进行**门控**——请参阅
[使用 GitHub 操作](docs/verification.md#using-the-github-action)：

```yaml
- uses: mcp-tool-shop-org/repomesh/.github/actions/verify@v1
  with:
    repo: ${{ github.repository }}
    version: ${{ github.event.release.tag_name }}
    anchored: "true"
```

请参阅 [docs/verification.md](docs/verification.md) 以获取完整的验证指南、威胁模型和关键概念。

### 将其用作库

验证引擎被导出为稳定的程序化 API——将其嵌入到您自己的工具中，而不是调用 CLI：

```js
import { verifyRelease, buildSarif, exitCodeForStatus } from "@mcptoolshop/repomesh";

const result = await verifyRelease({ repo: "org/repo", version: "1.0.0", local: "./repomesh" });
process.exitCode = exitCodeForStatus(result.status);
```

### 网络状态端点

仪表板发布一个机器可读的 [`status.json`](https://mcp-tool-shop-org.github.io/repomesh/status.json)，用于外部轮询——账本新鲜度（带有冻结账本信号）、信任判决计数、已锚定与待处理的分区，以及 `ok`/`degraded` 汇总，其中包含原因。

### 信任徽章

仓库可以嵌入来自注册表的信任徽章：

```markdown
[![Integrity](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/integrity.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Assurance](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/assurance.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Anchored](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/anchored.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
```

## 信任与验证

### 验证发布

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

### 证明发布

> 证明和运行验证器是**操作员**任务，这些任务作用于此账本的克隆，因此它们从检出内容运行。验证发布不需要——使用上面的 `npx` 命令。

```bash
node attestor/scripts/attest-release.mjs --scan-new  # process all unattested releases
node attestor/scripts/attest-release.mjs --scan-new --dry-run  # preview without writing
```

检查：`sbom.present`、`provenance.present`、`signature.chain`

### 运行验证器

```bash
node verifiers/license/scripts/verify-license.mjs --scan-new
node verifiers/security/scripts/verify-security.mjs --scan-new
```

安全验证器阈值（最大 CVE 数量、允许的严重程度）通过 `verifiers/security/config.json` 进行配置。

### 运行策略检查

```bash
node policy/scripts/check-policy.mjs
```

检查：语义版本单调性、工件哈希唯一性、必需的功能。

## 安全与威胁模型

RepoMesh 涉及**账本事件**（已签名的 JSON）、**节点清单**（公钥 + 功能）、**注册表索引**（自动生成的信任分数）和 **XRPL 测试网**（锚点事务；发布拒绝任何不是已知测试网的端点）。它**不**涉及成员仓库源代码、私钥、用户凭据或浏览数据。私钥永远不会离开 CI 运行器。网络访问仅限于 GitHub API（PR 创建）、XRPL 测试网（锚定）和 OSV.dev（漏洞查找）。**不**收集或发送任何遥测数据——零分析、零崩溃报告、零回传。请参阅 [SECURITY.md](SECURITY.md) 以获取完整的范围、所需的权限和漏洞报告流程，以及 [威胁模型](docs/threat-model.md) 以了解密钥生命周期信任边界（为什么 `node.json` 的真实性取决于其来源，以及为什么对撤销敏感的验证应使用 `--anchored`）。

加固：

- 在子进程调用中，如果需要插入变量数据，则使用 `execFileSync` 并带有数组参数；其余的 `execSync` 调用使用静态、固定的命令字符串，从而避免了任何 shell 注入漏洞。
- 在 `try`/`catch` 中，账本和注册表的 JSON 数据会进行解析，并提供结构化的、带行号的错误信息；如果某一行格式不正确，则会跳过该行并报告，但不会导致工具因原始堆栈而崩溃。
- 在所有文件操作（解析 + 边界检查）中，都会防止路径遍历。
- 在整个过程中，都使用 ReDoS 安全的解析方法（不使用无限制的正则表达式）。
- 通过 `.gitignore` 排除 PEM 私钥，绝不会将其打印到标准输出或 CI 日志中，并且会以仅所有者可访问（`0600`）的权限进行写入。

## 测试

完整的 `node --test` 测试套件涵盖 Ed25519 签名、模式验证、Merkle 树完整性（v1 + RFC-6962 v2）、仅追加不变性、路径遍历防护、锚点验证、受信任的证明者允许列表以及在 CLI、账本、锚点、验证器和工具层中的输入验证。

```bash
# Run lint, SPDX header verification, and all 10 test suites (including fast-check fuzzing) under c8 coverage floors:
npm run lint
npm run check:spdx
npm run test:coverage
```

随着测试套件的增加，测试数量也会增加——运行上述命令以获取当前的测试总数，而不是依赖于一个可能会过时的数字。

CI 运行严格的 ESLint 9 (`npm run lint`) 测试、每个文件的 SPDX 验证（`node scripts/check-spdx.mjs`）、所有 10 个测试套件（包括 3 个确定性的 `fast-check` 模糊测试套件），并在 `c8` 合并的 V8 覆盖率阈值（`--lines 85 --branches 75`、`validate-ledger` 和 `npm audit --audit-level=high --omit=dev`）下，对每个拉取请求（`ledger-ci.yml`，必需的 `validate-ledger` 和 `test` 检查）进行测试，包括根目录、`anchor/xrpl` 和 `ledger`。

## 许可证

MIT

---

由 <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a> 构建
