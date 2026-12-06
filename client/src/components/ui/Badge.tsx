import type { ReactNode } from "react";

type Tone = "neutral" | "sealed" | "unsealed" | "new" | "up" | "down" | "warn";

export function Badge({
  tone = "neutral",
  dot = false,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  children: ReactNode;
}) {
  const classes = ["badge", tone !== "neutral" ? `badge--${tone}` : ""].filter(Boolean).join(" ");
  return (
    <span className={classes}>
      {dot ? <span className="badge__dot" /> : null}
      {children}
    </span>
  );
}
