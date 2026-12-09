import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { generateKeyPairSigner, type Address, type KeyPairSigner } from "@solana/kit";
import { rpc } from "../lib/solana";
import { api, ApiError, type BoxStrategy, type BoxPlanResponse, type Category } from "../lib/api";
import { useAppConfig } from "../lib/appConfig";
import { useSiwsAuth } from "../hooks/useSiwsAuth";
import { useSignAndSendTx } from "../hooks/useSignAndSendTx";
import { useToast } from "../lib/toast";
import { CategoryCard } from "../components/box/CategoryCard";
import { CategoryDetails } from "../components/box/CategoryDetails";
import { TokenInfoPopover } from "../components/box/TokenInfoPopover";
import {
  CustomTokenPicker,
  MAX_CUSTOM_TOKENS,
  MIN_CUSTOM_TOKENS,
  type CustomPick,
} from "../components/box/CustomTokenPicker";
import { SiwsAuthGate } from "../components/wallet/SiwsAuthGate";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { LoadingBlock } from "../components/ui/Spinner";
import { SurfpoolDevBar } from "../components/wallet/SurfpoolDevBar";
import { formatAmount, formatEur, formatSol } from "../lib/format";
import { addMintSignature, buildCreateBoxTransactions, preflight } from "../lib/boxBuilder";
import { setSigningContext } from "../lib/signRequests";

const STRATEGIES: Array<{ id: BoxStrategy; label: string; hint: string }> = [
  {
    id: "random",
    label: "Random",
    hint: "Uniform draw from the category. Every weight is visible before you sign.",
  },
  {
    id: "liquidity",
    label: "Liquidity",
    hint: "Weighted by 24h traded volume, weight ∝ √volume, no token above 40% — always swappable.",
  },
  {
    id: "market-cap",
    label: "Market cap",
    hint: "The category's largest tokens, weighted by √market cap with a 40% ceiling per name.",
  },
  {
    id: "sentiment",
    label: "Sentiment",
    hint:
      "CoinGecko community votes: tokens above 50% up are likelier and heavier, 40% ceiling per name. Needs live data.",
  },
];

/** Below this many voted tokens the sentiment roll is not worth offering. */
const MIN_SENTIMENT_TOKENS = 5;

const DURATIONS = [
  { label: "7 days", seconds: 604800 },
  { label: "30 days", seconds: 2592000 },
  { label: "3 months", seconds: 7776000 },
  { label: "6 months", seconds: 15552000 },
];

/**
 * A session the server no longer honours (API restarted with a new per-boot
 * secret, or the JWT expired) turns every authed call into a 401. The raw
 * server text reads like you were never signed in, which is confusing; say what
 * actually happened and what fixes it.
 */
function describeFailure(caught: unknown, fallback: string): string {
  if (caught instanceof ApiError && caught.status === 401) {
    return "Your session expired — sign in below, then try again.";
  }
  return caught instanceof Error ? caught.message : fallback;
}

export function CreateBoxPage() {
  const navigate = useNavigate();
  const { config, error: configError } = useAppConfig();
  const { isAuthenticated, session } = useSiwsAuth();
  const { sendWire, account, busy } = useSignAndSendTx();
  const { push } = useToast();

  const [categories, setCategories] = useState<Category[]>([]);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [active, setActive] = useState<Category | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [selections, setSelections] = useState<CustomPick[]>([]);
  const [eurAmount, setEurAmount] = useState("5");
  const [boxName, setBoxName] = useState("");
  const [duration, setDuration] = useState(DURATIONS[0]!.seconds);
  const [prepared, setPrepared] = useState<BoxPlanResponse | null>(null);
  const [strategy, setStrategy] = useState<BoxStrategy>("random");
  /**
   * How many tokens in the open category have a CoinGecko community vote. The
   * sentiment roll needs at least five to be worth offering, so the option is
   * hidden below that — `null` means "not known yet".
   */
  const [sentimentVotes, setSentimentVotes] = useState<number | null>(null);
  const mintRef = useRef<KeyPairSigner | null>(null);
  const [solPrice, setSolPrice] = useState<{ eur: number; usd: number } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .categories()
      .then((response) => {
        if (!cancelled) setCategories(response.categories);
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setCategoriesError(caught instanceof Error ? caught.message : "categories unavailable");
        }
      });
    api
      .solPrice()
      .then((price) => {
        if (!cancelled) setSolPrice(price);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Count the category's voted tokens whenever a category is opened. The server
  // looks up votes for the head of the list (SENTIMENT_MAX_COINS), which is what
  // the roll itself uses, so this is the same pool the strategy would draw from.
  useEffect(() => {
    if (!active || customOpen) {
      setSentimentVotes(null);
      return;
    }
    let cancelled = false;
    setSentimentVotes(null);
    api
      .categoryTokens(active.id, 200)
      .then((response) => {
        if (cancelled) return;
        setSentimentVotes(response.tokens.filter((token) => token.sentimentUp !== null).length);
      })
      .catch(() => {
        if (!cancelled) setSentimentVotes(0);
      });
    return () => {
      cancelled = true;
    };
  }, [active?.id, customOpen]);

  const sentimentAvailable = (sentimentVotes ?? 0) >= MIN_SENTIMENT_TOKENS;
  const strategies = useMemo(
    () => STRATEGIES.filter((option) => option.id !== "sentiment" || sentimentAvailable),
    [sentimentAvailable],
  );

  // The choice disappears with the category; fall back rather than send a
  // strategy the modal is not offering.
  useEffect(() => {
    if (strategy === "sentiment" && !sentimentAvailable) setStrategy("random");
  }, [strategy, sentimentAvailable]);

  // Order by 24h market-cap change: the best-performing category first.
  const ordered = useMemo(
    () =>
      [...categories].sort((a, b) => {
        const left = a.marketCapChange24h ?? Number.NEGATIVE_INFINITY;
        const right = b.marketCapChange24h ?? Number.NEGATIVE_INFINITY;
        return right - left;
      }),
    [categories],
  );

  const customTotal = useMemo(
    () => selections.reduce((sum, entry) => sum + (Number(entry.eur) || 0), 0),
    [selections],
  );
  // A custom box has no value field: its value is the sum of the token amounts.
  const eur = customOpen ? customTotal : Number(eurAmount);
  const estimatedSol = useMemo(() => {
    if (!solPrice || !Number.isFinite(eur) || eur <= 0) return null;
    return eur / solPrice.eur;
  }, [eur, solPrice]);

  const openCategory = (category: Category) => {
    setActive(category);
    setCustomOpen(false);
    setPrepared(null);
    setError(null);
  };

  const openCustom = () => {
    setActive(null);
    setCustomOpen(true);
    setPrepared(null);
    setError(null);
  };

  const closeModal = () => {
    setActive(null);
    setCustomOpen(false);
    setPrepared(null);
    setError(null);
  };

  const prepare = async () => {
    if (!active && !customOpen) return;
    setError(null);
    if (boxName.trim().length === 0) {
      setError("Give the box a name first.");
      return;
    }
    if (customOpen) {
      if (selections.length < MIN_CUSTOM_TOKENS || selections.length > MAX_CUSTOM_TOKENS) {
        setError(`A custom box holds ${MIN_CUSTOM_TOKENS}–${MAX_CUSTOM_TOKENS} tokens.`);
        return;
      }
      if (selections.some((entry) => !Number.isFinite(Number(entry.eur)) || Number(entry.eur) <= 0)) {
        setError("Give every token a euro amount above zero.");
        return;
      }
    } else if (!Number.isFinite(eur) || eur <= 0) {
      setError("Enter a EUR amount above zero.");
      return;
    }
    if (!session) {
      setError("Sign in first.");
      return;
    }
    setPreparing(true);
    try {
      // The mint is ours: we sign it when the message is assembled here.
      const nftMint = await generateKeyPairSigner();
      mintRef.current = nftMint;
      const response = await api.plan(
        {
          name: boxName.trim(),
          categoryId: customOpen ? "custom" : (active as Category).id,
          eurAmount: eur,
          durationSecs: duration,
          nftMint: nftMint.address,
          strategy: customOpen ? undefined : strategy,
          tokens: customOpen
            ? selections.map((entry) => ({ mint: entry.mint, eur: Number(entry.eur) }))
            : undefined,
        },
        session.token,
      );
      setPrepared(response);
      if (response.box.source === "fallback") {
        push("Market data is rate limited — this box uses the offline token set", "error");
      } else {
        push(
          `${customOpen ? "Route priced" : "Box rolled"}: ${response.box.tokens
            .map((token) => token.symbol)
            .join(" · ")}`,
          "success",
        );
      }
    } catch (caught) {
      setError(describeFailure(caught, "could not prepare the box"));
    } finally {
      setPreparing(false);
    }
  };

  const sign = async () => {
    // Never fail silently: each precondition says what is missing.
    if (!account) {
      setError("Connect a wallet first.");
      return;
    }
    if (!session) {
      setError("Sign in first — the button above the box does that.");
      return;
    }
    if (!config) {
      setError("The app config has not loaded yet — retry in a second.");
      return;
    }
    if (!active && !customOpen) {
      setError("Pick a category or build a custom box first.");
      return;
    }
    if (!prepared) {
      setError("Roll a box first.");
      return;
    }
    if (boxName.trim().length === 0) {
      setError("Give the box a name first.");
      return;
    }
    const nftMint = mintRef.current;
    if (!nftMint) {
      setError("Roll a box first.");
      return;
    }
    setError(null);
    setPreparing(true);
    try {
      // Fees and rent come out of the wallet that signs, and a fresh local
      // wallet starts empty — say so instead of letting the wallet throw.
      const { value: balanceLamports } = await rpc.getBalance(account.address as Address).send();
      if (balanceLamports < 50_000_000n) {
        throw new Error(
          `This wallet holds ${(Number(balanceLamports) / 1e9).toFixed(3)} SOL. ` +
            "Airdrop 10 SOL from the surfpool bar above — the setup transactions pay rent and fees.",
        );
      }

      // 1 — assemble the whole sequence here in the browser.
      const transactions = await buildCreateBoxTransactions({
        plan: prepared,
        wallet: account.address as Address,
        programId: config.programId as Address,
        nftMint,
        categoryId: customOpen ? "custom" : (active as Category).id,
        durationSecs: duration,
        backendAuthority: config.backendAuthority as Address,
      });

      // 2 — wallet signs and sends every token setup transaction. Each one is
      //     simulated first so a failure names the instruction and its logs.
      const total = transactions.setup.length + 1;
      for (const [index, setup] of transactions.setup.entries()) {
        await preflight(setup, `Setup ${index + 1}/${transactions.setup.length}`);
        setSigningContext(
          `Setup transaction ${index + 1} of ${total} · ${prepared.box.provider} route`,
        );
        await sendWire(setup);
      }

      // 3 — the box itself: the backend builds and signs `create_box` for the
      //     mint we generated; we add the mint signature, the wallet adds its
      //     own, and it goes out from here.
      const finalized = await api.finalize({ nftMint: prepared.nftMint }, session.token);
      const wire = await addMintSignature(finalized.transaction, nftMint);
      await preflight(wire, "create_box");
      setSigningContext(`Final step ${total} of ${total} · mint the box`);
      await sendWire(wire);

      push("Box minted — off to the marketplace", "success");
      navigate(`/box/${prepared.nftMint}`);
    } catch (caught) {
      setError(describeFailure(caught, "transaction failed"));
    } finally {
      setSigningContext(null);
      setPreparing(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 26 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">
            Twist a <em>mystery box</em>
          </h1>
          <p className="page-sub">
            Pick a CoinGecko category to see what it holds, or build your own box from the token
            list. Either way the backend swaps your SOL for 3–4 liquid SPL tokens and mints the NFT.
          </p>
        </div>
        <SurfpoolDevBar />
      </div>

      {configError ? <div className="empty">Cannot reach the API: {configError}</div> : null}

      <button type="button" className="custom-card" onClick={openCustom}>
        <span className="custom-card__mark" aria-hidden>
          ✶
        </span>
        <span className="stack" style={{ gap: 2, minWidth: 0 }}>
          <span className="custom-card__title">Build a custom box</span>
          <span className="tiny dim">
            Pick any {MIN_CUSTOM_TOKENS}–{MAX_CUSTOM_TOKENS} tokens from the CoinGecko-backed list,
            set how many euro go behind each, keep the same vesting and mint options.
          </span>
        </span>
        <span className="custom-card__cta">Start →</span>
      </button>

      {categories.length === 0 && !categoriesError ? (
        <LoadingBlock rows={3} label="Loading categories" />
      ) : categoriesError ? (
        <div className="empty">{categoriesError}</div>
      ) : (
        <div className="category-list">
          {ordered.map((category) => (
            <CategoryCard
              key={category.id}
              category={category}
              selected={active?.id === category.id}
              onSelect={openCategory}
            />
          ))}
        </div>
      )}

      <Modal
        open={Boolean(active) || customOpen}
        onClose={closeModal}
        title={customOpen ? "Custom box" : active?.name ?? "Create box"}
        size="lg"
        footer={
          <div className="row row--between" style={{ width: "100%", gap: 12 }}>
            <Button
              variant="secondary"
              onClick={() => void prepare()}
              loading={preparing}
              disabled={
                busy ||
                (customOpen ? false : prepared ? (prepared.box.rerollsLeft ?? 0) === 0 : false)
              }
            >
              {customOpen
                ? prepared
                  ? "Re-price route"
                  : "Price the route"
                : prepared
                  ? (prepared.box.rerollsLeft ?? 0) > 0
                    ? `Re-roll (${prepared.box.rerollsLeft} left)`
                    : "Box locked"
                  : "Roll the box"}
            </Button>
            <Button
              onClick={() => void sign()}
              loading={busy || preparing}
              disabled={!isAuthenticated}
            >
              Sign & mint
            </Button>
          </div>
        }
      >
        {active || customOpen ? (
          <div className="stack" style={{ gap: 20 }}>
            {customOpen ? (
              <CustomTokenPicker
                selections={selections}
                onChange={(next) => {
                  setSelections(next);
                  setPrepared(null);
                }}
                maxEur={config?.limits.maxEur ?? 100}
              />
            ) : (
              <CategoryDetails category={active as Category} />
            )}

            <div className="divider" />

            <Input
              label="Box name"
              hint={`the title on the marketplace · ${boxName.trim().length}/48`}
              placeholder="e.g. Rate-cut rocket"
              value={boxName}
              onChange={(value) => {
                setBoxName(value.slice(0, 48));
                setPrepared(null);
              }}
            />

            {customOpen ? (
              <div className="field">
                <span className="field__label">
                  <span>Value</span>
                  <span className="field__hint">
                    {solPrice ? `1 SOL = €${solPrice.eur.toFixed(2)}` : "sum of the token amounts"}
                  </span>
                </span>
                <div className="custom-total">
                  <span className="mono">{formatEur(customTotal)}</span>
                  <span className="tiny dim">
                    {selections.length} token{selections.length === 1 ? "" : "s"} ·{" "}
                    {estimatedSol !== null ? formatSol(BigInt(Math.round(estimatedSol * 1e9))) : "—"}
                  </span>
                </div>
              </div>
            ) : (
              <Input
                label="Value"
                hint={solPrice ? `1 SOL = €${solPrice.eur.toFixed(2)}` : undefined}
                prefix="€"
                type="number"
                min={1}
                max={config?.limits.maxEur ?? 100}
                value={eurAmount}
                onChange={(value) => {
                  setEurAmount(value);
                  setPrepared(null);
                }}
              />
            )}

            <div className="field">
              <span className="field__label">
                <span>Vesting window</span>
                <span className="field__hint">twisted unlock, different for every token</span>
              </span>
              <div className="segmented" role="group" aria-label="Vesting duration">
                {DURATIONS.map((option) => (
                  <button
                    key={option.seconds}
                    type="button"
                    aria-pressed={duration === option.seconds}
                    onClick={() => {
                      setDuration(option.seconds);
                      setPrepared(null);
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            {customOpen ? null : (
            <div className="field">
              <span className="field__label">
                <span>Selection</span>
                <span className="field__hint">how the tokens are picked</span>
              </span>
              <div className="segmented" role="group" aria-label="Box selection">
                {strategies.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    title={option.hint}
                    aria-pressed={strategy === option.id}
                    onClick={() => {
                      setStrategy(option.id);
                      setPrepared(null);
                      setError(null);
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="tiny dim" style={{ marginTop: 8 }}>
                {strategies.find((option) => option.id === strategy)?.hint}
              </p>
            </div>
            )}

            <dl className="kv">
              <dt>Estimated spend</dt>
              <dd>{estimatedSol !== null ? formatSol(BigInt(Math.round(estimatedSol * 1e9))) : "—"}</dd>
              <dt>{customOpen ? "Tokens" : "Rolled tokens"}</dt>
              <dd>{prepared ? prepared.box.tokens.length : "3–4"}</dd>
              <dt>Swap route</dt>
              <dd>{prepared ? prepared.provider : config?.swapProvider ?? "auto"}</dd>
            </dl>

            {prepared ? (
              <div className="stack" style={{ gap: 10 }}>
                <div className="row row--between">
                  <span className="stat__label">inside this box</span>
                  <Badge tone={prepared.box.source === "fallback" ? "warn" : "new"}>
                    {formatEur(Number(prepared.box.valueUsdCents) / 100)}
                  </Badge>
                </div>
                <div className="token-list">
                  {prepared.box.tokens.map((token) => (
                    <div className="token-row token-row--clickable" key={token.mint}>
                      <TokenInfoPopover
                        mint={token.mint}
                        symbol={token.symbol}
                        className="token-row__trigger"
                      >
                        <span className="token-row__avatar" aria-hidden>
                          {token.symbol.slice(0, 4)}
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <div className="token-row__symbol">{token.symbol}</div>
                          <div className="token-row__bar">
                            <span style={{ width: `${token.weightBps / 100}%` }} />
                          </div>
                          <div className="dim tiny" style={{ marginTop: 5 }}>
                            {formatAmount(token.amount, token.decimals, 4)} ·{" "}
                            {(token.weightBps / 100).toFixed(0)}% weight
                          </div>
                        </div>
                      </TokenInfoPopover>
                      <div className="token-row__amount">
                        {formatEur(
                          (Number(token.inputLamports) / 1e9) * prepared.box.solPriceEur,
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {prepared && !customOpen && (prepared.box.rerollsLeft ?? 0) === 0 ? (
              <p className="tiny dim">
                Boxes are cached for five minutes so the roll cannot be farmed — change the
                amount or wait for the window to reopen.
              </p>
            ) : null}

            {error ? (
              <p className="small" style={{ color: "var(--red)" }}>
                {error}
              </p>
            ) : null}

            {!isAuthenticated ? (
              <SiwsAuthGate
                title="Sign in to mint"
                description="The backend co-signs every create_box transaction, so it needs to know who you are."
              />
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
