import { useEffect, useMemo, useState } from "react";
import { loadChainClock, type ChainClock } from "../lib/chainInfo";

/**
 * The validator's clock, ticking locally between refreshes.
 *
 * One fetch on mount and every 15 s after that: the RPC is the source of truth
 * (the demo moves this clock, the browser's does not), and the second-by-second
 * tick is interpolated from the last sample so the display does not go stale.
 */
export function useChainClock(): {
  chainNow: number;
  driftSecs: number;
  slot: bigint | null;
  epoch: number | null;
  error: string | null;
} {
  const [sample, setSample] = useState<ChainClock | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const clock = await loadChainClock();
        if (cancelled) return;
        setSample(clock);
        setError(null);
      } catch (caught) {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : "chain clock unavailable");
      }
    };

    void load();
    const poll = setInterval(() => void load(), 15_000);
    const tick = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1_000);

    return () => {
      cancelled = true;
      clearInterval(poll);
      clearInterval(tick);
    };
  }, []);

  const chainNow = sample ? sample.chainTime + (now - sample.wallTime) : now;
  const driftSecs = sample ? chainNow - now : 0;

  return useMemo(
    () => ({ chainNow, driftSecs, slot: sample?.slot ?? null, epoch: sample?.epoch ?? null, error }),
    [chainNow, driftSecs, sample?.slot, sample?.epoch, error],
  );
}
