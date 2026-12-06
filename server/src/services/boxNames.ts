/**
 * Box names.
 *
 * The on-chain BoxState has no room for a display name (it would change the
 * account layout and force a program upgrade), so the name a user types at
 * create time is kept here, keyed by the box NFT mint, and merged into the API
 * view of a box. Missing names fall back to the category label in the client.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const FILE = process.env.BOX_NAMES_PATH ?? join(process.cwd(), "data", "box-names.json");

let cache: Map<string, string> | null = null;

function load(): Map<string, string> {
  if (cache) return cache;
  cache = new Map();
  try {
    if (existsSync(FILE)) {
      const parsed = JSON.parse(readFileSync(FILE, "utf8")) as Record<string, string>;
      for (const [mint, name] of Object.entries(parsed)) {
        if (typeof name === "string" && name.trim()) cache.set(mint, name);
      }
    }
  } catch (error) {
    console.warn("[box-names] could not read the name file", error instanceof Error ? error.message : error);
  }
  return cache;
}

function persist(): void {
  if (!cache) return;
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(Object.fromEntries(cache), null, 2));
  } catch (error) {
    console.warn("[box-names] could not write the name file", error instanceof Error ? error.message : error);
  }
}

/** Trimmed, single-line, 1..48 characters. Returns null when unusable. */
export function cleanBoxName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim();
  if (name.length < 1 || name.length > 48) return null;
  // Reject control characters; allow letters, digits, punctuation, emoji.
  if (/[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

export function setBoxName(nftMint: string, name: string): void {
  load().set(nftMint, name);
  persist();
}

export function getBoxName(nftMint: string): string | null {
  return load().get(nftMint) ?? null;
}
