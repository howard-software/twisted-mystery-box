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
  listWallets,
  signMessage as signMessageWithWallet,
  signTransaction as signTransactionWithWallet,
  subscribeToWallets,
  type UiAccount,
  type UiWallet,
} from "../lib/walletStandard";

const WALLET_KEY = "tmb.wallet";
const ACCOUNT_KEY = "tmb.account";

interface WalletContextValue {
  wallets: UiWallet[];
  wallet: UiWallet | null;
  account: UiAccount | null;
  connecting: boolean;
  error: string | null;
  connect: (wallet: UiWallet) => Promise<void>;
  disconnect: () => void;
  signMessage: (message: Uint8Array) => Promise<Uint8Array>;
  signTransaction: (transaction: Uint8Array) => Promise<Uint8Array>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<UiWallet[]>(() => listWallets());
  const [wallet, setWallet] = useState<UiWallet | null>(null);
  const [account, setAccount] = useState<UiAccount | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const update = () => setWallets(listWallets());
    return subscribeToWallets(update);
  }, []);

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
      wallet,
      account,
      connecting,
      error,
      connect,
      disconnect,
      signMessage,
      signTransaction,
    }),
    [wallets, wallet, account, connecting, error, connect, disconnect, signMessage, signTransaction],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const context = useContext(WalletContext);
  if (!context) throw new Error("useWallet must be used inside <WalletProvider>");
  return context;
}
