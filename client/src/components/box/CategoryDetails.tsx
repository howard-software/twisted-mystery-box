import { useEffect, useState } from "react";
import { api, type Category, type CategoryToken } from "../../lib/api";
import { formatEurFromUsd, formatPercent, initials } from "../../lib/format";
import { useEurPerUsd } from "../../lib/fx";
import { Badge } from "../ui/Badge";
import { CoinGeckoAttribution } from "../ui/CoinGeckoAttribution";
import { Skeleton } from "../ui/Spinner";
import { SentimentBar } from "./SentimentBar";
import { TokenInfoPopover } from "./TokenInfoPopover";

/**
 * Detail pane for the create modal: what the category is worth and which
 * tradable Solana tokens a box drawn from it can actually contain.
 */
const INITIAL_TOKENS = 10;
const ALL_TOKENS = 200;

export function CategoryDetails({ category }: { category: Category }) {
  const eurPerUsd = useEurPerUsd();
  const [state, setState] = useState<{
    total: number;
    tokens: CategoryToken[];
    source: string;
    error: string | null;
    /** true once the whole category has been fetched, so re-expanding is free. */
    fullLoaded: boolean;
  } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState(null);
    setExpanded(false);
    api
      .categoryTokens(category.id, INITIAL_TOKENS)
      .then((response) => {
        if (cancelled) return;
        setState({
          total: response.total,
          tokens: response.tokens,
          source: response.source,
          error: null,
          fullLoaded: response.tokens.length >= response.total,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({
          total: 0,
          tokens: [],
          source: "fallback",
          error: error instanceof Error ? error.message : "could not load tokens",
          fullLoaded: false,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [category.id]);

  const change = category.marketCapChange24h;

  const showAll = async () => {
    if (!state) return;
    if (state.fullLoaded) {
      setExpanded(true);
      return;
    }
    setLoadingAll(true);
    try {
      const response = await api.categoryTokens(category.id, ALL_TOKENS);
      setState((previous) =>
        previous
          ? {
              ...previous,
              tokens: response.tokens,
              total: Math.max(response.total, response.tokens.length),
              source: response.source,
              fullLoaded: true,
              error: null,
            }
          : previous,
      );
      setExpanded(true);
    } catch (error) {
      setState((previous) =>
        previous
          ? {
              ...previous,
              error: error instanceof Error ? error.message : "could not load the full list",
            }
          : previous,
      );
    } finally {
      setLoadingAll(false);
    }
  };

  const visibleTokens = state
    ? expanded
      ? state.tokens
      : state.tokens.slice(0, INITIAL_TOKENS)
    : [];
  const hiddenCount = state ? Math.max(0, state.total - visibleTokens.length) : 0;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row row--wrap" style={{ gap: 8 }}>
        <Badge tone={change === null || change >= 0 ? "up" : "down"}>
          {formatPercent(change)} 24h
        </Badge>
        {state?.source === "fallback" || category.source === "fallback" ? (
          <Badge tone="warn">offline data</Badge>
        ) : (
          <Badge tone="unsealed">
            live data
          </Badge>
        )}
      </div>

      <dl className="kv">
        <dt>Market cap</dt>
        <dd>{formatEurFromUsd(category.marketCap, eurPerUsd, { compact: true })}</dd>
        <dt>24h volume</dt>
        <dd>{formatEurFromUsd(category.volume24h, eurPerUsd, { compact: true })}</dd>
        <dt>Tradable tokens</dt>
        <dd>{state ? state.total : "…"}</dd>
        <dt>Category id</dt>
        <dd style={{ fontSize: 12 }}>{category.id}</dd>
      </dl>

      {category.source === "coingecko" && state?.source === "coingecko" ? (
        <CoinGeckoAttribution phrase="Data provided by CoinGecko" />
      ) : null}

      <div>
        <div className="stat__label" style={{ marginBottom: 8 }}>
          possible contents
        </div>
        {!state ? (
          <div className="stack" style={{ gap: 8 }}>
            <Skeleton height={34} />
            <Skeleton height={34} />
          </div>
        ) : state.tokens.length === 0 ? (
          <p className="small dim">{state.error ?? "No tradable Solana tokens in this category."}</p>
        ) : (
          <div className="stack" style={{ gap: 6 }}>
            {visibleTokens.map((token) => (
              <div key={token.mint} className="cat-token-row">
                <TokenInfoPopover mint={token.mint} symbol={token.symbol} className="cat-token">
                  <span className="row" style={{ gap: 8, minWidth: 0 }}>
                    <span className="token-row__avatar" style={{ width: 22, height: 22, fontSize: 9 }}>
                      {token.image ? <img src={token.image} alt="" /> : initials(token.symbol).slice(0, 1)}
                    </span>
                    <span
                      className="token-info__symbol"
                      style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                    >
                      {token.symbol}
                    </span>
                    <span className="dim" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {token.name}
                    </span>
                  </span>
                </TokenInfoPopover>
                <SentimentBar up={token.sentimentUp} symbol={token.symbol} />
                <span className="mono dim tiny cat-token-row__price">
                  {token.priceUsd !== null
                    ? formatEurFromUsd(token.priceUsd, eurPerUsd)
                    : "—"}
                </span>
              </div>
            ))}
            {hiddenCount > 0 ? (
              <button
                type="button"
                className="link-button tiny"
                onClick={() => void showAll()}
                disabled={loadingAll}
              >
                {loadingAll ? "loading the full list…" : `+ ${hiddenCount} more — show all`}
              </button>
            ) : null}
            {expanded && state.tokens.length > INITIAL_TOKENS ? (
              <button
                type="button"
                className="link-button tiny"
                onClick={() => setExpanded(false)}
              >
                show fewer
              </button>
            ) : null}
          </div>
        )}
      </div>

      <p className="tiny dim">
        A box rolls 3–4 of these with weights summing to 100 %, then swaps your SOL for them in the
        same flow that mints the NFT. Bars are the CoinGecko community vote — the share of voters
        expecting the price to go up, against a 50 % midpoint. Click a token for its details in euro.
      </p>
    </div>
  );
}
