import { Skeleton } from "../ui/Spinner";

/** Placeholder with the same outline as MysteryBoxCard, so nothing jumps on load. */
export function BoxCardSkeleton() {
  return (
    <div className="box-card box-card--skeleton" aria-hidden>
      <div className="box-card__media">
        <span className="skeleton skeleton--fill" />
      </div>
      <div className="box-card__body">
        <div className="stack" style={{ gap: 7 }}>
          <Skeleton height={9} width="45%" />
          <Skeleton height={17} width="70%" />
          <Skeleton height={9} width="30%" />
        </div>
        <div className="row row--between">
          <Skeleton height={22} width="48%" />
          <Skeleton height={22} width="22%" />
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <Skeleton height={11} />
          <Skeleton height={11} />
          <Skeleton height={11} width="80%" />
          <Skeleton height={4} />
        </div>
      </div>
      <div className="box-card__foot">
        <Skeleton height={32} />
      </div>
    </div>
  );
}

export function BoxGridSkeleton({ count = 10 }: { count?: number }) {
  return (
    <div className="grid grid--boxes" role="status" aria-busy="true" aria-label="Loading boxes">
      {Array.from({ length: count }, (_, index) => (
        <BoxCardSkeleton key={index} />
      ))}
    </div>
  );
}

export function StripItemSkeleton() {
  return (
    <div className="strip__item" aria-hidden>
      <span className="skeleton strip__icon" />
      <span className="stack" style={{ gap: 6, flex: 1 }}>
        <Skeleton height={12} width="60%" />
        <Skeleton height={9} width="80%" />
      </span>
    </div>
  );
}
