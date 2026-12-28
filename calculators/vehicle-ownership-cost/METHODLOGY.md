# Vehicle ownership cost — mathematical methodology (V1)

## Conventions

### Payment frequency

| Frequency      | Payments per year (m) |
|----------------|----------------------:|
| Weekly         | 52                    |
| Biweekly       | 26                    |
| Semi-monthly   | 24                    |
| Monthly        | 12                    |

**Average monthly equivalent** (presentation only):

\[
P_{\text{monthly equiv}} = P_{\text{period}} \times \frac{m}{12}
\]

Example D: \$450 biweekly → \$450 × 26 ÷ 12 = **\$975**/month.

Biweekly (every 14 days, 26/year) is **not** semi-monthly (24/year).

### Loan interest

V1 uses a standard fixed-rate amortizing loan:

- Nominal annual rate \(r\) (percent), periodic rate \(i = r/100 \div m\).
- Number of payments \(N = \mathrm{round}(\text{termMonths} \times m / 12)\).
- Payment ( \(r>0\) ): \(P = L \times \dfrac{i(1+i)^N}{(1+i)^N - 1}\); at \(r=0\): \(P = L/N\).

Payment \(k\) occurs at month \(k \times 12/m\) from purchase (month 0 = signing). If the last regular date would fall beyond maturity, place that payment at the stated term to preserve the rounded count. Interest uses the standard periodic rate for each installment, including the last; exact dealer dates and daily interest are not modeled. Only payments through the horizon count; the modeled balance is after the last counted payment.

**Not** the Canadian mortgage semi-annual compounding convention — typical retail auto finance quotes are modeled as nominal rate at the payment frequency.

With a quote within \$0.50 of the modeled payment, the model caps overpayment and adjusts the last installment to clear the balance. A change of more than half a cent is flagged. If the quote differs by more than \$0.50, confirm a verified balance and the level quoted payment schedule for that horizon. The quote must reconcile with the tax-inclusive principal; at or after maturity an ordinary loan must have no remaining balance. A verified schedule that differs from modeled amortization uses the actual quoted payment count and balance without showing modeled interest. A change to the loan inputs or horizon makes a saved confirmation stale. A resale estimate entered for a different horizon is flagged, not automatically changed.

### Trade-in equity

\[
\text{equity} = \text{allowance} - \text{outstanding debt}
\]

Positive equity is **economic value contributed** (counts toward initial economic outlay). Negative equity increases amount financed (or cash due) and is not double-counted with allowance.

### Taxes (V1)

Quotes must be marked tax-inclusive or tax-exclusive. For tax-exclusive quotes, enter an effective rate or the actual manual tax amount (zero is valid). Manual tax is the total purchase tax for a purchase and the tax **per quoted payment** for a lease. Signing charges and separate cash fees are entered tax-inclusive. Rate-based tax applies to the purchase subtotal or periodic lease payment; no scenario-level taxable-base override is supported. Enter actual tax manually for a different base or trade-in treatment. A financing quote must cover the tax-inclusive loan principal.

### Purchased vehicles — net ownership cost

\[
\text{Net cost} = \text{initial economic outlay} + \text{contract payments in horizon} + \text{operating} - \text{ending net equity}
\]

\[
\text{Ending net equity} = \text{resale value} - \text{remaining loan balance}
\]

\[
\text{Initial economic outlay} = \text{initial cash expenditure} + \max(0, \text{trade-in equity})
\]

(Initial cash expenditure excludes loan principal; it is out-of-pocket cash at signing.)

### Cash purchase

No contractual payments. Net cost \(=\) initial economic outlay \(+\) operating \(-\) resale.

An optional all-in signing total is actual cash after trade, not an additional expense. For cash purchases it must cover the entire post-trade cost plus separate signing fees. For financed purchases it must reconcile with cash down and separate signing fees; only cash down reduces principal. Enter fees separately only if they are not in the vehicle subtotal. For a financed total without explicit down, the remainder after stated fees is treated as down; if the payment schedule is inconsistent, specify the breakdown. Legacy debt rolled into a purchase increases the amount due or financed once.

### Lease (V1)

Assume return at contractual maturity; lease term must equal comparison horizon for a complete ownership-cost comparison.

\[
\text{Net cost} = \text{initial economic outlay} + \text{lease payments after signing} + \text{operating} + \text{return charges} - \text{refundable deposits returned}
\]

**V1 uses dealer-quoted lease payments only.** Residual-based payment derivation is not implemented. Do not treat lease residual as lessee equity.

**At signing:** add non-refundable fees, refundable deposits, any first payment due that day, and legacy debt marked paid at signing. Use dealer figures after trade; positive trade equity applied to the quote is contributed economic value, not signing cash. If legacy debt is rolled into the quoted payments, do not add it again. An all-in signing total must reconcile with these items; explicitly specify any deposit (including zero) if part of the total is unexplained. A first payment at signing is at month zero, with the remaining payments at regular intervals (monthly: 0 through \(N-1\)); otherwise any last payment falling beyond the contract term is brought forward to maturity. The payment totals shown include all installments; the first payment is not added again to net cost.

### Operating expenses

Global annual assumptions (insurance, maintenance, other, fuel from km × consumption × price) may be overridden per scenario, including with zero. Shared fuel needs all three inputs or none. Operating costs are spread evenly monthly over the comparison horizon.

### Discounting (optional)

Annual effective discount rate \(d\) (default 0, must be greater than −100%). Monthly rate \(d_m = (1+d)^{1/12}-1\). NPV sums each flow at its modeled month index, including any noncash trade equity at signing. Ranking is always nominal, even when NPV is shown. Terms and comparison horizons are whole months, up to 600.

### Break-even resale (V1)

For a financed or cash **purchase** scenario \(B\), solve resale value \(S\) such that net ownership cost matches a valid reference scenario \(R\), holding other inputs fixed:

\[
\text{cost}_B(S) = \text{cost}_R
\]

For financed purchases, higher \(S\) increases ending equity linearly (holding balance fixed).