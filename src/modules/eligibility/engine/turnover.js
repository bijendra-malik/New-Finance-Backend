/* Working capital — turnover / balance-sheet method. Doc §13. */

const {
  MIN_LOAN,
  WC_ASSESSMENT_PCT,
  creditRefusal,
  holding,
  money,
  roundTo,
} = require("./core");

const WC_MARGIN_PCT = 25;

const turnoverEligibility = (input) => {
  const { product } = input;

  const refusal = creditRefusal(input.creditScore, "Indicative working capital limit");
  if (refusal) return refusal;

  const roi =
    input.roi !== undefined && Number.isFinite(input.roi) && input.roi >= 0 ? input.roi : product.roi;
  const turnover = Math.max(0, input.turnover);
  const pct = input.assessmentPct > 0 ? Math.min(100, input.assessmentPct) : WC_ASSESSMENT_PCT * 100;
  const marginPct = Math.min(
    100,
    Math.max(0, input.marginPct !== undefined ? input.marginPct : WC_MARGIN_PCT),
  );
  const lenderLimit = roundTo(Math.max(0, input.lenderLimit || 0), 1000);
  const existingLimit = roundTo(Math.max(0, input.existingLimit || 0), 1000);

  if (turnover <= 0) {
    return holding(
      "Indicative working capital limit",
      "Projected annual turnover is the starting point for a working-capital limit.",
      ["Use the turnover you expect in the next 12 months, not last year's audited figure."],
      "TURNOVER_MISSING",
    );
  }

  /* Purana "drawingPower" mode bhi workingCapital hi samjha jata hai. */
  const balanceSheetMode = input.mode === "workingCapital" || input.mode === "drawingPower";

  const currentAssets = Math.max(0, input.currentAssets || 0);
  const currentLiabilities = Math.max(0, input.currentLiabilities || 0);
  const hasBalanceSheet = balanceSheetMode && (currentAssets > 0 || currentLiabilities > 0);
  const gap = Math.max(0, currentAssets - currentLiabilities);
  const turnoverLimit = roundTo(turnover * (pct / 100), 1000);
  const financed = roundTo(gap * (1 - marginPct / 100), 1000);

  if (balanceSheetMode && !hasBalanceSheet) {
    return holding(
      "Indicative working capital limit",
      "The working-capital method needs your current assets and current liabilities.",
      ["Add eligible current assets and current liabilities, or switch back to the turnover method."],
      "BALANCE_SHEET_MISSING",
    );
  }

  const caps = [
    { key: "turnover", label: `${Math.round(pct * 100) / 100}% of turnover`, value: turnoverLimit },
  ];
  if (hasBalanceSheet) {
    caps.push({
      key: "workingCapital",
      label: `Current assets − current liabilities, less ${Math.round(marginPct)}% margin`,
      value: financed,
    });
  }
  if (lenderLimit > 0) {
    caps.push({ key: "lender", label: "Lender's maximum limit", value: lenderLimit });
  }

  const grossLimit = Math.min(...caps.map((cap) => cap.value));
  const value = Math.max(0, grossLimit - existingLimit);
  const binding = caps.reduce((lowest, cap) => (cap.value < lowest.value ? cap : lowest)).label;

  if (value < MIN_LOAN) {
    return Object.assign(
      holding(
        "Indicative working capital limit",
        hasBalanceSheet
          ? `A ${money(gap)} gap between current assets and liabilities, less ${Math.round(marginPct)}% of margin, supports less than the ${money(MIN_LOAN)} banks open.`
          : `A ${money(turnoverLimit)} turnover-based limit is less than the ${money(MIN_LOAN)} banks open.`,
        ["A lower borrower's margin or a higher projected turnover lifts the limit."],
        "BELOW_MIN_LOAN",
      ),
      { caps, binding, roi, months: 12 },
    );
  }

  return {
    eligible: true,
    headline: value,
    headlineLabel: "Indicative working capital limit",
    monthly: Math.round(value * (roi / 1200)),
    monthlyLabel: "Interest at full draw",
    roi,
    months: 12,
    caps,
    binding,
    foir: null,
    message: hasBalanceSheet
      ? `Current assets of ${money(currentAssets)} less ${money(currentLiabilities)} of current liabilities leave a ${money(gap)} gap; after a ${Math.round(marginPct)}% margin that is ${money(financed)}, against a turnover-based limit of ${money(turnoverLimit)}, so the limit is ${money(value)}${existingLimit > 0 ? ` after netting the ${money(existingLimit)} already running` : ""}.`
      : `A ${money(turnover)} turnover at ${Math.round(pct * 100) / 100}% supports ${money(value)} of working capital${existingLimit > 0 ? ` after netting the ${money(existingLimit)} already running` : ""}.`,
    suggestions: [],
    reasonCode: null,
  };
};

module.exports = { turnoverEligibility };
