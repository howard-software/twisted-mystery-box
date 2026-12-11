import type { ReactNode } from "react";
import { Button } from "../ui/Button";
import { Card, CardBody } from "../ui/Card";
import { useSiwsAuth } from "../../hooks/useSiwsAuth";
import { useWallet } from "../../hooks/useWallet";
import { useToast } from "../../lib/toast";

/**
 * Gates a page behind Sign-In-With-Solana: the challenge is signed once per
 * session and the resulting JWT is reused from localStorage.
 */
export function SiwsAuthGate({
  children,
  title = "Sign in to continue",
  description = "Signing is free — it proves you own this wallet so the backend can co-sign your box.",
}: {
  children?: ReactNode;
  title?: string;
  description?: string;
}) {
  const { account } = useWallet();
  const { isAuthenticated, signIn, status, error } = useSiwsAuth();
  const { push } = useToast();

  const handleSignIn = async () => {
    try {
      await signIn();
      push("The backend can now co-sign your boxes.", "success", { title: "Signed in" });
    } catch {
      // the hook already exposes the error below the button
    }
  };

  if (isAuthenticated) return <>{children}</>;

  return (
    <Card>
      <CardBody className="stack">
        <div>
          <h2 className="card__title" style={{ fontSize: 20 }}>
            {title}
          </h2>
          <p className="muted" style={{ marginTop: 6 }}>
            {description}
          </p>
        </div>
        {!account ? (
          <p className="small dim">Connect a wallet from the toolbar first.</p>
        ) : (
          <Button onClick={() => void handleSignIn()} loading={status === "signing" || status === "verifying"}>
            Sign in with {account.address.slice(0, 4)}…{account.address.slice(-4)}
          </Button>
        )}
        {error ? (
          <p className="small" style={{ color: "var(--red)" }}>
            {error}
          </p>
        ) : null}
      </CardBody>
    </Card>
  );
}
