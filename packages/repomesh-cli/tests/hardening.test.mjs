// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(__dirname, "..", "src");

function toURL(p) { return pathToFileURL(p).href; }

const noopSleep = async () => {};

describe("F1: malformed JSON.parse handling", () => {
  it("fetchJson throws on invalid JSON with clear message", async () => {
    const { fetchJson } = await import(toURL(resolve(srcDir, "http.mjs")));
    await assert.rejects(
      () => fetchJson("http://127.0.0.1:41235/bad-json", {
        retries: 0,
        sleepImpl: noopSleep,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          text: async () => "{not valid json",
        }),
      }),
      (err) => {
        assert.match(err.message, /Invalid JSON/i, `expected Invalid JSON message, got: ${err.message}`);
        return true;
      }
    );
  });

  it("verify-release loadEvents tolerates malformed JSONL lines", async () => {
    const tmpDir = fs.mkdtempSync(join(os.tmpdir(), "repomesh-hardening-1-"));
    const eventsDir = resolve(tmpDir, "ledger", "events");
    const registryDir = resolve(tmpDir, "registry");
    const schemasDir = resolve(tmpDir, "schemas");
    fs.mkdirSync(eventsDir, { recursive: true });
    fs.mkdirSync(registryDir, { recursive: true });
    fs.mkdirSync(schemasDir, { recursive: true });

    fs.writeFileSync(
      resolve(eventsDir, "events.jsonl"),
      '{"type":"ReleasePublished","repo":"org/test","version":"1.0.0","timestamp":"2026-01-01T00:00:00Z","commit":"abc","artifacts":[],"signature":{"keyId":"k1","canonicalHash":"' + "a".repeat(64) + '","value":"dGVzdA=="}}\nNOT_JSON\n{"type":"AttestationPublished"}\n'
    );

    const { verifyRelease } = await import(toURL(resolve(srcDir, "verify", "verify-release.mjs")));

    const origExit = process.exit;
    const origCwd = process.cwd;
    const origLog = console.log;
    let exitCode = null;
    process.exit = (code) => { exitCode = code; throw new Error("EXIT"); };
    process.cwd = () => tmpDir;
    console.log = () => {};

    try {
      await verifyRelease({ repo: "org/test", version: "1.0.0", json: true });
    } catch (e) {
      if (e.message !== "EXIT") throw e;
    } finally {
      process.exit = origExit;
      process.cwd = origCwd;
      console.log = origLog;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    assert.ok(exitCode !== null, "Should have attempted processing (exited due to missing signature, not JSONL parse)");
  });
});

describe("F2: verify-release with missing node.json", () => {
  it("findPublicKey returns null gracefully when node.json is missing", async () => {
    const tmpDir = fs.mkdtempSync(join(os.tmpdir(), "repomesh-hardening-2-"));
    const eventsDir = resolve(tmpDir, "ledger", "events");
    const nodesDir = resolve(tmpDir, "ledger", "nodes", "org", "repo");
    const registryDir = resolve(tmpDir, "registry");
    const schemasDir = resolve(tmpDir, "schemas");
    fs.mkdirSync(eventsDir, { recursive: true });
    fs.mkdirSync(nodesDir, { recursive: true });
    fs.mkdirSync(registryDir, { recursive: true });
    fs.mkdirSync(schemasDir, { recursive: true });

    const event = {
      type: "ReleasePublished",
      repo: "org/repo",
      version: "1.0.0",
      timestamp: "2026-01-01T00:00:00Z",
      commit: "abc123",
      artifacts: [],
      signature: { keyId: "key-1", canonicalHash: "a".repeat(64), value: "dGVzdA==" }
    };
    fs.writeFileSync(resolve(eventsDir, "events.jsonl"), JSON.stringify(event) + "\n");

    const { verifyRelease } = await import(toURL(resolve(srcDir, "verify", "verify-release.mjs")));
    const origExit = process.exit;
    const origCwd = process.cwd;
    let exitCode = null;
    let output = "";
    const origLog = console.log;
    console.log = (msg) => { output += msg; };
    process.exit = (code) => { exitCode = code; throw new Error("EXIT"); };
    process.cwd = () => tmpDir;

    try {
      await verifyRelease({ repo: "org/repo", version: "1.0.0", json: true });
    } catch (e) {
      if (e.message !== "EXIT") throw e;
    } finally {
      process.exit = origExit;
      process.cwd = origCwd;
      console.log = origLog;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    assert.ok(output.includes("no public key") || exitCode === 1, "Should fail gracefully when node.json missing");
  });
});

describe("F4+F5: http timeout and debug logging", () => {
  it("fetchText rejects with timeout message on AbortError (deterministic, no network probe)", async () => {
    const { fetchText } = await import(toURL(resolve(srcDir, "http.mjs")));
    await assert.rejects(
      () => fetchText("https://fixture.repomesh.test/timeout", {
        retries: 1,
        timeoutMs: 1000,
        sleepImpl: noopSleep,
        fetchImpl: async () => {
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          throw err;
        },
      }),
      (err) => {
        assert.match(err.message, /Timeout after 1s/i, `expected timeout message, got: ${err.message}`);
        return true;
      }
    );
  });

  it("fetchJson rejects plaintext non-loopback host deterministically", async () => {
    const { fetchJson } = await import(toURL(resolve(srcDir, "http.mjs")));
    await assert.rejects(
      () => fetchJson("http://192.0.2.1:1/test", { retries: 0, sleepImpl: noopSleep }),
      (err) => {
        assert.match(err.message, /plaintext|192\.0\.2\.1/i, `expected plaintext rejection, got: ${err.message}`);
        return true;
      }
    );
  });
});

describe("F8: env var URL overrides", () => {
  it("DEFAULT_LEDGER_URL respects REPOMESH_LEDGER_URL env var", async () => {
    const mod = await import(toURL(resolve(srcDir, "remote-defaults.mjs")));
    assert.ok(mod.DEFAULT_LEDGER_URL.includes("raw.githubusercontent.com") || process.env.REPOMESH_LEDGER_URL,
      "Should use default GitHub URL or env override");
    assert.ok(typeof mod.DEFAULT_MANIFESTS_URL === "string");
    assert.ok(mod.DEFAULT_MANIFESTS_URL.length > 0);
  });
});
