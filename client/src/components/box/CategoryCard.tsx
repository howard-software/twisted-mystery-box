import { Badge } from "../ui/Badge";
import type { Category } from "../../lib/api";
import { describeCategory, formatEurFromUsd, formatPercent } from "../../lib/format";
import { useEurPerUsd } from "../../lib/fx";

/**
 * One category, one row: title, what the category is, and the numbers that
 * matter. Clicking the row opens the create modal.
 */
export function CategoryCard({
  category,
  selected,
  onSelect,
}: {
  category: Category;
  selected: boolean;
  onSelect: (category: Category) => void;
}) {
  const change = category.marketCapChange24h;
  const eurPerUsd = useEurPerUsd();

  return (
    <button
      type="button"
      className={`category-row${selected ? " category-row--selected" : ""}`}
      aria-pressed={selected}
      onClick={() => onSelect(category)}
    >
      <span className="category-row__main">
        <span className="category-row__title">
          {category.name}
          {category.source === "fallback" ? (
            <span className="category-row__flag">offline</span>
          ) : null}
        </span>
        <span className="category-row__desc">{describeCategory(category.id, category.name)}</span>
      </span>

      <span className="category-row__metrics">
        <span className="metric">
          <span className="stat__label">market cap</span>
          <span className="mono">{formatEurFromUsd(category.marketCap, eurPerUsd, { compact: true })}</span>
        </span>
        <span className="metric">
          <span className="stat__label">24h volume</span>
          <span className="mono">{formatEurFromUsd(category.volume24h, eurPerUsd, { compact: true })}</span>
        </span>
        <Badge tone={change === null || change >= 0 ? "up" : "down"}>
          {formatPercent(change)}
        </Badge>
      </span>

      <span className="category-row__cta" aria-hidden>
        Create →
      </span>
    </button>
  );
}
