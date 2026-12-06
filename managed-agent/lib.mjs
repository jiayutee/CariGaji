// Shared helpers: saved resource IDs, change detection, folder fingerprints.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const STATE_FILE = join(HERE, ".watcher-state.json");
export const NAME = "carigaji-watcher";
export const METADATA = { app: NAME };

export const COMMANDER_MODEL = process.env.WATCHER_COMMANDER_MODEL || "claude-opus-5-5";
export const INVESTIGATOR_MODEL = process.env.WATCHER_INVESTIGATOR_MODEL || "claude-opus-5-5";

// The tutorial's state.sync(): create once, reuse the saved ID while the
// config is unchanged, update in place when it changes (a new agent/skill version).
export function loadState() {
  return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : { resources: {} };
}
export function saveState(state) {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + "\n");
}
export const fingerprint = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/** @returns {Promise<string>} the resource id */
export async function sync(key, config, create, update) {
  const state = loadState();
  const saved = state.resources[key];
  const fp = fingerprint(config);
  if (saved && saved.fp === fp) return saved.id;
  const obj = saved ? await update(saved.id, saved) : await create();
  state.resources[key] = { id: obj.id, fp, version: obj.version ?? saved?.version ?? null };
  saveState(state);
  console.log(`${saved ? "updated" : "created"} ${key}: ${obj.id}`);
  return obj.id;
}
export const savedVersion = (key) => loadState().resources[key]?.version ?? null;

export function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}
export const dirFingerprint = (dir) =>
  fingerprint(listFiles(dir).map((f) => [relative(dir, f), readFileSync(f, "utf8")]));

export const read = (rel) => readFileSync(join(HERE, rel), "utf8");
