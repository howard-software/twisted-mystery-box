/**
 * CoinGecko attribution, per the CoinGecko Brand Attribution Guide.
 *
 * The guide allows a text credit — "Data provided by CoinGecko", "Price data
 * by CoinGecko" or "Source: CoinGecko" — with a link to the API page, placed
 * close to the data it covers. One credit per data set is the rule; do not
 * repeat it per row. The offline fallback dataset is not CoinGecko data, so
 * callers must not render this component when `source === "fallback"`.
 */
const COINGECKO_API = "https://www.coingecko.com/en/api";

export function CoinGeckoAttribution({
  phrase = "Data provided by CoinGecko",
  className,
}: {
  phrase?:
    | "Data provided by CoinGecko"
    | "Price data by CoinGecko"
    | "Source: CoinGecko";
  className?: string;
}) {
  return (
    <p className={`attribution${className ? ` ${className}` : ""}`}>
      <a href={COINGECKO_API} target="_blank" rel="noreferrer">
        {phrase}
      </a>
    </p>
  );
}
