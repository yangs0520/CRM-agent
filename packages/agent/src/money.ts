/**
 * Money / distance formatting and FX conversion (ported from the Python utils and
 * FeatureSpace.convert). Rounding is half-even, like Python's format(), so .5
 * ties print as specified (PRD §3 R7).
 */
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0, minimumFractionDigits: 0, roundingMode: "halfEven" });

export function fmtInt(x: number): string {
  return whole.format(x);
}

export function fmtMoney(amount: number | null | undefined, currency = "KRW"): string {
  if (amount === null || amount === undefined) return "-";
  const cur = currency.toUpperCase();
  if (cur === "KRW") {
    if (Math.abs(amount) >= 10_000) return `₩${fmtInt(amount / 10_000)}만`;
    return `₩${fmtInt(amount)}`;
  }
  if (cur === "USD") return `$${fmtInt(amount)}`;
  if (cur === "EUR") return `€${fmtInt(amount)}`;
  return `${fmtInt(amount)} ${currency}`;
}

export function fmtKm(km: number | null | undefined): string {
  return km === null || km === undefined ? "-" : `${fmtInt(km)} km`;
}

/** Python's `{x:.0%}`: x × 100, half-even, then "%". */
export function fmtPercent0(x: number): string {
  return `${fmtInt(x * 100)}%`;
}

/** Convert between currencies with rates in KRW per unit; unknown currencies count as 1. */
export function convert(
  amount: number | null | undefined,
  from: string | null | undefined,
  to: string | null | undefined,
  fxRates: Readonly<Record<string, number>>,
  baseCurrency = "KRW",
): number | null {
  if (amount === null || amount === undefined) return null;
  const src = fxRates[(from || baseCurrency).toUpperCase()] ?? 1.0;
  const dst = fxRates[(to || baseCurrency).toUpperCase()] ?? 1.0;
  return (amount * src) / dst;
}

const fixedFormats = new Map<number, Intl.NumberFormat>();

/** Python's `{x:.Nf}` (half-even on the exact binary value, no grouping). */
export function fmtFixed(x: number, digits: number): string {
  let f = fixedFormats.get(digits);
  if (!f) {
    f = new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits, roundingMode: "halfEven", useGrouping: false });
    fixedFormats.set(digits, f);
  }
  return f.format(x);
}
