import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  canSignTransactions,
  connectWallet,
  signMessage as signMessageWithWallet,
  signTransaction as signTransactionWithWallet,
  type UiAccount,
  type UiWallet,
} from "../lib/walletStandard";
import { api } from "../lib/api";
import { getSolBalance, RPC_URL } from "../lib/solana";
import type { Address } from "@solana/kit";
import {
  createLocalWalletRecord,
  listLocalWallets,
  localWalletUi,
  removeLocalWallet as removeLocalWalletRecord,
  type LocalWalletRecord,
} from "../lib/localWallets";

const WALLET_KEY = "tmb.wallet";
const ACCOUNT_KEY = "tmb.account";

// Browser-extension wallets are deliberately not offered: extensions resolve
// their own cluster and cannot sign against Surfpool's local validator, so they
// only ever produced "wrong cluster" errors here. The context exposes local test
// wallets only; to bring extensions back, restore the listWallets() /
// subscribeToWallets() wiring in WalletProvider and the "Browser wallets"
// section of the connect modal.

interface WalletContextValue {
  wallets: UiWallet[];
  /** Browser-generated wallets stored in localStorage, newest last. */
  localWallets: LocalWalletRecord[];
  wallet: UiWallet | null;
  account: UiAccount | null;
  connecting: boolean;
  error: string | null;
  connect: (wallet: UiWallet) => Promise<void>;
  /** Creates + connects a local wallet, then funds it from Surfpool. */
  createLocalWallet: () => Promise<{ record: LocalWalletRecord; funded: boolean; message: string }>;
  deleteLocalWallet: (id: string) => void;
  disconnect: () => void;
  signMessage: (message: Uint8Array) => Promise<Uint8Array>;
  signTransaction: (transaction: Uint8Array) => Promise<Uint8Array>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [localWallets, setLocalWallets] = useState<LocalWalletRecord[]>(() => listLocalWallets());
  const [wallet, setWallet] = useState<UiWallet | null>(null);
  const [account, setAccount] = useState<UiAccount | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wallets = useMemo<UiWallet[]>(
    () => localWallets.map(localWalletUi),
    [localWallets],
  );

  // Restore a previous session when the wallet still exposes the same account.
  useEffect(() => {
    const storedWallet = localStorage.getItem(WALLET_KEY);
    const storedAccount = localStorage.getItem(ACCOUNT_KEY);
    if (!storedWallet) return;
    const match = wallets.find((candidate) => candidate.name === storedWallet);
    if (!match) return;
    const restored = match.accounts.find((candidate) => candidate.address === storedAccount);
    if (restored) {
      setWallet(match);
      setAccount(restored);
    }
  }, [wallets]);

  const connect = useCallback(async (candidate: UiWallet) => {
    if (!canSignTransactions(candidate)) {
      const message = `${candidate.name} cannot sign transactions`;
      setError(message);
      throw new Error(message);
    }
    setConnecting(true);
    setError(null);
    try {
      const accounts = await connectWallet(candidate);
      const preferred =
        accounts.find((entry) => entry.address === localStorage.getItem(ACCOUNT_KEY)) ?? accounts[0];
      if (!preferred) throw new Error("wallet exposed no accounts");
      setWallet(candidate);
      setAccount(preferred);
      localStorage.setItem(WALLET_KEY, candidate.name);
      localStorage.setItem(ACCOUNT_KEY, preferred.address);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "wallet connection failed";
      setError(message);
      throw caught;
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    setWallet(null);
    setAccount(null);
    localStorage.removeItem(WALLET_KEY);
    localStorage.removeItem(ACCOUNT_KEY);
  }, []);

  /** Mints a keypair, keeps it in localStorage, connects it and drops 10 SOL on it. */
  const createLocalWallet = useCallback(async () => {
    setError(null);
    const record = await createLocalWalletRecord();
    setLocalWallets(listLocalWallets());
    await connect(localWalletUi(record));

    let funded = false;
    let message = "Saved in this browser";
    try {
      await api.airdrop(record.address, 10);
      // The airdrop lands on the validator, not in this tab: confirm the chain
      // is actually readable before telling the user the wallet holds SOL.
      const lamports = await getSolBalance(record.address as Address).catch(() => null);
      if (lamports === null) {
        message = `Airdropped 10 SOL, but this browser cannot reach the chain at ${RPC_URL}`;
      } else {
        funded = true;
        message = "Funded with 10 SOL";
      }
    } catch (caught) {
      message = caught instanceof Error ? caught.message : "could not fund the wallet";
    }
    return { record, funded, message };
  }, [connect]);

  const deleteLocalWallet = useCallback(
    (id: string) => {
      const target = localWallets.find((record) => record.id === id);
      setLocalWallets(removeLocalWalletRecord(id));
      if (target && wallet?.name === target.label) {
        setWallet(null);
        setAccount(null);
        localStorage.removeItem(WALLET_KEY);
        localStorage.removeItem(ACCOUNT_KEY);
      }
    },
    [localWallets, wallet],
  );

  const signMessage = useCallback(
    async (message: Uint8Array) => {
      if (!wallet || !account) throw new Error("connect a wallet first");
      return signMessageWithWallet(wallet, account, message);
    },
    [wallet, account],
  );

  const signTransaction = useCallback(
    async (transaction: Uint8Array) => {
      if (!wallet || !account) throw new Error("connect a wallet first");
      return signTransactionWithWallet(wallet, account, transaction);
    },
    [wallet, account],
  );

  const value = useMemo<WalletContextValue>(
    () => ({
      wallets,
      localWallets,
      wallet,
      account,
      connecting,
      error,
      connect,
      createLocalWallet,
      deleteLocalWallet,
      disconnect,
      signMessage,
      signTransaction,
    }),
    [
      wallets,
      localWallets,
      wallet,
      account,
      connecting,
      error,
      connect,
      createLocalWallet,
      deleteLocalWallet,
      disconnect,
      signMessage,
      signTransaction,
    ],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const context = useContext(WalletContext);
  if (!context) throw new Error("useWallet must be used inside <WalletProvider>");
  return context;
}
