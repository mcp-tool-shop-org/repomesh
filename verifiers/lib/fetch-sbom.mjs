// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// RepoMesh Verifier — SBOM fetcher + CycloneDX parser.
// Fetches SBOM from release event attestation URIs with SSRF protection, manual bounded
// redirects, streaming byte caps, per-attempt timeout, and retries (R14 / STGB-VER-004 / SEC-002).

import crypto from "node:crypto";
import dns from "node:dns";
import net from "node:net";

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// STGB-VER-004: a hung SBOM URI must not stall the scan forever. Mirror osv.mjs's 10s per-attempt
// AbortSignal.timeout so each fetch attempt has a hard ceiling.
const SBOM_FETCH_TIMEOUT_MS = 10000;

// R14: default hard cap on fetched SBOM response bytes (10 MiB) and redirect hops (5).
export const DEFAULT_MAX_SBOM_BYTES = 10 * 1024 * 1024;
export const DEFAULT_MAX_REDIRECTS = 5;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class SbomFetchPolicyError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "SbomFetchPolicyError";
    this.code = code;
    this.nonRetryable = true;
  }
}

// Parse an IPv4 dotted-quad into 4 integer octets [a,b,c,d] or null (strictly linear-time).
function parseIpv4(ip) {
  if (typeof ip !== "string") return null;
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const out = [];
  for (const part of parts) {
    if (part.length === 0 || part.length > 3) return null;
    for (let i = 0; i < part.length; i++) {
      const code = part.charCodeAt(i);
      if (code < 48 || code > 57) return null;
    }
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    out.push(n);
  }
  return out;
}

function isBlockedIpv4Octets(octets) {
  if (!octets) return true;
  const [a, b, c] = octets;
  if (a === 0) return true;                                  // 0.0.0.0/8 unspecified / "this" network
  if (a === 10) return true;                                 // 10.0.0.0/8 RFC 1918 private
  if (a === 100 && b >= 64 && b <= 127) return true;         // 100.64.0.0/10 RFC 6598 CGNAT
  if (a === 127) return true;                                // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true;                   // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;          // 172.16.0.0/12 RFC 1918 private
  if (a === 192 && b === 0 && c === 0) return true;          // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true;          // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true;                   // 192.168.0.0/16 RFC 1918 private
  if (a === 198 && (b === 18 || b === 19)) return true;      // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true;       // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true;        // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true;                                 // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

// Parse an IPv6 literal (including IPv4-embedded suffix like ::ffff:127.0.0.1) into 8 16-bit
// integers (strictly linear-time, no backtracking regexes). Returns null if invalid.
function parseIpv6Groups(rawIp) {
  if (typeof rawIp !== "string" || rawIp.length === 0) return null;
  // Reject zone identifiers (%eth0 etc.) outright.
  if (rawIp.includes("%")) return null;
  let ip = rawIp.toLowerCase();

  // Convert trailing dotted-quad IPv4 suffix (e.g. ::ffff:127.0.0.1) into two hex hextets.
  const lastColon = ip.lastIndexOf(":");
  if (lastColon !== -1 && ip.indexOf(".", lastColon) !== -1) {
    const v4 = parseIpv4(ip.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const dblIdx = ip.indexOf("::");
  let headParts = [];
  let tailParts = [];
  if (dblIdx !== -1) {
    // At most one "::" allowed in valid IPv6.
    if (ip.indexOf("::", dblIdx + 2) !== -1) return null;
    const headStr = ip.slice(0, dblIdx);
    const tailStr = ip.slice(dblIdx + 2);
    headParts = headStr.length > 0 ? headStr.split(":") : [];
    tailParts = tailStr.length > 0 ? tailStr.split(":") : [];
    if (headParts.length + tailParts.length >= 8) return null;
  } else {
    headParts = ip.split(":");
    if (headParts.length !== 8) return null;
  }

  const parseHexGroup = (g) => {
    if (g.length === 0 || g.length > 4) return null;
    for (let i = 0; i < g.length; i++) {
      const c = g.charCodeAt(i);
      const isHex = (c >= 48 && c <= 57) || (c >= 97 && c <= 102);
      if (!isHex) return null;
    }
    return parseInt(g, 16);
  };

  const groups = [];
  for (const h of headParts) {
    const v = parseHexGroup(h);
    if (v === null) return null;
    groups.push(v);
  }
  const missing = 8 - headParts.length - tailParts.length;
  for (let i = 0; i < missing; i++) groups.push(0);
  for (const t of tailParts) {
    const v = parseHexGroup(t);
    if (v === null) return null;
    groups.push(v);
  }
  return groups.length === 8 ? groups : null;
}

function isBlockedIpv6Groups(g) {
  if (!g || g.length !== 8) return true;
  const allZeroPrefix6 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
  // ::/128 unspecified and ::1/128 loopback and legacy IPv4-compatible ::/96
  if (allZeroPrefix6) return true;
  // ::ffff:0:0/96 IPv4-mapped IPv6 — inspect embedded IPv4 address.
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
    const octets = [(g[6] >> 8) & 0xff, g[6] & 0xff, (g[7] >> 8) & 0xff, g[7] & 0xff];
    return isBlockedIpv4Octets(octets);
  }
  // 64:ff9b::/96 (NAT64 well-known) — inspect embedded IPv4; 64:ff9b:1::/48 (local NAT64) — block.
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) return true;
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    const octets = [(g[6] >> 8) & 0xff, g[6] & 0xff, (g[7] >> 8) & 0xff, g[7] & 0xff];
    return isBlockedIpv4Octets(octets);
  }
  // 100::/64 discard-only (RFC 6666)
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  // 2001:db8::/32 documentation
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  // 2001::/32 Teredo tunneling
  if (g[0] === 0x2001 && g[1] === 0) return true;
  // 2002::/16 6to4 — inspect embedded IPv4 in g[1], g[2]
  if (g[0] === 0x2002) {
    const octets = [(g[1] >> 8) & 0xff, g[1] & 0xff, (g[2] >> 8) & 0xff, g[2] & 0xff];
    return isBlockedIpv4Octets(octets);
  }
  // fc00::/7 Unique Local Address (ULA)
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 Link-local
  if ((g[0] & 0xffc0) === 0xfe80) return true;
  // fec0::/10 Deprecated site-local
  if ((g[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 Multicast
  if ((g[0] & 0xff00) === 0xff00) return true;
  return false;
}

// Returns true if `ip` is private, loopback, link-local, CGNAT, multicast, reserved, or unparseable.
export function isBlockedIp(ip) {
  if (typeof ip !== "string" || ip.length === 0) return true;
  const trimmed = ip.trim();
  const family = net.isIP(trimmed);
  if (family === 4) return isBlockedIpv4Octets(parseIpv4(trimmed));
  if (family === 6) return isBlockedIpv6Groups(parseIpv6Groups(trimmed));
  return true;
}

function stripIpv6Brackets(hostname) {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

function isBlockedHostname(hostname) {
  const lower = hostname.toLowerCase().replace(/\.$/, "");
  if (!lower) return true;
  if (lower === "localhost" || lower.endsWith(".localhost")) return true;
  if (lower === "local" || lower.endsWith(".local")) return true;
  if (lower === "internal" || lower.endsWith(".internal")) return true;
  return false;
}

// Validate an SBOM URL against SSRF policy (HTTPS-only, no credentials, DNS + private IP rejection).
export async function validateSbomUrl(rawUrl, { lookupImpl = dns.promises.lookup } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    throw new SbomFetchPolicyError(`Invalid SBOM URL: "${String(rawUrl)}"`, "REPOMESH_SBOM_URL_BLOCKED");
  }

  if (parsed.protocol !== "https:") {
    throw new SbomFetchPolicyError(
      `Blocked SBOM URL scheme "${parsed.protocol}" (only https: is permitted)`,
      "REPOMESH_SBOM_URL_BLOCKED"
    );
  }

  if (parsed.username || parsed.password) {
    throw new SbomFetchPolicyError(
      "Blocked SBOM URL containing embedded credentials",
      "REPOMESH_SBOM_URL_BLOCKED"
    );
  }

  const host = stripIpv6Brackets(parsed.hostname);
  if (!host || isBlockedHostname(host)) {
    throw new SbomFetchPolicyError(
      `Blocked SBOM hostname "${parsed.hostname}"`,
      "REPOMESH_SBOM_URL_BLOCKED"
    );
  }

  const ipFamily = net.isIP(host);
  if (ipFamily !== 0) {
    if (isBlockedIp(host)) {
      throw new SbomFetchPolicyError(
        `Blocked non-public SBOM IP address "${host}"`,
        "REPOMESH_SBOM_URL_BLOCKED"
      );
    }
    return parsed.toString();
  }

  // Hostname: resolve DNS and reject if resolution fails or ANY address is non-public.
  let addresses;
  try {
    const resolved = await lookupImpl(host, { all: true, verbatim: true });
    addresses = Array.isArray(resolved) ? resolved : (resolved ? [resolved] : []);
  } catch (e) {
    const err = new Error(`DNS resolution failed for SBOM host "${host}": ${e.message}`);
    err.code = "REPOMESH_SBOM_DNS_ERROR";
    throw err;
  }

  if (addresses.length === 0) {
    throw new SbomFetchPolicyError(
      `DNS lookup returned no addresses for SBOM host "${host}"`,
      "REPOMESH_SBOM_URL_BLOCKED"
    );
  }

  for (const entry of addresses) {
    const addr = typeof entry === "string" ? entry : entry?.address;
    if (isBlockedIp(addr)) {
      throw new SbomFetchPolicyError(
        `Blocked SBOM host "${host}" resolving to non-public IP "${String(addr)}"`,
        "REPOMESH_SBOM_URL_BLOCKED"
      );
    }
  }

  return parsed.toString();
}

// Stream a Fetch Response body with a strict upper bound on bytes read (never buffers unboundedly).
export async function readResponseBytesCapped(res, maxBytes = DEFAULT_MAX_SBOM_BYTES) {
  const cap = Number.isInteger(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULT_MAX_SBOM_BYTES;

  const contentLengthHeader = res?.headers?.get?.("content-length");
  if (contentLengthHeader != null) {
    const declared = Number(String(contentLengthHeader).trim());
    if (Number.isFinite(declared) && declared > cap) {
      await res.body?.cancel?.().catch(() => {});
      throw new SbomFetchPolicyError(
        `SBOM response Content-Length (${declared} bytes) exceeds cap of ${cap} bytes`,
        "REPOMESH_SBOM_TOO_LARGE"
      );
    }
  }

  // Primary streaming path (WHATWG ReadableStream used by Node fetch / Response).
  if (res?.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
        totalBytes += buf.byteLength;
        if (totalBytes > cap) {
          await reader.cancel().catch(() => {});
          throw new SbomFetchPolicyError(
            `SBOM response body exceeded cap of ${cap} bytes while streaming`,
            "REPOMESH_SBOM_TOO_LARGE"
          );
        }
        chunks.push(buf);
      }
    } finally {
      reader.releaseLock?.();
    }
    return Buffer.concat(chunks, totalBytes);
  }

  // Secondary async-iterable stream path.
  if (res?.body && typeof res.body[Symbol.asyncIterator] === "function") {
    const chunks = [];
    let totalBytes = 0;
    for await (const value of res.body) {
      const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
      totalBytes += buf.byteLength;
      if (totalBytes > cap) {
        throw new SbomFetchPolicyError(
          `SBOM response body exceeded cap of ${cap} bytes while streaming`,
          "REPOMESH_SBOM_TOO_LARGE"
        );
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks, totalBytes);
  }

  // Minimal mock Response fallback (tests that stub only arrayBuffer()).
  const ab = await res.arrayBuffer();
  if (ab.byteLength > cap) {
    throw new SbomFetchPolicyError(
      `SBOM response body (${ab.byteLength} bytes) exceeds cap of ${cap} bytes`,
      "REPOMESH_SBOM_TOO_LARGE"
    );
  }
  return Buffer.from(ab);
}

// Fetch the RAW bytes of the SBOM so the caller can bind trust to a committed digest (D6 / SEC-002).
// Enforces HTTPS-only + DNS/IP SSRF blocking on the initial URL and every redirect hop, manual
// bounded redirects, per-attempt AbortSignal.timeout, and a strict streaming byte cap.
export async function fetchRawWithRetries(
  url,
  {
    retries = 3,
    timeoutMs = SBOM_FETCH_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_SBOM_BYTES,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    fetchImpl = (...args) => globalThis.fetch(...args),
    lookupImpl = dns.promises.lookup,
    sleepImpl = sleep,
  } = {}
) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      let currentUrl = await validateSbomUrl(url, { lookupImpl });
      let res = null;

      for (let hop = 0; hop <= maxRedirects; hop++) {
        res = await fetchImpl(currentUrl, {
          headers: { accept: "application/json" },
          redirect: "manual",
          // STGB-VER-004: hard per-attempt timeout — a hung URI aborts instead of stalling forever.
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (REDIRECT_STATUSES.has(res.status)) {
          await res.body?.cancel?.().catch(() => {});
          if (hop >= maxRedirects) {
            throw new SbomFetchPolicyError(
              `SBOM fetch exceeded maximum redirects (${maxRedirects})`,
              "REPOMESH_SBOM_REDIRECT_LIMIT"
            );
          }
          const location = res.headers?.get?.("location");
          if (!location) {
            throw new SbomFetchPolicyError(
              `SBOM redirect (${res.status}) missing Location header`,
              "REPOMESH_SBOM_URL_BLOCKED"
            );
          }
          let nextUrl;
          try {
            nextUrl = new URL(location, currentUrl).toString();
          } catch {
            throw new SbomFetchPolicyError(
              `Invalid SBOM redirect Location "${location}"`,
              "REPOMESH_SBOM_URL_BLOCKED"
            );
          }
          currentUrl = await validateSbomUrl(nextUrl, { lookupImpl });
          continue;
        }
        break;
      }

      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} ${res.statusText}`);
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          err.nonRetryable = true;
        }
        throw err;
      }

      const bytes = await readResponseBytesCapped(res, maxBytes);
      const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
      return { bytes, sha256 };
    } catch (e) {
      lastErr = e;
      if (e?.nonRetryable) throw e;
      if (i + 1 < retries) {
        await sleepImpl(250 * (i + 1));
      }
    }
  }
  throw lastErr;
}

// Locate the sbom attestation on a ReleasePublished event, returning the full object so
// callers can read the committed { uri, sha256 } (SEC-002 digest binding).
export function findSbomAttestation(releaseEvent) {
  const ats = Array.isArray(releaseEvent?.attestations) ? releaseEvent.attestations : [];
  return ats.find(a => a?.type === "sbom") || null;
}

export function findSbomUriFromReleaseEvent(releaseEvent) {
  const sb = findSbomAttestation(releaseEvent);
  return sb?.uri || null;
}

function normalizeLicenseToken(x) {
  if (!x) return null;
  if (typeof x === "string") return x.trim();
  if (typeof x === "object") {
    // CycloneDX variants:
    // {license:{id,name}}, {expression:"MIT OR Apache-2.0"}
    if (x.expression) return String(x.expression).trim();
    if (x.license?.id) return String(x.license.id).trim();
    if (x.license?.name) return String(x.license.name).trim();
    if (x.id) return String(x.id).trim();
    if (x.name) return String(x.name).trim();
  }
  return null;
}

function extractLicenses(component) {
  const out = [];
  const lic = component?.licenses;
  if (Array.isArray(lic)) {
    for (const item of lic) {
      const tok = normalizeLicenseToken(item);
      if (tok) out.push(tok);
      const inner = normalizeLicenseToken(item?.license);
      if (inner) out.push(inner);
    }
  }
  const expr = normalizeLicenseToken(component?.license);
  if (expr) out.push(expr);

  return [...new Set(out)].filter(Boolean);
}

function parseCycloneDxComponents(data) {
  // CycloneDX JSON: components[] at root
  const comps = Array.isArray(data?.components) ? data.components : [];
  return comps.map(c => ({
    name: c?.name || "",
    version: c?.version || "",
    purl: c?.purl || "",
    licenses: extractLicenses(c)
  }));
}

// SEC-002 / D6: fetch the SBOM, hash the RAW bytes, and bind trust to a committed digest.
// `expectedSha256` is the attestation's `sha256` field (may be undefined for grandfathered events).
// Returns { components, sha256, digestStatus }:
//   digestStatus.bound   — true only when expectedSha256 was present AND matched the fetched bytes.
//   digestStatus.reason  — machine-readable reason when NOT bound ("missing" | "mismatch").
// Callers MUST refuse to certify (warn/fail, no presence points) when digestStatus.bound is false.
export async function fetchCycloneDxComponentsBound(sbomUri, expectedSha256, opts = {}) {
  const { bytes, sha256 } = await fetchRawWithRetries(sbomUri, { retries: 3, ...opts });

  let data;
  try {
    data = JSON.parse(bytes.toString("utf8"));
  } catch (e) {
    const err = new Error(`SBOM is not valid JSON: ${e.message}`);
    err.code = "REPOMESH_SBOM_PARSE_ERROR";
    throw err;
  }

  const components = parseCycloneDxComponents(data);

  let digestStatus;
  if (!expectedSha256) {
    digestStatus = { bound: false, reason: "missing", expected: null, actual: sha256 };
  } else if (String(expectedSha256).toLowerCase() !== sha256.toLowerCase()) {
    digestStatus = { bound: false, reason: "mismatch", expected: expectedSha256, actual: sha256 };
  } else {
    digestStatus = { bound: true, reason: null, expected: expectedSha256, actual: sha256 };
  }

  return { components, sha256, digestStatus };
}

// Back-compat thin wrapper (returns components only). New code should use
// fetchCycloneDxComponentsBound so SBOM trust is bound to the committed digest.
export async function fetchCycloneDxComponents(sbomUri, expectedSha256, opts = {}) {
  const { components } = await fetchCycloneDxComponentsBound(sbomUri, expectedSha256, opts);
  return components;
}

export function sha256Json(obj) {
  const s = JSON.stringify(obj);
  return crypto.createHash("sha256").update(s, "utf8").digest("hex");
}
