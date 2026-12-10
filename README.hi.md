<p align="center">
  <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.md">English</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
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

रिपॉजिटरी नेटवर्क के लिए रिलीज़ लेज़र और एक्सआरपीएल-आधारित ट्रस्ट क्लॉक: हस्ताक्षरित इवेंट, नोड मेनिफेस्ट और सत्यापन। एटटेस्टिया के इवेंट स्टोर से अलग।

## सिस्टम में रखें

एटटेस्टिया, कॉग्नेट और RepoMesh तीन उत्पाद हैं।

**RepoMesh** रिलीज़ नेटवर्क है: हस्ताक्षरित इवेंट, नोड मेनिफेस्ट और एक एक्सआरपीएल-आधारित ट्रस्ट क्लॉक। यह अपना आरएफसी 6962 लेज़र रखता है।

**एटटेस्टिया** यह साबित करता है कि कोई इवेंट, लेनदेन या स्थिति परिवर्तन हुआ, और उस प्रमाण को एक श्रृंखला से जोड़ता है। इसका डोमेन वित्तीय सत्य है: व्यक्तिगत वॉल्ट, संगठन का खजाना और रजिस्ट्रम। इसके मर्कल प्रमाण इस लेज़र नहीं हैं।

**कॉग्नेट** एटटेस्टिया के इवेंट स्टोर और मर्कल प्रमाणों पर एआई गवर्नेंस डोमेन है। जब इसे किसी रिलीज़ की जांच करने की आवश्यकता होती है, तो यह RepoMesh को कॉल करता है। यह दूसरा इवेंट स्टोर नहीं रखता है, और यह इस नेटवर्क के लिए एटटेस्टिया के मर्कल ट्री का उपयोग नहीं करता है।

## 2.4 और 2.5 में नया क्या है

**संस्करण 2.5.4।**

- **2.5.4: सख्त लिंटिंग, फज़िंग, कवरेज सीमाएं और एसपीडीएक्स गवर्नेंस।** फ्लैट ESLint 9 (`eslint.config.mjs`, 0 त्रुटियां/चेतावनी), 3 नियतात्मक `fast-check` फज़ सूट (`ledger-schema`, `crypto-merkle`, `policy-scoring`), `c8` V8 कवरेज गेट मर्ज किए गए (`>= 85%` लाइनें, सभी 10 परीक्षण सूट / 1,152 परीक्षणों में `>= 75%` शाखाएं), प्रति-फ़ाइल एसपीडीएक्स हेडर प्रवर्तन (`scripts/check-spdx.mjs`), D6 `sha256` डाइजेस्ट बाइंडिंग को प्रसारण टेम्पलेट्स में, `STGB-VER-004` एसबीओएम फ़ेच हैंडलिंग और `MAINTAINERS.md` / `GOVERNANCE.md` / `CONTRIBUTING.md` / `ROADMAP.md` जोड़ा गया।
- **2.5.2–2.5.3: OpenSSF स्कोरकार्ड और आपूर्ति-श्रृंखला सुदृढ़ीकरण।** सभी GitHub क्रियाओं को 40-वर्ण वाले एसएचए में पिन किया गया, प्रत्येक वर्कफ़्लो में शीर्ष-स्तरीय `permissions: {}` को सीमित किया गया, `Dockerfile` बेस इमेज को डाइजेस्ट-पिन किया गया, सिग्स्टोर एसएलएसए बिल्ड प्रोवेनैंस सक्षम किया गया (`actions/attest-build-provenance`), और OpenSSF सर्वश्रेष्ठ अभ्यास बैज प्रकाशित किया गया (`#17688`)।
- **2.5.1: सत्यापन सुदृढ़ीकरण।** जब कोई सत्यापनकर्ता एक ही जांच के लिए एक से अधिक निर्णय पर हस्ताक्षर करता है, तो अब प्रत्येक उपभोक्ता लेज़र स्थिति के आधार पर नवीनतम को चुनता है, न कि हस्ताक्षरकर्ता के अपने टाइमस्टैम्प के आधार पर। एक गुम या गलत `verifier.policy.json` अब विफल हो जाता है, और कोई भी जांच प्रकार जिसे नीति नहीं जानती है, उसे हर मोड में बंद माना जाता है।
- **2.5.0: एंकर पोस्टिंग विफल हो जाती है।** `post-anchor.mjs` पोस्ट करने से इनकार करता है, और कोई कनेक्शन नहीं खोलता है, जब तक कि कॉन्फ़िगरेशन `testnet` न कहे और WebSocket यूआरएल एक ज्ञात टेस्टनेट एंडपॉइंट न हो। केवल एक पर्यावरण चर पोस्टिंग को मेननेट पर स्विच नहीं कर सकता है। [एक्सआरपीएल एंकरिंग (टेस्टनेट गार्ड)](#एक्सआरपीएल-एंकरिंग-टेस्टनेट-गार्ड) देखें।
- **2.5.0: एक आवश्यक परीक्षण गेट।** `validate-ledger` और `test` `main` पर आवश्यक जांच हैं, और `registry-ci.yml` अब केवल `main` पर `ledger-ci` के सफल होने के बाद ही चलता है।
- **2.4.0: कॉग्नेट से एटेस्टेशन चलाएं।** लेज़र तीन नए एटेस्टेशन प्रकार स्वीकार करता है, `run.preregistered`, `run.outcome` और `cognate.root.anchored`, प्रत्येक में `sha256` डाइजेस्ट और `urn:cognate:...` यूआरआई होता है। केवल `governance` नोड `trustedAttestors` और `trustedRunAttestors` दोनों पर (आज, `mcp-tool-shop-org/cognate`) उन पर हस्ताक्षर कर सकता है, और यह कुछ और पर हस्ताक्षर नहीं कर सकता है। प्रत्येक `run.outcome` को लेज़र पर पहले से मौजूद `run.preregistered` इवेंट का संदर्भ देना चाहिए।
- **2.4.0: हस्ताक्षर अनुबंध की जांच की जाती है।** Ed25519 हस्ताक्षर `canonicalHash` के 32 कच्चे बाइट्स पर होना चाहिए। सत्यापनकर्ता मानक JSON टेक्स्ट या 64-वर्ण हेक्स स्ट्रिंग पर किए गए हस्ताक्षर को नाम देता है और अस्वीकार करता है।

पूरी सूची के लिए [चेंजलॉग.एमडी](CHANGELOG.md) देखें।

## यह क्या है?

RepoMesh रिपॉजिटरी के संग्रह को एक सहकारी नेटवर्क में बदल देता है। प्रत्येक रिपॉजिटरी एक **नोड** है जिसमें:

- एक **मेनिफेस्ट** (`node.json`) जो बताता है कि यह क्या प्रदान करता है और क्या उपभोग करता है
- एक अपेंड-ओनली लेज़र में प्रसारित **हस्ताक्षरित इवेंट**
- एक **रजिस्ट्री** जो सभी नोड्स और क्षमताओं को अनुक्रमित करता है
- एक **प्रोफ़ाइल** जो यह परिभाषित करता है कि विश्वास के लिए "पूर्ण" का क्या अर्थ है

आज एक GitHub संगठन, एमसीपी-टूल-शॉप-ऑर्ग, लॉग, एटेस्टर्स, नीति जांच और एक्सआरपीएल एंकर का संचालन करता है। सात पंजीकृत नोड सात ऑपरेटर नहीं बनाते हैं। एक स्वतंत्र गवाह वह पार्टी होगी जिसका यह संगठन संचालन नहीं करता है।

नेटवर्क तीन अपरिवर्तनीयताओं को लागू करता है:

1. **निश्चित आउटपुट** - समान इनपुट, समान कलाकृतियाँ
2. **सत्यापन योग्य उत्पत्ति** - प्रत्येक रिलीज़ पर हस्ताक्षर किए जाते हैं और प्रमाणित किए जाते हैं
3. **रचनात्मक अनुबंध** - इंटरफेस संस्करणित और मशीन-पठनीय हैं

## त्वरित शुरुआत (1 कमांड + 2 गुप्त)

```bash
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source
# JSON output for CI piping:
npx @mcptoolshop/repomesh init --repo your-org/your-repo --profile open-source --json
```

यह वह सब कुछ उत्पन्न करता है जिसकी आपको आवश्यकता है:
- `node.json` - आपका नोड मेनिफेस्ट
- `repomesh.profile.json` - आपकी चुनी हुई प्रोफ़ाइल
- `.github/workflows/repomesh-broadcast.yml` - रिलीज़ प्रसारण वर्कफ़्लो
- Ed25519 हस्ताक्षर कुंजी जोड़ी (निजी कुंजी स्थानीय रहती है)

फिर अपने रिपॉजिटरी में दो गुप्त जोड़ें:
1. `REPOMESH_SIGNING_KEY` - आपकी निजी कुंजी पीईएम (इनिट द्वारा मुद्रित)
2. `REPOMESH_LEDGER_TOKEN` - GitHub पीएटी जिसमें इस रिपॉजिटरी पर `contents:write` + `pull-requests:write` है

एक रिलीज़ करें। विश्वास स्वचालित रूप से अभिसरित होता है।

### सीएलआई ध्वज

सभी कमांड स्वीकार करते हैं: `--quiet`, `--verbose`, `--debug`, `--no-color`। `init` कमांड मशीन-पठनीय आउटपुट के लिए `--json` का भी समर्थन करता है।

शेल पूर्णताएँ उपलब्ध हैं:

```bash
repomesh completion bash >> ~/.bashrc
repomesh completion zsh >> ~/.zshrc
```

### पर्यावरण ओवरराइड

| चर | उद्देश्य |
|----------|---------|
| `REPOMESH_LEDGER_URL` | लेज़र एंडपॉइंट को ओवरराइड करें |
| `REPOMESH_MANIFESTS_URL` | मेनिफेस्ट एंडपॉइंट को ओवरराइड करें |
| `REPOMESH_FETCH_TIMEOUT` | एमएस में फ़ेच टाइमआउट |

### प्रोफ़ाइल

| प्रोफ़ाइल | साक्ष्य | आश्वासन जांच | उपयोग कब करें |
|---------|----------|-----------------|----------|
| `baseline` | वैकल्पिक | कोई भी आवश्यक नहीं | आंतरिक उपकरण, प्रयोग |
| `open-source` | एसबीओएम + उत्पत्ति | लाइसेंस ऑडिट + सुरक्षा स्कैन | ओएसएस के लिए डिफ़ॉल्ट |
| `regulated` | एसबीओएम + उत्पत्ति | लाइसेंस + सुरक्षा + पुनरुत्पादकता | अनुपालन-महत्वपूर्ण |

### ट्रस्ट की जांच करें

```bash
node registry/scripts/verify-trust.mjs --repo your-org/your-repo
```

अखंडता स्कोर, आश्वासन स्कोर, प्रोफ़ाइल-जागरूक अनुशंसाएँ दिखाता है।

### ओवरराइड

सत्यापनकर्ताओं को फोर्क किए बिना प्रति-रिपॉजिटरी अनुकूलन:

```json
// repomesh.overrides.json
{
  "license": { "allowlistAdd": ["WTFPL"] },
  "security": { "ignoreVulns": [{ "id": "GHSA-xxx", "justification": "Not reachable" }] }
}
```

## रिपॉजिटरी संरचना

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

## मैन्युअल रूप से शामिल हों (5 मिनट)

### 1. अपना नोड मेनिफेस्ट बनाएं

अपने रिपॉजिटरी रूट में `node.json` जोड़ें:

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

### 2. एक हस्ताक्षर कुंजी जोड़ी उत्पन्न करें

```bash
# Mint an ed25519 key and a paste-ready node.json maintainer block:
npx @mcptoolshop/repomesh keygen --repo <your-org>/<your-repo> --out repomesh-private.pem
```

`keygen` सार्वजनिक कुंजी और एक `keyId` प्रिंट करता है, जिसे आपके `node.json` मेंटेनर्स एंट्री में डाला जा सकता है, और
निजी कुंजी (मोड 0600) केवल उस स्थान पर लिखता है, जहाँ आप `--out` इंगित करते हैं — कभी भी ट्रैक किए गए पाथ पर नहीं। इसे एक
GitHub रिपो सीक्रेट (`REPOMESH_SIGNING_KEY`) के रूप में संग्रहीत करें। (हाथ से समकक्ष: `openssl genpkey -algorithm ED25519 ...`)।

> **एक ट्रस्ट-महत्वपूर्ण नोड के लिए ≥2 कुंजियाँ पंजीकृत करें** (टीयूएफ §6.1): एक ही कुंजी समझौता होने पर अपनी स्वयं की
> अमान्यता पर हस्ताक्षर नहीं कर सकती। `repomesh init --second-key` एक अलग दूसरी मेंटेनर्स कुंजी पंजीकृत करता है ताकि एक
> कुंजी दूसरी कुंजी को अमान्य कर सके — `init` चेतावनी देता है जब किसी नोड में केवल एक सक्रिय कुंजी होती है।

### 3. नेटवर्क के साथ पंजीकरण करें

इस रिपो में अपने नोड मेनिफेस्ट को जोड़कर एक पीआर खोलें:

```
ledger/nodes/<your-org>/<your-repo>/node.json
ledger/nodes/<your-org>/<your-repo>/repomesh.profile.json
```

### 4. प्रसारण वर्कफ़्लो जोड़ें

`templates/repomesh-broadcast.yml` को अपने रिपो के `.github/workflows/` में कॉपी करें।
`REPOMESH_LEDGER_TOKEN` सीक्रेट सेट करें (इस रिपो पर सामग्री: लिखें + पुल-अनुरोध: लिखें के साथ एक बारीक-ग्रैन्युलर पीएटी)।

अब प्रत्येक रिलीज़ स्वचालित रूप से एक हस्ताक्षरित `ReleasePublished` इवेंट को लेज़र में प्रसारित करेगी।

## लेज़र नियम

- **केवल-जोड़ें** — मौजूदा पंक्तियाँ अपरिवर्तनीय हैं
- **स्कीमा-मान्य** — प्रत्येक इवेंट `schemas/event.schema.json` के विरुद्ध मान्य होता है
- **हस्ताक्षर-मान्य** — प्रत्येक इवेंट एक पंजीकृत नोड मेंटेनर्स द्वारा हस्ताक्षरित होता है
- **अद्वितीय** — कोई डुप्लिकेट `(repo, version, type)` प्रविष्टियाँ नहीं
- **टाइमस्टैम्प-तार्किक** — भविष्य में 1 घंटे या अतीत में 1 वर्ष से अधिक नहीं

## इवेंट प्रकार

लेज़र वर्तमान में नीचे दिए गए **लाइव** इवेंट प्रकारों को उत्सर्जित करता है। शेष **आरक्षित / नियोजित** हैं —
स्कीमा उन्हें स्वीकार करता है, लेकिन कोई भी नोड अभी तक उन्हें उत्सर्जित नहीं करता है। हम उन्हें सूचीबद्ध करते हैं ताकि रोडमैप दिखाई दे, बिना किसी ऐसे कवरेज का संकेत दिए जो मौजूद नहीं है (एक ट्रस्ट उत्पाद के लिए फ्रंट-डोर ईमानदारी)।

**लाइव (आज उत्सर्जित):**

| प्रकार | कब |
|------|------|
| `ReleasePublished` | एक नया संस्करण जारी किया गया है |
| `AttestationPublished` | एक एटेस्टर एक रिलीज़ को सत्यापित करता है |
| `ledger.anchor` | एंकर नोड एक विभाजन को सील करता है (मर्केल रूट + एक्सआरपीएल मेमो) |
| `attestation.dispute` | एक विश्वसनीय नोड एक एटेस्टेशन का विरोध करता है (निर्णय को कम करता है) |
| `KeyRotation` | एक मेंटेनर्स कुंजी को एक उत्तराधिकारी में घुमाया जाता है (संभावित — पिछली हस्ताक्षर मान्य रहते हैं) |
| `KeyRevocation` | एक मेंटेनर्स कुंजी को अमान्य कर दिया जाता है (समझौता = पिछली अमान्यता, आरएफसी 5280) |

`AttestationPublished` कोग्नेट के रन एटेस्टेशन (`run.preregistered`, `run.outcome`,
`cognate.root.anchored`, 2.4.0 से), केवल इसके `governance` नोड द्वारा हस्ताक्षरित भी रखता है।

**आरक्षित / नियोजित (अभी तक उत्सर्जित नहीं):**

| प्रकार | उद्देशित अर्थ |
|------|------------------|
| `BreakingChangeDetected` | एक ब्रेकिंग परिवर्तन पेश किया गया है |
| `HealthCheckFailed` | एक नोड अपने स्वयं के स्वास्थ्य जांच में विफल रहता है |
| `DependencyVulnFound` | निर्भरताओं में एक भेद्यता पाई जाती है |
| `InterfaceUpdated` | एक इंटरफ़ेस स्कीमा बदलता है |
| `PolicyViolation` | एक नेटवर्क नीति का उल्लंघन किया जाता है। `policy/scripts/check-policy.mjs` एक बना सकता है और उस पर हस्ताक्षर कर सकता है; कोई भी अभी तक लेज़र पर नहीं है |

## कुंजी रोटेशन और अमान्यता

मेंटेनर्स कुंजियों का एक जीवनचक्र होता है। एक कुंजी को एक उत्तराधिकारी में **घुमाया** या **अमान्य** किया जा सकता है, और
सत्यापन **समय-जागरूक** है: एक हस्ताक्षर पर तभी भरोसा किया जाता है जब कुंजी हस्ताक्षर के
विश्वसनीय समय पर मान्य थी — एक्सआरपीएल एंकर क्लोज-टाइम, वही विश्वसनीय घड़ी जिसका लेज़र पहले से उपयोग करता है।

```bash
# Rotate to a successor key (the retired key's past signatures stay valid)
npx @mcptoolshop/repomesh key rotate --repo your-org/your-repo \
  --retiring mike-2026-01 --new-key mike-2026-06 --public-key new.pem

# Revoke a compromised key (signatures at/after the invalidity date are rejected)
npx @mcptoolshop/repomesh key revoke --repo your-org/your-repo \
  --key mike-2026-01 --reason compromise --invalid-after 2026-06-18T00:00:00Z
```

- **नियमित रोटेशन** *संभावित* है — सेवानिवृत्त कुंजी के पिछले हस्ताक्षर मान्य रहते हैं; यह बस
नई रिलीज़ पर हस्ताक्षर करना बंद कर देता है।
- **समझौता** *पिछली* है (आरएफसी 5280 §5.3.2) — किसी भी हस्ताक्षर का जिसका सिद्ध एंकर समय अमान्यता तिथि पर या उसके बाद है,
अस्वीकार कर दिया जाता है, और एक हस्ताक्षर जिसे यह साबित नहीं किया जा सकता है कि यह उससे पहले है,
अस्वीकार कर दिया जाता है।
- **कोई** जीवनचक्र फ़ील्ड वाली एक कुंजी को ग्रैंडफादर किया जाता है (हमेशा मान्य), इसलिए मौजूदा नोड अपरिवर्तित रूप से सत्यापित करते हैं।
- अमान्यताओं पर `KeyRevocation` इवेंट पर हस्ताक्षर किए जाते हैं; एक एकल-कुंजी नोड जिसकी एकमात्र कुंजी से समझौता किया गया है,
एक **शासन** (`trustedPolicy`) नोड द्वारा अमान्यता पर हस्ताक्षर करके ठीक किया जाता है। ट्रस्ट-महत्वपूर्ण नोड्स को
**≥2 कुंजियाँ** पंजीकृत करनी चाहिए (टीयूएफ §6.1)।
- एक छेड़छाड़ किए गए `node.json` के खिलाफ भी, एक अमान्यता को हस्ताक्षरित, एक्सआरपीएल-एन्कर किए गए
इवेंट से फिर से लागू किया जाता है — एक स्ट्रिप्ड मेनिफेस्ट एक अमान्य कुंजी को पुनर्जीवित नहीं कर सकता है। [खतरा मॉडल](docs/threat-model.md)
देखें सीमा के लिए (मानक लेज़र के विरुद्ध सत्यापित करें; अमान्यता-संवेदनशील जांच के लिए `--anchored` का उपयोग करें)।

## नोड प्रकार

| प्रकार | भूमिका |
|------|------|
| `registry` | नोड्स और क्षमताओं को अनुक्रमित करता है |
| `attestor` | दावों को सत्यापित करता है (बिल्ड, अनुपालन) |
| `policy` | नियमों को लागू करता है (स्कोरिंग, गेटिंग) |
| `oracle` | बाहरी डेटा प्रदान करता है |
| `compute` | काम करता है (परिवर्तित करता है, बनाता है) |
| `settlement` | अवस्था को अंतिम रूप देता है |
| `governance` | निर्णय लेता है; 2.4.0 से, कोग्नेट के रन एटेस्टेशन पर हस्ताक्षर करता है और कुछ और नहीं |
| `identity` | क्रेडेंशियल्स जारी करता है/सत्यापित करता है |

## नेटवर्क का विस्तार — वेरीफायर-प्लगइन अनुबंध

नए **चेक प्रकार** और **वेरीफायर नोड** डेटा को संपादित करके जोड़े जाते हैं, कोड से नहीं। चेक-प्रकारों की
रजिस्ट्री, स्कोरिंग भार और नोड-प्रकार की अनुमतियाँ [`verifier.policy.json`](verifier.policy.json) (स्कीमा-मान्य, विफल-बंद) में हैं। एक जांच जोड़ना (जैसे
`sast.scan`) लगभग 6-पंक्ति नीति संपादन + एक `node.json` है, जिसे पीआर में समीक्षा की जाती है — कोई कोड परिवर्तन नहीं।

एक अपरिवर्तनीय: **पंजीकृत ≠ विश्वसनीय।** पंजीकरण एक जांच को भाग लेने देता है; क्रेडिट के लिए अभी भी एक विश्वसनीय-सेट सर्वसम्मति पास की आवश्यकता होती है। पूर्ण मार्गदर्शिका:
[docs/verifier-plugin-contract.md](docs/verifier-plugin-contract.md)।

## सार्वजनिक सत्यापन

कोई भी एक कमांड के साथ एक रिलीज़ को सत्यापित कर सकता है — **किसी क्लोन की आवश्यकता नहीं है**, सीएलआई आपके लिए सार्वजनिक
लेज़र प्राप्त करता है:

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

यह जाँच करता है:
1. क्या `ReleasePublished` इवेंट मौजूद है और उस पर हस्ताक्षर किए गए हैं (Ed25519) उस कुंजी द्वारा जो **उस रिपॉजिटरी** के लिए पंजीकृत है `node.json` — किसी अन्य रिपॉजिटरी के लिए पंजीकृत कुंजी इसे मान्य नहीं कर सकती।
2. क्या रिपॉजिटरी की ट्रस्ट प्रोफाइल पूरी होती है: प्रत्येक प्रोफाइल-आवश्यक सत्यापन (एसबीओएम, उत्पत्ति, लाइसेंस, सुरक्षा) मौजूद है, किसी विश्वसनीय सत्यापनकर्ता द्वारा उस पर हस्ताक्षर किए गए हैं, और लेज़र स्थिति के अनुसार इसका नवीनतम परिणाम `pass` है (`(check, signer)` के अनुसार, अधिक लेज़र इंडेक्स पर मौजूद इवेंट मान्य होगा; हस्ताक्षरकर्ता का टाइमस्टैम्प केवल डेटा है), और कम से कम एक **स्वतंत्र** सत्यापनकर्ता मौजूद है। केवल स्व-हस्ताक्षर और किसी भी स्वतंत्र सत्यापन के बिना जारी किए गए संस्करण `UNVERIFIED` की रिपोर्ट करते हैं, कभी नहीं `PASS`।
3. `--anchored` के साथ: विभाजन की मर्कल रूट की पुनर्गणना की जाती है और उसे मैनिफ़ेस्ट से मिलाया जाता है, और — जब नेटवर्क उपलब्ध होता है — ऑन-चेन एक्सआरपीएल लेनदेन प्राप्त किया जाता है और उसकी पुष्टि की जाती है (`validated` + `tesSUCCESS`, हस्ताक्षर करने वाला खाता विश्वसनीय-एंकर अनुमति सूची में है, और ऑन-चेन मेमो स्थानीय रूट/मैनिफेस्ट-हैश/गणना से जुड़ा है)। ऑफ़लाइन होने पर, यह `XRPL NOT verified` की रिपोर्ट करता है, न कि किसी नकली लेनदेन की; सख्त `--anchored` तब विफल हो जाता है (ऑन-चेन प्रमाण के बिना स्थानीय रूप से सत्यापित मैनिफ़ेस्ट को स्वीकार करने के लिए `--anchored-or-local` का उपयोग करें)।

सीआई गेट्स के लिए, `--format <text|json|sarif|markdown>` (`--json` `--format json` का एक उपनाम है) के साथ एक आउटपुट प्रारूप चुनें:

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored --format json
```

**निकास कोड** त्रि-अवस्था वाले निर्णय से प्राप्त होता है, इसलिए एक सीआई चरण सीधे इस पर आधारित हो सकता है:

| निकास | निर्णय | अर्थ |
|------|---------|---------|
| `0` | पास | प्रामाणिक और सुनिश्चित (या `--fail-on=fail` द्वारा शिथिल होने पर अमान्य)। |
| `1` | विफल | गंभीर विफलता — जाली/गलत-रिपॉजिटरी हस्ताक्षर, गैर-अनुमत प्रमाणक, या आवश्यक जाँच विफल। |
| `3` | अमान्य | हल्का — अभी तक एंकर नहीं किया गया, कोई स्वतंत्र गवाह नहीं, या आवश्यक जाँच गायब है। |
| `2` | — | उपयोग त्रुटि या आंतरिक क्रैश। |

### कंटेनर

उसी सीएलआई को `ghcr.io/mcp-tool-shop-org/repomesh` के रूप में प्रकाशित किया गया है, जिस पर एनपीएम संस्करण और गिट शा टैग किया गया है। छवि एक गैर-रूट उपयोगकर्ता के रूप में चलती है। इसमें वॉलेट सीड शामिल नहीं है।

```bash
docker run --rm ghcr.io/mcp-tool-shop-org/repomesh verify-anchor --tx <TX_HASH>
```

एक एंकर पोस्ट करना एक अलग कमांड है। `XRPL_SEED` रनटाइम पर पास किया जाता है:

```bash
docker run --rm -e XRPL_SEED --entrypoint node ghcr.io/mcp-tool-shop-org/repomesh \
  anchor/xrpl/scripts/post-anchor.mjs
```

दैनिक वर्कफ़्लो इस छवि को चेकआउट से बनाता है और इसे पोस्ट करता है।

### एक्सआरपीएल एंकरिंग (टेस्टनेट गार्ड)

`anchor/xrpl/config.json` में एंकरिंग **केवल टेस्टनेट** के लिए है (`"network": "testnet"`)। `anchor/xrpl/scripts/post-anchor.mjs` `XRPL_SEED` को मान्य करने या `xrpl.Client` बनाने से पहले एक विफल-बंद एंडपॉइंट गार्ड (`assertPostingEndpoint`) लागू करता है:

- **डिफ़ॉल्ट टेस्टनेट जाँच:** पोस्टिंग को अस्वीकार कर दिया जाता है (गैर-शून्य निकास, कोई सॉकेट नहीं खोला गया) जब तक कि `config.network === "testnet"` **और** हल किया गया WebSocket यूआरएल (`process.env.XRPL_WS_URL || config.rippledUrl`) `KNOWN_TESTNET_WS_URLS` (`wss://s.altnet.rippletest.net:51233`, `wss://clio.altnet.rippletest.net:51233`, `wss://testnet.xrpl-labs.com`) में न हो। `XRPL_WS_URL` को मेननेट या अज्ञात यूआरएल पर सेट करने से तुरंत एक संदेश के साथ इनकार कर दिया जाता है जिसमें हल किए गए नेटवर्क और हल किए गए यूआरएल दोनों का नाम बताया गया हो।
- **मेननेट ऑप्ट-इन (अक्षम):** केवल एक पर्यावरण चर पोस्टिंग को मेननेट पर स्विच नहीं कर सकता है। मेननेट में ऑप्ट-इन करने के लिए `anchor/xrpl/config.json` में एक समीक्षा किए गए कमिट की आवश्यकता होती है जो `"network": "mainnet"`, `"allowMainnetPosting": true` और `"mainnetAllowedEndpoints": ["wss://..."]` को सेट करता है, जिसमें लक्षित `wss://` एंडपॉइंट होता है, शिप किए गए अनुमति सूची छत (`packages/repomesh-cli/src/trusted-anchor-accounts.mjs`) में वित्त पोषित मेननेट क्लासिक पते को जोड़ने के बाद। वह अनुमति सूची एक छत है: प्राप्त कॉन्फ़िगरेशन एक खाते को हटा सकता है लेकिन एक खाता नहीं जोड़ सकता।

`--fail-on <fail\|unverified>` कठोरता निर्धारित करता है। डिफ़ॉल्ट `unverified`, FAIL और UNVERIFIED दोनों पर विफल रहता है; `--fail-on=fail`, चेतावनी मोड में अपनाने के लिए UNVERIFIED को पास करने देता है (निकास 0, एक चेतावनी के साथ)।

`verify-all` के साथ एक लेज़र लोड में एक पूरे बैच को सत्यापित करें, और `--local` के साथ स्थानीय क्लोन के विरुद्ध ऑफ़लाइन सत्यापित करें:

```bash
# Every release in the trust index, warn-mode
npx @mcptoolshop/repomesh verify-all --from-registry --fail-on fail

# Offline against a local ledger checkout
npx @mcptoolshop/repomesh verify-release --repo org/repo --version 1.0.0 --local ./repomesh
```

**इसे सीआई में गेट करें** बंडल किए गए कंपोजिट एक्शन के साथ — देखें
[GitHub एक्शन का उपयोग करना](docs/verification.md#using-the-github-action):

```yaml
- uses: mcp-tool-shop-org/repomesh/.github/actions/verify@v1
  with:
    repo: ${{ github.repository }}
    version: ${{ github.event.release.tag_name }}
    anchored: "true"
```

पूर्ण सत्यापन मार्गदर्शिका, खतरे के मॉडल और प्रमुख अवधारणाओं के लिए [docs/verification.md](docs/verification.md) देखें।

### इसे एक लाइब्रेरी के रूप में उपयोग करें

सत्यापन इंजन को एक स्थिर प्रोग्रामेटिक एपीआई के रूप में निर्यात किया जाता है — इसे अपनी टूलिंग में एम्बेड करें
सीएलआई पर शेलिंग करने के बजाय:

```js
import { verifyRelease, buildSarif, exitCodeForStatus } from "@mcptoolshop/repomesh";

const result = await verifyRelease({ repo: "org/repo", version: "1.0.0", local: "./repomesh" });
process.exitCode = exitCodeForStatus(result.status);
```

### नेटवर्क स्थिति एंडपॉइंट

डैशबोर्ड एक मशीन-पठनीय [`status.json`](https://mcp-tool-shop-org.github.io/repomesh/status.json) प्रकाशित करता है
बाहरी पोलिंग के लिए — लेज़र ताजगी (एक जमे हुए-लेज़र संकेत के साथ), ट्रस्ट-निर्णय गणना, एंकर किए गए बनाम
लंबित विभाजन, और एक `ok`/`degraded` रोलअप जिसमें कारण शामिल हैं।

### ट्रस्ट बैज

रिपॉजिटरी रजिस्ट्री से ट्रस्ट बैज एम्बेड कर सकते हैं:

```markdown
[![Integrity](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/integrity.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Assurance](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/assurance.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
[![Anchored](https://raw.githubusercontent.com/mcp-tool-shop-org/repomesh/main/registry/badges/mcp-tool-shop-org/shipcheck/anchored.svg)](https://mcp-tool-shop-org.github.io/repomesh/repos/mcp-tool-shop-org/shipcheck/)
```

## ट्रस्ट और सत्यापन

### एक रिलीज़ सत्यापित करें

```bash
npx @mcptoolshop/repomesh verify-release --repo mcp-tool-shop-org/shipcheck --version 1.0.4 --anchored
```

### एक रिलीज़ को प्रमाणित करें

> प्रमाणित करना और सत्यापनकर्ता चलाना **ऑपरेटर** कार्य हैं जो इस लेज़र की एक प्रति पर कार्य करते हैं, इसलिए वे
> एक चेकआउट से चलते हैं। एक रिलीज़ को सत्यापित करने की आवश्यकता नहीं है — ऊपर दिए गए `npx` कमांड का उपयोग करें।

```bash
node attestor/scripts/attest-release.mjs --scan-new  # process all unattested releases
node attestor/scripts/attest-release.mjs --scan-new --dry-run  # preview without writing
```

जाँच: `sbom.present`, `provenance.present`, `signature.chain`

### सत्यापनकर्ता चलाएँ

```bash
node verifiers/license/scripts/verify-license.mjs --scan-new
node verifiers/security/scripts/verify-security.mjs --scan-new
```

सुरक्षा सत्यापनकर्ता सीमाएँ (अधिकतम सीवीई, अनुमत गंभीरता) `verifiers/security/config.json` के माध्यम से कॉन्फ़िगरेशन-संचालित हैं।

### नीति जाँच चलाएँ

```bash
node policy/scripts/check-policy.mjs
```

जाँच: सेमवर मोनोटोनिसिटी, कलाकृति हैश विशिष्टता, आवश्यक क्षमताएँ।

## सुरक्षा और खतरे का मॉडल

RepoMesh **लेज़र इवेंट** (हस्ताक्षरित JSON), **नोड मैनिफ़ेस्ट** (सार्वजनिक कुंजियाँ + क्षमताएँ), **रजिस्ट्री इंडेक्स** (स्वचालित रूप से उत्पन्न ट्रस्ट स्कोर), और **एक्सआरपीएल टेस्टनेट** (एंकर लेनदेन; पोस्टिंग किसी भी ऐसे एंडपॉइंट को अस्वीकार कर देता है जो ज्ञात टेस्टनेट नहीं है) को छूता है। यह **सदस्य रिपॉजिटरी स्रोत कोड, निजी कुंजियों, उपयोगकर्ता क्रेडेंशियल्स या ब्राउज़िंग डेटा को नहीं छूता है।** निजी हस्ताक्षर कुंजियाँ कभी भी सीआई रनर को नहीं छोड़ती हैं। नेटवर्क एक्सेस GitHub एपीआई (पीआर निर्माण), एक्सआरपीएल टेस्टनेट (एंकरिंग) और ओएसवी.देव (भेद्यता लुकअप) तक सीमित है। **कोई टेलीमेट्री** एकत्र या नहीं भेजी जाती है — शून्य एनालिटिक्स, शून्य क्रैश रिपोर्ट, शून्य फोन-होम। पूर्ण दायरे, आवश्यक अनुमतियों और भेद्यता रिपोर्टिंग प्रक्रिया, और प्रमुख-जीवनचक्र ट्रस्ट सीमा (क्यों `node.json` प्रामाणिकता इसके स्रोत पर निर्भर करती है, और क्यों पुनरावृत्ति-संवेदनशील सत्यापन को `--anchored` का उपयोग करना चाहिए) के लिए [SECURITY.md](SECURITY.md) और [खतरे का मॉडल](docs/threat-model.md) देखें।

मजबूत बनाना:

- चाइल्ड-प्रोसेस कॉल जो परिवर्तनीय डेटा को इंटरपोलेट करते हैं, वे ऐरे आर्गुमेंट के साथ `execFileSync` का उपयोग करते हैं; शेष `execSync` कॉल स्थिर, अपरिवर्तनीय कमांड स्ट्रिंग का उपयोग करते हैं — इसमें शेल-इंजेक्शन की कोई संभावना नहीं है।
- लेज़र और रजिस्ट्री JSON को `try`/`catch` के अंदर संरचित, पंक्ति-संख्यांकित त्रुटियों के साथ पार्स किया जाता है; एक गलत पंक्ति को छोड़ दिया जाता है और दिखाया जाता है, यह उपकरण को किसी भी तरह से क्रैश नहीं करता।
- सभी फ़ाइल संचालन (रिज़ॉल्व + सीमा जांच) में पाथ ट्रैवर्सल को रोका जाता है।
- पूरे सिस्टम में ReDoS-सुरक्षित पार्सिंग (कोई असीमित रेगुलर एक्सप्रेशन नहीं)।
- PEM निजी कुंजियों को `.gitignore` के माध्यम से बाहर रखा जाता है, इन्हें कभी भी stdout या CI लॉग में नहीं छापा जाता है, और इन्हें केवल मालिक (`0600`) की अनुमति के साथ लिखा जाता है।

## परीक्षण

पूरा `node --test` सूट Ed25519 हस्ताक्षर, स्कीमा सत्यापन, मर्कल ट्री अखंडता (v1 + RFC-6962 v2), केवल-अपेन्ड अपरिवर्तनीयता, पाथ ट्रैवर्सल रोकथाम, एंकर सत्यापन, विश्वसनीय-अटेस्टर अनुमति सूची और CLI, लेज़र, एंकर, सत्यापनकर्ता और उपकरण परतों में इनपुट सत्यापन को कवर करता है।

```bash
# Run lint, SPDX header verification, and all 10 test suites (including fast-check fuzzing) under c8 coverage floors:
npm run lint
npm run check:spdx
npm run test:coverage
```

जैसे-जैसे सूट जोड़े जाते हैं, परीक्षणों की संख्या बढ़ती जाती है — वर्तमान कुल संख्या के लिए ऊपर दिए गए कमांड को चलाएं, न कि किसी ऐसी संख्या पर निर्भर रहें जो पुरानी हो जाए।

CI सख्त ESLint 9 (`npm run lint`), प्रति-फ़ाइल SPDX सत्यापन (`node scripts/check-spdx.mjs`), सभी 10 परीक्षण सूट (जिसमें 3 नियतात्मक `fast-check` फज़ सूट शामिल हैं) `c8` मर्ज किए गए V8 कवरेज स्तर (`--lines 85 --branches 75`, `validate-ledger` और `npm audit --audit-level=high --omit=dev`) के तहत, रूट, `anchor/xrpl` और `ledger` पर प्रत्येक पुल अनुरोध (`ledger-ci.yml`, आवश्यक `validate-ledger` और `test` जांच) के लिए चलाए जाते हैं।

## लाइसेंस

MIT

---

<a href="https://mcp-tool-shop.github.io/">MCP टूल शॉप</a> द्वारा निर्मित
