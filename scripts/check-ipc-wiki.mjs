#!/usr/bin/env node
// CI guard: every Tauri command registered in lib.rs must be documented in
// the LLM wiki's IPC page (vault/wiki/ipc-api.md), which is the source of
// truth for IPC facts (see CLAUDE.md "Two documentation surfaces").
// No dependencies; run with `node scripts/check-ipc-wiki.mjs`.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const libPath = join(root, "apps/desktop/src-tauri/src/lib.rs");
const wikiPath = join(root, "vault/wiki/ipc-api.md");

const lib = readFileSync(libPath, "utf8");
const block = lib.match(/generate_handler!\s*\[([\s\S]*?)\]/);
if (!block) {
  console.error(`::error::No tauri::generate_handler![...] block found in ${libPath}`);
  process.exit(1);
}

const commands = [...block[1].matchAll(/commands::\w+::(\w+)/g)].map((m) => m[1]);
if (commands.length === 0) {
  console.error("::error::generate_handler! block contains no commands::<module>::<name> entries");
  process.exit(1);
}

const wiki = readFileSync(wikiPath, "utf8");
const missing = commands.filter((name) => !new RegExp(`\\b${name}\\b`).test(wiki));

if (missing.length > 0) {
  console.error(
    `::error::${missing.length} registered Tauri command(s) are not documented in vault/wiki/ipc-api.md:`,
  );
  for (const name of missing) console.error(`  - ${name}`);
  process.exit(1);
}

console.log(`OK: all ${commands.length} registered Tauri commands are documented in vault/wiki/ipc-api.md`);
