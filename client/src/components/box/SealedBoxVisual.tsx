import { Badge } from "../ui/Badge";
import { boxArtUrl, type BoxDto } from "../../lib/api";
import { boxVestedFraction } from "../../lib/boxValue";
import { categoryLabel, formatDuration, formatEur } from "../../lib/format";

/**
 * The box on the detail page. There is no seal any more: the composition is
 * public from the moment it is minted, so this shows the NFT's own artwork — an
 * SVG the API generates from the box's tokens and seed, with each symbol
 * drifting on its own slow path — plus what the curves have released.
 */
export function SealedBoxVisual({ box }: { box: BoxDto }) {
  const symbols = (box.tokens ?? []).map((token) => token.symbol);

  return (
    <div className="sealed sealed--unsealed">
      <div className="row" style={{ gap: 8 }}>
        <Badge tone="unsealed" dot>
          {Math.round(boxVestedFraction(box) * 100)}% unlocked
        </Badge>
        <Badge>{formatDuration(box.durationSecs)}</Badge>
      </div>

      <img
        className="sealed__art"
        src={boxArtUrl(box.nftMint)}
        alt={symbols.length > 0 ? `${symbols.join(" · ")} — animated box artwork` : "Box artwork"}
        width={232}
        height={232}
      />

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
