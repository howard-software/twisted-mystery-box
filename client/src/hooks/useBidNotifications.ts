import { useCallback, useEffect, useMemo, useState } from "react";
import type { BidDto, BoxDto } from "../lib/api";

export interface BidNotification {
  box: BoxDto;
  bid: BidDto;
}

const storageKey = (wallet: string) => `last_seen_bid_slot_${wallet}`;

function readSlot(wallet: string | null | undefined): bigint {
  if (!wallet) return 0n;
  const raw = localStorage.getItem(storageKey(wallet));
  if (!raw) return 0n;
  try {
    return BigInt(raw);
  } catch {
    return 0n;
  }
}

/**
 * Incoming-bid alerts for the connected wallet.
 *
 * Slot-ordered rather than timestamp-ordered: `BidState.created_slot` is on
 * chain and monotonic, so nothing is missed across reloads.
 */
export function useBidNotifications(boxes: BoxDto[], wallet: string | null | undefined) {
  const [lastSeen, setLastSeen] = useState<bigint>(() => readSlot(wallet));

  useEffect(() => {
    setLastSeen(readSlot(wallet));
  }, [wallet]);

  const myBids = useMemo(() => {
    if (!wallet) return [] as Array<{ box: BoxDto; bid: BidDto }>;
    return boxes
      .filter((box) => box.owner === wallet)
      .flatMap((box) => box.bids.map((bid) => ({ box, bid })));
  }, [boxes, wallet]);

  const notifications = useMemo(
    () =>
      myBids
        .filter((entry) => {
          try {
            return BigInt(entry.bid.createdSlot) > lastSeen;
          } catch {
            return false;
          }
        })
        .sort((a, b) => Number(BigInt(b.bid.createdSlot) - BigInt(a.bid.createdSlot))),
    [myBids, lastSeen],
  );

  const latestSlot = useMemo(
    () =>
      myBids.reduce((max, entry) => {
        try {
          const slot = BigInt(entry.bid.createdSlot);
          return slot > max ? slot : max;
        } catch {
          return max;
        }
      }, lastSeen),
    [myBids, lastSeen],
  );

  const markSeen = useCallback(() => {
    if (!wallet) return;
    localStorage.setItem(storageKey(wallet), latestSlot.toString());
    setLastSeen(latestSlot);
  }, [wallet, latestSlot]);

  const markAllSeen = useCallback(() => {
    if (!wallet) return;
    const highest = myBids.reduce((max, entry) => {
      try {
        const slot = BigInt(entry.bid.createdSlot);
        return slot > max ? slot : max;
      } catch {
        return max;
      }
    }, 0n);
    localStorage.setItem(storageKey(wallet), highest.toString());
    setLastSeen(highest);
  }, [wallet, myBids]);

  return { notifications, markSeen, markAllSeen, lastSeen };
}
