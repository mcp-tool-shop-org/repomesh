// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT

export type VerifyStatus = "PASS" | "FAIL" | "UNVERIFIED" | "ERROR";
export type FailOnMode = "unverified" | "fail";
export type OutputFormat = "text" | "json" | "sarif" | "markdown";
export type XrplNetwork = "testnet" | "mainnet" | "devnet";

export interface GateFailure {
  check: string;
  type?: string;
  reason: string;
  hint?: string;
}

export interface PolicyError {
  code: string;
  reason: string;
  hint: string;
}

export interface TrustGate {
  profile?: string;
  requiredTypes?: string[];
  satisfied?: string[];
  failures: GateFailure[];
  independentAttestors?: string[];
  policyError?: PolicyError;
  status: VerifyStatus;
}

export interface SignatureTimeInfo {
  source: "xrpl" | "anchor-event" | "self" | "none";
  provable: boolean;
}

export interface ReleaseSummary {
  timestamp?: string;
  commit?: string;
  artifacts?: number;
  canonicalHash?: string;
  signatureValid?: boolean;
  signerNode?: string | null;
  keyId?: string;
  signatureReason?: string;
  signatureTime?: SignatureTimeInfo;
  hint?: string;
}

export interface AttestationSummary {
  type: string;
  result: string;
  signatureValid: boolean;
  signerNode: string | null;
}

export interface AnchorSummary {
  anchored?: boolean;
  manifestValid?: boolean;
  rootMatch?: boolean;
  immutabilityValid?: boolean;
  manifest?: string;
  partition?: string;
  root?: string;
  manifestHash?: string;
  txHash?: string | null;
  network?: string | null;
  xrplVerified?: boolean;
  signerTrusted?: boolean;
  signerReason?: string;
  signerNode?: string;
  xrplReason?: string;
  algo?: string;
  unsupportedAlgo?: boolean;
  reason?: string;
  hint?: string;
}

export interface VerifyReleaseResult {
  ok: boolean;
  repo: string;
  version: string;
  release?: ReleaseSummary | null;
  attestations?: AttestationSummary[];
  anchor?: AnchorSummary | null;
  gate?: TrustGate | null;
  policyError?: PolicyError;
  error?: string;
  hint?: string;
}

export interface VerifyContextStats {
  nodeFetches: number;
  manifestFetches: number;
  immutabilityChecks: number;
  keyWindowDerivations: number;
  xrplConnects: number;
  xrplTxRequests: number;
}

export interface VerifyContextOptions {
  concurrency?: number;
  clientFactory?: (wsUrl: string) => Promise<unknown> | unknown;
}

export interface VerifyContext {
  readonly concurrency: number;
  readonly stats: VerifyContextStats;
  close(): Promise<void>;
}

export interface ComputeVerifyResultOptions {
  repo: string;
  version: string;
  anchored?: boolean;
  anchoredOrLocal?: boolean;
  ledgerUrl?: string;
  nodesUrl?: string;
  manifestsUrl?: string;
  policyUrl?: string;
  /** `true` to use cwd, a directory string path, or `false` to force remote mode. */
  local?: boolean | string;
  localDir?: string;
  failOn?: FailOnMode;
  human?: boolean;
  preloadedEvents?: Record<string, unknown>[] | null;
  ctx?: VerifyContext | null;
}

export interface ComputeVerifyResultOutput {
  result: VerifyReleaseResult;
  status: VerifyStatus;
  exitCode: number;
  failOn: FailOnMode;
}

export interface VerifyReleaseOptions extends Omit<ComputeVerifyResultOptions, "human" | "preloadedEvents"> {
  format?: OutputFormat;
  json?: boolean;
}

export interface VerifyAllReleaseSpec {
  repo: string;
  version: string;
}

export interface ComputeVerifyAllResultOptions {
  manifest?: string;
  releases?: VerifyAllReleaseSpec[];
  fromRegistry?: boolean;
  anchored?: boolean;
  anchoredOrLocal?: boolean;
  /** `true` to use cwd, a directory string path, or `false` to force remote mode. */
  local?: boolean | string;
  localDir?: string;
  failOn?: FailOnMode;
  ledgerUrl?: string;
  nodesUrl?: string;
  manifestsUrl?: string;
  policyUrl?: string;
  trustUrl?: string;
  preloadedEvents?: Record<string, unknown>[];
  onLedgerLoad?: () => void;
  ctx?: VerifyContext | null;
}

export interface ComputeVerifyAllResultOutput {
  ok: boolean;
  overall: VerifyStatus;
  status: VerifyStatus;
  exitCode: number;
  failOn: FailOnMode;
  releases: VerifyReleaseResult[];
  error?: string;
}

export interface VerifyAllOptions extends ComputeVerifyAllResultOptions {
  format?: OutputFormat;
  json?: boolean;
}

export interface MaintainerRecord {
  name?: string;
  keyId: string;
  publicKey?: string;
  contact?: string;
  validFrom?: string;
  validUntil?: string;
  revokedAt?: string;
  revocationReason?: string;
  invalidAfter?: string;
}

export interface KeyWindow {
  validFrom: Date | null;
  validUntil: Date | null;
  revokedAt: Date | null;
  revocationReason: "compromise" | "rotation" | "retirement" | null;
  invalidAfter: Date | null;
  isWindowed: boolean;
}

export interface TrustedTime {
  time: Date | null;
  provable: boolean;
  source: "xrpl" | "anchor-event" | "self" | "none";
}

export interface KeyValidityDecision {
  valid: boolean;
  reason: string | null;
}

export interface VerifyAnchorTxExpect {
  r?: string;
  h?: string;
  c?: number;
}

export interface VerifyAnchorTxOptions {
  tx: string;
  network?: XrplNetwork;
  wsUrl?: string;
  expect?: VerifyAnchorTxExpect;
  opts?: {
    local?: boolean;
    root?: string;
    ctx?: VerifyContext | null;
    _clientFactory?: (wsUrl: string) => Promise<unknown> | unknown;
  };
  clientFactory?: (wsUrl: string) => Promise<unknown> | unknown;
  ctx?: VerifyContext | null;
}

export interface VerifyAnchorTxResult {
  ok: boolean;
  reason?: string;
  account?: string;
  memo?: Record<string, unknown>;
  closeTime?: Date | null;
}

export interface SarifLog {
  $schema: string;
  version: "2.1.0";
  runs: Array<{
    tool: {
      driver: {
        name: string;
        informationUri: string;
        rules: Array<{
          id: string;
          name: string;
          shortDescription: { text: string };
          help?: { text: string };
        }>;
      };
    };
    results: Array<{
      ruleId: string;
      level: "error" | "warning" | "note";
      message: { text: string };
      properties?: { repo?: string; version?: string };
    }>;
  }>;
}

/** Programmatic non-exiting single-release verifier. Never calls `process.exit()`. */
export function computeVerifyResult(args: ComputeVerifyResultOptions): Promise<ComputeVerifyResultOutput>;

/** CLI handler for `verify-release`: formats output and calls `process.exit()`. */
export function verifyRelease(args?: VerifyReleaseOptions): Promise<never>;

/** Programmatic non-exiting batch verifier (single ledger load + shared context). Never calls `process.exit()`. */
export function computeVerifyAllResult(args?: ComputeVerifyAllResultOptions): Promise<ComputeVerifyAllResultOutput>;

/** CLI handler for `verify-all`: formats batch output and calls `process.exit()`. */
export function verifyAll(args?: VerifyAllOptions): Promise<never>;

/** Create a shared per-run verification context (caches + pooled XRPL WebSocket client). */
export function createVerifyContext(opts?: VerifyContextOptions): VerifyContext;

/** Build a SARIF 2.1.0 log from one or more verification results. */
export function buildSarif(results: VerifyReleaseResult | VerifyReleaseResult[]): SarifLog;

/** Map a verification status + fail-on policy to the CLI exit code (0/1/2/3). */
export function exitCodeForStatus(status: VerifyStatus | string, failOn?: FailOnMode): number;

/** Pure key-lifecycle validity predicate. */
export function isKeyValidForSignature(maintainer: MaintainerRecord | null | undefined, trustedTime?: TrustedTime | null): KeyValidityDecision;

/** Pure normalizer for a maintainer's key-lifecycle window fields. */
export function keyWindow(maintainer: MaintainerRecord | null | undefined): KeyWindow;

/** Verify an XRPL anchor transaction on-chain (never calls `process.exit()`). */
export function verifyAnchorTx(args: VerifyAnchorTxOptions): Promise<VerifyAnchorTxResult>;
