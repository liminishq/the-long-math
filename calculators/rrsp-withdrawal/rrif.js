/**
 * RRSP maturity and RRIF minimum-withdrawal rules.
 *
 * Official sources:
 * - RRSP must be matured by 31 December of the year the annuitant turns 71.
 *   CRA: "Options for your own RRSPs"
 *   https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/rrsps-related-plans/rrsp-options-when-you-turn-71/options-your-rrsps.html
 * - No RRIF minimum in the year the fund is established (ITA 146.3; CRA IC78-18R7 para. 10).
 * - Thereafter: FMV at the beginning of the year × prescribed factor.
 *   CRA: "Minimum amount from a RRIF"
 *   https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/completing-slips-summaries/t4rsp-t4rif-information-returns/payments/minimum-amount-a-rrif.html
 * - Prescribed factors: Income Tax Regulations s. 7308; CRA chart (all other RRIFs).
 *   https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/completing-slips-summaries/t4rsp-t4rif-information-returns/payments/chart-prescribed-factors.html
 *
 * V1 uses the individual's own age. Spouse-age election is not modelled.
 */

/** Latest age at which an RRSP may still exist; convert by 31 Dec of this year. */
export const RRSP_MATURITY_AGE = 71;

/**
 * CRA "all other RRIFs" column (post-1992 / non-qualifying). Ages 71–94.
 * Age 95 or older is 0.2000.
 */
export const RRIF_FACTORS_ALL_OTHER = Object.freeze({
  71: 0.0528,
  72: 0.054,
  73: 0.0553,
  74: 0.0567,
  75: 0.0582,
  76: 0.0598,
  77: 0.0617,
  78: 0.0636,
  79: 0.0658,
  80: 0.0682,
  81: 0.0708,
  82: 0.0738,
  83: 0.0771,
  84: 0.0808,
  85: 0.0851,
  86: 0.0899,
  87: 0.0955,
  88: 0.1021,
  89: 0.1099,
  90: 0.1192,
  91: 0.1306,
  92: 0.1449,
  93: 0.1634,
  94: 0.1879
});

export const RRIF_FACTOR_AGE_95_PLUS = 0.2;

/**
 * Prescribed RRIF factor for the annuitant's age at the beginning of the year.
 * Ages 70 and under: 1 / (90 − age). Age 95+: 20%.
 */
export function rrifPrescribedFactor(age) {
  const years = Math.floor(Number(age));
  if (!Number.isFinite(years) || years < 0) return 0;
  if (years <= 70) {
    const denom = 90 - years;
    return denom > 0 ? 1 / denom : 1;
  }
  if (years >= 95) return RRIF_FACTOR_AGE_95_PLUS;
  return RRIF_FACTORS_ALL_OTHER[years] ?? RRIF_FACTOR_AGE_95_PLUS;
}

/**
 * V1 conversion rule: convert at the latest permitted date unless the projection
 * already starts after that date (in which case the account is already a RRIF).
 */
export function rrifEstablishmentAge(startAge) {
  const start = Math.floor(Number(startAge));
  if (start > RRSP_MATURITY_AGE) return start - 1;
  return RRSP_MATURITY_AGE;
}

export function accountTypeAtAge(age, startAge) {
  const years = Math.floor(Number(age));
  const established = rrifEstablishmentAge(startAge);
  if (years > established) return "RRIF";
  if (years === established) return "RRSP-to-RRIF";
  return "RRSP";
}

/**
 * Required minimum for the year. Zero in the RRIF establishment year and while
 * the account is still an RRSP. Uses beginning-of-year (opening) balance.
 */
export function rrifMinimumWithdrawal(openingBalance, age, startAge) {
  const opening = Math.max(0, Number(openingBalance) || 0);
  const years = Math.floor(Number(age));
  const established = rrifEstablishmentAge(startAge);
  if (years <= established) return 0;
  return opening * rrifPrescribedFactor(years);
}

export function isRrifMinimumYear(age, startAge) {
  return Math.floor(Number(age)) > rrifEstablishmentAge(startAge);
}
