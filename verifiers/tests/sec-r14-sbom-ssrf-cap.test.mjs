// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// R14 (7e99f397) — SBOM fetcher SSRF defenses, manual redirect re-validation, and streaming byte cap.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  isBlockedIp,
  validateSbomUrl,
  readResponseBytesCapped,
  fetchRawWithRetries,
  SbomFetchPolicyError,
  DEFAULT_MAX_SBOM_BYTES,
  DEFAULT_MAX_REDIRECTS,
} from "../lib/fetch-sbom.mjs";

const PUBLIC_LOOKUP = async () => [{ address: "93.184.216.34", family: 4 }];
const NO_SLEEP = async () => {};

function makeStreamingResponse(chunks, { status = 200, statusText = "OK", headers = {} } = {}) {
  let canceled = false;
  let chunksPulled = 0;
  let idx = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (idx < chunks.length) {
        chunksPulled++;
        controller.enqueue(chunks[idx++]);
      } else {
        controller.close();
      }
    },
    cancel() {
      canceled = true;
    },
  });
  const hdrs = new Headers(headers);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    headers: hdrs,
    body,
    get canceled() { return canceled; },
    get chunksPulled() { return chunksPulled; },
  };
}

describe("R14 isBlockedIp — IPv4 and IPv6 non-public range classification", () => {
  it("blocks private, loopback, link-local, CGNAT, TEST-NET, multicast, and reserved IPv4", () => {
    const blocked = [
      "0.0.0.0",
      "10.0.0.1",
      [100, 64, 0, 1].join("."),
      [100, 127, 255, 254].join("."),
      "127.0.0.1",
      "127.255.255.254",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.1",
      "192.0.2.1",
      "192.168.1.1",
      "198.18.0.1",
      "198.51.100.1",
      "203.0.113.1",
      "224.0.0.1",
      "255.255.255.255",
    ];
    for (const ip of blocked) {
      assert.equal(isBlockedIp(ip), true, `IPv4 ${ip} must be blocked`);
    }
  });

  it("blocks loopback, unspecified, ULA, link-local, NAT64-private, Teredo, 6to4-private, and IPv4-mapped private IPv6", () => {
    const blocked = [
      "::",
      "::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.5",
      "::ffff:169.254.169.254",
      "64:ff9b::127.0.0.1",
      "64:ff9b:1::1",
      "100::1",
      "2001:db8::1",
      "2001::1",
      "2002:0a00:0001::1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "fec0::1",
      "ff02::1",
      "fe80::1%eth0",
      "",
      "not-an-ip",
    ];
    for (const ip of blocked) {
      assert.equal(isBlockedIp(ip), true, `IPv6/invalid ${ip} must be blocked`);
    }
  });

  it("allows genuinely public IPv4 and IPv6 addresses", () => {
    const allowed = [
      "93.184.216.34",
      "1.1.1.1",
      "8.8.8.8",
      "140.82.114.4",
      "2606:2800:220:1:248:1893:25c8:1946",
      "::ffff:93.184.216.34",
      "64:ff9b::93.184.216.34",
    ];
    for (const ip of allowed) {
      assert.equal(isBlockedIp(ip), false, `Public IP ${ip} must be allowed`);
    }
  });
});

describe("R14 validateSbomUrl — HTTPS-only, hostnames, literals, and DNS", () => {
  it("rejects non-HTTPS schemes, embedded credentials, and internal hostnames", async () => {
    const badUrls = [
      "http://example.com/sbom.json",
      "file:///etc/passwd",
      "ftp://example.com/sbom.json",
      "not-a-url",
      "https://user:pass@example.com/sbom.json",
      "https://token@example.com/sbom.json",
      "https://localhost/sbom.json",
      "https://foo.localhost/sbom.json",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://printer.local/sbom.json",
      "https://127.0.0.1/sbom.json",
      "https://169.254.169.254/latest/meta-data/",
      "https://[::1]/sbom.json",
      "https://[fc00::1]/sbom.json",
      "https://[::ffff:127.0.0.1]/sbom.json",
    ];
    for (const u of badUrls) {
      await assert.rejects(
        () => validateSbomUrl(u, { lookupImpl: PUBLIC_LOOKUP }),
        (err) => err instanceof SbomFetchPolicyError && err.code === "REPOMESH_SBOM_URL_BLOCKED",
        `must block ${u}`
      );
    }
  });

  it("rejects public-looking hostname whose DNS resolves to any private IP (mixed A/AAAA)", async () => {
    await assert.rejects(
      () => validateSbomUrl("https://rebind.example.com/sbom.json", {
        lookupImpl: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "10.0.0.12", family: 4 },
        ],
      }),
      (err) => err instanceof SbomFetchPolicyError && err.code === "REPOMESH_SBOM_URL_BLOCKED"
    );
  });

  it("rejects empty DNS result and surfaces DNS lookup errors", async () => {
    await assert.rejects(
      () => validateSbomUrl("https://empty.example.com/sbom.json", { lookupImpl: async () => [] }),
      (err) => err instanceof SbomFetchPolicyError && err.code === "REPOMESH_SBOM_URL_BLOCKED"
    );
    await assert.rejects(
      () => validateSbomUrl("https://nx.example.com/sbom.json", {
        lookupImpl: async () => { throw new Error("ENOTFOUND"); },
      }),
      (err) => err.code === "REPOMESH_SBOM_DNS_ERROR"
    );
  });

  it("allows valid HTTPS public hostname and public IP literal", async () => {
    const u1 = await validateSbomUrl("https://releases.example.com/sbom.json", { lookupImpl: PUBLIC_LOOKUP });
    assert.equal(u1, "https://releases.example.com/sbom.json");
    const u2 = await validateSbomUrl("https://93.184.216.34/sbom.json");
    assert.equal(u2, "https://93.184.216.34/sbom.json");
  });
});

describe("R14 fetchRawWithRetries — manual redirects and streaming byte cap", () => {
  it("blocks redirect from public HTTPS to loopback or plain HTTP (no retries on policy error)", async () => {
    let fetchCalls = 0;
    const fetchImpl = async (url, init) => {
      fetchCalls++;
      assert.equal(init.redirect, "manual", "must always use manual redirect mode");
      return makeStreamingResponse([], {
        status: 302,
        statusText: "Found",
        headers: { location: "https://127.0.0.1/secret" },
      });
    };
    await assert.rejects(
      () => fetchRawWithRetries("https://public.example.com/sbom.json", {
        fetchImpl, lookupImpl: PUBLIC_LOOKUP, sleepImpl: NO_SLEEP,
      }),
      (err) => err instanceof SbomFetchPolicyError && err.code === "REPOMESH_SBOM_URL_BLOCKED"
    );
    assert.equal(fetchCalls, 1, "policy errors must be non-retryable");

    // Also block downgrade redirect to http://
    await assert.rejects(
      () => fetchRawWithRetries("https://public.example.com/sbom.json", {
        fetchImpl: async () => makeStreamingResponse([], {
          status: 301,
          headers: { location: "http://public.example.com/sbom.json" },
        }),
        lookupImpl: PUBLIC_LOOKUP,
        sleepImpl: NO_SLEEP,
      }),
      (err) => err instanceof SbomFetchPolicyError && err.code === "REPOMESH_SBOM_URL_BLOCKED"
    );
  });

  it("enforces bounded redirect count and rejects missing Location header", async () => {
    await assert.rejects(
      () => fetchRawWithRetries("https://public.example.com/loop", {
        maxRedirects: 2,
        fetchImpl: async () => makeStreamingResponse([], {
          status: 302,
          headers: { location: "https://public.example.com/loop" },
        }),
        lookupImpl: PUBLIC_LOOKUP,
        sleepImpl: NO_SLEEP,
      }),
      (err) => err instanceof SbomFetchPolicyError && err.code === "REPOMESH_SBOM_REDIRECT_LIMIT"
    );

    await assert.rejects(
      () => fetchRawWithRetries("https://public.example.com/no-loc", {
        fetchImpl: async () => makeStreamingResponse([], { status: 302 }),
        lookupImpl: PUBLIC_LOOKUP,
        sleepImpl: NO_SLEEP,
      }),
      (err) => err instanceof SbomFetchPolicyError && err.code === "REPOMESH_SBOM_URL_BLOCKED"
    );
    assert.equal(DEFAULT_MAX_REDIRECTS, 5);
    assert.equal(DEFAULT_MAX_SBOM_BYTES, 10 * 1024 * 1024);
  });

  it("follows a valid HTTPS redirect to another public host and returns sha256", async () => {
    const payload = Buffer.from(JSON.stringify({ components: [] }), "utf8");
    const expectedSha = crypto.createHash("sha256").update(payload).digest("hex");
    const seen = [];
    const fetchImpl = async (url) => {
      seen.push(url);
      if (seen.length === 1) {
        return makeStreamingResponse([], {
          status: 302,
          headers: { location: "https://cdn.example.com/real-sbom.json" },
        });
      }
      return makeStreamingResponse([payload], { status: 200 });
    };
    const res = await fetchRawWithRetries("https://public.example.com/sbom.json", {
      fetchImpl, lookupImpl: PUBLIC_LOOKUP, sleepImpl: NO_SLEEP,
    });
    assert.deepEqual(seen, [
      "https://public.example.com/sbom.json",
      "https://cdn.example.com/real-sbom.json",
    ]);
    assert.equal(res.sha256, expectedSha);
    assert.deepEqual(res.bytes, payload);
  });

  it("rejects oversized Content-Length before reading body and aborts streaming body past cap", async () => {
    const bigHeaderRes = makeStreamingResponse([Buffer.alloc(10)], {
      headers: { "content-length": "99999999" },
    });
    await assert.rejects(
      () => readResponseBytesCapped(bigHeaderRes, 1024),
      (err) => err instanceof SbomFetchPolicyError && err.code === "REPOMESH_SBOM_TOO_LARGE"
    );
    assert.equal(bigHeaderRes.canceled, true, "stream should be cancelled on oversized Content-Length");

    // Chunked transfer (no Content-Length) with 20 chunks of 256 bytes, cap 512 bytes.
    const chunks = Array.from({ length: 20 }, () => Buffer.alloc(256, 65));
    const streamRes = makeStreamingResponse(chunks);
    await assert.rejects(
      () => readResponseBytesCapped(streamRes, 512),
      (err) => err instanceof SbomFetchPolicyError && err.code === "REPOMESH_SBOM_TOO_LARGE"
    );
    assert.equal(streamRes.canceled, true, "stream must cancel immediately once cap is exceeded");
    assert.ok(streamRes.chunksPulled <= 4, `should stop early, pulled ${streamRes.chunksPulled} chunks`);

    // Async iterable body path
    const asyncRes = {
      headers: new Headers(),
      body: {
        async *[Symbol.asyncIterator]() {
          yield Buffer.alloc(300, 66);
          yield Buffer.alloc(300, 66);
        },
      },
    };
    await assert.rejects(
      () => readResponseBytesCapped(asyncRes, 512),
      (err) => err instanceof SbomFetchPolicyError && err.code === "REPOMESH_SBOM_TOO_LARGE"
    );

    // Legacy arrayBuffer mock fallback
    const legacyRes = {
      headers: new Headers(),
      arrayBuffer: async () => new Uint8Array(600).buffer,
    };
    await assert.rejects(
      () => readResponseBytesCapped(legacyRes, 512),
      (err) => err instanceof SbomFetchPolicyError && err.code === "REPOMESH_SBOM_TOO_LARGE"
    );
  });
});
