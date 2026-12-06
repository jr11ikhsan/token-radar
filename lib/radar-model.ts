// Token Radar — audit-range valuation model (radar-range-2).
//
// The board ranks pre-token protocols by what a token would be worth if the
// protocol's record stayed as it is. It never predicts whether or when a
// token is issued, and it never states a point value as if it were precise:
// every row carries a range. Three layers, each auditable in 30 seconds:
//
//   1. No-token evidence. A row states exactly what the snapshot records:
//      no CoinGecko id, no symbol, no market cap, as of the snapshot date,
//      plus how long DefiLlama has tracked the protocol. Wrapped, staked and
//      bridged products of a token that already trades are set aside, not
//      ranked: WBTC is Bitcoin on Ethereum, and ranking it as a protocol
//      still waiting on a launch of its own would be the board's own error.
//      The dashboard names how many were set aside and why.
//   2. A valuation range from log-log comparables with leave-one-out (LOO).
//      The snapshot's own live-token protocols (128 with a market cap and a
//      TVL) give ln(market cap) = a + b ln(TVL) by ordinary least squares.
//      A category factor compares the category's median market-cap-per-TVL
//      with the global median, shrunk halfway to 1. Growth and maturity
//      adjust the base. The point is the adjusted base; the band is the
//      point times exp(+/-q80), where q80 is the 80th percentile of the
//      absolute LOO residuals — refit the regression leaving each comparable
//      out, predict the one left out, and take the error. The band is wide
//      because the fit is loose (R^2 near 0.19): the data says a point
//      would be false precision, so the board shows the range it earned.
//   3. A farm-feasibility score (0-100) from observable fields only — age,
//      seven-day growth, chain count, size, and how actionable the category
//      is — plus six written farm steps per protocol: the action for its
//      category, the capital its TVL band asks for, the hold its age asks
//      for, and a cost and a time on every step.
//
// No protocol name is ever special-cased: the same functions score every
// row. Everything the dashboard shows comes from the snapshot's own figures.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export const MODEL_VERSION = 'radar-range-2';
export const GROWTH_FLOOR = -50;
export const GROWTH_CAP = 100;
export const GROWTH_EXP = 0.5;
export const MATURITY_FLOOR = 0.7;
export const MATURITY_RANGE = 0.3;
export const MATURITY_DAYS = 1095;
export const UNKNOWN_AGE_DAYS = 365;
export const CAT_MIN_COMPARABLES = 3;
export const CAT_SHRINK = 0.5;
export const CAT_FACTOR_MIN = 0.5;
export const CAT_FACTOR_MAX = 2;
export const LOO_QUANTILE = 0.8;
/** How many live-token protocols the dashboard's "already trading" view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  value_low_usd: number;
  value_high_usd: number;
  farm_score: number;
  evidence: string;
  model: {
    base_usd: number;
    category_factor: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row (farm steps travel with it for the detail view). */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  value_low_usd: number;
  value_high_usd: number;
  farm_score: number;
  evidence: string;
  base_usd: number;
  category_factor: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  farm_steps: string[];
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: {
    growth_floor: number;
    growth_cap: number;
    growth_exp: number;
    maturity_floor: number;
    maturity_range: number;
    maturity_days: number;
    unknown_age_days: number;
    loo_quantile: number;
  };
  fit: {
    comparables: number;
    intercept: number;
    slope: number;
    r2: number;
    rmse_log: number;
    loo_q80_log: number;
    global_median_ratio: number;
  };
  categories: { category: string; comparables: number; factor: number }[];
  watchlist_size: number;
  watchlist: string[];
  /** Pre-token protocols set aside, not ranked: their token already trades
   * (wrapped, staked or bridged products), or they are versioned pools or exchanges. */
  excluded: { total: number; wrapped: number; versioned: number; exchange: number; examples: string[] };
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Categories that mark a wrapped, staked or bridged product of a token that already trades. */
const CAUTION_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_START = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, and not a
 * wrapped, staked or bridged product of a token that already trades, not an
 * exchange, not a versioned pool. The house's watchlist rule, applied to the
 * whole board: WBTC is Bitcoin on Ethereum, and ranking it as a protocol
 * still waiting on a launch of its own would be the board's own error. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
}

/** Why a pre-token protocol is set aside from the board, or null when it may rank. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return 'has-token';
  if (p.category === 'CEX') return 'exchange';
  if (p.category !== null && CAUTION_CATEGORIES.has(p.category)) return 'wrapped-product';
  if (WRAPPED_WORD.test(p.name) || EXCHANGE_START.test(p.name)) return 'wrapped-product';
  if (VERSIONED.test(p.name)) return 'versioned-pool';
  return null;
}

/** The median of numbers (0 for an empty list). */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** The q-th quantile of numbers by linear interpolation (q in [0, 1]). */
export function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const pos = q * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return s[lo]!;
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

/** Ordinary least squares of ys on xs: intercept, slope, R^2, RMSE in the units given, n. */
export function ols(xs: number[], ys: number[]): { a: number; b: number; r2: number; rmse: number; n: number } {
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i]! - mx) ** 2;
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    syy += (ys[i]! - my) ** 2;
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  const a = my - b * mx;
  let sse = 0;
  for (let i = 0; i < n; i++) sse += (ys[i]! - (a + b * xs[i]!)) ** 2;
  const r2 = sxx === 0 || syy === 0 ? 0 : (sxy * sxy) / (sxx * syy);
  return { a, b, r2, rmse: Math.sqrt(sse / n), n };
}

/** The fitted comparables model: OLS, per-category factors, and the LOO band width. */
export interface Fit {
  a: number;
  b: number;
  r2: number;
  rmse_log: number;
  n: number;
  loo_q80_log: number;
  global_median_ratio: number;
  categoryFactors: Map<string, number>;
  categoryCounts: Map<string, number>;
}

export function fitComparables(snapshot: Snapshot): Fit {
  const comps = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const xs = comps.map((p) => Math.log(p.tvl_usd));
  const ys = comps.map((p) => Math.log(p.mcap_usd!));
  const fit = ols(xs, ys);
  const ratios = comps.map((p) => p.mcap_usd! / p.tvl_usd);
  const globalMedian = median(ratios);
  const byCategory = new Map<string, SnapshotProtocol[]>();
  for (const p of comps) {
    const key = p.category ?? '(no category)';
    const arr = byCategory.get(key) ?? [];
    arr.push(p);
    byCategory.set(key, arr);
  }
  const categoryFactors = new Map<string, number>();
  const categoryCounts = new Map<string, number>();
  for (const [cat, arr] of byCategory) {
    categoryCounts.set(cat, arr.length);
    if (arr.length < CAT_MIN_COMPARABLES || globalMedian === 0) {
      categoryFactors.set(cat, 1);
      continue;
    }
    const catMedian = median(arr.map((p) => p.mcap_usd! / p.tvl_usd));
    const raw = catMedian / globalMedian;
    const shrunk = Math.exp(CAT_SHRINK * Math.log(raw));
    categoryFactors.set(cat, round4(clamp(shrunk, CAT_FACTOR_MIN, CAT_FACTOR_MAX)));
  }
  // Leave-one-out: refit without each comparable, predict the one left out, keep |residual|.
  const absResid: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const xsLoo = xs.filter((_, j) => j !== i);
    const ysLoo = ys.filter((_, j) => j !== i);
    const loo = ols(xsLoo, ysLoo);
    const pred = loo.a + loo.b * xs[i]!;
    absResid.push(Math.abs(ys[i]! - pred));
  }
  return {
    a: fit.a,
    b: fit.b,
    r2: fit.r2,
    rmse_log: fit.rmse,
    n: fit.n,
    loo_q80_log: quantile(absResid, LOO_QUANTILE),
    global_median_ratio: globalMedian,
    categoryFactors,
    categoryCounts,
  };
}

/** The growth multiplier from a seven-day change in per cent. */
export function growthMultiplier(change7d: number | null): { pct: number; mult: number } {
  const pct = clamp(finite(change7d, 0), GROWTH_FLOOR, GROWTH_CAP);
  return { pct, mult: (1 + pct / 100) ** GROWTH_EXP };
}

/** The maturity multiplier from an age in days (unknown age counts as a year). */
export function maturityMultiplier(age: number | null): number {
  const eff = age ?? UNKNOWN_AGE_DAYS;
  return MATURITY_FLOOR + (Math.min(Math.max(eff, 0), MATURITY_DAYS) / MATURITY_DAYS) * MATURITY_RANGE;
}

/** The point value and its LOO band for one protocol, under the fitted model. */
export function valueRange(p: SnapshotProtocol, asOf: string, fit: Fit): {
  point: number;
  low: number;
  high: number;
  base: number;
  catFactor: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
} {
  const age = ageDays(asOf, p.listed_at);
  const catFactor = fit.categoryFactors.get(p.category ?? '(no category)') ?? 1;
  const base = Math.exp(fit.a + fit.b * Math.log(p.tvl_usd)) * catFactor;
  const { pct, mult: growthMult } = growthMultiplier(p.change_7d);
  const maturityMult = maturityMultiplier(age);
  const point = Math.max(1, Math.round(base * growthMult * maturityMult));
  const band = Math.exp(fit.loo_q80_log);
  const low = Math.max(1, Math.round(point / band));
  const high = Math.max(point, Math.round(point * band));
  return { point, low, high, base, catFactor, growthPct: pct, growthMult, maturityMult, age };
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 150;
  if (p.tvl_usd >= 10_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 90;
  if (age < 365) return 60;
  return 30;
}

/** The farm-feasibility score (0-100) from observable fields only. */
export function farmScore(p: SnapshotProtocol, age: number | null): number {
  const ageScore = age === null ? 50 : age < 90 ? 30 : age < 180 ? 45 : age < 365 ? 60 : age < 730 ? 75 : 90;
  const g = clamp(finite(p.change_7d, 0), GROWTH_FLOOR, GROWTH_CAP);
  const growthScore = g <= -20 ? 20 : g < 0 ? 40 : g < 10 ? 60 : g < 50 ? 80 : 70;
  const chainScore = p.chains.length <= 1 ? 50 : p.chains.length <= 3 ? 70 : 85;
  const sizeScore = p.tvl_usd >= 1_000_000_000 ? 85 : p.tvl_usd >= 100_000_000 ? 75 : p.tvl_usd >= 50_000_000 ? 65 : 55;
  const c = (p.category ?? '').toLowerCase();
  const actionScore =
    c.includes('lend') || c.includes('cdp') || c.includes('dex') || c.includes('yield') || c.includes('perpetual') || c.includes('derivative') || c.includes('curator') || c.includes('allocator')
      ? 85
      : c.includes('bridge')
        ? 40
        : c.includes('stak')
          ? 55
          : c.includes('stable') || c.includes('rwa')
            ? 70
            : 60;
  let score = Math.round(0.3 * ageScore + 0.25 * growthScore + 0.15 * chainScore + 0.15 * sizeScore + 0.15 * actionScore);
  return clamp(score, 0, 100);
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The category's one action, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Lend $${capital} of USDC through ${name} on ${chain} and leave the loan open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} and leave the position in place.`;
  if (c.includes('bridge')) return `Move $${capital} of USDC across ${name} to ${chain} and put the bridged funds to work in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset with ${name} and hold the receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Post $${capital} of USDC as margin on ${name} and open one small hedged position.`;
  if (c.includes('prediction')) return `Back one outcome with $${capital} on ${name} and keep the position until it settles.`;
  if (c.includes('curator') || c.includes('allocator')) return `Place $${capital} in a ${name} vault on ${chain} and hold the vault shares.`;
  if (c.includes('stable')) return `Mint or hold $${capital} of the stable asset issued through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Hold $${capital} of ${name}'s yield-bearing asset on ${chain}.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy live.`;
  return `Put $${capital} of USDC to work in ${name} on ${chain} and leave the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  return [
    {
      text: 'Open a fresh wallet for this farm only, fund it with exactly the capital below, and store its seed phrase offline.',
      cost: 'under $3 of gas to fund it',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital plus about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: 'Return once a week and do one real action — a deposit, a swap, a borrow, or a vote — so the activity spans many weeks.',
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Keep the position open for at least ${hold} days so more than one snapshot of activity can include it.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Check the protocol's own rewards or points page before you move anything, and claim only through a link that page itself publishes.`,
      cost: 'free to check; never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Record the wallet, the dates, and every transaction hash in a farm log, so you can repeat the farm or unwind it cleanly.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The no-token evidence sentence a row carries, in plain words. */
export function evidenceFor(p: SnapshotProtocol, asOf: string, age: number | null): string {
  const tracked = p.listed_at === null ? 'an unknown date' : p.listed_at;
  const ageText = age === null ? 'an unknown number of days' : `${age} days`;
  return `No token recorded: DefiLlama lists no CoinGecko id, no symbol and no market cap for ${p.name} (snapshot ${asOf}). Tracked since ${tracked} — ${ageText} on record.`;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, fit: Fit): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol, not just the biggest ones. A protocol
  // below the floor is no worse a subject than one on it, and the radar exists to find the early ones.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const v = valueRange(p, snapshot.as_of, fit);
    return { p, v, score: farmScore(p, v.age) };
  });
  scored.sort((a, b) => b.v.point - a.v.point || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.v.age,
    implied_value_usd: s.v.point,
    value_low_usd: s.v.low,
    value_high_usd: s.v.high,
    farm_score: s.score,
    evidence: evidenceFor(s.p, snapshot.as_of, s.v.age),
    model: {
      base_usd: Math.max(1, Math.round(s.v.base)),
      category_factor: s.v.catFactor,
      growth_pct: s.v.growthPct,
      growth_multiplier: round4(s.v.growthMult),
      maturity_multiplier: round4(s.v.maturityMult),
      age_days: s.v.age,
    },
    farm_steps: farmSteps(s.p, s.v.age).map(stepText),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's "already trading" view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan for the detail view. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    value_low_usd: row.value_low_usd,
    value_high_usd: row.value_high_usd,
    farm_score: row.farm_score,
    evidence: row.evidence,
    base_usd: row.model.base_usd,
    category_factor: row.model.category_factor,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fit = fitComparables(snapshot);
  const board = buildBoard(snapshot, fit);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const categories = [...fit.categoryFactors.entries()]
    .map(([category, factor]) => ({ category, comparables: fit.categoryCounts.get(category) ?? 0, factor }))
    .sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  const excludedList = snapshot.protocols.filter((p) => isPreToken(p) && !isRankable(p));
  const excluded = {
    total: excludedList.length,
    wrapped: excludedList.filter((p) => exclusionReason(p) === 'wrapped-product').length,
    versioned: excludedList.filter((p) => exclusionReason(p) === 'versioned-pool').length,
    exchange: excludedList.filter((p) => exclusionReason(p) === 'exchange').length,
    examples: [...excludedList]
      .sort((a, b) => b.tvl_usd - a.tvl_usd)
      .slice(0, 5)
      .map((p) => p.slug),
  };
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: {
      growth_floor: GROWTH_FLOOR,
      growth_cap: GROWTH_CAP,
      growth_exp: GROWTH_EXP,
      maturity_floor: MATURITY_FLOOR,
      maturity_range: MATURITY_RANGE,
      maturity_days: MATURITY_DAYS,
      unknown_age_days: UNKNOWN_AGE_DAYS,
      loo_quantile: LOO_QUANTILE,
    },
    fit: {
      comparables: fit.n,
      intercept: round4(fit.a),
      slope: round4(fit.b),
      r2: round4(fit.r2),
      rmse_log: round4(fit.rmse_log),
      loo_q80_log: round4(fit.loo_q80_log),
      global_median_ratio: round4(fit.global_median_ratio),
    },
    categories,
    watchlist_size: snapshot.watchlist.length,
    watchlist: [...snapshot.watchlist],
    excluded,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (!Number.isSafeInteger(r.value_low_usd) || r.value_low_usd <= 0 || r.value_low_usd > r.implied_value_usd) return `${r.slug} has a broken value range`;
    if (!Number.isSafeInteger(r.value_high_usd) || r.value_high_usd < r.implied_value_usd) return `${r.slug} has a broken value range`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
