// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Per-run verification context: bounded parallel fetches, in-flight promise coalescing,
// hoisted ledger immutability + per-node key-window constraint caches, and a pooled XRPL
// WebSocket client with deterministic teardown in finally.
import { noteRippledBuild } from "../trusted-anchor-accounts.mjs";

const DEFAULT_CONCURRENCY = 6;

/**
 * Run an async mapper over `items` with at most `concurrency` promises in flight at once,
 * preserving the input order in the returned results array.
 */
export async function mapBounded(items, concurrency, fn) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const limit = Number.isInteger(concurrency) && concurrency > 0 ? Math.min(concurrency, items.length) : items.length;
  const results = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  }

  const workers = [];
  for (let i = 0; i < limit; i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

async function defaultXrplClientFactory(wsUrl) {
  const xrpl = (await import("xrpl")).default;
  return new xrpl.Client(wsUrl);
}

/**
 * Create a shared per-run verification context.
 *
 * Callers that create a context directly MUST call `await ctx.close()` in a `finally` block
 * to deterministically tear down any pooled XRPL WebSocket connections. When `computeVerifyResult`
 * or `computeVerifyAllResult` is invoked without a `ctx`, it creates an internal context and
 * closes it automatically in `finally`.
 */
export function createVerifyContext(opts = {}) {
  const concurrency = Number.isInteger(opts.concurrency) && opts.concurrency > 0
    ? opts.concurrency
    : DEFAULT_CONCURRENCY;

  const stats = {
    nodeFetches: 0,
    manifestFetches: 0,
    immutabilityChecks: 0,
    keyWindowDerivations: 0,
    xrplConnects: 0,
    xrplTxRequests: 0,
  };

  // Pooled XRPL clients keyed by wsUrl, plus per-(wsUrl, tx) RPC response cache.
  const clients = new Map();       // wsUrl -> Promise<client>
  const connectedClients = new Set();
  const txCache = new Map();       // `${wsUrl}::${tx}` -> Promise<txData>

  async function getClient(wsUrl, clientFactory) {
    if (clients.has(wsUrl)) return clients.get(wsUrl);
    const factory = clientFactory || opts.clientFactory || defaultXrplClientFactory;
    const p = (async () => {
      let client;
      try {
        client = await factory(wsUrl);
        stats.xrplConnects++;
        await client.connect();
        connectedClients.add(client);
        noteRippledBuild(client);
        return client;
      } catch (e) {
        clients.delete(wsUrl);
        if (client) {
          try { await client.disconnect(); } catch { /* ignore */ }
          connectedClients.delete(client);
        }
        throw e;
      }
    })();
    clients.set(wsUrl, p);
    return p;
  }

  async function fetchTx(wsUrl, tx, clientFactory) {
    const key = `${wsUrl}::${tx}`;
    if (txCache.has(key)) return txCache.get(key);
    const p = (async () => {
      try {
        const client = await getClient(wsUrl, clientFactory);
        stats.xrplTxRequests++;
        const response = await client.request({ command: "tx", transaction: tx });
        return response.result;
      } catch (e) {
        // Evict failed RPC lookup so a transient error is never permanently cached.
        txCache.delete(key);
        throw e;
      }
    })();
    txCache.set(key, p);
    return p;
  }

  async function close() {
    const pending = [...clients.values()];
    clients.clear();
    const settled = await Promise.allSettled(pending);
    const toDisconnect = new Set(connectedClients);
    for (const entry of settled) {
      if (entry.status === "fulfilled" && entry.value) {
        toDisconnect.add(entry.value);
      }
    }
    connectedClients.clear();
    await Promise.allSettled(
      [...toDisconnect].map(async (client) => {
        try { await client.disconnect(); } catch { /* ignore */ }
      }),
    );
  }

  return {
    concurrency,
    stats,
    nodeCache: new Map(),
    nodeInFlight: new Map(),
    manifestCache: new Map(),
    manifestInFlight: new Map(),
    anchorIndexCache: new WeakMap(),
    anchorTrustCache: new WeakMap(),
    keyWindowCache: new WeakMap(),
    immutabilityCache: new WeakMap(),
    policyCache: new Map(),
    anchorConfigCache: new Map(),
    xrplPool: {
      getClient,
      fetchTx,
      close,
    },
    close,
  };
}
