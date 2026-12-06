import { useCallback, useEffect, useRef, useState } from "react";
import { api, type BoxDto } from "../lib/api";

export interface BoxesState {
  boxes: BoxDto[];
  loading: boolean;
  error: string | null;
  fetchedAt: string | null;
  refresh: () => Promise<void>;
}

/** Polls the marketplace indexer; the chain stays the source of truth. */
export function useBoxes(pollMs = 12_000): BoxesState {
  const [boxes, setBoxes] = useState<BoxDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const response = await api.marketplace();
      if (!mounted.current) return;
      setBoxes(response.boxes);
      setFetchedAt(response.fetchedAt);
      setError(null);
    } catch (caught) {
      if (!mounted.current) return;
      setError(caught instanceof Error ? caught.message : "could not load the marketplace");
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = window.setInterval(() => void refresh(), pollMs);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, [refresh, pollMs]);

  return { boxes, loading, error, fetchedAt, refresh };
}
