import { NavLink, Route, Routes } from "react-router-dom";
import { WalletProvider } from "./hooks/useWallet";
import { ToastProvider } from "./lib/toast";
import { WalletConnectButton } from "./components/wallet/WalletConnectButton";
import { SignatureRequestDialog } from "./components/wallet/SignatureRequestDialog";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { MarketplacePage } from "./pages/MarketplacePage";
import { CreateBoxPage } from "./pages/CreateBoxPage";
import { BoxDetailPage } from "./pages/BoxDetailPage";
import { WalletPage } from "./pages/WalletPage";
import { BlockchainPage } from "./pages/BlockchainPage";

export default function App() {
  return (
    <ToastProvider>
      <WalletProvider>
        <div className="app-shell">
          <header className="topbar">
            <NavLink to="/" className="brand">
              <span className="brand__mark" aria-hidden>
                ◈
              </span>
              <span className="brand__text">
                Twisted
                <small>mystery box</small>
              </span>
            </NavLink>

            <nav className="nav" aria-label="Main">
              <NavLink to="/" end className={({ isActive }) => (isActive ? "active" : "")}>
                Marketplace
              </NavLink>
              <NavLink to="/create" className={({ isActive }) => (isActive ? "active" : "")}>
                Create box
              </NavLink>
              <NavLink to="/wallet" className={({ isActive }) => (isActive ? "active" : "")}>
                My wallet
              </NavLink>
              <NavLink to="/blockchain" className={({ isActive }) => (isActive ? "active" : "")}>
                Blockchain
              </NavLink>
            </nav>

            <div className="topbar__actions">
              <WalletConnectButton />
            </div>
          </header>

          <main className="container">
            <ErrorBoundary>
              <Routes>
                <Route path="/" element={<MarketplacePage />} />
                <Route path="/create" element={<CreateBoxPage />} />
                <Route path="/wallet" element={<WalletPage />} />
                <Route path="/blockchain" element={<BlockchainPage />} />
                <Route path="/box/:nftMint" element={<BoxDetailPage />} />
                <Route
                  path="*"
                  element={<div className="empty">No box at this address.</div>}
              />
              </Routes>
            </ErrorBoundary>
          </main>

          <footer className="footer">
            <div className="footer__inner">
              <span>Twisted Mystery Box · local Surfpool build · no mainnet funds involved</span>
            </div>
          </footer>
        </div>

        {/* Local wallets have no extension popup: this is their confirmation. */}
        <SignatureRequestDialog />
      </WalletProvider>
    </ToastProvider>
  );
}
