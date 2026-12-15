import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppConfig } from "../lib/appConfig";
import { api } from "../lib/api";
import { loadChainSnapshot, type ChainSnapshot } from "../lib/chainInfo";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { CoinGeckoAttribution } from "../components/ui/CoinGeckoAttribution";
import { LoadingBlock } from "../components/ui/Spinner";
import { formatEur, formatSol, shortenAddress, timeAgo } from "../lib/format";
import { boxValueEur } from "../lib/boxValue";
import { useEurPerUsd } from "../lib/fx";

const REFRESH_MS = 6000;

/** 12.3K / 4.56M / 1.2B — supply numbers are unreadable in full. */
function compact(value: number): string {
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toFixed(2);
}

function Stat({ value, label, hint }: { value: string; label: string; hint?: string }) {
  return (
    <div className="stat">
      <div className="stat__value mono">{value}</div>
      <div className="stat__label">{label}</div>
      {hint ? <div className="tiny dim">{hint}</div> : null}
    </div>
  );
}

export function BlockchainPage() {
  const { config } = useAppConfig();
  const [snapshot, setSnapshot] = useState<ChainSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [appStats, setAppStats] = useState<{ boxes: number; value: number; bids: number } | null>(
    null,
  );

  const programId = config?.programId ?? null;
  const eurPerUsd = useEurPerUsd();
  // The first render happens before /api/config resolves; without this guard a
  // slow early response can overwrite the later one and blank the tx list.
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const [chain, marketplace] = await Promise.all([
        loadChainSnapshot(programId),
        api.marketplace().catch(() => null),
      ]);
      if (id !== requestId.current) return;
      setSnapshot(chain);
      setError(null);
      if (marketplace) {
        setAppStats({
          boxes: marketplace.boxes.length,
          value: marketplace.boxes.reduce((sum, box) => sum + boxValueEur(box, eurPerUsd), 0),
          bids: marketplace.boxes.reduce((sum, box) => sum + Number(box.highestBidLamports), 0),
        });
      }
    } catch (caught) {
      if (id === requestId.current) {
        setError(caught instanceof Error ? caught.message : "could not reach the validator");
      }
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [programId, eurPerUsd]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const epochProgress = useMemo(() => {
    if (!snapshot?.slotIndex || !snapshot.slotsInEpoch) return null;
    return Math.min(1, snapshot.slotIndex / snapshot.slotsInEpoch);
  }, [snapshot]);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">
            The <em>chain</em>
          </h1>
          <p className="page-sub">
            Surfpool validator behind this demo · {config?.cluster ?? "localnet"}
            {snapshot ? ` · refreshed every ${REFRESH_MS / 1000}s` : ""}
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {snapshot ? (
            <Badge tone={snapshot.health === "ok" ? "unsealed" : undefined}>
              {snapshot.health ?? "unknown"}
            </Badge>
          ) : null}
          <Button variant="secondary" size="sm" onClick={() => void load()} loading={loading}>
            Refresh
          </Button>
        </div>
      </div>

      {error ? <div className="empty">{error}</div> : null}
      {loading && !snapshot ? <LoadingBlock rows={3} label="Reading the validator" /> : null}

      {snapshot ? (
        <>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
            <Stat
              value={snapshot.slot != null ? snapshot.slot.toLocaleString() : "—"}
              label="slot"
              hint={snapshot.blockHeight != null ? `height ${snapshot.blockHeight.toLocaleString()}` : undefined}
            />
            <Stat
              value={
                snapshot.epoch != null
                  ? `#${snapshot.epoch}`
                  : "—"
              }
              label="epoch"
              hint={
                epochProgress != null
                  ? `${Math.round(epochProgress * 100)}% · ${snapshot.slotIndex?.toLocaleString()} of ${snapshot.slotsInEpoch?.toLocaleString()}`
                  : undefined
              }
            />
            <Stat
              value={snapshot.tps != null ? snapshot.tps.toFixed(snapshot.tps < 10 ? 1 : 0) : "—"}
              label="transactions / sec"
              hint="latest 60s sample"
            />
            <Stat
              value={
                snapshot.priorityFeeMicroLamports != null
                  ? `${snapshot.priorityFeeMicroLamports.toLocaleString()} µ◎`
                  : "none"
              }
              label="median priority fee"
              hint="micro-lamports per CU"
            />
            <Stat
              value={snapshot.txLastSample != null ? snapshot.txLastSample.toLocaleString() : "—"}
              label="transactions / 60s"
              hint={snapshot.txLastSample === 0 ? "idle chain right now" : "latest sample window"}
            />
            {snapshot.circulatingSol != null ? (
              <Stat
                value={compact(snapshot.circulatingSol)}
                label="circulating SOL"
                hint={
                  snapshot.totalSupplySol != null
                    ? `of ${compact(snapshot.totalSupplySol)} total`
                    : undefined
                }
              />
            ) : null}
            <Stat
              value={snapshot.surfnetVersion ?? snapshot.solanaCore ?? "—"}
              label="node version"
              hint={
                snapshot.surfnetVersion && snapshot.solanaCore
                  ? `solana-core ${snapshot.solanaCore}`
                  : "solana-core"
              }
            />
          </div>

          <div className="grid grid--split" style={{ alignItems: "start" }}>
            <section className="card">
              <div className="card__header">
                <h2 className="card__title">This app</h2>
                <span className="tiny dim">deployment facts</span>
              </div>
              <div className="card__body stack" style={{ gap: 8 }}>
                <div className="row row--between">
                  <span className="dim small">program</span>
                  <span className="mono small">{config ? shortenAddress(config.programId, 6) : "—"}</span>
                </div>
                <div className="row row--between">
                  <span className="dim small">backend authority</span>
                  <span className="mono small">
                    {config ? shortenAddress(config.backendAuthority, 6) : "—"}
                  </span>
                </div>
                <div className="row row--between">
                  <span className="dim small">swap route</span>
                  <span className="mono small">{config?.swapProvider ?? "—"}</span>
                </div>
                <div className="row row--between">
                  <span className="dim small">boxes on chain</span>
                  <span className="mono small">{appStats?.boxes ?? "—"}</span>
                </div>
                <div className="row row--between">
                  <span className="dim small">box value</span>
                  <span className="mono small">{appStats ? formatEur(appStats.value) : "—"}</span>
                </div>
                <div className="row row--between">
                  <span className="dim small">top bids escrowed</span>
                  <span className="mono small">
                    {appStats ? formatSol(appStats.bids, 3) : "—"}
                  </span>
                </div>
                {appStats ? <CoinGeckoAttribution phrase="Price data by CoinGecko" /> : null}
              </div>
            </section>

            <section className="card">
              <div className="card__header">
                <h2 className="card__title">Recent activity</h2>
                <span className="tiny dim">program transactions</span>
              </div>
              <div className="card__body stack" style={{ gap: 0 }}>
                {snapshot.recent.length === 0 ? (
                  <p className="small dim" style={{ margin: 8 }}>
                    No transactions have touched the program yet. Mint a box and it shows up here.
                  </p>
                ) : (
                  snapshot.recent.map((tx) => (
                    <div key={tx.signature} className="tx-row">
                      <span className="stack" style={{ gap: 0, minWidth: 0 }}>
                        <span className="mono small">{shortenAddress(tx.signature, 8)}</span>
                        <span className="tiny dim">
                          slot {tx.slot.toLocaleString()}
                          {tx.memo ? ` · ${tx.memo}` : ""}
                        </span>
                      </span>
                      <span className="stack" style={{ gap: 0, alignItems: "flex-end" }}>
                        <Badge tone={tx.err ? "down" : "unsealed"}>
                          {tx.err ? "failed" : "ok"}
                        </Badge>
                        <span className="tiny dim">
                          {tx.blockTime ? timeAgo(tx.blockTime * 1000) : "—"}
                        </span>
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          <p className="tiny dim">
            Surfpool keeps chain state in memory: restarting the container redeploys the program and
            clears this list. Last read {new Date(snapshot.fetchedAt).toLocaleTimeString()}.
          </p>
        </>
      ) : null}
    </div>
  );
}
