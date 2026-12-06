import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { API_URL } from "./lib/api";
import { registerLocalWallet } from "./lib/localWallet";
import "./index.css";

// Local dev convenience: a wallet the app can sign with itself, for when the
// installed extension refuses to talk to a local validator.
void fetch(`${API_URL}/api/config`)
  .then((response) => (response.ok ? response.json() : null))
  .then((config: { devTools?: boolean } | null) => {
    if (config?.devTools) return registerLocalWallet(API_URL);
    return undefined;
  })
  .catch(() => undefined);

const container = document.getElementById("root");
if (!container) throw new Error("#root is missing from index.html");

createRoot(container).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
