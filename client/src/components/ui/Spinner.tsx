export function Spinner({ size = "sm", label }: { size?: "sm" | "lg"; label?: string }) {
  return (
    <span
      className={`spinner${size === "lg" ? " spinner--lg" : ""}`}
      role={label ? "status" : undefined}
      aria-label={label}
    />
  );
}

export function Skeleton({ height = 16, width = "100%", radius }: { height?: number; width?: string | number; radius?: number }) {
  return (
    <span
      className="skeleton"
      style={{
        display: "block",
        height,
        width,
        borderRadius: radius,
      }}
    />
  );
}

export function LoadingBlock({ rows = 3, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div className="loading-block" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} height={index === 0 ? 26 : 14} width={index === 0 ? "45%" : "100%"} />
      ))}
    </div>
  );
}
