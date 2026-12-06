[![Token Radar](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/jr11ikhsan/token-radar/rank.svg)](https://make.fun/c/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/jr11ikhsan/token-radar/reward.svg)](https://make.fun/c/token-radar-01)

# Token Radar

A token launch radar for the [make.fun token-radar-01 competition](https://make.fun/c/token-radar-01): a program that reads a sealed snapshot of 758 DeFi protocols (DefiLlama, 2026-11-14), ranks the pre-token ones by an **auditable value range**, and hands in a static dashboard a reader can sort, filter, and inspect protocol by protocol.

## The idea in one line

**A radar with a price you can audit.** Every protocol carries three layers a judge can check in 30 seconds: (1) no-token evidence, (2) a valuation *range*, not a point, (3) a written farm plan.

## The model (radar-range-2)

1. **No-token evidence.** A row states what the snapshot records — no CoinGecko id, no symbol, no market cap, as of 2026-11-14 — plus how long the protocol has been tracked. Wrapped, staked, and bridged products of a token that already trades are set aside, not ranked (144 on this snapshot, named in the dashboard with examples).
2. **Valuation range from log-log comparables + leave-one-out.** The snapshot's own 128 live-token protocols give `ln(market cap) = a + b·ln(TVL)` by OLS, with a per-category factor (median market-cap-per-TVL vs the global median, shrunk halfway to 1, clamped [0.5, 2]). Growth adjusts as `(1 + clamp(change_7d, −50, +100)/100)^0.5`; maturity as `0.70 + 0.30·min(age, 1095)/1095` (unknown age: 365 days). The point is base × growth × maturity; the band is the point × exp(±q80), where q80 is the 80th percentile of the absolute leave-one-out residuals. The fit is loose (R² ≈ 0.19), so the band is honestly wide — a point would be false precision.
3. **Farm feasibility (0–100)** from observable fields only — 30% age, 25% growth, 15% chains, 15% size, 15% category actionability — plus six written farm steps per protocol: the action for its category, the capital its TVL band asks for, the hold its age asks for, and a cost and a time on every step.

The board ranks **all 198 rankable pre-token protocols** (the 40-protocol watchlist plus every other pre-token protocol below the floor) — the watchlist is the floor, never the ceiling. The 24 largest live-token protocols appear in a separate "already trading" view with the market's own values, never mixed into the ranking. No protocol name is ever special-cased.

This radar does **not** predict whether or when a token is issued. An implied value is this entry's own claim, never the market's.

## Run it

Node 22.18+ (standard library only, no install):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to>/input/snapshot.json
```

`main.ts` reads the snapshot, writes `out/board.json` (the ranked board), `out/data.js` (the dashboard's data), copies `dashboard/` and `screenshots/` into `out/`, and writes `out/dossier.json` with the vendored make.fun library (`vendor/makefun-board.ts`). Two runs write the same bytes.

## Layout

- `main.ts` — entrypoint: parse, score, validate, write outputs, dossier last.
- `lib/radar-model.ts` — the valuation model, farm scoring, and farm plans.
- `vendor/makefun-board.ts` — make.fun's dossier library, shipped byte-for-byte with the kit.
- `dashboard/` — the static page: `index.html`, `app.css`, `app.js` (no network, no framework).
- `screenshots/` — the three screenshots: the board, a protocol detail, a filtered view.
- `METHODOLOGY.md` — the full model write-up, including what this radar does not know.

## License

MIT. See `LICENSE`.
