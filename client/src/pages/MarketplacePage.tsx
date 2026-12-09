import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useBoxes } from "../hooks/useBoxes";
import { useSiwsAuth } from "../hooks/useSiwsAuth";
import { useWallet } from "../hooks/useWallet";
import { useBidNotifications } from "../hooks/useBidNotifications";
import { useAppConfig } from "../lib/appConfig";
import { MysteryBoxCard } from "../components/box/MysteryBoxCard";
import { BidNotificationBanner } from "../components/marketplace/BidNotificationBanner";
import { ChainStatusBar } from "../components/marketplace/ChainStatusBar";
import { Button } from "../components/ui/Button";
import { LoadingBlock } from "../components/ui/Spinner";
import { SurfpoolDevBar } from "../components/wallet/SurfpoolDevBar";
import { formatEur, formatSol } from "../lib/format";
import { boxValueEur } from "../lib/boxValue";
import { useEurPerUsd } from "../lib/fx";

type Filter = "all" | "mine";

export function MarketplacePage() {
  const navigate = useNavigate();
  const { boxes, loading, error, refresh } = useBoxes();
  const { account } = useWallet();
  const { isAuthenticated } = useSiwsAuth();
  const { config } = useAppConfig();
  const [filter, setFilter] = useState<Filter>("all");
  const eurPerUsd = useEurPerUsd();

  const { notifications, markAllSeen } = useBidNotifications(boxes, account?.address ?? null);

  const filtered = useMemo(() => {
    return boxes.filter((box) => {
      if (filter === "mine") return account ? box.owner === account.address : false;
      return true;
    });
  }, [boxes, filter, account]);

  const stats = useMemo(() => {
    const totalValue = boxes.reduce((sum, box) => sum + boxValueEur(box, eurPerUsd), 0);
    const bidVolume = boxes.reduce((sum, box) => sum + Number(box.highestBidLamports), 0);
    return {
      count: boxes.length,
      totalValue,
      bidVolume,
    };
  }, [boxes, eurPerUsd]);

  return (
    <div className="stack" style={{ gap: 26 }}>
      <section className="hero">
        <div>
          <h1>
            Weighted boxes that <em>twist as they unlock</em>
          </h1>
          <p>
            Every box escrows a weighted box of Solana tokens, each on its own seeded schedule.
            Claim what has vested, or bid for the whole thing.
          </p>
          <div className="hero__actions">
            <Button size="lg" onClick={() => navigate("/create")}>
              Twist a box
            </Button>
            <Button size="lg" variant="secondary" onClick={() => void refresh()} loading={loading}>
              Refresh chain
            </Button>
          </div>
          <div className="hero__stats">
            <div className="stat">
              <div className="stat__value">{stats.count}</div>
              <div className="stat__label">boxes minted</div>
            </div>
            <div className="stat">
              <div className="stat__value">{formatEur(stats.totalValue, { compact: true })}</div>
              <div className="stat__label">escrowed value</div>
            </div>
            <div className="stat">
              <div className="stat__value">{formatSol(stats.bidVolume, 2)}</div>
              <div className="stat__label">top bids</div>
            </div>
          </div>
        </div>
        <div className="stack" style={{ gap: 14 }}>
          <SurfpoolDevBar onChainChanged={() => void refresh()} />
          <div className="card">
            <div className="card__body stack" style={{ gap: 10 }}>
              <div className="stat__label">how a box is built</div>
              <ol className="small muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
                <li>Choose a CoinGecko category and a EUR value.</li>
                <li>The backend rolls 3–4 liquid mints and quotes a Jupiter route.</li>
                <li>You sign the setup transactions, then the box NFT is co-signed and minted.</li>
                <li>Every token unlocks on its own seeded curve; harvest whatever has vested.</li>
              </ol>
            </div>
          </div>
        </div>
      </section>

      <ChainStatusBar />

      {isAuthenticated && notifications.length > 0 ? (
        <BidNotificationBanner
          notifications={notifications}
          programId={config?.programId ?? ""}
          onDismiss={markAllSeen}
          onAccept={() => {
            markAllSeen();
            void refresh();
          }}
        />
      ) : null}

      <div className="section-title">
        <h2>Marketplace</h2>
        <div className="segmented" role="group" aria-label="Filter boxes">
          {(
            [
              ["all", "All"],
              ["mine", "My boxes"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error ? <div className="empty">{error}</div> : null}

      {loading && boxes.length === 0 ? (
        <LoadingBlock rows={4} label="Loading boxes" />
      ) : filtered.length === 0 ? (
        <div className="empty">
          {filter === "mine"
            ? "You do not own any boxes yet."
            : "No boxes match this filter yet — twist the first one."}
        </div>
      ) : (
        <div className="grid grid--boxes">
          {filtered.map((box) => (
            <MysteryBoxCard key={box.nftMint} box={box} onOpen={(next) => navigate(`/box/${next.nftMint}`)} />
          ))}
        </div>
      )}
    </div>
  );
}
