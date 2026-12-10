// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Deterministic JSON canonicalization — copied from ledger/scripts/canonicalize.mjs
export function canonicalize(value) {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sortKeys(v[k]);
    return out;
  }
  return v;
}
