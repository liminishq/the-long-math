import { isOfficialTaxYear, defaultOfficialTaxYear } from "../canada-income-tax/js/tax.indexation.js";
import { normalizeProvince } from "../canada-income-tax/js/tax.data.js";

export const RRSP_REFUND_SHARE_VERSION = "1";

function paramGet(params, key) {
  if (!params) return null;
  if (typeof params.get === "function") {
    return typeof params.has === "function" && !params.has(key) ? null : params.get(key);
  }
  return null;
}

function numOrNull(raw) {
  if (raw == null || String(raw).trim() === "") return null;
  const n = Number(String(raw).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function buildRrspRefundShareScenario(inputs) {
  const scenario = { v: RRSP_REFUND_SHARE_VERSION };
  const year = Number(inputs.taxYear);
  if (isOfficialTaxYear(year)) scenario.year = year;
  const prov = normalizeProvince(inputs.province);
  if (prov) scenario.prov = prov;
  const fields = [
    ["pei", "priorEarnedIncome"],
    ["room", "unusedRoom"],
    ["plan", "plannedContribution"],
    ["taxInc", "taxableBefore"],
    ["pa", "pa"],
    ["par", "par"],
    ["pspa", "pspa"],
    ["craLim", "craLimit"],
  ];
  fields.forEach(([key, field]) => {
    const n = numOrNull(inputs[field]);
    if (n != null && n !== 0) scenario[key] = n;
  });
  if (inputs.craOverrideEnabled) scenario.craOvr = "1";
  return scenario;
}

export function parseRrspRefundShareQuery(params) {
  if (
    !["v", "year", "prov", "pei", "plan", "taxInc"].some((k) => paramGet(params, k) != null)
  ) {
    return null;
  }
  const year = Number.parseInt(paramGet(params, "year") || "", 10);
  const out = {};
  if (Number.isFinite(year) && isOfficialTaxYear(year)) out.taxYear = String(year);
  const prov = paramGet(params, "prov") || paramGet(params, "province");
  if (prov) {
    const code = normalizeProvince(prov);
    if (code) out.province = code;
  }
  const map = {
    pei: "priorEarnedIncome",
    room: "unusedRoom",
    plan: "plannedContribution",
    taxInc: "taxableBefore",
    pa: "pa",
    par: "par",
    pspa: "pspa",
    craLim: "craLimit",
  };
  Object.entries(map).forEach(([key, field]) => {
    const n = numOrNull(paramGet(params, key));
    if (n != null) out[field] = n;
  });
  out.craOverrideEnabled = paramGet(params, "craOvr") === "1";
  return out;
}

export function defaultRrspRefundTaxYear() {
  return defaultOfficialTaxYear();
}