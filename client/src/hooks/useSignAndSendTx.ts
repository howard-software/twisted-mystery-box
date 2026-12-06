import { useCallback, useState } from "react";
import type { Address, Instruction } from "@solana/kit";
import { buildUnsignedWire, fromBase64, sendSignedWire } from "../lib/solana";
import { setSigningContext } from "../lib/signRequests";
import { useWallet } from "./useWallet";

export type TxStage = "idle" | "building" | "signing" | "sending" | "confirmed" | "failed";

export interface SignAndSendState {
  stage: TxStage;
  signature: string | null;
  error: string | null;
}

/**
 * Two entry points, one outcome: a confirmed transaction.
 *
 *  - `sendPrepared(base64)` for the backend-co-signed `create_box` transaction
 *  - `sendInstructions([...])` for instructions the client builds itself
 *
 * Both hand the wallet a v0 wire transaction with the fee payer's signature
 * slot empty, which is the only shape Wallet Standard wallets accept.
 */
export function useSignAndSendTx() {
  const { account, signTransaction } = useWallet();
  const [state, setState] = useState<SignAndSendState>({
    stage: "idle",
    signature: null,
    error: null,
  });

  const run = useCallback(
    async (wire: Uint8Array): Promise<string> => {
      if (!account) throw new Error("connect a wallet first");
      setState({ stage: "signing", signature: null, error: null });
      try {
        const signed = await signTransaction(wire);
        setState({ stage: "sending", signature: null, error: null });
        const signature = await sendSignedWire(signed);
        setState({ stage: "confirmed", signature, error: null });
        return signature;
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : "transaction failed";
        setState({ stage: "failed", signature: null, error: message });
        throw caught;
      }
    },
    [account, signTransaction],
  );

  const sendPrepared = useCallback(
    async (base64: string): Promise<string> => {
      setSigningContext(null);
      setState({ stage: "building", signature: null, error: null });
      return run(fromBase64(base64));
    },
    [run],
  );

  /** Signs and sends a prepared list of transactions back to back. */
  const sendSequence = useCallback(
    async (base64Transactions: string[]): Promise<string> => {
      let last = "";
      for (const [index, base64] of base64Transactions.entries()) {
        setState({
          stage: "signing",
          signature: last || null,
          error: null,
        });
        setSigningContext(
          base64Transactions.length > 1
            ? `Transaction ${index + 1} of ${base64Transactions.length}`
            : null,
        );
        try {
          last = await run(fromBase64(base64));
        } catch (error) {
          const message = error instanceof Error ? error.message : "transaction failed";
          throw new Error(
            base64Transactions.length > 1
              ? `transaction ${index + 1}/${base64Transactions.length}: ${message}`
              : message,
          );
        } finally {
          setSigningContext(null);
        }
      }
      return last;
    },
    [run],
  );

  const sendInstructions = useCallback(
    async (instructions: Instruction[]): Promise<string> => {
      if (!account) throw new Error("connect a wallet first");
      setSigningContext(null);
      setState({ stage: "building", signature: null, error: null });
      const wire = await buildUnsignedWire(account.address as Address, instructions);
      return run(wire);
    },
    [account, run],
  );

  const reset = useCallback(() => setState({ stage: "idle", signature: null, error: null }), []);

  return {
    ...state,
    busy: state.stage === "building" || state.stage === "signing" || state.stage === "sending",
    sendPrepared,
    sendSequence,
    sendInstructions,
    /** Sign and send wire bytes the caller assembled itself. */
    sendWire: run,
    account,
    reset,
  };
}
