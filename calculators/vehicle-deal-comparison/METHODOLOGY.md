# Vehicle deal comparison — mathematical methodology (V1)

One vehicle, several worksheet offers. Offers are **not ranked**. Each offer is measured to **its own contractual maturity**.

The page starts empty. **Load example worksheet** is a labeled demo, not a typical deal.

## Tax-included inputs

V1 uses quoted tax-included amounts. No provincial tax engine.

## Shared trade-in

\[
\text{equity} = \text{allowance} - \text{outstanding debt}
\]

Cash and finance: amount due \(=\) tax-included price \(-\) equity. Lease: enter signing cash after trade; negative equity is paid at signing or already in the quoted payment.

## Finance

Nominal annual rate \(r\), \(m\) payments per year, \(N = \mathrm{round}(\text{termMonths} \times m / 12)\), \(i = r/m\). Payment at \(r=0\): \(P = L/N\); otherwise the ordinary annuity formula. Not Canadian mortgage semi-annual compounding.

Quoted payment within \$0.50 of modeled: use the quote, remaining balance modeled to \$0 at maturity. Larger gap: cash out uses the quoted payment; remaining balance is not determined.

## Cash out

Sum of signing cash, contractual payments through maturity, lease buyout if selected, return charges, minus deposits returned.

## Terminal value of cash paid

User-entered annual effective rate \(d\) only. Flow \(A\) at month \(t\), grown to maturity \(M\):

\[
\mathrm{TV} = A \times (1+d)^{(M-t)/12}
\]

Cash purchase: \(M=0\), so own-term TV equals cash out. When terms differ, a second line grows every offer to the longest term on the page (still not a ranking).

## Lease

Quoted payments only. **Return:** no ownership; residual is the price to keep it. **Buy:** residual is cash out at term; you own the vehicle.
