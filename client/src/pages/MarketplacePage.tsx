import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useBoxes } from "../hooks/useBoxes";
import { useSiwsAuth } from "../hooks/useSiwsAuth";
import { useWallet } from "../hooks/useWallet";
import { useBidNotifications } from "../hooks/useBidNotifications";
import { useAppConfig } from "../lib/appConfig";
import { MysteryBoxCard } from "../components/box/MysteryBoxCard";
import { BoxGridSkeleton, StripItemSkeleton } from "../components/box/BoxCardSkeleton";
import { BidNotificationBanner } from "../components/marketplace/BidNotificationBanner";
import { ChainStatusBar } from "../components/marketplace/ChainStatusBar";
import { Button } from "../components/ui/Button";
import { CoinGeckoAttribution } from "../components/ui/CoinGeckoAttribution";
import { SegmentedIndicator } from "../components/ui/SegmentedIndicator";
import { Icon } from "../components/ui/Icon";
import { SurfpoolDevBar } from "../components/wallet/SurfpoolDevBar";
import { categoryLabel, formatEur, formatSol, initials } from "../lib/format";
import { boxValueEur, boxVestedFraction } from "../lib/boxValue";
import { useEurPerUsd } from "../lib/fx";
import { DitherCaseArt } from "../components/box/DitherCaseArt";
import type { BoxDto } from "../lib/api";

type Filter = "all" | "mine";
type Sort = "newest" | "value" | "unlocked" | "bids";

const SORTS: Record<Sort, string> = {
  newest: "Newest",
  value: "Highest value",
  unlocked: "Most unlocked",
  bids: "Most bids",
};

/** Recent strip: how many of the latest boxes sit next to the three totals. */
const RECENT_COUNT = 4;

export function MarketplacePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { boxes, loading, error, refresh } = useBoxes();
  const { account } = useWallet();
  const { isAuthenticated } = useSiwsAuth();
  const { config } = useAppConfig();
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("newest");
  const eurPerUsd = useEurPerUsd();

  const { notifications, markAllSeen } = useBidNotifications(boxes, account?.address ?? null);

  // The sidebar links to #boxes and #chain, and Overview back to the top; the
  // router does not scroll for us. Keyed on `location.key` so every click
  // counts, including Overview from #boxes and a repeat click on the same link.
  useEffect(() => {
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (!location.hash) {
      window.scrollTo({ top: 0, behavior });
      return;
    }
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior, block: "start" });
  }, [location.key, location.hash]);

  // The boxes section grows once data arrives; re-aim a #boxes jump made while loading.
  useEffect(() => {
    if (!loading && location.hash) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: "start" });
    }
  }, [loading]);

  const visible = useMemo(() => {
    const mine = boxes.filter((box) =>
      filter === "mine" ? (account ? box.owner === account.address : false) : true,
    );
    const score = (box: BoxDto): number => {
      switch (sort) {
        case "value":
          return boxValueEur(box, eurPerUsd);
        case "unlocked":
          return boxVestedFraction(box);
        case "bids":
          return box.bids.length;
        default:
          return box.startTs;
      }
    };
    return [...mine].sort((a, b) => score(b) - score(a));
  }, [boxes, filter, sort, account, eurPerUsd]);

  const stats = useMemo(() => {
    const totalValue = boxes.reduce((sum, box) => sum + boxValueEur(box, eurPerUsd), 0);
    const bidVolume = boxes.reduce((sum, box) => sum + Number(box.highestBidLamports), 0);
    return {
      count: boxes.length,
      totalValue,
      bidVolume,
    };
  }, [boxes, eurPerUsd]);

  const recent = useMemo(
    () => [...boxes].sort((a, b) => b.startTs - a.startTs).slice(0, RECENT_COUNT),
    [boxes],
  );

  return (
    <div className="stack market" style={{ gap: 22 }}>
      <section className="promo-grid" aria-label="Introduction">
        <div className="promo promo--main">
          <div className="promo__copy">
            <span className="eyebrow eyebrow--pill">
              Surfpool <span aria-hidden>/</span> live
            </span>
            <h1>
              Weighted boxes that <em>twist as they unlock</em>
            </h1>
            <p>
              Every box escrows a weighted box of Solana tokens, each on its own seeded schedule.
              Claim what has vested, or bid for the whole thing.
            </p>
            <div className="hero__actions">
              <Button onClick={() => navigate("/create")} icon={<Icon name="plus" size={15} />}>
                Twist a box
              </Button>
              <Button
                variant="secondary"
                onClick={() => void refresh()}
                loading={loading}
                icon={<Icon name="refresh" size={15} />}
              >
                Refresh chain
              </Button>
            </div>
          </div>
          <DitherCaseArt className="promo__art promo__art--main" />
        </div>

        <div className="promo promo--side" id="how">
          <div className="promo__copy">
            <span className="eyebrow eyebrow--pill">
              How a box is built
            </span>
            <ol className="promo__steps">
              <li>Choose a CoinGecko category and a EUR value.</li>
              <li>The backend rolls 3–4 liquid mints and quotes a Jupiter route.</li>
              <li>You sign the setup transactions, then the box NFT is co-signed and minted.</li>
              <li>Every token unlocks on its own seeded curve; harvest whatever has vested.</li>
            </ol>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate({ pathname: "/", hash: "#boxes" })}
              icon={<Icon name="arrowRight" size={14} />}
            >
              Browse boxes
            </Button>
          </div>
        </div>
      </section>

      <section aria-labelledby="activity-title">
        <div className="strip__head">
          <span className="eyebrow" id="activity-title">
            Recent activity
          </span>
          <span className="tiny dim">On-chain, refreshed every 12s</span>
        </div>
        <div className="strip">
          {loading && boxes.length === 0 ? (
            Array.from({ length: 3 + RECENT_COUNT }, (_, index) => <StripItemSkeleton key={index} />)
          ) : (
          <>
          <div className="strip__item">
            <span className="strip__icon" aria-hidden>
              <Icon name="box" size={15} />
            </span>
            <span>
              <span className="strip__value mono">{stats.count}</span>
              <span className="strip__label">boxes minted</span>
            </span>
          </div>
          <div className="strip__item">
            <span className="strip__icon" aria-hidden>
              <Icon name="lock" size={15} />
            </span>
            <span>
              <span className="strip__value mono">{formatEur(stats.totalValue, { compact: true })}</span>
              <span className="strip__label">escrowed value</span>
            </span>
          </div>
          <div className="strip__item">
            <span className="strip__icon" aria-hidden>
              <Icon name="arrowUpRight" size={15} />
            </span>
            <span>
              <span className="strip__value mono">{formatSol(stats.bidVolume, 2)}</span>
              <span className="strip__label">top bids</span>
            </span>
          </div>
          {recent.map((box) => {
            const lead = box.tokens?.[0];
            return (
              <button
                key={box.nftMint}
                type="button"
                className="strip__item strip__item--link"
                onClick={() => navigate(`/box/${box.nftMint}`)}
              >
                <span className="strip__icon strip__icon--token" aria-hidden>
                  {lead?.image ? <img src={lead.image} alt="" /> : initials(lead?.symbol ?? "?")}
                </span>
                <span>
                  <span className="strip__value mono">{formatEur(boxValueEur(box, eurPerUsd))}</span>
                  <span className="strip__label">{box.name ?? categoryLabel(box.categoryId)}</span>
                </span>
              </button>
            );
          })}
          </>
          )}
        </div>
        <CoinGeckoAttribution phrase="Price data by CoinGecko" />
      </section>

      <SurfpoolDevBar onChainChanged={() => void refresh()} />

      <div id="chain">
        <ChainStatusBar />
      </div>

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

      <section id="boxes" aria-labelledby="boxes-title" className="stack" style={{ gap: 16 }}>
        <div className="market__head">
          <div>
            <span className="eyebrow eyebrow--lime">The box market</span>
            <h2 id="boxes-title">Marketplace</h2>
          </div>
          <div className="market__controls">
            <div className="segmented" role="group" aria-label="Filter boxes">
              <SegmentedIndicator />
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
            <label className="select">
              <span className="sr-only">Sort boxes</span>
              <span aria-hidden>Sort:</span>
              <select value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
                {(Object.keys(SORTS) as Sort[]).map((key) => (
                  <option key={key} value={key}>
                    {SORTS[key]}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {error ? <div className="empty">{error}</div> : null}

        {loading && boxes.length === 0 ? (
          <BoxGridSkeleton />
        ) : visible.length === 0 ? (
          <div className="empty">
            {filter === "mine"
              ? "You do not own any boxes yet."
              : "No boxes match this filter yet — twist the first one."}
          </div>
        ) : (
          <div className="grid grid--boxes">
            {visible.map((box) => (
              <MysteryBoxCard key={box.nftMint} box={box} onOpen={(next) => navigate(`/box/${next.nftMint}`)} />
            ))}
          </div>
        )}

        <div className="market__foot tiny dim">
          <span>Box contents are public: every token and its unlock curve is on-chain.</span>
          <span className="mono">
            {visible.length} {visible.length === 1 ? "box" : "boxes"}
          </span>
        </div>
      </section>
    </div>
  );
}
