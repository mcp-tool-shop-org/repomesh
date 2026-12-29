// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Stage C — retry chatter respects --quiet / --json (STGB-CLI-005).
//
// The "Retrying..." line is informational. It must:
//   - stay SILENT under --json (it would pollute the stderr a scripted JSON consumer reads, and
//     muddy the single-blob contract), and
//   - stay SILENT under --quiet,
//   - still appear in a normal (non-quiet, non-json) run so an interactive operator sees progress.
//
// Deterministic (R22): injects a failing fetchImpl and a zero-delay sleepImpl so the full retry
// loop runs with zero real network probes (no port-9 sockets) and zero wall-clock sleep.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(__dirname, "..", "src");
function toURL(p) { return pathToFileURL(p).href; }

const LOOPBACK_URL = "http://127.0.0.1:41234/repomesh-test";

async function runFetchWithFlags(flags) {
  const savedArgv = process.argv;
  process.argv = ["node", "cli", ...flags];
  const origErr = console.error;
  let stderr = "";
  let attempts = 0;
  let sleeps = 0;
  console.error = (m) => { stderr += (typeof m === "string" ? m : JSON.stringify(m)) + "\n"; };
  try {
    const mod = await import(toURL(resolve(srcDir, "http.mjs")) + `?t=${Date.now()}${Math.random()}`);
    try {
      await mod.fetchText(LOOPBACK_URL, {
        retries: 2,
        sleepImpl: async () => { sleeps++; },
        fetchImpl: async () => {
          attempts++;
          throw new Error("fetch failed: ECONNREFUSED");
        },
      });
    } catch { /* expected to fail after retries */ }
  } finally {
    console.error = origErr;
    process.argv = savedArgv;
  }
  return { stderr, attempts, sleeps };
}

describe("STGB-CLI-005: retry chatter respects --quiet / --json", () => {
  it("normal mode prints 'Retrying...'", async () => {
    const { stderr, attempts, sleeps } = await runFetchWithFlags([]);
    assert.equal(attempts, 3, "should attempt initial + 2 retries");
    assert.equal(sleeps, 2, "should back off between retries via injected sleepImpl");
    assert.match(stderr, /Retrying\.\.\./, "interactive run should show retry progress");
  });

  it("--json suppresses 'Retrying...' chatter", async () => {
    const { stderr, attempts } = await runFetchWithFlags(["--json"]);
    assert.equal(attempts, 3);
    assert.doesNotMatch(stderr, /Retrying\.\.\./, "JSON consumers must not see retry chatter");
  });

  it("--quiet suppresses 'Retrying...' chatter", async () => {
    const { stderr, attempts } = await runFetchWithFlags(["--quiet"]);
    assert.equal(attempts, 3);
    assert.doesNotMatch(stderr, /Retrying\.\.\./, "--quiet means quiet");
  });

  it("-q (short quiet) suppresses 'Retrying...' chatter", async () => {
    const { stderr, attempts } = await runFetchWithFlags(["-q"]);
    assert.equal(attempts, 3);
    assert.doesNotMatch(stderr, /Retrying\.\.\./);
  });
});
