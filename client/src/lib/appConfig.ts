import { useEffect, useState } from "react";
import { api, type AppConfig } from "./api";

let cached: AppConfig | null = null;
let inflight: Promise<AppConfig> | null = null;

export async function getAppConfig(): Promise<AppConfig> {
  if (cached) return cached;
  if (!inflight) {
    inflight = api.config().then((config) => {
      cached = config;
      inflight = null;
      return config;
    });
  }
  return inflight;
}

/** Deployment facts (program id, limits) fetched once per page load. */
export function useAppConfig(): { config: AppConfig | null; error: string | null } {
  const [config, setConfig] = useState<AppConfig | null>(cached);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (config) return;
    let cancelled = false;
    void getAppConfig()
      .then((value) => {
        if (!cancelled) setConfig(value);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "config unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, [config]);

  return { config, error };
}
