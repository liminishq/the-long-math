/**
 * Pure corporate tax calculation engine
 * No DOM dependencies - deterministic, unit-testable
 *
 * Rate resolution is delegated to corporate.rates.js so CCPC and
 * sole-proprietor consumers share one statutory pathway.
 */

import { getFederalCorporateData, getProvincialCorporateData, getLoadedCorporateYear } from './corporate.data.js';
import { resolveCorporateTaxRates } from './corporate.rates.js';

function taxOnIncome(taxableIncome, sbdLimit, sbdRate, generalRate) {
  const brackets = [];
  if (taxableIncome <= sbdLimit) {
    const tax = taxableIncome * sbdRate;
    brackets.push({
      type: 'SBD',
      threshold: 0,
      rate: sbdRate,
      incomeInBracket: taxableIncome,
      tax
    });
    return { tax, brackets };
  }

  const sbdIncome = sbdLimit;
  const sbdTax = sbdIncome * sbdRate;
  brackets.push({
    type: 'SBD',
    threshold: 0,
    rate: sbdRate,
    incomeInBracket: sbdIncome,
    tax: sbdTax
  });

  const generalIncome = taxableIncome - sbdLimit;
  const generalTax = generalIncome * generalRate;
  brackets.push({
    type: 'General',
    threshold: sbdLimit,
    rate: generalRate,
    incomeInBracket: generalIncome,
    tax: generalTax
  });

  return { tax: sbdTax + generalTax, brackets };
}

/**
 * Calculate corporate tax using SBD and general rate brackets
 * @param {number} taxableIncome - Corporate taxable income
 * @param {string} province - Province code
 * @param {{ taxationYearStartDate?: string }} opts
 * @returns {Object} Corporate tax breakdown
 */
export function calculateCorporateTax(taxableIncome, province, opts = {}) {
  const income = Number(taxableIncome);
  // Public boundary: non-finite or negative taxable income is treated as $0.
  taxableIncome = Number.isFinite(income) && income >= 0 ? income : 0;

  const federal = getFederalCorporateData();
  const prov = getProvincialCorporateData(province);
  const resolved = resolveCorporateTaxRates({
    federal,
    provincial: prov,
    taxationYearStartDate: opts.taxationYearStartDate,
    tableYear: getLoadedCorporateYear()
  });

  const federalSbdLimit = resolved.federal.sbdLimit;
  const provincialSbdLimit = resolved.provincial.sbdLimit || federalSbdLimit;
  const federalCalc = taxOnIncome(
    taxableIncome,
    federalSbdLimit,
    resolved.federal.sbdRate,
    resolved.federal.generalRate
  );
  const provincialCalc = taxOnIncome(
    taxableIncome,
    provincialSbdLimit,
    resolved.provincial.sbdRate,
    resolved.provincial.generalRate
  );

  const federalTax = federalCalc.tax;
  const provincialTax = provincialCalc.tax;
  const totalCorporateTax = federalTax + provincialTax;
  const afterTaxCash = taxableIncome - totalCorporateTax;

  return {
    taxableIncome,
    federalTax,
    provincialTax,
    totalCorporateTax,
    afterTaxCash,
    retainedEarnings: afterTaxCash,
    taxationYear: {
      startDate: resolved.taxationYear.startDate,
      endDate: resolved.taxationYear.endDate,
      days: resolved.taxationYear.days,
      assumedDefaultStart: resolved.taxationYear.assumedDefaultStart,
      assumedFullYearMonths: 12,
      shortTaxationYearsSupported: false
    },
    resolvedRates: {
      federalSbdRate: resolved.federal.sbdRate,
      federalGeneralRate: resolved.federal.generalRate,
      provincialSbdRate: resolved.provincial.sbdRate,
      provincialGeneralRate: resolved.provincial.generalRate,
      provincialConvention: resolved.provincial.convention,
      provincialSegments: resolved.provincial.segments
    },
    breakdown: {
      federal: {
        brackets: federalCalc.brackets,
        totalTax: federalTax,
        sbdLimit: federalSbdLimit
      },
      provincial: {
        brackets: provincialCalc.brackets,
        totalTax: provincialTax,
        sbdLimit: provincialSbdLimit
      }
    }
  };
}

export {
  resolveCorporateTaxRates,
  resolveTaxationYear,
  resolveCorporateDataYearFromStartDate,
  assertSupportedCorporateStartDate,
  SUPPORTED_CORPORATE_START_MIN,
  SUPPORTED_CORPORATE_START_MAX,
  SUPPORTED_CORPORATE_TABLE_YEARS
} from './corporate.rates.js';
