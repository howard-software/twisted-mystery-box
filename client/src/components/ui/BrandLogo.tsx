/**
 * The Twisted Mystery Box mark: a twisted lid over an open box. Drawn inline
 * so it takes `currentColor`; the same paths are in public/favicon.svg. The
 * viewBox carries the offset the Inkscape export had as a group transform.
 */
export function BrandLogo({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="651.41 13.99 276.57 266.55"
      fill="currentColor"
      aria-hidden
    >
      <path d="m 702.20073,13.98513 -50.7881,125.13011 15.45725,19.50558 153.83642,-8.09666 21.34574,-14.35316 43.05948,-73.237916 -15.08921,-26.130112 z" />
      <path d="m 667.46292,163.65708 168.65163,-10.89836 91.86344,6.24567 -1.04095,74.68783 -174.61857,46.84252 -86.55267,-34.69088 z" />
    </svg>
  );
}
