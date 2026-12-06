import { useEffect, useMemo, useState } from "react";
import type { Address } from "@solana/kit";
import { buildPlaceBidInstruction, findBidPda } from "@shared";
import type { BoxDto } from "../../lib/api";
import { formatSol } from "../../lib/format";
import { useSignAndSendTx } from "../../hooks/useSignAndSendTx";
import { useWallet } from "../../hooks/useWallet";
import { useSiwsAuth } from "../../hooks/useSiwsAuth";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { useToast } from "../../lib/toast";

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
  const { isAuthenticated } = useSiwsAuth();
  const { push } = useToast();
  const { sendInstructions, busy } = useSignAndSendTx();
  const [amount, setAmount] = useState("");
  const [bidState, setBidState] = useState<Address | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  const suggestion = useMemo(() => {
    const floor = Math.max(0.1, Number(box.valueUsdCents) / 100 / 100);
    const top = Number(box.highestBidLamports) / 1e9;
    return (top > 0 ? top * 1.1 : floor).toFixed(3);
  }, [box.valueUsdCents, box.highestBidLamports]);

  const submit = async () => {
    setError(null);
    if (!account) {
      setError("Connect a wallet to bid.");
      return;
    }
    if (!isAuthenticated) {
      setError("Sign in with your wallet first.");
      return;
    }
    const sol = Number(amount);
    if (!Number.isFinite(sol) || sol <= 0) {
      setError("Enter a bid above zero.");
      return;
    }
    if (!bidState) {
      setError("Could not derive the bid account.");
      return;
    }

    try {
      const amountLamports = BigInt(Math.round(sol * 1e9));
      const instruction = buildPlaceBidInstruction({
        programId: programId as Address,
        bidder: account.address as Address,
        boxState: box.boxAddress as Address,
        bidState,
        amountLamports,
      });
      await sendInstructions([instruction]);
      push(`Bid of ${formatSol(amountLamports, 3)} placed`, "success");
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
        hint={`suggested ${suggestion}`}
        prefix="◎"
        suffix="SOL"
        type="number"
        min={0}
        step={0.01}
        value={amount}
        onChange={setAmount}
        placeholder={suggestion}
        error={error}
      />
      <Button onClick={() => void submit()} loading={busy} disabled={!account}>
        {account ? "Place bid" : "Connect wallet to bid"}
      </Button>
      <p className="tiny dim">
        Bids are escrowed on-chain in a per-bidder PDA. Outbid yourself by bidding again — the
        difference is refunded automatically.
      </p>
    </div>
  );
}
