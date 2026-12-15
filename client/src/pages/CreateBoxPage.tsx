import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { CoinGeckoAttribution } from "../components/ui/CoinGeckoAttribution";
import {
  CustomTokenPicker,
  MAX_CUSTOM_TOKENS,
  MIN_CUSTOM_TOKENS,
  type CustomPick,
} from "../components/box/CustomTokenPicker";
import { SiwsAuthGate } from "../components/wallet/SiwsAuthGate";
import { RollStage } from "../components/box/RollStage";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Icon } from "../components/ui/Icon";
import { SegmentedIndicator } from "../components/ui/SegmentedIndicator";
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

type StepState = "waiting" | "active" | "done" | "failed";
interface SignStep {
  label: string;
  state: StepState;
}

/** After the stage closes, each row pops in this much after the one before. */
const ROW_STAGGER_MS = 90;

/** Sign-and-mint progress: one row per wallet signature, ticked off as they land. */
function SignSteps({ steps }: { steps: SignStep[] }) {
  return (
    <ol className="sign-steps" aria-label="Signing progress">
      {steps.map((step, index) => (
        <li key={index} className={`sign-step sign-step--${step.state}`}>
          <span className="sign-step__mark" aria-hidden>
            {step.state === "done" ? (
              <Icon name="check" size={12} strokeWidth={3} />
            ) : step.state === "failed" ? (
              "!"
            ) : (
              index + 1
            )}
          </span>
          <span className="sign-step__label">{step.label}</span>
          <span className="sign-step__state tiny">
            {step.state === "active"
              ? "waiting for signature…"
              : step.state === "done"
                ? "confirmed"
                : step.state === "failed"
                  ? "failed"
                  : ""}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Shown in place of the form once the box NFT is on-chain. */
function MintedPanel({ name, tokens }: { name: string; tokens: string[] }) {
  return (
    <div className="minted" role="status">
      <div className="minted__burst" aria-hidden>
        {Array.from({ length: 12 }, (_, index) => (
          <span key={index} style={{ ["--a" as string]: `${index * 30}deg` }} />
        ))}
        <span className="minted__check">
          <Icon name="check" size={34} strokeWidth={2.6} />
        </span>
      </div>
      <h3>Box minted</h3>
      <p className="muted">
        <strong>{name}</strong> is on-chain with {tokens.join(" · ")} inside. Every token now
        unlocks on its own curve.
      </p>
    </div>
  );
}

/**
 * A rolled token in the list. The hype happens on the RollStage; once it
 * closes, the rows pop in one after another and flash lime as they land.
 */
function RevealedToken({
  index,
  symbol,
  children,
  amount,
}: {
  index: number;
  symbol: string;
  children: ReactNode;
  amount: ReactNode;
}) {
  return (
    <div
      className="token-row token-row--reveal token-row--landed"
      style={{ ["--pop-at" as string]: `${index * ROW_STAGGER_MS}ms` }}
    >
      <span className="token-row__avatar" aria-hidden>
        {symbol.slice(0, 4)}
      </span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="token-row__symbol">{symbol}</div>
        {children}
      </div>
      <div className="token-row__amount">{amount}</div>
    </div>
  );
}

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
  /** Bumped on every successful roll so the reels replay even if the tokens repeat. */
  const [rollCount, setRollCount] = useState(0);
  /** True while the RollStage is showing the freshly rolled tokens. */
  const [staging, setStaging] = useState(false);
  const [steps, setSteps] = useState<SignStep[] | null>(null);
  const [minted, setMinted] = useState<{ nftMint: string; name: string; tokens: string[] } | null>(null);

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
    setSteps(null);
    setMinted(null);
  };

  const openCustom = () => {
    setActive(null);
    setCustomOpen(true);
    setPrepared(null);
    setError(null);
    setSteps(null);
    setMinted(null);
  };

  const closeModal = () => {
    setActive(null);
    setCustomOpen(false);
    setPrepared(null);
    setError(null);
    setSteps(null);
    setMinted(null);
    setStaging(false);
  };

  // When the stage closes, bring the freshly revealed rows into view: they sit
  // below the form, usually past the fold of the modal.
  useEffect(() => {
    if (staging || rollCount === 0) return;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    document.querySelector(".modal .token-list")?.scrollIntoView({ behavior, block: "center" });
  }, [staging, rollCount]);

  // The toast waits for the reveal so it does not spoil the result.
  const finishStage = () => {
    setStaging(false);
    if (prepared && prepared.box.source !== "fallback") {
      push(prepared.box.tokens.map((token) => token.symbol).join(" · "), "success", { title: "Box rolled" });
    }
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
      setSteps(null);
      setRollCount((count) => count + 1);
      if (response.box.source === "fallback") {
        push("Market data is rate limited — this box uses the offline token set", "error");
      }
      // A rolled box gets the stage; a custom box's tokens were picked by hand,
      // so there is nothing to reveal and it confirms straight away.
      if (customOpen) {
        push(response.box.tokens.map((token) => token.symbol).join(" · "), "success", { title: "Route priced" });
      } else {
        setStaging(true);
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
      //     The step list mirrors this loop: one row per wallet signature.
      const total = transactions.setup.length + 1;
      setSteps([
        ...transactions.setup.map((_, index) => ({
          label: `Token setup ${index + 1} of ${transactions.setup.length}`,
          state: "waiting" as StepState,
        })),
        { label: "Mint the box NFT", state: "waiting" as StepState },
      ]);
      const mark = (index: number, state: StepState) =>
        setSteps((current) =>
          current ? current.map((step, at) => (at === index ? { ...step, state } : step)) : current,
        );

      for (const [index, setup] of transactions.setup.entries()) {
        mark(index, "active");
        await preflight(setup, `Setup ${index + 1}/${transactions.setup.length}`);
        setSigningContext(
          `Setup transaction ${index + 1} of ${total} · ${prepared.box.provider} route`,
        );
        await sendWire(setup);
        mark(index, "done");
      }

      // 3 — the box itself: the backend builds and signs `create_box` for the
      //     mint we generated; we add the mint signature, the wallet adds its
      //     own, and it goes out from here.
      mark(total - 1, "active");
      const finalized = await api.finalize({ nftMint: prepared.nftMint }, session.token);
      const wire = await addMintSignature(finalized.transaction, nftMint);
      await preflight(wire, "create_box");
      setSigningContext(`Final step ${total} of ${total} · mint the box`);
      await sendWire(wire);
      mark(total - 1, "done");

      const tokens = prepared.box.tokens.map((token) => token.symbol);
      push(`${boxName.trim()} is on-chain.`, "success", { title: "Box minted" });
      setMinted({ nftMint: prepared.nftMint, name: boxName.trim(), tokens });
    } catch (caught) {
      setSteps((current) =>
        current ? current.map((step) => (step.state === "active" ? { ...step, state: "failed" } : step)) : current,
      );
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
        <div className="stack" style={{ gap: 8 }}>
          {categories.some((category) => category.source === "coingecko") ? (
            <CoinGeckoAttribution phrase="Data provided by CoinGecko" />
          ) : null}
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
        </div>
      )}

      <Modal
        open={Boolean(active) || customOpen}
        onClose={closeModal}
        title={customOpen ? "Custom box" : active?.name ?? "Create box"}
        size="lg"
        footer={
          minted ? (
            <div className="row row--between" style={{ width: "100%", gap: 12 }}>
              <Button variant="secondary" onClick={closeModal} icon={<Icon name="plus" size={15} />}>
                Twist another
              </Button>
              <Button
                size="lg"
                onClick={() => navigate(`/box/${minted.nftMint}`)}
                icon={<Icon name="arrowRight" size={16} />}
              >
                Open your box
              </Button>
            </div>
          ) : prepared ? (
            // Rolled: signing is the next step, so it takes the lime button.
            <div className="row row--between" style={{ width: "100%", gap: 12 }}>
              <Button
                variant="secondary"
                onClick={() => void prepare()}
                disabled={
                  busy || preparing || (!customOpen && (prepared.box.rerollsLeft ?? 0) === 0)
                }
                aria-busy={preparing}
                icon={<Icon name="dice" size={15} className={preparing ? "icon--rolling" : ""} />}
              >
                {customOpen
                  ? preparing
                    ? "Pricing…"
                    : "Re-price route"
                  : preparing
                    ? "Rolling…"
                    : (prepared.box.rerollsLeft ?? 0) > 0
                      ? `Re-roll · ${prepared.box.rerollsLeft} left`
                      : "Box locked"}
              </Button>
              <Button
                size="lg"
                onClick={() => void sign()}
                loading={busy || (preparing && Boolean(steps))}
                disabled={!isAuthenticated || preparing}
                icon={<Icon name="pen" size={16} />}
              >
                Sign &amp; mint
              </Button>
            </div>
          ) : (
            // Nothing rolled yet: the roll is the one thing to do.
            <div className="row row--between" style={{ width: "100%", gap: 12 }}>
              <span className="small dim">
                {customOpen
                  ? "Price the route to see exactly what each token costs."
                  : "Roll to see which tokens land in your box. You can re-roll before signing."}
              </span>
              <Button
                size="lg"
                className="btn--roll"
                onClick={() => void prepare()}
                disabled={busy || preparing}
                aria-busy={preparing}
                icon={
                  <Icon
                    name={customOpen ? "sparkle" : "dice"}
                    size={18}
                    className={preparing ? "icon--rolling" : ""}
                  />
                }
              >
                {customOpen
                  ? preparing
                    ? "Pricing…"
                    : "Price the route"
                  : preparing
                    ? "Rolling…"
                    : "Roll the box"}
              </Button>
            </div>
          )
        }
      >
        {minted ? (
          <MintedPanel name={minted.name} tokens={minted.tokens} />
        ) : active || customOpen ? (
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
                <SegmentedIndicator />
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
                <SegmentedIndicator />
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
                {staging ? (
                  <RollStage key={rollCount} tokens={prepared.box.tokens} onDone={finishStage} />
                ) : null}
                <div className="token-list" hidden={staging}>
                  {staging ? null : prepared.box.tokens.map((token, index) => (
                    <RevealedToken
                      key={`${rollCount}-${token.mint}`}
                      index={index}
                      symbol={token.symbol}
                      amount={formatEur((Number(token.inputLamports) / 1e9) * prepared.box.solPriceEur)}
                    >
                      <div className="token-row__bar">
                        <span style={{ width: `${token.weightBps / 100}%` }} />
                      </div>
                      <div className="row row--between dim tiny" style={{ marginTop: 5 }}>
                        <span>
                          {formatAmount(token.amount, token.decimals, 4)} ·{" "}
                          {(token.weightBps / 100).toFixed(0)}% weight
                        </span>
                        <TokenInfoPopover mint={token.mint} symbol={token.symbol} className="link-button">
                          details
                        </TokenInfoPopover>
                      </div>
                    </RevealedToken>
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

            {steps ? <SignSteps steps={steps} /> : null}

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
