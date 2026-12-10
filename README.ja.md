<p align="center">
  <a href="README.md">English</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

リポジトリネットワーク用のリリース台帳とXRPLにアンカーされた信頼クロック：署名されたイベント、ノードマニフェスト、および検証。Attestiaのイベントストアとは別にします。

## システム内の配置場所

Attestia、Cognate、およびRepoMeshは、3つの製品です。

**RepoMesh**はリリースネットワークです。署名されたイベント、ノードマニフェスト、およびXRPLにアンカーされた信頼クロックが含まれます。独自のRFC 6962台帳を保持します。

**Attestia**は、イベント、トランザクション、または状態遷移が発生したことを証明し、その証明をチェーンにバインドします。提供するドメインは、金融の真実です。個人用保管庫、組織の財務、およびレジストラムです。そのMerkle証明は、この台帳ではありません。

**Cognate**は、AttestiaのイベントストアとMerkle証明に基づくAIガバナンスドメインです。リリースチェックが必要な場合に、RepoMeshを呼び出します。2番目のイベントストアは保持せず、このネットワークにはAttestiaのMerkleツリーを使用しません。

## 2.4および2.5の新機能

**バージョン2.5.4**

- **2.5.4：厳格なリンティング、ファジング、カバレッジの最低基準、およびSPDXガバナンス。** フラットなESLint 9（`eslint.config.mjs`、エラー/警告なし）、3つの決定論的`fast-check`ファジングスイート（`ledger-schema`、`crypto-merkle`、`policy-scoring`）、`c8` V8カバレッジゲートをマージ（`>= 85%`行、すべての10のテストスイート/1,152テストにわたる`>= 75%`ブランチ）、ファイルごとのSPDXヘッダーの強制（`scripts/check-spdx.mjs`）、D6 `sha256`ダイジェストバインディングをブロードキャストテンプレートに、`STGB-VER-004` SBOMフェッチ処理、および`MAINTAINERS.md` / `GOVERNANCE.md` / `CONTRIBUTING.md` / `ROADMAP.md`を追加。
- **2.5.2～2.5.3：OpenSSFスコアカードとサプライチェーンの強化。** すべてのGitHubアクションを40文字のSHAに固定、すべてのワークフローにわたって最上位の`permissions: {}`をスコープ、ダイジェストで固定された`Dockerfile`ベースイメージ、Sigstore SLSAビルドプロベナンスを有効化（`actions/attest-build-provenance`）、およびOpenSSFベストプラクティスバッジを公開（`#17688`）。
- **2.5.1：検証の強化。** 検証者が同じチェックに対して複数の検証結果に署名した場合、すべてのコンシューマーは、署名者のタイムスタンプではなく、台帳の位置に基づいて最新のものを選択するようになりました。欠落または不正な形式の`verifier.policy.json`は、エラーとして処理され、ポリシーが認識していないチェックタイプは、すべてのモードでエラーとして扱われます。
- **2.5.0：アンカー投稿に失敗した場合のエラー処理。** `post-anchor.mjs`は、構成で`testnet`と指定され、WebSocket URLが既知のテストネットエンドポイントである場合にのみ、投稿し、接続を開きます。環境変数だけでは、メインネットへの投稿を切り替えることはできません。 [XRPL Anchoring (Testnet Guard)](#xrplアンカーテストネットガード)を参照してください。
- **2.5.0：必須のテストゲート。** `validate-ledger`と`test`は、`main`で必須のチェックであり、`registry-ci.yml`は、`main`で`ledger-ci`が成功した後にのみ実行されます。
- **2.4.0：Cognateからのアテステーションの実行。** 台帳は、3つの新しいアテステーションタイプ、`run.preregistered`、`run.outcome`、および`cognate.root.anchored`を受け入れ、それぞれに`sha256`ダイジェストと`urn:cognate:...`URIが関連付けられています。これらに署名できるのは、両方の`trustedAttestors`と`trustedRunAttestors`（今日では`mcp-tool-shop-org/cognate`）にある`governance`ノードのみであり、それ以外には署名できません。すべての`run.outcome`は、台帳にすでに存在する`run.preregistered`イベントを参照する必要があります。
- **2.4.0：署名契約がチェックされます。** Ed25519署名は、`canonicalHash`の32バイトの生のバイトに適用される必要があります。検証者は、カノニカルJSONテキストまたは64文字の16進文字列で作成された署名を拒否します。

完全なリストについては、[CHANGELOG.md](CHANGELOG.md)を参照してください。

## これは何ですか？

RepoMeshは、リポジトリのコレクションを協調的なネットワークに変換します。各リポジトリは、次の機能を持つ**ノード**です。

- `node.json`（ノードマニフェスト）で、提供するものと消費するものを宣言します。
- 署名されたイベントを、追記専用の台帳にブロードキャストします。
- すべてのノードと機能をインデックス化する**レジストリ**。
- 信頼の「完了」を定義する**プロファイル**。

現在、1つのGitHub組織（mcp-tool-shop-org）が、ログ、アテスター、ポリシーチェック、およびXRPLアンカーを運用しています。7つの登録されたノードは、7つのオペレーターを意味するわけではありません。独立した証人とは、この組織が運用していない当事者のことです。

ネットワークは、次の3つの不変性を強制します。

1. **決定的な出力** — 同じ入力、同じ成果物
2. **検証可能なプロベナンス** — すべてのリリースに署名され、アテステーションされます。
3. **組み合わせ可能な契約** — インターフェースはバージョン管理され、機械可読です。

## クイックスタート（1つのコマンド+2つのシークレット）

```bash
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source
# JSON output for CI piping:
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source --json
```

これは、必要なものをすべて生成します。
- `node.json` — ノードマニフェスト
- `repomesh.profile.json` — 選択したプロファイル
- `.github/workflows/repomesh-broadcast.yml` — リリースブロードキャストワークフロー
- Ed25519 署名キーペア（プライベートキーはローカルに保持されます）

次に、次の2つのシークレットをリポジトリに追加します。
1. `REPOMESH_SIGNING_KEY` — プライベートキーPEM（initによって出力されます）
2. `REPOMESH_LEDGER_TOKEN` — GitHub PAT。このリポジトリで、`contents:write`と`pull-requests:write`の権限が必要です。

リリースを作成します。信頼は自動的に収束します。

### CLIフラグ

すべてのコマンドは、次のフラグを受け入れます。`--quiet`、`--verbose`、`--debug`、`--no-color`。 `init`コマンドは、機械可読の出力のために、`--json`もサポートします。

シェル補完が利用可能です。

```bash
repomesh completion bash >> ~/.bashrc
repomesh completion zsh >> ~/.zshrc
```

### 環境オーバーライド

| 変数 | 目的 |
|----------|---------|
| `REPOMESH_LEDGER_URL` | 台帳エンドポイントをオーバーライドします。 |
| `REPOMESH_MANIFESTS_URL` | マニフェストエンドポイントをオーバーライドします。 |
| `REPOMESH_FETCH_TIMEOUT` | フェッチのタイムアウト（ミリ秒単位）。 |

### プロファイル

| プロファイル | 証拠 | 保証チェック | 使用するタイミング |
|---------|----------|-----------------|----------|
| `baseline` | オプション | 必須ではありません。 | 内部ツール、実験 |
| `open-source` | SBOM + プロベナンス | ライセンス監査 + セキュリティスキャン | OSSのデフォルト |
| `regulated` | SBOM + プロベナンス | ライセンス + セキュリティ + 再現性 | コンプライアンスが重要な場合 |

### 信頼をチェックします

```bash
node registry/scripts/verify-trust.mjs --repo your-org/your-repo
```

整合性スコア、保証スコア、プロファイルに対応した推奨事項を表示します。

### オーバーライド

検証者をフォークすることなく、リポジトリごとのカスタマイズ：

```json
// repomesh.overrides.json
{
  "license": { "allowlistAdd": ["WTFPL"] },
  "security": { "ignoreVulns": [{ "id": "GHSA-xxx", "justification": "Not reachable" }] }
}
```

## リポジトリ構造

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

## 手動での参加（5分）

### 1. ノードマニフェストを作成します

次の`node.json`をリポジトリのルートに追加します。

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

### 2. 署名キーペアを生成します

```bash
# Mint an ed25519 key and a paste-ready node.json maintainer block:
npx @mcptoolshop/repomesh keygen --repo <your-org>/<your-repo> --out repomesh-private.pem
```

`keygen`は、公開鍵と、あなたの`node.json`のメンテナーのエントリに挿入できる`keyId`を出力し、
秘密鍵（モード0600）は、あなたが指定した`--out`の場所にのみ書き込みます。決して追跡対象のパスには書き込みません。これを
GitHubリポジトリのシークレット（`REPOMESH_SIGNING_KEY`）として保存します。（手動での操作に相当：`openssl genpkey -algorithm ED25519 ...`。）

> **信頼にとって重要なノードには、≥2 つのキーを登録してください**（TUF §6.1）：単一のキーでは、侵害された場合に自身の失効署名を行うことはできません。`repomesh init --second-key` は、別のメンテナーを登録し、1 つのキーで別のキーを失効できるようにします。`init` は、ノードにアクティブなキーが 1 つしかない場合に警告します。

### 3. ネットワークへの登録

このリポジトリにノードマニフェストを追加する PR を開きます。

```
ledger/nodes/<your-org>/<your-repo>/node.json
ledger/nodes/<your-org>/<your-repo>/repomesh.profile.json
```

### 4. ブロードキャストワークフローの追加

`templates/repomesh-broadcast.yml` をリポジトリの `.github/workflows/` にコピーします。
`REPOMESH_LEDGER_TOKEN` シークレット（このリポジトリに対する contents:write + pull-requests:write の権限を持つ、きめ細かい PAT）を設定します。

今後のすべてのリリースは、署名された `ReleasePublished` イベントを自動的にレジャーにブロードキャストします。

## レジャーのルール

- **追加のみ** — 既存の行は不変
- **スキーマ検証** — すべてのイベントは `schemas/event.schema.json` に対して検証されます
- **署名検証** — すべてのイベントは、登録されたノードメンテナーによって署名されます
- **一意性** — 重複する `(repo, version, type)` エントリは許可されません
- **タイムスタンプの妥当性** — 未来 1 時間以内、または過去 1 年以内のタイムスタンプ

## イベントタイプ

レジャーは現在、以下の **ライブ** イベントタイプを出力します。残りのイベントは **予約済み/計画中** であり、スキーマはそれらを受け入れますが、まだどのノードもそれらを出力していません。ロードマップが明確になるようにリストアップしますが、存在しない機能を暗示するものではありません（信頼製品における率直さ）。

**ライブ（本日出力）：**

| タイプ | 発生するタイミング |
|------|------|
| `ReleasePublished` | 新しいバージョンがリリースされたとき |
| `AttestationPublished` | アテスターがリリースを検証したとき |
| `ledger.anchor` | アンカーノードがパーティションをシールしたとき（Merkle ルート + XRPL メモ） |
| `attestation.dispute` | 信頼できるノードがアテステーションに異議を申し立てたとき（検証結果をダウングレード） |
| `KeyRotation` | メンテナーキーが後継者にローテーションされたとき（将来的な操作 — 過去の署名は有効なまま） |
| `KeyRevocation` | メンテナーキーが失効されたとき（侵害 = 事後的な無効化、RFC 5280） |

`AttestationPublished` は、Cognate の実行アテステーション（`run.preregistered`、`run.outcome`、
`cognate.root.anchored`、バージョン 2.4.0 以降）も持ち、それらはその `governance` ノードによってのみ署名されます。

**予約済み/計画中（まだ出力されていない）：**

| タイプ | 意図された意味 |
|------|------------------|
| `BreakingChangeDetected` | 破壊的な変更が導入されたとき |
| `HealthCheckFailed` | ノードが自身のヘルスチェックに失敗したとき |
| `DependencyVulnFound` | 依存関係に脆弱性が発見されたとき |
| `InterfaceUpdated` | インターフェーススキーマが変更されたとき |
| `PolicyViolation` | ネットワークポリシーに違反したとき。`policy/scripts/check-policy.mjs` は、それを作成して署名できます。まだレジャーには存在しません。 |

## キーのローテーションと失効

メンテナーキーにはライフサイクルがあります。キーは後継者に **ローテーション** することも、**失効** することもでき、検証は **時間依存** です。署名が信頼されるのは、そのキーが署名時の信頼できる時間帯に有効であった場合のみです。信頼できる時間帯は、XRPL アンカーのクローズ時間であり、レジャーがすでに使用している信頼できるクロックと同じです。

```bash
# Rotate to a successor key (the retired key's past signatures stay valid)
npx @mcptoolshop/repomesh key rotate --repo your-org/your-repo \
  --retiring mike-2026-01 --new-key mike-2026-06 --public-key new.pem

# Revoke a compromised key (signatures at/after the invalidity date are rejected)
npx @mcptoolshop/repomesh key revoke --repo your-org/your-repo \
  --key mike-2026-01 --reason compromise --invalid-after 2026-06-18T00:00:00Z
```

- **定期的なローテーション** は *将来的な操作* です。退役したキーの過去の署名は有効なままです。単に、新しいリリースの署名を行わなくなります。
- **侵害** は *事後的な操作* です（RFC 5280 §5.3.2）。証明可能なアンカー時間が無効化日以降であるすべての署名は拒否され、その日付より前に署名されたことが証明できない署名も拒否されます。
- **ライフサイクルフィールドを持たない** キーは、過去のキーとして扱われ（常に有効）、既存のノードは変更なしで検証します。
- 失効は、署名された `KeyRevocation` イベントです。唯一のキーが侵害された単一キーノードは、**ガバナンス**（`trustedPolicy`）ノードが失効に署名することで復旧されます。信頼にとって重要なノードは、**≥2 つのキー** を登録する必要があります（TUF §6.1）。
- 変更された `node.json` に対してでも、失効は署名され、XRPL にアンカーされたイベントから再適用されます。改ざんされたマニフェストでは、失効されたキーを復活させることはできません。詳細については、[脅威モデル](docs/threat-model.md) を参照してください（境界については、正規のレジャーに対して検証し、失効に敏感なチェックには `--anchored` を使用します）。

## ノードの種類

| 種類 | 役割 |
|------|------|
| `registry` | ノードと機能をインデックス化します |
| `attestor` | クレームを検証します（ビルド、コンプライアンス） |
| `policy` | ルールを適用します（スコアリング、ゲート） |
| `oracle` | 外部データを提供します |
| `compute` | 作業を実行します（変換、ビルド） |
| `settlement` | 状態を確定します |
| `governance` | 意思決定を行います。バージョン 2.4.0 以降、Cognate の実行アテステーションに署名し、それ以外のことは行いません。 |
| `identity` | 資格情報の発行/検証 |

## ネットワークの拡張 — verifier-plugin コントラクト

新しい **チェックの種類** と **検証ノード** は、コードではなくデータ編集によって追加されます。チェックの種類レジストリ、スコアリングの重み、ノードの種類権限は、[`verifier.policy.json`](verifier.policy.json) に保存されます（スキーマ検証済み、失敗した場合は閉じる）。チェックを追加する（例：
`sast.scan`）には、約 6 行のポリシー編集と `node.json` が必要であり、PR でレビューされます。コードの変更は必要ありません。

唯一の不変性：**登録されている ≠ 信頼されている**。登録により、チェックは参加できるようになりますが、信頼を得るには、信頼できるセットのコンセンサスが必要です。完全なガイド：
[docs/verifier-plugin-contract.md](docs/verifier-plugin-contract.md)。

## パブリック検証

誰でも 1 つのコマンドでリリースを検証できます。**クローンは必要ありません**。CLI は、パブリックレジャーを自動的に取得します。

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

これは以下のことを確認します。
1. `ReleasePublished`イベントが存在し、そのイベントは、**そのリポジトリ自体に**登録された`node.json`キーによって署名されている（Ed25519）。別のリポジトリに登録されたキーでは、このイベントを検証することはできません。
2. リポジトリの信頼プロファイルが満たされている：プロファイルで必要なすべての証明（SBOM、出所、ライセンス、セキュリティ）が存在し、信頼できる認証者によって署名され、その最新の結果が台帳の位置で`pass`（`(check, signer)`によれば、より大きな台帳インデックスのイベントが優先されます。署名者のタイムスタンプはデータのみです）であり、少なくとも1つの**独立した**認証者が存在します。自己署名のみで独立した認証者がいないリリースの場合、`UNVERIFIED`が報告され、決して`PASS`は報告されません。
3. `--anchored`を使用する場合：パーティションのMerkleルートが再計算され、マニフェストと照合され、ネットワークに接続されている場合は、オンチェーンのXRPLトランザクションが取得され、検証されます（`validated` + `tesSUCCESS`、署名アカウントは信頼できるアンカーの許可リストにあり、オンチェーンのメモがローカルのルート/マニフェストハッシュ/カウントにバインドされます）。オフラインの場合、偽のトランザクションではなく`XRPL NOT verified`が報告されます。厳密な`--anchored`チェックは失敗します（オンチェーンの証明なしでローカルで検証されたマニフェストを受け入れるには、`--anchored-or-local`を使用します）。

CIゲートの場合、`--format <text|json|sarif|markdown>`の出力形式を選択する（`--json`は`--format json`のエイリアス）。

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored --format json
```

**終了コード**はトリステートの検証結果から導き出されるため、CIステップで直接ゲート処理できる。

| 終了 | 検証結果 | 意味 |
|------|---------|---------|
| `0` | PASS | 信頼性が高く、保証されている（または、`--fail-on=fail`によって緩和された場合はUNVERIFIED）。 |
| `1` | FAIL | 重大な失敗 - 偽造/間違ったリポジトリの署名、許可リストにない認証者、または必要なチェックが失敗。 |
| `3` | UNVERIFIED | 軽微 - まだアンカーされていない、独立した証拠がない、または必要なチェックが不足している。 |
| `2` | — | 使用方法のエラーまたは内部的なクラッシュ。 |

### コンテナ

同じCLIが、npmバージョンとgit shaでタグ付けされて、`ghcr.io/mcp-tool-shop-org/repomesh`として公開される。イメージは非rootユーザーとして実行される。ウォレットシードは含まれていない。

```bash
docker run --rm ghcr.io/mcp-tool-shop-org/repomesh verify-anchor --tx <TX_HASH>
```

アンカーを投稿するには、別のコマンドを使用する。実行時に`XRPL_SEED`が渡される。

```bash
docker run --rm -e XRPL_SEED --entrypoint node ghcr.io/mcp-tool-shop-org/repomesh \
  anchor/xrpl/scripts/post-anchor.mjs
```

毎日のワークフローでは、このイメージをチェックアウトからビルドし、それを使って投稿する。

### XRPLアンカー（テストネットガード）

`anchor/xrpl/config.json`でのアンカーは**テストネットのみ**である（`"network": "testnet"`）。`anchor/xrpl/scripts/post-anchor.mjs`は、`XRPL_SEED`を検証するか、`xrpl.Client`を構築する前に、フェイルクローズエンドポイントガード（`assertPostingEndpoint`）を強制する。

- **デフォルトのテストネットチェック:** `config.network === "testnet"`**かつ**解決されたWebSocket URL（`process.env.XRPL_WS_URL || config.rippledUrl`）が`KNOWN_TESTNET_WS_URLS`（`wss://s.altnet.rippletest.net:51233`、`wss://clio.altnet.rippletest.net:51233`、`wss://testnet.xrpl-labs.com`）にある場合を除き、投稿は拒否される（ゼロ以外の終了コード、ソケットは開かない）。`XRPL_WS_URL`をメインネットまたは不明なURLに設定すると、解決されたネットワークと解決されたURLの両方を明示するメッセージとともに、すぐに拒否される。
- **メインネットのオプトイン（無効）:** 環境変数だけでは、投稿をメインネットに切り替えることはできない。メインネットへのオプトインには、`anchor/xrpl/config.json`にレビューされたコミットがあり、ターゲットの`wss://`エンドポイントを含む`"network": "mainnet"`、`"allowMainnetPosting": true`、および`"mainnetAllowedEndpoints": ["wss://..."]`を設定する必要がある。その後、出荷される許可リストの天井に、資金が投入されたメインネットのクラシックアドレスを追加する必要がある（`packages/repomesh-cli/src/trusted-anchor-accounts.mjs`）。その許可リストは上限である。取得した構成は、アカウントを削除できるが、追加することはできない。

`--fail-on <fail\|unverified>`は厳密さを設定する。デフォルトの`unverified`は、FAILとUNVERIFIEDの両方で失敗する。`--fail-on=fail`は、警告モードでの導入のために、UNVERIFIEDがPASS（終了コード0、警告付き）になるようにする。

`verify-all`を使用して、1つの台帳ロードで一括して検証し、`--local`を使用して、ローカルのクローンに対してオフラインで検証する。

```bash
# Every release in the trust index, warn-mode
npx @mcptoolshop/repomesh verify-all --from-registry --fail-on fail

# Offline against a local ledger checkout
npx @mcptoolshop/repomesh verify-release --repo org/repo --version 1.0.0 --local ./repomesh
```

バンドルされた複合アクションを使用して、**CIでゲート処理する** - [Using the GitHub Action](docs/verification.md#using-the-github-action)を参照。

```yaml
- uses: mcp-tool-shop-org/repomesh/.github/actions/verify@v1
  with:
    repo: ${{ github.repository }}
    version: ${{ github.event.release.tag_name }}
    anchored: "true"
```

完全な検証ガイド、脅威モデル、および主要な概念については、[docs/verification.md](docs/verification.md)を参照。

### ライブラリとして使用する

検証エンジンは、安定したプログラムAPIとしてエクスポートされる。CLIにシェルコマンドを実行する代わりに、独自のツールに組み込むことができる。

```js
import { verifyRelease, buildSarif, exitCodeForStatus } from "@mcptoolshop/repomesh";

const result = await verifyRelease({ repo: "org/repo", version: "1.0.0", local: "./repomesh" });
process.exitCode = exitCodeForStatus(result.status);
```

### ネットワークステータスエンドポイント

ダッシュボードは、外部ポーリング用の機械可読な[`status.json`](https://mcp-tool-shop-org.github.io/repomesh/status.json)を公開する。台帳の鮮度（フローズン台帳シグナル付き）、信頼の検証カウント、アンカーされたパーティションと保留中のパーティション、および`ok`/`degraded`ロールアップ（理由付き）。

### 信頼バッジ

リポジトリは、レジストリから信頼バッジを埋め込むことができる。

```markdown
[![Integrity](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/integrity.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Assurance](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/assurance.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Anchored](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/anchored.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
```

## 信頼と検証

### リリースを検証する

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

### リリースを認証する

> 認証と検証ツールの実行は、この台帳のクローンに対して動作する**オペレーター**のタスクであるため、チェックアウトから実行される。リリースの検証は行わない。上記の`npx`コマンドを使用する。

```bash
node attestor/scripts/attest-release.mjs --scan-new  # process all unattested releases
node attestor/scripts/attest-release.mjs --scan-new --dry-run  # preview without writing
```

チェック：`sbom.present`、`provenance.present`、`signature.chain`

### 検証ツールを実行する

```bash
node verifiers/license/scripts/verify-license.mjs --scan-new
node verifiers/security/scripts/verify-security.mjs --scan-new
```

セキュリティ検証のしきい値（最大CVE数、許可される重大度）は、`verifiers/security/config.json`を介して構成によって制御される。

### ポリシーチェックを実行する

```bash
node policy/scripts/check-policy.mjs
```

チェック：semverの単調性、アーティファクトハッシュの一意性、必要な機能。

## セキュリティと脅威モデル

RepoMeshは、**台帳イベント**（署名されたJSON）、**ノードマニフェスト**（公開鍵＋機能）、**レジストリインデックス**（自動生成された信頼スコア）、および**XRPLテストネット**（アンカー取引；既知のテストネット以外のエンドポイントへの投稿は拒否）にアクセスします。**メンバーリポジトリのソースコード、秘密鍵、ユーザー認証情報、または閲覧データにはアクセスしません**。秘密の署名鍵は、CIランナーから決して外部に送信されません。ネットワークへのアクセスは、GitHub API（プルリクエストの作成）、XRPLテストネット（アンカーリング）、およびOSV.dev（脆弱性の検索）に限定されます。**いかなるテレメトリーも収集または送信されません**。分析、クラッシュレポート、または外部へのデータ送信は一切行いません。完全な範囲、必要な権限、および脆弱性報告プロセスについては、[SECURITY.md](SECURITY.md)を参照してください。また、鍵のライフサイクルにおける信頼の境界（なぜ`node.json`の真正性はそのソースに依存し、なぜ取り消しに敏感な検証には`--anchored`を使用すべきか）については、[脅威モデル](docs/threat-model.md)を参照してください。

ハードニング：

- 変数データを補間する子プロセス呼び出しは、配列引数とともに`execFileSync`を使用します。残りの`execSync`の呼び出しは、静的で一定のコマンド文字列を使用します。これにより、シェルインジェクションの脆弱性がなくなります。
- LedgerおよびregistryのJSONは、構造化された行番号付きのエラーとともに、`try`/`catch`内で解析されます。不正な形式の行はスキップされ、エラーとして表示されますが、生のスタックによってツールがクラッシュすることはありません。
- すべてのファイル操作（解決 + 境界チェック）において、パス・トラバーサルの脆弱性を防止します。
- ReDoSに準拠した解析を全体で実施します（無制限の正規表現は使用しません）。
- PEM形式の秘密鍵は、`.gitignore`によって除外され、標準出力またはCIログに出力されることはなく、所有者のみがアクセスできる（`0600`）権限で書き込まれます。

## テスト

完全な`node --test`スイートは、Ed25519の署名、スキーマ検証、Merkleツリーの整合性（v1 + RFC-6962 v2）、追加専用の不変性、パス・トラバーサルの脆弱性の防止、アンカー検証、信頼できるアテスターの許可リスト、およびCLI、ledger、アンカー、検証者、およびツールレイヤー全体での入力検証を網羅します。

```bash
# Run lint, SPDX header verification, and all 10 test suites (including fast-check fuzzing) under c8 coverage floors:
npm run lint
npm run check:spdx
npm run test:coverage
```

スイートを追加するたびにテストの数が増加します。現在の合計を実行するには、上記のコマンドを使用し、古い数値に依存しないようにしてください。

CIでは、厳格なルールセットESLint 9（`npm run lint`）に従って実行し、ファイルごとのSPDX検証（`node scripts/check-spdx.mjs`）を行います。
10個すべてのテストスイート（うち3つは決定的な`fast-check`ファジングスイート）が、`c8`の下でマージされ、V8のコードカバレッジが測定されました。
階数（`--lines 85 --branches 75`）、`validate-ledger`、および`npm audit --audit-level=high --omit=dev`
ルートに対して、すべてのプルリクエストで`anchor/xrpl`と`ledger`を実行します（`ledger-ci.yml`、必須`validate-ledger`）。
および`test`のチェックを行います。

## ライセンス

MIT

---

<a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>によって作成
