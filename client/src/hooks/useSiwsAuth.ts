import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { getBase58Decoder } from "@solana/kit";
import { api, ApiError } from "../lib/api";
import { useWallet } from "./useWallet";

const TOKEN_KEY = "tmb.jwt";
const SESSION_KEY = "tmb.session-wallet";

export type SiwsStatus = "idle" | "signing" | "verifying" | "authenticated" | "error";

export interface SiwsSession {
  token: string;
  wallet: string;
  expiresAt: number;
}

export interface SiwsAuth {
  session: SiwsSession | null;
  status: SiwsStatus;
  error: string | null;
  isAuthenticated: boolean;
  signIn: () => Promise<SiwsSession>;
  signOut: () => void;
}

function readSession(): SiwsSession | null {
  const token = localStorage.getItem(TOKEN_KEY);
  const wallet = localStorage.getItem(SESSION_KEY);
  if (!token || !wallet) return null;
  try {
    const payload = JSON.parse(atob(token.split(".")[1] ?? "")) as { exp?: number };
    if (payload.exp && payload.exp * 1000 < Date.now()) return null;
    return { token, wallet, expiresAt: (payload.exp ?? 0) * 1000 };
  } catch {
    return null;
  }
}

/**
 * The session lives in module scope, not in component state.
 *
 * Every component calls `useSiwsAuth()`; with per-instance state, signing in
 * inside the gate left the page that reads `session` believing nobody was
 * signed in. One store, one truth, every subscriber re-renders.
 */
let currentSession: SiwsSession | null = readSession();
const listeners = new Set<() => void>();

function setSession(next: SiwsSession | null): void {
  currentSession = next;
  if (next) {
    localStorage.setItem(TOKEN_KEY, next.token);
    localStorage.setItem(SESSION_KEY, next.wallet);
  } else {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(SESSION_KEY);
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): SiwsSession | null {
  return currentSession;
}

/**
 * Challenge → wallet signature → JWT. The token is kept in localStorage so a
 * refresh does not re-prompt, and dropped as soon as the account changes.
 */
export function useSiwsAuth(): SiwsAuth {
  const { account, signMessage } = useWallet();
  const session = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [status, setStatus] = useState<SiwsStatus>(() =>
    currentSession ? "authenticated" : "idle",
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (session && account && session.wallet !== account.address) {
      setSession(null);
      setStatus("idle");
    }
  }, [account, session]);

  // The stored token can outlive its validity — most often because the API
  // restarted with a new per-boot JWT secret. Any authed call then 401s; drop
  // the dead session so the sign-in gate comes back instead of every action
  // failing with a message the user cannot act on.
  useEffect(() => {
    const onUnauthorized = () => {
      if (!currentSession) return;
      setSession(null);
      setStatus("idle");
      setError("Your session expired — sign in again.");
    };
    window.addEventListener("tmb:unauthorized", onUnauthorized);
    return () => window.removeEventListener("tmb:unauthorized", onUnauthorized);
  }, []);

  const signIn = useCallback(async (): Promise<SiwsSession> => {
    if (!account) throw new Error("connect a wallet first");
    setError(null);
    setStatus("signing");
    try {
      const challenge = await api.nonce(account.address);
      const signatureBytes = await signMessage(new TextEncoder().encode(challenge.message));
      const signature = getBase58Decoder().decode(signatureBytes);
      setStatus("verifying");
      const verified = await api.verify({
        address: account.address,
        message: challenge.message,
        signature,
      });
      const next: SiwsSession = {
        token: verified.token,
        wallet: verified.wallet,
        expiresAt: verified.expiresAt,
      };
      setSession(next);
      setStatus("authenticated");
      return next;
    } catch (caught) {
      const message =
        caught instanceof ApiError
          ? caught.message
          : caught instanceof Error
            ? caught.message
            : "sign-in failed";
      setError(message);
      setStatus("error");
      throw caught;
    }
  }, [account, signMessage]);

  const signOut = useCallback(() => {
    setSession(null);
    setStatus("idle");
    setError(null);
  }, []);

  return useMemo(
    () => ({
      session,
      status,
      error,
      isAuthenticated: Boolean(session),
      signIn,
      signOut,
    }),
    [session, status, error, signIn, signOut],
  );
}
