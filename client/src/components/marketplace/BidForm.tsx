import { useEffect, useMemo, useState } from "react";
import type { Address } from "@solana/kit";
import { buildPlaceBidInstruction, findBidPda } from "@shared";
import { type BoxDto } from "../../lib/api";
import { useSolPrice } from "../../hooks/useSolPrice";
import { formatSol } from "../../lib/format";
import { useSignAndSendTx } from "../../hooks/useSignAndSendTx";
import { useWallet } from "../../hooks/useWallet";
import { useSiwsAuth } from "../../hooks/useSiwsAuth";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { useToast } from "../../lib/toast";

/** Every bid is escrowed in lamports, so the euro amount needs a SOL price. */
export function BidForm({
  box,
  programId,
  onPlaced,
}: {
  box: BoxDto;
  programId: string;
  onPlaced?: () => void;
}) {
  const { account } = useWallet();
  const { isAuthenticated, signIn, status } = useSiwsAuth();
  const { push } = useToast();
  const { sendInstructions, busy } = useSignAndSendTx();
  const [amount, setAmount] = useState("");
  const [bidState, setBidState] = useState<Address | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { price: solPrice, error: priceError } = useSolPrice();

  const isOwner = account?.address === box.owner;

  useEffect(() => {
    let cancelled = false;
    if (!account) {
      setBidState(null);
      return;
    }
    void findBidPda(programId as Address, box.nftMint as Address, account.address as Address).then(
      ([pda]) => {
        if (!cancelled) setBidState(pda);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [account, programId, box.nftMint]);

  // Suggested bid stays on-chain-logic (SOL), then gets shown in euro.
  const suggestionEur = useMemo(() => {
    if (!solPrice) return null;
    const floorSol = Math.max(0.1, Number(box.valueUsdCents) / 100 / 100);
    const topSol = Number(box.highestBidLamports) / 1e9;
    return (topSol > 0 ? topSol * 1.1 : floorSol) * solPrice.eur;
  }, [box.valueUsdCents, box.highestBidLamports, solPrice]);

  const eur = Number(amount);
  const solValue = solPrice && Number.isFinite(eur) && eur > 0 ? eur / solPrice.eur : null;

  const submit = async () => {
    setError(null);
    if (!account) {
      setError("Connect a wallet to bid.");
      return;
    }
    // Bidding is a wallet-signed transaction; the session in front of it is
    // only a one-time SIWS proof. Ask for it here instead of dead-ending.
    if (!isAuthenticated) {
      try {
        await signIn();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "sign-in failed");
        return;
      }
    }
    if (!solPrice) {
      setError("SOL price unavailable — reload and try again.");
      return;
    }
    if (!Number.isFinite(eur) || eur <= 0) {
      setError("Enter a bid above zero.");
      return;
    }
    if (!bidState) {
      setError("Could not derive the bid account.");
      return;
    }

    const amountLamports = BigInt(Math.round((eur / solPrice.eur) * 1e9));
    if (amountLamports < 1_000_000n) {
      setError(`That is ${formatSol(amountLamports, 4)} — bids must be at least 0.001 SOL.`);
      return;
    }

    try {
      const instruction = buildPlaceBidInstruction({
        programId: programId as Address,
        bidder: account.address as Address,
        boxState: box.boxAddress as Address,
        bidState,
        amountLamports,
      });
      await sendInstructions([instruction]);
      push(`Bid of €${eur.toFixed(2)} (${formatSol(amountLamports, 3)}) placed`, "success");
      setAmount("");
      onPlaced?.();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "bid failed";
      setError(message);
      push(message, "error");
    }
  };

  if (isOwner) {
    return (
      <p className="small dim">
        You own this box — bids land here and you can accept them from the bid list.
      </p>
    );
  }

  return (
    <div className="stack" style={{ gap: 12 }}>
      <Input
        label="Your bid"
        hint={
          suggestionEur != null
            ? `suggested €${suggestionEur.toFixed(2)}`
            : (priceError ?? "suggested —")
        }
        prefix="€"
        suffix="EUR"
        type="number"
        min={0}
        step={0.01}
        value={amount}
        onChange={setAmount}
        placeholder={suggestionEur != null ? suggestionEur.toFixed(2) : "0.00"}
        error={error}
      />

      <div className="row row--between" style={{ marginTop: -4 }}>
        <span className="tiny dim">
          {solPrice ? `1 SOL = €${solPrice.eur.toFixed(2)}` : "fetching SOL price…"}
        </span>
        <span className="mono small">{solValue != null ? `≈ ${solValue.toFixed(4)} SOL` : "≈ — SOL"}</span>
      </div>

      <Button
        onClick={() => void submit()}
        loading={busy || status === "signing" || status === "verifying"}
        disabled={!account || !solPrice}
      >
        {account
          ? isAuthenticated
            ? "Place bid"
            : "Sign in & place bid"
          : "Connect wallet to bid"}
      </Button>
      <p className="tiny dim">
        {isAuthenticated
          ? "You type euro, the wallet escrows the SOL equivalent in a per-bidder PDA. Outbid yourself by bidding again — the difference is refunded automatically."
          : "First bid needs a one-time sign-in signature. It proves you own the wallet, sends no transaction and costs nothing."}
      </p>
    </div>
  );
}
