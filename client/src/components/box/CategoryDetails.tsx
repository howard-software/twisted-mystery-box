import { useEffect, useState } from "react";
import { api, type Category, type CategoryToken } from "../../lib/api";
import { formatPercent, formatUsd, initials } from "../../lib/format";
import { Badge } from "../ui/Badge";
import { Skeleton } from "../ui/Spinner";

/**
 * Detail pane for the create modal: what the category is worth and which
 * tradable Solana tokens a box drawn from it can actually contain.
 */
export function CategoryDetails({ category }: { category: Category }) {
  const [state, setState] = useState<{
    total: number;
    tokens: CategoryToken[];
    source: string;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setState(null);
    api
      .categoryTokens(category.id, 10)
      .then((response) => {
        if (cancelled) return;
        setState({
          total: response.total,
          tokens: response.tokens,
          source: response.source,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({
          total: 0,
          tokens: [],
          source: "fallback",
          error: error instanceof Error ? error.message : "could not load tokens",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [category.id]);

  const change = category.marketCapChange24h;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row row--wrap" style={{ gap: 8 }}>
        <Badge tone={change === null || change >= 0 ? "up" : "down"}>
          {formatPercent(change)} 24h
        </Badge>
        {state?.source === "fallback" || category.source === "fallback" ? (
          <Badge tone="warn">offline data</Badge>
        ) : (
          <Badge tone="unsealed" dot>
            live data
          </Badge>
        )}
      </div>

      <dl className="kv">
        <dt>Market cap</dt>
        <dd>{formatUsd(category.marketCap, { compact: true })}</dd>
        <dt>24h volume</dt>
        <dd>{formatUsd(category.volume24h, { compact: true })}</dd>
        <dt>Tradable tokens</dt>
        <dd>{state ? state.total : "…"}</dd>
        <dt>Category id</dt>
        <dd style={{ fontSize: 12 }}>{category.id}</dd>
      </dl>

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
            {state.tokens.map((token) => (
              <div key={token.mint} className="row row--between" style={{ fontSize: 12.5 }}>
                <span className="row" style={{ gap: 8, minWidth: 0 }}>
                  <span className="token-row__avatar" style={{ width: 22, height: 22, fontSize: 9 }}>
                    {token.image ? <img src={token.image} alt="" /> : initials(token.symbol).slice(0, 1)}
                  </span>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {token.symbol}
                  </span>
                  <span className="dim" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {token.name}
                  </span>
                </span>
                <span className="mono dim tiny" style={{ whiteSpace: "nowrap" }}>
                  {token.priceUsd !== null
                    ? `$${token.priceUsd < 0.01 ? token.priceUsd.toFixed(6) : token.priceUsd.toFixed(2)}`
                    : "—"}
                </span>
              </div>
            ))}
            {state.total > state.tokens.length ? (
              <p className="tiny dim">+ {state.total - state.tokens.length} more</p>
            ) : null}
          </div>
        )}
      </div>

      <p className="tiny dim">
        A box rolls 3–4 of these at random with weights summing to 100 %, then swaps your SOL for
        them in the same flow that mints the NFT.
      </p>
    </div>
  );
}
