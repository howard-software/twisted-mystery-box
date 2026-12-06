import { useEffect, useState } from "react";
import { api } from "../lib/api";

export interface SolPrice {
  eur: number;
  usd: number;
}

/**
 * SOL price for euro-denominated forms. Cached for the page lifetime so a bid
 * form, the bid list and the box card all agree on one rate and only one
 * request goes out.
 */
let cached: SolPrice | null = null;
let inflight: Promise<SolPrice> | null = null;

export async function getSolPrice(): Promise<SolPrice> {
  if (cached) return cached;
  if (!inflight) {
    inflight = api
      .solPrice()
      .then((price) => {
        cached = { eur: price.eur, usd: price.usd };
        inflight = null;
        return cached;
      })
      .catch((error: unknown) => {
        inflight = null;
        throw error;
      });
  }
  return inflight;
}

export function useSolPrice(): { price: SolPrice | null; error: string | null } {
  const [price, setPrice] = useState<SolPrice | null>(cached);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (price) return;
    let cancelled = false;
    void getSolPrice()
      .then((value) => {
        if (!cancelled) setPrice(value);
      })
      .catch(() => {
        if (!cancelled) setError("SOL price unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, [price]);

  return { price, error };
}
