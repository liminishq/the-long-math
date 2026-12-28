/**
 * Corporate tax data loading and normalization module
 * Loads corporate tax data from JSON files and provides normalized access
 */

let federalCorporateData = null;
let provincesCorporateData = null;
let loadedCorporateYear = null;

const SUPPORTED_CORPORATE_TABLE_YEARS = [2025, 2026];

/**
 * Fetch corporate tax tables without mutating the loaded snapshot.
 * Callers that race year/date changes should apply the snapshot only after
 * confirming the request is still current.
 * @param {number} year - Corporate table year selected from the fiscal start date
 * @returns {Promise<Object>}
 */
export async function fetchCorporateTaxData(year) {
  const y = Number(year);
  if (!SUPPORTED_CORPORATE_TABLE_YEARS.includes(y)) {
    throw new Error(`Unsupported corporate tax table year: ${year}`);
  }
  try {
    const [federal, provinces] = await Promise.all([
      fetch(`data/${y}/federal-corporate.json`).then(r => r.json()),
      fetch(`data/${y}/provinces-corporate.json`).then(r => r.json())
    ]);
    return { federal, provinces, year: y };
  } catch (error) {
    console.error('Error loading corporate tax data:', error);
    throw new Error(`Failed to load corporate tax data for year ${year}`);
  }
}

/**
 * Load all corporate tax data files for a given year
 * @param {number} year - The tax year
 * @returns {Promise<Object>} Object containing all loaded data
 */
export async function loadCorporateTaxData(year) {
  const snapshot = await fetchCorporateTaxData(year);
  applyCorporateTaxDataSnapshot(snapshot);
  return {
    federal: federalCorporateData,
    provinces: provincesCorporateData,
    year: loadedCorporateYear
  };
}

/**
 * Get federal corporate tax data
 * @returns {Object} Federal corporate tax data
 */
export function getFederalCorporateData() {
  if (!federalCorporateData) {
    throw new Error('Corporate tax data not loaded. Call loadCorporateTaxData() first.');
  }
  return federalCorporateData;
}

/**
 * Get provincial/territorial corporate tax data
 * @param {string} province - Province code (e.g., 'ON', 'BC')
 * @returns {Object} Provincial corporate tax data
 */
export function getProvincialCorporateData(province) {
  if (!provincesCorporateData) {
    throw new Error('Corporate tax data not loaded. Call loadCorporateTaxData() first.');
  }
  if (!provincesCorporateData[province]) {
    throw new Error(`Province ${province} not found in corporate tax data`);
  }
  return provincesCorporateData[province];
}

/**
 * Inject corporate tax tables without fetch (automated tests).
 * @param {{ federal: object, provinces: object }} snapshot
 */
export function applyCorporateTaxDataSnapshot(snapshot) {
  federalCorporateData = snapshot.federal;
  provincesCorporateData = snapshot.provinces;
  loadedCorporateYear = Number(snapshot.year ?? snapshot.federal?.year) || null;
}

/**
 * Table year currently loaded. Used when a taxation-year start date is omitted.
 * @returns {number|null}
 */
export function getLoadedCorporateYear() {
  return loadedCorporateYear;
}
