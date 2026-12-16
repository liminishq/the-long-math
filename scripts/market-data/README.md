# Historical market-index data

This subsystem produces reusable monthly total-return assets for The Long Math. It does not contain calculator UI.

## Canonical data flow

1. **Provider source file** — retained privately and subject to the provider's licence.
2. **Imported source observations** — `scripts/market-data/work/{indexId}/raw-observations.json`; selected source dates and values plus provenance and a SHA-256 digest.
3. **Normalized source data** — `scripts/market-data/work/{indexId}/normalized-source.json`; one final available observation per `YYYY-MM`.
4. **TLM-derived monthly returns** — `assets/data/market-indexes/{indexId}/monthly-total-returns.json`; the public master asset.
5. **Generated annual returns** — `assets/data/market-indexes/{indexId}/annual-total-returns.json`; generated only for complete January–December years.

Provider files and working observations are ignored by Git and are not public assets. Public tools consume derived monthly returns, not provider index levels.

The machine-readable contracts are documented in `scripts/market-data/schemas/market-index-data.schema.json`. The validation script enforces cross-file and chronological rules that JSON Schema alone cannot express.

## Why monthly total returns are the master asset

Monthly observations preserve sequence and support arbitrary holding periods, rolling windows, calendar-year results, and date-aligned inflation calculations. Annual data cannot reconstruct those paths.

The series must be **total return**, meaning dividends or distributions are reinvested. A price-only series omits part of the investor's return and is rejected by the import and validation safeguards.

When the source contains total-return index levels, TLM calculates:

```text
r_t = (I_t / I_(t-1)) - 1
```

When a verified source already contains monthly total returns, those decimal returns pass through without conversion. No deliberate rounding is applied during transformation.

Annual calendar-year returns are generated, never hand-maintained:

```text
R_y = product(1 + r_m) - 1
```

The generator emits a year only when all 12 months from January through December exist. A partial launch year is not represented as a full-year return.

## Month-end and date-range rules

Dates are normalized to `YYYY-MM`. For daily observations, normalization selects the final available trading observation in each calendar month. It does not invent weekend, holiday, or missing-month values.

Each index begins only when the actual named index existed and reliable observations are available. Predecessor, synthetic, estimated, back-tested, and reconstructed pre-launch histories are excluded. Different index launch dates therefore produce different usable ranges.

The S&P 500 is bounded to March 1957 onward. The existing `assets/data/equities_us_tr.json` is not an input to this subsystem because its reconstructed history begins before the named index existed.

## Inflation and real returns

The registry references the site's existing CPI series rather than duplicating them:

- United States indices: `us-cpi`
- Canadian indices: `canada-cpi`
- FTSE 100: `uk-cpi`
- MSCI World and MSCI ACWI: no inflation series; `supportsRealReturns` is `false`

`calculateRealReturn` compounds nominal and inflation returns over identical periods:

```text
1 + real return = (1 + nominal return) / (1 + inflation)
```

For monthly rolling calculations, callers must supply month-keyed CPI returns covering the same months. `returnsFromIndexLevels` can derive those returns from an existing CPI index-level asset. The helper rejects missing or misaligned CPI months. Annual-average CPI files cannot provide exact arbitrary-month inflation adjustment; they should be used only for matching annual periods.

## Import and validation

Copy and complete the templates in `scripts/market-data/templates/`. Keep the provider file outside public asset folders.

```powershell
node scripts/market-data/import-index-data.mjs --profile path/to/import-profile.json
node scripts/market-data/normalize-index-data.mjs --index sp500
node scripts/market-data/derive-monthly-returns.mjs --index sp500 --version 1.0.0
node scripts/market-data/generate-annual-returns.mjs --index sp500
node scripts/market-data/validate-index-data.mjs
node scripts/market-data/validate-index-data.mjs --mark-valid --index sp500
```

The importer requires explicit total-return confirmation and records the source file digest. It supports CSV and JSON, configurable field names and nested JSON record paths, source index levels or source monthly returns, ISO dates, `YYYY-MM`, and `MM/DD/YYYY`.

Validation exits non-zero for malformed or duplicate months, gaps, ordering errors, non-finite returns, inconsistent metadata dates, pre-launch observations, total-return provenance failures, stale generated annual files, compounding mismatches, benchmark differences, and active indices without validated data.

Authoritative known annual returns may be added to `known-annual-return-benchmarks.json`. Do not enter an unverified value merely to satisfy a test.

## Adding another index

1. Add a planned registry entry. Leave unknown launch dates, currency variants, and usable dates `null` rather than guessing.
2. Create the index directory and metadata from the template. Verify the exact total-return variant, currency, launch date, provider, licence, and source reference.
3. Keep `status: "planned"` while importing, normalizing, deriving, and validating.
4. Generate annual returns from the monthly asset.
5. Add authoritative annual benchmarks when available.
6. Run validation and mark the dataset valid.
7. Review the generated files and provenance.
8. Change the registry status to `active` only after the data are present and validated. Active entries are the only entries returned by `getAvailableIndexes()`.

When extending a validated series with a completed calendar year, increment the data version, record the new retrieval date and source digest, regenerate annual returns, rerun validation, and review before reactivation.
