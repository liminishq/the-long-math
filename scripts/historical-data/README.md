# Historical financial data infrastructure

Central ingestion, normalization, validation, and export for The Long Math historical datasets. This extends (does not replace) the commercial index pipeline under `scripts/market-data/` and `assets/data/market-indexes/`.

## Layout

| Path | Purpose |
| --- | --- |
| `scripts/historical-data/` | Ingestion scripts and configuration |
| `data/historical/sources/` | Downloaded source files (gitignored) |
| `data/historical/normalized/` | Normalized research datasets (canonical) |
| `assets/data/historical/` | Full validated canonical copies |
| `assets/data/historical/calculator/` | Lightweight calculator-facing exports |
| `assets/data/historical/calculator-manifest.json` | Manifest for calculator exports |
| `data/historical/registry.json` | Dataset registry metadata |
| `data/historical/commercial-indices-backlog.json` | Commercial index acquisition status |
| `lib/historical-data.js` | Shared client-side simulation helpers |

## Commands

```powershell
npm install
npm run data:fetch
npm run data:normalize
npm run data:validate
npm run data:export
npm run data:export-calculator
npm run data:verify-calculator-exports
npm run data:registry
npm run data:refresh
npm run data:refresh-local
npm run data:reconcile
npm run data:verify-publication
npm run data:report
```

Single dataset:

```powershell
node scripts/historical-data/run.mjs refresh --dataset ff-us-factors-5-2x3-monthly --continue-on-error
```

## Conventions

- **Dates:** `YYYY-MM-DD` (daily), `YYYY-MM` (monthly), `YYYY` (annual)
- **Returns:** decimals (`0.05` = 5%)
- **French market total return:** `(Mkt-RF + RF) / 100` from percentage-point inputs
- **FX:** CAD per one unit of foreign currency (`USD = 1.35` → one US dollar costs 1.35 CAD)
- **Month-end FX for return conversion:** use `derived.monthEnd`, not monthly averages
- **CPI:** index levels retained; inflation rates derived from levels
- **Yields vs returns:** BoC/FRED yields stay annualized yields, not bond holding-period returns

## Kenneth French research data

Datasets are academic research portfolios/factors, not commercial benchmarks. Example: `ff-us-broad-market-monthly` is **not** the S&P 500.

- **`ff-us-factors-3-monthly`** — classic 3-factor table (`F-F_Research_Data_Factors_CSV.zip`), history from **1926-07**. The retained archive uses the **October 2026 CRSP** database vintage.
- **`ff-us-factors-5-2x3-monthly`** — retained unchanged; begins **1963-07**. The retained archive uses the **September 2026 CRSP** database vintage.
- **`ff-us-broad-market-monthly`** and **`ff-us-risk-free-monthly`** — derived from the **3-factor** parent (Phase 2C) for extended history; dataset ids unchanged. That three-factor-derived market series is the preferred long-horizon research series. Overlapping differences versus the five-factor market series can come from portfolio construction and from CRSP revisions between the two vintages.

US risk-free (`RF`) supports uninvested-cash modelling. Methodology notes for the June 2024 ICE BofA transition are recorded in dataset metadata from the source documentation.

Overlap reconciliation: `node scripts/historical-data/run.mjs reconcile-us-factors` writes `data/historical/reports/phase2c-us-factor-overlap.json`.

## Bank of Canada FX

Daily indicative rates are fetched through the [Valet API](https://www.bankofcanada.ca/valet/) from **2017-01-03** onward. Where available, **Statistics Canada table [10-10-0009-01](https://www150.statcan.gc.ca/n1/tbl/csv/10100009-eng.zip)** (archived BoC monthly rates through **2017-04**) extends the same `fx-*-cad-daily` datasets backward with documented `sourceHistory` / `sourceSegment` metadata.

Derived aggregates include:

- Monthly arithmetic average of daily rates
- Month-end observation (last available day in month)
- Annual average and year-end. Historical years use an **equally weighted average of twelve completed monthly averages** and a **December month-end** year-end. Modern years keep the daily-observation mean where that year is complete. An incomplete calendar year is not stored as a completed annual average. A year-end observation does not require twelve monthly observations when the December period-end exists.

Reciprocal of an average ≠ average of reciprocals. Each aggregate carries a `method` label.

## CPI

- Canada: Statistics Canada table 18-10-0004-01 (monthly, all-items, NSA)
- United States: BLS series `CUUR0000SA0` (CPI-U, all items, **not seasonally adjusted**; the series code `SA0` is the all-items item, not seasonal adjustment)

Relative historical changes in foreign purchasing power use the exchange rate and the CPI indexes. Purchasing-power parity (PPP) is required for absolute cross-country price-level comparisons, not for that relative FX/CPI calculation.

Existing annual CPI hubs under `data/cpi/` remain for inflation calculators; monthly series live here for period-aligned real-return math.

## Calculator-facing exports (Phase 2D)

Future calculators should prefer **`assets/data/historical/calculator/`** and **`calculator-manifest.json`** instead of loading multi-megabyte canonical daily JSON.

- **Regeneration:** `npm run data:export` runs canonical export, registry rebuild, then calculator exports. Stand-alone: `npm run data:export-calculator`.
- **Verification:** `npm run data:verify-calculator-exports` checks manifest fingerprints vs files.
- **Completed periods:** FX month-end / month-average / year aggregates omit `month_to_date` / `year_to_date` rows (e.g. incomplete **2026-12** USD month-end is retained only under `incompletePeriods` on the canonical parent, not in `calc-fx-usd-month-end`).
- **Mixed-frequency FX:** Canonical ids remain `fx-*-cad-daily`. Calculator `calc-fx-*-daily` exports contain **true daily** BoC rows only; monthly StatCan placeholders are excluded.

### Recommended export IDs

| Calculator purpose | Export ID |
| --- | --- |
| US research broad market (monthly) | `calc-ff-us-broad-market-monthly` |
| US research broad market (annual, complete years) | `calc-ff-us-broad-market-annual` |
| US risk-free cash proxy (monthly) | `calc-ff-us-risk-free-monthly` |
| Canada 3-month T-bill monthly total return (Libra index; CAD) | `calc-libra-ca-3m-tbill-monthly` |
| CORRA compounded monthly return (official; CAD, from 2020-07) | `calc-boc-corra-monthly-compounded-return` |
| S&P 500 commercial TR (monthly) | `calc-market-index-sp500-monthly` |
| USD/CAD month-end (completed months) | `calc-fx-usd-month-end` |
| Canada CPI inflation (monthly) | `calc-cpi-canada-monthly-inflation` |
| US CPI inflation (monthly) | `calc-cpi-usa-monthly-inflation` |
| Canada CPI index (monthly) | `calc-cpi-canada-monthly-index` |
| US CPI index (monthly) | `calc-cpi-usa-monthly-index` |

### Browser example (manifest + lightweight load)

```javascript
import {
  fetchCalculatorManifest,
  loadCalculatorDataset,
  loadMonthlyReturnSeries,
  RECOMMENDED_CALCULATOR_EXPORTS,
  cadConvertedMonthlyReturns,
  calculateRealReturn,
  dollarCostAverageGrowth,
  historicalRollingReturnWindows,
  historicalLossProbability,
  drawdownSeriesFromReturns,
  commonHistoricalCoverage,
} from "/lib/historical-data.js";

const manifest = await fetchCalculatorManifest();
const exportId = RECOMMENDED_CALCULATOR_EXPORTS.usBroadMarketMonthly;
const equity = loadMonthlyReturnSeries(
  await loadCalculatorDataset(exportId, { manifest })
);

const fx = await loadCalculatorDataset(RECOMMENDED_CALCULATOR_EXPORTS.usdCadMonthEnd, { manifest });
const cadReturns = cadConvertedMonthlyReturns(equity, fx);

const cpi = await loadCalculatorDataset(RECOMMENDED_CALCULATOR_EXPORTS.usaCpiMonthlyInflation, { manifest });
const aligned = commonHistoricalCoverage([
  { months: equity.map((row) => row.month) },
  { months: cadReturns.map((row) => row.month) },
]);

const rolling = historicalRollingReturnWindows(equity, 120);
const lossStats = historicalLossProbability(equity, 60);
const dca = dollarCostAverageGrowth(equity.slice(0, 120), {
  horizonMonths: 120,
  deploymentMonths: 24,
  cashMonthlyReturn: 0,
});
const drawdowns = drawdownSeriesFromReturns(equity.slice(-36));
```

Legacy full canonical paths under `assets/data/historical/{datasetId}.json` remain available for backward compatibility.

## Validation

`npm run data:validate` checks ordering, duplicates, missing markers, return bounds, CPI/FX positivity, and registry completeness. `npm run test` includes `tests/historical-data.test.mjs`.

## Revisions and publication safeguards

Source ZIP checksums are stored in `data/historical/checksums.json`.

Phase 2B adds a staging layer under `data/historical/staging/normalized/`:

1. `refresh-local` (or `normalize --local-only --staging`) rebuilds from retained sources without network fetch.
2. Staging datasets are validated before promotion.
3. `promote` copies validated staging JSON into `data/historical/normalized/` and snapshots the previous canonical file under `data/historical/reports/snapshots/`.
4. `export` copies canonical files only when `publication-gate.mjs` accepts them (fresh validation + matching `contentFingerprint`, including derived-parent fingerprint checks). No publication bypass exists.
5. `export` then rebuilds calculator-facing files under `assets/data/historical/calculator/` from validated parents.
6. `verify-publication` checks registry checksums against canonical and public files.
7. `restamp-validation.mjs` re-validates content before writing; invalid or parent-mismatched datasets are skipped (non-zero exit if any failure).

Compare `data/historical/reports/phase2b-refresh-local.json` and `data/historical/reports/latest.json` revision summaries before trusting a promotion.

## Commercial indices

Validated commercial total-return ingestion remains in `scripts/market-data/`. See `data/historical/commercial-indices-backlog.json` for indices not yet ingested.