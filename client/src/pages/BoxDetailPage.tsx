import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { Address } from "@solana/kit";
import { api, type BoxDto } from "../lib/api";
import { buildHarvestInstructions } from "../lib/harvest";
import { useAppConfig } from "../lib/appConfig";
import { useSiwsAuth } from "../hooks/useSiwsAuth";
import { useSignAndSendTx } from "../hooks/useSignAndSendTx";
import { useWallet } from "../hooks/useWallet";
import { useToast } from "../lib/toast";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card, CardBody, CardFooter, CardHeader } from "../components/ui/Card";
import { CoinGeckoAttribution } from "../components/ui/CoinGeckoAttribution";
import { LoadingBlock } from "../components/ui/Spinner";
import { SealedBoxVisual } from "../components/box/SealedBoxVisual";
import { TokenAllocationList } from "../components/box/TokenAllocationList";
import { TokenUnlockCharts } from "../components/box/TokenUnlockCharts";
import { BidForm } from "../components/marketplace/BidForm";
import { BidHistoryList } from "../components/marketplace/BidHistoryList";
import { SurfpoolDevBar } from "../components/wallet/SurfpoolDevBar";
import {
  categoryLabel,
  formatDate,
  formatEur,
  formatSol,
  shortenAddress,
} from "../lib/format";
import { boxValueEur } from "../lib/boxValue";
import { hexToBytes } from "../lib/hex";
import { useEurPerUsd } from "../lib/fx";
import { useSolPrice } from "../hooks/useSolPrice";

export function BoxDetailPage() {
  const { nftMint = "" } = useParams();
  const { config } = useAppConfig();
  const { account } = useWallet();
  const { session } = useSiwsAuth();
  const { price: solPrice } = useSolPrice();
  const eurPerUsd = useEurPerUsd();
  const { sendInstructions, busy } = useSignAndSendTx();
  const { push } = useToast();

  const [box, setBox] = useState<BoxDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const loadingRef = useRef(false);

  const load = useCallback(async () => {
    // The page polls every 8s and reloads after each action; a scan on this
    // validator can take 10s+, so overlapping requests pile up into a freeze.
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const next = await api.box(nftMint);
      setBox(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "could not load this box");
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [nftMint]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 8000);
    return () => window.clearInterval(timer);
  }, [load]);

  const isOwner = Boolean(box && account && box.owner === account.address);

  const harvest = async () => {
    if (!box || !account || !config || !box.tokens) return;
    setActionError(null);
    try {
      // A box bought through a bid is owned by a wallet that has never held the
      // basket, so the harvest carries the ATAs it needs into existence.
      const instructions = await buildHarvestInstructions({
        programId: config.programId,
        owner: account.address,
        boxAddress: box.boxAddress,
        tokens: box.tokens.map((token) => ({ mint: token.mint })),
      });
      await sendInstructions(instructions);
      push("Harvested what has vested so far", "success");
      await load();
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "nothing to harvest yet");
    }
  };

  if (loading) {
    return (
      <div className="stack">
        <LoadingBlock rows={3} label="Loading box" />
        <LoadingBlock rows={4} label="Loading vault" />
      </div>
    );
  }

  if (error || !box) {
    return (
      <div className="empty">
        {error ?? "Box not found."} · <Link to="/">back to the marketplace</Link>
      </div>
    );
  }

  const claimable = (box.tokens ?? []).reduce(
    (sum, token) => sum + Number(token.claimableNow) / 10 ** token.decimals,
    0,
  );

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <Link to="/" className="back-link dim small">
            ← marketplace
          </Link>
          <h1 className="page-title" style={{ marginTop: 6 }}>
            {box.name ? box.name : <>{categoryLabel(box.categoryId)} <em>box</em></>}
          </h1>
          <p className="page-sub mono" style={{ fontSize: 12 }}>
            {box.nftMint}
          </p>
        </div>
        <SurfpoolDevBar onChainChanged={() => void load()} />
      </div>

      <div className="grid grid--split">
        <div className="stack">
          <SealedBoxVisual box={box} />

          {box.tokens ? (
            <>
              <Card>
                <CardHeader
                  title="Token allocation"
                  subtitle={`${box.tokens.length} tokens escrowed in the vault`}
                  action={<Badge tone="unsealed">twisted unlock</Badge>}
                />
                <CardBody>
                  <TokenAllocationList tokens={box.tokens} fundedEur={Number(box.valueUsdCents) / 100} />
                </CardBody>
              </Card>

              <Card>
                <CardHeader
                  title="Unlock schedule"
                  subtitle="One curve per token, in token units"
                  action={
                    <span className="mono small muted">
                      {Math.round(box.unlockProgress * 100)}% elapsed
                    </span>
                  }
                />
                <CardBody>
                  <TokenUnlockCharts
                    tokens={box.tokens ?? []}
                    seed={hexToBytes(box.seed)}
                    durationSecs={box.durationSecs}
                    progress={box.unlockProgress}
                    fundedEur={Number(box.valueUsdCents) / 100}
                  />
                </CardBody>
              </Card>
            </>
          ) : null}
        </div>

        <div className="stack">
          <Card>
            <CardHeader
              title={isOwner ? "Owner actions" : "Box status"}
              subtitle="Harvest releases everything vested since your last claim."
              action={
                <Badge tone="unsealed">
                  twisted unlock
                </Badge>
              }
            />
            <CardBody className="stack" style={{ gap: 12 }}>
              {isOwner ? (
                <>
                  <Button onClick={() => void harvest()} loading={busy} block>
                    Harvest unlocked tokens
                  </Button>
                  <p className="tiny dim">
                    Currently claimable ≈{" "}
                    <span className="mono">{claimable.toFixed(4)}</span> tokens across{" "}
                    {box.tokens?.length ?? 0} mints.
                  </p>
                </>
              ) : (
                <p className="small muted">
                  {account
                    ? "Only the owner can harvest. Place a bid to take the whole box."
                    : "Connect a wallet to bid or harvest."}
                </p>
              )}

              {actionError ? (
                <p className="small" style={{ color: "var(--red)" }}>
                  {actionError}
                </p>
              ) : null}

              <div className="divider" />
              <dl className="kv">
                <dt>Owner</dt>
                <dd>{shortenAddress(box.owner, 5)}</dd>
                <dt>Funded value</dt>
                <dd>{formatEur(Number(box.valueUsdCents) / 100)}</dd>
                <dt>Current value</dt>
                <dd>{formatEur(boxValueEur(box, eurPerUsd))}</dd>
                <dt>Duration</dt>
                <dd>{`${Math.round(box.durationSecs / 3600)}h`}</dd>
                <dt>Started</dt>
                <dd>{box.startTs ? formatDate(box.startTs) : "—"}</dd>
                <dt>Top bid</dt>
                <dd>
                  {box.highestBidLamports === "0"
                    ? "—"
                    : solPrice
                      ? `€${((Number(box.highestBidLamports) / 1e9) * solPrice.eur).toFixed(2)}`
                      : formatSol(box.highestBidLamports, 3)}
                  {box.highestBidLamports === "0" ? null : (
                    <span className="dim tiny"> · {formatSol(box.highestBidLamports, 3)}</span>
                  )}
                </dd>
              </dl>
              {box.tokens?.some((token) => token.priceUsd != null) ? (
                <CoinGeckoAttribution phrase="Price data by CoinGecko" />
              ) : null}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Place a bid" subtitle="Escrowed on-chain in a bid PDA" />
            <CardBody>
              {config ? (
                <BidForm box={box} programId={config.programId} onPlaced={() => void load()} />
              ) : (
                <LoadingBlock rows={2} />
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Offers"
              subtitle={`${box.bids.length} active`}
              action={box.bids.length > 0 ? <Badge tone="new">live</Badge> : undefined}
            />
            <CardBody>
              {config ? (
                <BidHistoryList box={box} programId={config.programId} onChanged={() => void load()} />
              ) : (
                <LoadingBlock rows={2} />
              )}
            </CardBody>
            <CardFooter>
              <span className="dim tiny">Owner can accept any bid; bidders can withdraw at any time.</span>
            </CardFooter>
          </Card>
        </div>
      </div>
    </div>
  );
}
