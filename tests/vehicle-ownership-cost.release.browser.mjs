/**
 * Focused UI regressions, run in Chrome on the locally served calculator page
 * (not a Node test or a replacement for the independent audit).
 * Import this module in the calculator tab and call runReleaseChecks(), then
 * reload the page and call runReloadChecks(). Repeat at desktop and 390px.
 * The checks reset and write localStorage; use a test origin.
 */

const $ = (id) => document.getElementById(id);
const key = "tlm_vehicle_ownership_cost_v1";
const marker = '<b id="audit-marker">Test</b>';
const value = (i, field) => $(`sc_${i}_${field}`).value;
const tab = (i) => document.querySelectorAll(".scenario-tab")[i].click();
const visible = (el) => !!el?.getClientRects().length;

function set(id, next) {
  const el = $(id);
  el.value = next;
  el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
}

const field = (i, name, next) => set(`sc_${i}_${name}`, next);
const tax = (i) => ["tax_included", "tax_manual", "tax_rate"].map((name) => value(i, name));
const row = (label) => Array.from($("comparison_table").tBodies[0].rows)
  .find((tr) => tr.cells[0].textContent.startsWith(label));
const metric = (label, i = 0) => row(label)?.cells[i + 1]?.textContent;
const cost = (i = 0) => metric("Total net ownership cost", i);
const pv = (i) => metric("Discounted net ownership cost", i);
const ranked = () => !!(row("vs lowest") || $("comparison_table").querySelector(".lowest-cost"));
const defaults = () => [cost(), cost(1), metric("Remaining loan balance")];

function reset() {
  const confirm = window.confirm;
  try {
    window.confirm = () => true;
    $("reset_btn").click();
  } finally {
    window.confirm = confirm;
  }
}

function checks() {
  const results = [];
  return {
    check(group, name, expected, actual) {
      results.push({ group, name, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });
    },
    report() {
      return {
        width: innerWidth,
        passed: results.filter((r) => r.pass).length,
        failed: results.filter((r) => !r.pass).length,
        results,
      };
    },
  };
}

export function runReleaseChecks() {
  const { check, report } = checks();
  reset();
  check("existing", "Default finance, lease, and remaining loan balance",
    ["$12,000", "$15,400", "$12,000"], defaults());
  check("existing", "No horizontal page overflow", true, document.documentElement.scrollWidth <= innerWidth);

  field(0, "tax_included", "excluded");
  field(0, "tax_rate", "13");
  field(0, "tax_manual", "3900");
  field(0, "payment", "565");
  check("targeted", "A: starting financed purchase", "$15,900", cost());
  field(0, "type", "lease");
  field(0, "payment", "400");
  field(0, "term_months", "36");
  const note = $("sc_0_tax_included_note");
  check("targeted", "A: lease resets amount and inclusion, preserves rate, and immediately blocks ranking",
    [["unknown", "", "13"], "—", false, true],
    [tax(0), cost(), ranked(), visible(note) && /reconfirm/.test(note.textContent)]);
  field(0, "tax_included", "excluded");
  field(0, "tax_rate", "13");
  check("targeted", "A: reconfirmed lease (no inherited $154,800 result)",
    ["$452.00 monthly", "$16,272", true], [metric("Contractual payment"), cost(), ranked()]);

  field(0, "tax_rate", "7");
  field(0, "tax_manual", "52");
  check("targeted", "B: starting lease with $52 manual tax per payment", "$16,272", cost());
  field(0, "type", "cash");
  check("targeted", "B: purchase resets amount and inclusion, preserves rate, and blocks ranking",
    [["unknown", "", "7"], "—", false], [tax(0), cost(), ranked()]);
  field(0, "tax_included", "excluded");
  field(0, "tax_manual", "3900");
  check("targeted", "B: reconfirmed $30k cash purchase with $18k resale",
    "$15,900", cost());

  field(0, "type", "finance");
  field(0, "term_months", "60");
  field(0, "payment", "565");
  check("targeted", "C: cash to finance preserves purchase tax",
    [["excluded", "3900", "7"], "$15,900", "$13,560"], [tax(0), cost(), metric("Remaining loan balance")]);
  field(0, "type", "cash");
  field(0, "type", "cash"); // a change event with the same value isn't a transition
  check("targeted", "C: finance to cash and same-type change preserve purchase tax",
    [["excluded", "3900", "7"], "$15,900"], [tax(0), cost()]);

  tab(1);
  field(1, "tax_included", "excluded");
  field(1, "tax_manual", "52");
  tab(0);
  set("comparison_horizon", "36");
  check("targeted", "Tab switches and ordinary recalculation preserve both tax treatments",
    [["excluded", "3900", "7"], ["excluded", "52", ""]], [tax(0), tax(1)]);
  tab(1);
  $("duplicate_scenario_btn").click();
  check("targeted", "Duplication preserves manual lease tax and calculated cost",
    [["excluded", "52", ""], "$17,272"], [tax(2), cost(2)]);
  $("delete_scenario_btn").click();
  check("existing", "Deleting the duplicate preserves the originals", ["$15,900", "$17,272", 2],
    [cost(), cost(1), document.querySelectorAll(".scenario-tab").length]);

  reset();
  const notice = $("trade_in_notice");
  const shown = () => visible(notice);
  const noticeText = () => notice?.textContent ?? "";
  field(1, "trade_allowance", "0.00");
  field(1, "trade_debt", "0");
  check("targeted", "Blank trade inputs equal explicit zero", [false, true], [shown(), ranked()]);
  field(0, "payment", "");
  field(0, "trade_allowance", "5,000");
  check("targeted", "Different dealer allowances warn without changing valid ranking or purchase cost",
    [true, true, false, true, "$12,000"],
    [shown(), noticeText().includes("dealer trade-in allowances"), noticeText().includes("existing vehicle debts"), ranked(), cost()]);
  check("existing", "Positive trade equity is still included in initial economic outlay",
    ["$5,000", "$5,000"], [metric("Trade equity contributed"), metric("Initial economic outlay")]);
  field(1, "trade_allowance", "5000.00");
  check("targeted", "Equivalent formatted allowance values remove the notice",
    [false, "$20,400"], [shown(), cost(1)]);
  field(0, "trade_debt", "1000");
  check("targeted", "Different outstanding debt is flagged separately and remains nonblocking",
    [true, true, false, true, true],
    [shown(), noticeText().includes("existing vehicle debts"), noticeText().includes("dealer trade-in allowances"),
      noticeText().includes("intentional"), ranked()]);
  field(1, "trade_allowance", "4000");
  check("targeted", "Simultaneous allowance and debt differences are disclosed",
    [true, true], [shown(), noticeText().includes("dealer trade-in allowances and existing vehicle debts")]);
  field(1, "trade_allowance", "5,000.00");
  field(1, "trade_debt", "1,000.00");
  check("targeted", "Matching normalized trade inputs clear the visible notice",
    [false, true], [shown(), ranked()]);

  reset();
  field(0, "payment", "");
  field(0, "trade_debt", "5000");
  field(1, "trade_debt", "5000");
  field(1, "lease_neg_eq", "paid_at_signing");
  check("existing", "Negative equity is counted once for purchase and lease",
    ["$17,000", "$20,400", "$5,000", "$6,000", false],
    [cost(), cost(1), metric("Legacy trade debt shortfall"), metric("Initial cash expenditure", 1), shown()]);
  field(1, "lease_neg_eq", "in_quote");
  check("existing", "Lease debt already rolled into the quote is not added again", "$15,400", cost(1));

  reset();
  set("discount_rate", "8");
  field(1, "lease_upfront", "");
  $("sc_1_first_in_upfront").click();
  const leasePrice = () => [metric("Vehicle price / cap cost", 1), cost(1), pv(1), metric("Ending net vehicle equity", 1)];
  check("targeted", "Missing lease price is a dash; payment at signing gives the annuity-due PV",
    ["—", "$14,400", "$12,899.80", "$0"], leasePrice());
  field(1, "purchase_price", "30000");
  check("targeted", "Quick lease cap cost is informational",
    ["$30,000", "$14,400", "$12,899.80", "$0"], leasePrice());
  field(1, "purchase_price", "45500");
  check("targeted", "Changing cap cost alone leaves lease economics unchanged",
    ["$45,500", "$14,400", "$12,899.80", "$0"], leasePrice());
  $("sc_1_mode_detailed").click();
  check("targeted", "A missing active detailed price does not reuse the quick price",
    ["—", "$14,400", "$12,899.80", "$0"], leasePrice());
  field(1, "negotiated_price", "42000");
  field(1, "fees", "500");
  check("targeted", "Detailed lease shows the entered negotiated price, not a derived amount",
    ["$42,000", "$14,400", "$12,899.80", "$0"], leasePrice());
  field(1, "lease_upfront", "500");
  field(1, "lease_deposit", "1000");
  check("existing", "Refundable $1,000 deposit is included at signing but cancels in nominal cost",
    ["$1,900", "$14,900"], [metric("Initial cash expenditure", 1), cost(1)]);

  reset();
  set("annual_km", "20000");
  set("fuel_l100", "10");
  set("fuel_price", "1.5");
  field(0, "ovr_fuel", "0");
  check("existing", "Explicit zero fuel override beats shared $9,000 fuel",
    ["$0", "$9,000", "$12,000"], [metric("Total operating expenses"), metric("Total operating expenses", 1), cost()]);
  field(0, "payment", "600");
  field(0, "manual_balance", "9000");
  check("existing", "Manual balance blocks before confirmation", ["—", false], [cost(), ranked()]);
  document.querySelector(".confirm-balance").click();
  check("existing", "Confirmed manual balance uses quoted schedule", ["$9,000", "$12,600"], [metric("Remaining loan balance"), cost()]);
  set("comparison_horizon", "24");
  check("existing", "Changing the horizon invalidates manual balance and removes rankings",
    ["—", false, true], [cost(), ranked(), $("blocking_messages").textContent.includes("Confirm the verified loan balance")]);

  reset();
  field(0, "name", marker);
  check("existing", "Scenario name renders literally in both tab and table",
    [false, marker, true], [!!$("audit-marker"), document.querySelector(".scenario-tab").textContent,
      $("comparison_table").tHead.textContent.includes(marker)]);
  field(0, "tax_included", "excluded");
  field(0, "tax_manual", "3900");
  field(0, "payment", "565");
  field(1, "tax_included", "excluded");
  field(1, "tax_manual", "52");
  const saved = JSON.parse(localStorage.getItem(key) || "{}");
  check("targeted", "Saved purchase and lease tax remain in their separate units",
    [true, "3900", "52"], [saved.scenarios?.every((sc) => sc.taxesIncludedInQuotes === false),
      saved.scenarios?.[0].taxAmountManual, saved.scenarios?.[1].taxAmountManual]);
  return report();
}

export function runReloadChecks() {
  const { check, report } = checks();
  check("targeted", "Reload restores both valid tax treatments without a type reset",
    [["excluded", "3900", ""], ["excluded", "52", ""], "$15,900", "$17,272", true],
    [tax(0), tax(1), cost(), cost(1), ranked()]);
  check("existing", "Reload restores the scenario name as literal text",
    [marker, false], [value(0, "name"), !!$("audit-marker")]);
  reset();
  check("existing", "Reset removes storage and restores the default examples",
    [null, "$12,000", "$15,400", "$12,000"], [localStorage.getItem(key), ...defaults()]);
  return report();
}
