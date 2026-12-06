/**
 * Last-known-good market data.
 *
 * CoinGecko's free tier rate-limits aggressively (per-minute bursts, shared
 * IPs), and when it does every category would otherwise collapse onto the same
 * static token list — which looks exactly like "the category picker does
 * nothing". Successful responses are therefore mirrored to disk and replayed
 * during a rate-limit window.
 *
 * This is a cache, not application state: boxes, bids and escrow are on-chain.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config";
import type { CoinDto } from "./coingecko";

interface Entry {
  coins: CoinDto[];
  savedAt: number;
}

type Store = Record<string, Entry>;

const file = path.join(config.stateDir, "market-cache.json");
const mintMapFile = path.join(config.stateDir, "mint-map.json");
const categoryFile = path.join(config.stateDir, "categories.json");
let mintMap: Record<string, string> | null = null;
const memory = new Map<string, Entry>();
let loaded = false;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

export async function loadMarketCache(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    if (!existsSync(file)) return;
    const raw = JSON.parse(await readFile(file, "utf8")) as Store;
    for (const [category, entry] of Object.entries(raw)) {
      if (Array.isArray(entry?.coins) && entry.coins.length >= 3) {
        memory.set(category, entry);
      }
    }
    if (memory.size > 0) {
      console.log(`[market-cache] restored ${memory.size} category snapshot(s)`);
    }
  } catch {
    // A corrupt cache is not worth failing boot over.
  }
}

/**
 * The CoinGecko id → Solana mint catalogue is a 3.8 MB response and the single
 * biggest rate-limit liability: while it is missing, *every* category fails to
 * resolve mints. Keep it on disk so one success lasts across restarts.
 */
export async function getMintMapSnapshot(): Promise<Record<string, string> | null> {
  if (mintMap) return mintMap;
  try {
    if (!existsSync(mintMapFile)) return null;
    mintMap = JSON.parse(await readFile(mintMapFile, "utf8")) as Record<string, string>;
    console.log(`[market-cache] restored mint catalogue (${Object.keys(mintMap).length} tokens)`);
    return mintMap;
  } catch {
    return null;
  }
}

export async function putMintMapSnapshot(map: Record<string, string>): Promise<void> {
  mintMap = map;
  try {
    await mkdir(path.dirname(mintMapFile), { recursive: true });
    await writeFile(mintMapFile, JSON.stringify(map));
  } catch (error) {
    console.warn("[market-cache] could not persist mint catalogue:", error);
  }
}

/** The full category list is 40 entries coingecko will rate limit us out of. */
export async function getCategoryListSnapshot(): Promise<unknown[] | null> {
  try {
    if (!existsSync(categoryFile)) return null;
    const raw = JSON.parse(await readFile(categoryFile, "utf8")) as { categories?: unknown[] };
    return Array.isArray(raw.categories) && raw.categories.length >= 3 ? raw.categories : null;
  } catch {
    return null;
  }
}

export async function putCategoryListSnapshot(categories: unknown[]): Promise<void> {
  if (categories.length < 3) return;
  try {
    await mkdir(path.dirname(categoryFile), { recursive: true });
    await writeFile(categoryFile, JSON.stringify({ savedAt: Date.now(), categories }));
  } catch {
    // best effort
  }
}

export function getCachedCategory(categoryId: string): CoinDto[] | null {
  const entry = memory.get(categoryId);
  return entry && entry.coins.length > 0 ? entry.coins : null;
}

export function putCachedCategory(categoryId: string, coins: CoinDto[]): void {
  if (coins.length < 3) return;
  memory.set(categoryId, { coins, savedAt: Date.now() });
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    void flush();
  }, 1500);
}

async function flush(): Promise<void> {
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(Object.fromEntries(memory), null, 0));
  } catch (error) {
    console.warn(
      "[market-cache] could not persist:",
      error instanceof Error ? error.message : error,
    );
  }
}
