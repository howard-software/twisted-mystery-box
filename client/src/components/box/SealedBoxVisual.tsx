import { Badge } from "../ui/Badge";
import type { BoxDto } from "../../lib/api";
import { categoryLabel, formatDuration, formatEur } from "../../lib/format";

/**
 * The box on the detail page. There is no seal any more: the composition is
 * public from the moment it is minted, so this shows the unlock progress.
 */
export function SealedBoxVisual({ box }: { box: BoxDto }) {
  return (
    <div className="sealed sealed--unsealed">
      <div className="row" style={{ gap: 8 }}>
        <Badge tone="unsealed" dot>
          {Math.round(box.unlockProgress * 100)}% unlocked
        </Badge>
        <Badge>{formatDuration(box.durationSecs)}</Badge>
      </div>

      <div className="sealed__box" aria-hidden>
        <div className="sealed__lid" />
        <div className="sealed__body" />
        <div className="sealed__ribbon" />
        <div className="sealed__glow" />
      </div>

      <div style={{ textAlign: "center" }}>
        <div className="stat__label">funded with</div>
        <div className="mono" style={{ fontSize: 30, letterSpacing: "-0.03em" }}>
          {formatEur(Number(box.valueUsdCents) / 100)}
        </div>
        <div className="dim small" style={{ marginTop: 4 }}>
          {categoryLabel(box.categoryId)} · {box.tokens?.length ?? 0} tokens inside
        </div>
      </div>
    </div>
  );
}
