import type { Address } from "@solana/kit";
import type { BoxDto } from "../../lib/api";
import { acceptBid, cancelBid } from "../../lib/bids";
import { formatSol, shortenAddress } from "../../lib/format";
import { useSolPrice } from "../../hooks/useSolPrice";
import { useSignAndSendTx } from "../../hooks/useSignAndSendTx";
import { useWallet } from "../../hooks/useWallet";
import { useToast } from "../../lib/toast";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";

/** Active offers with owner-only Accept and bidder-only Cancel actions. */
export function BidHistoryList({
  box,
  programId,
  onChanged,
}: {
  box: BoxDto;
  programId: string;
  onChanged?: () => void;
}) {
  const { account } = useWallet();
  const { sendInstructions, busy } = useSignAndSendTx();
  const { push } = useToast();
  const { price: solPrice } = useSolPrice();

  const accept = async (bidAddress: string, bidder: string) => {
    if (!account) return;
    const bid = box.bids.find((candidate) => candidate.address === bidAddress);
    if (!bid) return;
    try {
      await acceptBid({
        programId,
        box,
        bid,
        seller: account.address,
        sendInstructions,
      });
      push("Bid accepted — the box and its vault moved to the buyer", "success");
      onChanged?.();
    } catch (error) {
      push(error instanceof Error ? error.message : "accept failed", "error");
    }
  };

  const cancel = async (bidAddress: string) => {
    if (!account) return;
    const bid = box.bids.find((candidate) => candidate.address === bidAddress);
    if (!bid) return;
    try {
      await cancelBid({ programId, box, bid, bidder: account.address, sendInstructions });
      push("Bid cancelled, escrow refunded", "success");
      onChanged?.();
    } catch (error) {
      push(error instanceof Error ? error.message : "cancel failed", "error");
    }
  };

  if (box.bids.length === 0) {
    return <div className="empty">No offers yet. Be the first to bid.</div>;
  }

  const isOwner = account?.address === box.owner;

  return (
    <div className="stack" style={{ gap: 8 }}>
      {box.bids.map((bid, index) => {
        const mine = account?.address === bid.bidder;
        return (
          <div className={`bid-row${mine ? " bid-row--mine" : ""}`} key={bid.address}>
            <div>
              <div className="row" style={{ gap: 8 }}>
                <span className="mono">
                  {solPrice
                    ? `€${((Number(bid.amountLamports) / 1e9) * solPrice.eur).toFixed(2)}`
                    : formatSol(bid.amountLamports, 3)}
                </span>
                {index === 0 ? <Badge tone="new">top</Badge> : null}
                {mine ? <Badge>you</Badge> : null}
              </div>
              <div className="dim tiny">
                {shortenAddress(bid.bidder, 5)} · slot {bid.createdSlot} ·{" "}
                {formatSol(bid.amountLamports, 3)}
              </div>
            </div>

            {isOwner ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void accept(bid.address, bid.bidder)}
                disabled={busy}
              >
                Accept
              </Button>
            ) : mine ? (
              <Button
                size="sm"
                variant="danger"
                onClick={() => void cancel(bid.address as Address)}
                disabled={busy}
              >
                Cancel
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
