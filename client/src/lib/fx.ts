import { useEffect, useSyncExternalStore } from "react";
import { getSolPrice } from "../hooks/useSolPrice";

/**
 * USD → EUR for the UI.
 *
 * The chain and the API speak dollars — CoinGecko quotes token prices in USD —
 * but every figure the app shows is euro. CoinGecko also quotes SOL in both
 * currencies, so `eur / usd` from `/api/prices/sol` is the implied FX rate: one
 * request, shared by every component that converts a price.
 *
 * Until that request lands (or if the API is unreachable) the fallback keeps the
 * UI euro-denominated instead of flashing dollars.
 */
const FALLBACK_EUR_PER_USD = 0.92;

let eurPerUsd = FALLBACK_EUR_PER_USD;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function current(): number {
  return eurPerUsd;
}

function ensureRate(): Promise<void> {
  loading ??= getSolPrice()
    .then(({ eur, usd }) => {
      const rate = usd > 0 ? eur / usd : 0;
      if (!Number.isFinite(rate) || rate <= 0) return;
      eurPerUsd = rate;
      for (const listener of listeners) listener();
    })
    .catch(() => {
      // Keep the fallback: the app stays euro-denominated either way.
    });
  return loading;
}

/** Current EUR-per-USD rate; loads it once and re-renders when it arrives. */
export function useEurPerUsd(): number {
  const rate = useSyncExternalStore(subscribe, current, current);
  useEffect(() => {
    void ensureRate();
  }, []);
  return rate;
}
