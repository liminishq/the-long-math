/**
 * Browser-facing calculator export specifications.
 * Parent canonical datasets live under data/historical/normalized/.
 * Exports are written to assets/data/historical/calculator/.
 */

/** @typedef {'monthly_returns'|'annual_returns'|'monthly_index'|'annual_index'|'monthly_inflation'|'annual_inflation'|'fx_month_end'|'fx_month_avg'|'fx_year_end'|'fx_year_avg'|'fx_daily'|'monthly_yield'|'external_market_index'} CalculatorExportKind */

/** Currencies with StatCan-extended FX history (plus EUR from introduction). */
/** Matches `fx-*-cad-daily` entries in datasets.mjs */
export const FX_CURRENCY_CODES = [
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "CNY",
  "AUD",
  "CHF",
  "NZD",
  "SEK",
  "NOK",
  "HKD",
  "SGD",
  "INR",
  "KRW",
  "MXN",
  "BRL",
  "ZAR",
];

function fxParentId(code) {
  return `fx-${code.toLowerCase()}-cad-daily`;
}

/** @type {Array<Record<string, unknown>>} */
const STATIC_EXPORTS = [
  {
    id: "calc-ff-us-broad-market-monthly",
    parentDatasetId: "ff-us-broad-market-monthly",
    kind: "monthly_returns",
    category: "equities",
    nameEn: "US broad-market monthly total return (Kenneth French research)",
    researchNotCommercial: true,
  },
  {
    id: "calc-ff-us-broad-market-annual",
    parentDatasetId: "ff-us-broad-market-monthly",
    kind: "annual_returns",
    category: "equities",
    nameEn: "US broad-market annual total return (geometric from monthly, complete years)",
    researchNotCommercial: true,
  },
  {
    id: "calc-ff-us-risk-free-monthly",
    parentDatasetId: "ff-us-risk-free-monthly",
    kind: "monthly_returns",
    category: "interest_rates",
    nameEn: "US monthly risk-free return (Kenneth French RF)",
    unitsNote: "Realized monthly cash return proxy from French RF series, not an annualized yield.",
  },
  {
    id: "calc-ff-us-risk-free-annual",
    parentDatasetId: "ff-us-risk-free-monthly",
    kind: "annual_returns",
    category: "interest_rates",
    nameEn: "US annual risk-free return (geometric from monthly, complete years)",
  },
  {
    id: "calc-cpi-canada-monthly-index",
    parentDatasetId: "cpi-canada-all-items-monthly",
    kind: "monthly_index",
    category: "inflation",
    nameEn: "Canada all-items CPI index (monthly, NSA)",
  },
  {
    id: "calc-cpi-canada-annual-index",
    parentDatasetId: "cpi-canada-all-items-monthly",
    kind: "annual_index",
    category: "inflation",
    nameEn: "Canada annual average CPI index",
  },
  {
    id: "calc-cpi-canada-monthly-inflation",
    parentDatasetId: "cpi-canada-all-items-monthly",
    kind: "monthly_inflation",
    category: "inflation",
    nameEn: "Canada month-over-month inflation (derived from CPI levels)",
  },
  {
    id: "calc-cpi-usa-monthly-index",
    parentDatasetId: "cpi-usa-all-items-monthly",
    kind: "monthly_index",
    category: "inflation",
    nameEn: "US all-items CPI index (monthly, NSA)",
  },
  {
    id: "calc-cpi-usa-annual-index",
    parentDatasetId: "cpi-usa-all-items-monthly",
    kind: "annual_index",
    category: "inflation",
    nameEn: "US annual average CPI index",
  },
  {
    id: "calc-cpi-usa-monthly-inflation",
    parentDatasetId: "cpi-usa-all-items-monthly",
    kind: "monthly_inflation",
    category: "inflation",
    nameEn: "US month-over-month inflation (derived from CPI levels)",
  },
  {
    id: "calc-boc-tbill-3m-month-end-yield",
    parentDatasetId: "boc-tbill-3m-yield-daily",
    kind: "monthly_yield",
    category: "interest_rates",
    nameEn: "Canada 3-month T-bill month-end annualized yield",
    notHoldingPeriodReturn: true,
  },
  {
    id: "calc-fred-us-treasury-10y-month-end-yield",
    parentDatasetId: "fred-us-treasury-10y-yield-daily",
    kind: "monthly_yield",
    category: "interest_rates",
    nameEn: "US 10-year Treasury month-end annualized yield",
    notHoldingPeriodReturn: true,
  },
  {
    id: "calc-market-index-sp500-monthly",
    kind: "external_market_index",
    category: "equities",
    nameEn: "S&P 500 total return index (commercial), monthly",
    externalAssetPath: "assets/data/market-indexes/sp500/monthly-total-returns.json",
    externalRegistryId: "sp500",
    commercialIndex: true,
  },
  {
    id: "calc-market-index-sp500-annual",
    kind: "external_market_index",
    category: "equities",
    nameEn: "S&P 500 total return index (commercial), annual",
    externalAssetPath: "assets/data/market-indexes/sp500/annual-total-returns.json",
    externalRegistryId: "sp500",
    commercialIndex: true,
  },
];

function fxExportsForCurrency(code) {
  const parent = fxParentId(code);
  const label = code;
  return [
    {
      id: `calc-fx-${code.toLowerCase()}-month-end`,
      parentDatasetId: parent,
      kind: "fx_month_end",
      category: "foreign_exchange",
      nameEn: `${label}/CAD completed month-end spot (CAD per 1 ${label})`,
      currencyQuote: `${code}/CAD`,
    },
    {
      id: `calc-fx-${code.toLowerCase()}-month-avg`,
      parentDatasetId: parent,
      kind: "fx_month_avg",
      category: "foreign_exchange",
      nameEn: `${label}/CAD completed monthly average (CAD per 1 ${label})`,
      currencyQuote: `${code}/CAD`,
    },
    {
      id: `calc-fx-${code.toLowerCase()}-year-end`,
      parentDatasetId: parent,
      kind: "fx_year_end",
      category: "foreign_exchange",
      nameEn: `${label}/CAD completed calendar year-end spot`,
      currencyQuote: `${code}/CAD`,
    },
    {
      id: `calc-fx-${code.toLowerCase()}-year-avg`,
      parentDatasetId: parent,
      kind: "fx_year_avg",
      category: "foreign_exchange",
      nameEn: `${label}/CAD completed calendar-year average spot`,
      currencyQuote: `${code}/CAD`,
    },
    {
      id: `calc-fx-${code.toLowerCase()}-daily`,
      parentDatasetId: parent,
      kind: "fx_daily",
      category: "foreign_exchange",
      nameEn: `${label}/CAD daily indicative spot observations only`,
      currencyQuote: `${code}/CAD`,
      mixedFrequencyParent: true,
    },
  ];
}

/** @type {Array<Record<string, unknown>>} */
export const CALCULATOR_EXPORT_DEFINITIONS = [
  ...STATIC_EXPORTS,
  ...FX_CURRENCY_CODES.flatMap(fxExportsForCurrency),
];

export function getCalculatorExportDefinition(exportId) {
  return CALCULATOR_EXPORT_DEFINITIONS.find((row) => row.id === exportId) ?? null;
}