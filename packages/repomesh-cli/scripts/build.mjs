#!/usr/bin/env node
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
// Build script: sync canonical schemas/profiles/templates from the monorepo root (when present)
// and copy src/ (including index.d.ts) to dist/ (plain .mjs, no compilation needed).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(PKG_ROOT, "..", "..");
const SRC = path.join(PKG_ROOT, "src");
const DIST = path.join(PKG_ROOT, "dist");

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// Sync canonical schemas/, profiles/, and templates/ from the monorepo root when building
// inside a checkout, so published assets (including verifier.policy.schema.json and
// repomesh-broadcast.yml) never drift from root.
const SYNC_DIRS = ["schemas", "profiles", "templates"];
const syncedDirs = [];
for (const dirName of SYNC_DIRS) {
  const rootDir = path.join(REPO_ROOT, dirName);
  const pkgDir = path.join(PKG_ROOT, dirName);
  if (fs.existsSync(rootDir) && fs.statSync(rootDir).isDirectory()) {
    fs.mkdirSync(pkgDir, { recursive: true });
    for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
      if (entry.isFile()) {
        fs.copyFileSync(path.join(rootDir, entry.name), path.join(pkgDir, entry.name));
      }
    }
    syncedDirs.push(dirName);
  }
}

// Clean dist/
if (fs.existsSync(DIST)) fs.rmSync(DIST, { recursive: true });

// Copy src/ -> dist/ (includes index.d.ts)
copyDir(SRC, DIST);

console.log(
  `Build complete: src/ -> dist/${syncedDirs.length ? ` (synced ${syncedDirs.join(", ")})` : ""}`,
);
