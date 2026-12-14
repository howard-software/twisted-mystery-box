import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { WalletProvider } from "./hooks/useWallet";
import { BrandLogo } from "./components/ui/BrandLogo";
import { ToastProvider } from "./lib/toast";
import { useAppConfig } from "./lib/appConfig";
import { WalletConnectButton } from "./components/wallet/WalletConnectButton";
import { SignatureRequestDialog } from "./components/wallet/SignatureRequestDialog";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { Icon, type IconName } from "./components/ui/Icon";
import { SlidingHighlight } from "./components/ui/SegmentedIndicator";
import { MarketplacePage } from "./pages/MarketplacePage";
import { CreateBoxPage } from "./pages/CreateBoxPage";
import { BoxDetailPage } from "./pages/BoxDetailPage";
import { WalletPage } from "./pages/WalletPage";
import { BlockchainPage } from "./pages/BlockchainPage";

const TOP_NAV = [
  { to: "/", label: "Marketplace", end: true },
  { to: "/create", label: "Create box" },
  { to: "/wallet", label: "My wallet" },
  { to: "/blockchain", label: "Blockchain" },
];

/**
 * Sidebar entry. Two of them point at sections of the marketplace (`/#boxes`),
 * which NavLink would mark active on every visit to `/`, so the match is done
 * here against path and hash together.
 */
function SideLink({ to, hash = "", icon, label }: { to: string; hash?: string; icon: IconName; label: string }) {
  const location = useLocation();
  const active = location.pathname === to && location.hash === hash;
  return (
    <Link
      to={{ pathname: to, hash }}
      className={`sidebar__link${active ? " active" : ""}`}
      aria-current={active ? "page" : undefined}
    >
      <Icon name={icon} />
      {label}
    </Link>
  );
}

function Sidebar() {
  return (
    <aside className="sidebar" aria-label="Sections">
      <nav className="sidebar__group" aria-label="Discover">
        <div className="sidebar__label">Discover</div>
        <SideLink to="/" icon="home" label="Overview" />
        <SideLink to="/" hash="#boxes" icon="box" label="Mystery boxes" />
        <SideLink to="/create" icon="plus" label="Create box" />
        <SideLink to="/wallet" icon="wallet" label="My wallet" />
      </nav>

      <div className="sidebar__spacer" />

      <div className="sidebar-promo">
        <Icon name="gift" size={18} />
        <strong>Twist a box</strong>
        <span className="small muted">Fund one with SOL and watch every token unlock on its own curve.</span>
        <Link to="/create">
          Create a box <Icon name="arrowRight" size={14} />
        </Link>
      </div>

      <nav className="sidebar__group" aria-label="Resources">
        <div className="sidebar__label">Resources</div>
        <SideLink to="/" hash="#chain" icon="clock" label="Chain clock" />
        <SideLink to="/blockchain" icon="chain" label="Blockchain" />
      </nav>
    </aside>
  );
}

function ChainPill() {
  const { config } = useAppConfig();
  return (
    <span className="chain-pill" title="The cluster this build talks to">
      Solana · {config?.cluster ?? "localnet"}
    </span>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <WalletProvider>
        <div className="app-shell">
          <header className="topbar">
            <NavLink to="/" className="brand">
              <span className="brand__mark" aria-hidden>
                <BrandLogo className="brand__logo" size={20} />
              </span>
              <span className="brand__text">
                Twisted
                <small>mystery box</small>
              </span>
            </NavLink>

            <nav className="nav" aria-label="Main">
              <SlidingHighlight
                active='a[aria-current="page"]'
                item="a"
                followHover
                className="nav__highlight"
                groupClass="nav--sliding"
              />
              {TOP_NAV.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => (isActive ? "active" : "")}
                >
                  {item.label}
                  <Icon name="arrowUpRight" size={13} />
                </NavLink>
              ))}
            </nav>

            <div className="topbar__actions">
              <ChainPill />
              <WalletConnectButton />
            </div>
          </header>

          <Sidebar />

          <div className="main-column">
            <main className="container">
              <ErrorBoundary>
                <Routes>
                  <Route path="/" element={<MarketplacePage />} />
                  <Route path="/create" element={<CreateBoxPage />} />
                  <Route path="/wallet" element={<WalletPage />} />
                  <Route path="/blockchain" element={<BlockchainPage />} />
                  <Route path="/box/:nftMint" element={<BoxDetailPage />} />
                  <Route path="*" element={<div className="empty">No box at this address.</div>} />
                </Routes>
              </ErrorBoundary>
            </main>

            <footer className="footer">
              <div className="footer__inner">
                <span>
                  <Icon name="lock" size={13} />
                  Twisted Mystery Box · local Surfpool build · no mainnet funds involved
                </span>
              </div>
            </footer>
          </div>
        </div>

        {/* Local wallets have no extension popup: this is their confirmation. */}
        <SignatureRequestDialog />
      </WalletProvider>
    </ToastProvider>
  );
}
