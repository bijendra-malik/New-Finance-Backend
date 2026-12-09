/* OD / CC — turnover limit, drawing power, and applicant repayment capacity. */

const {
  DEBTOR_MARGIN,
  FOIR_CAP,
  MIN_LOAN,
  STOCK_MARGIN,
  TURNOVER_METHOD_CAP,
  WC_TURNOVER_NORM,
  creditRefusal,
  holding,
  money,
  principalForEmi,
  roundTo,
} = require("./core");

const CURRENT_RATIO_WARNING = 1.33;
const TENURE_MONTHS = 12;

const odCcEligibility = (input) => {
  const { product } = input;

  const refusal = creditRefusal(input.creditScore, "Indicative OD / CC limit");
  if (refusal) return refusal;

  const roi =
    input.roi !== undefined && Number.isFinite(input.roi) && input.roi > 0
      ? input.roi
      : product.roi;
  const turnover = Math.max(0, input.turnover || 0);
  const stock = Math.max(0, input.stock || 0);
  const debtors = Math.max(0, input.debtors || 0);
  const otherCurrentLiabilities = Math.max(0, input.otherCurrentLiabilities || 0);
  const currentAssets = stock + debtors;
  const hasBalanceSheet = currentAssets > 0;
  const existingLimit = roundTo(Math.max(0, input.existingLimit || 0), 1000);
  const turnoverLimit = roundTo(turnover * WC_TURNOVER_NORM, 1000);
  const eligibleStock = roundTo(stock * (1 - STOCK_MARGIN), 1000);
  const eligibleDebtors = roundTo(debtors * (1 - DEBTOR_MARGIN), 1000);
  const drawingPowerBeforeDues = roundTo(eligibleStock + eligibleDebtors, 1000);
  const netWorkingCapital = roundTo(
    Math.max(0, currentAssets - otherCurrentLiabilities),
    1000,
  );
  const drawingPower = hasBalanceSheet
    ? roundTo(Math.min(drawingPowerBeforeDues, netWorkingCapital), 1000)
    : null;
  const grossLimit =
    drawingPower === null ? turnoverLimit : Math.min(turnoverLimit, drawingPower);
  const additionalLimit = roundTo(Math.max(0, grossLimit - existingLimit), 1000);
  const usableLimit =
    drawingPower === null ? additionalLimit : Math.min(drawingPower, additionalLimit);

  const monthlyIncome = Math.max(0, input.monthlyIncome || 0);
  const existingEmi = Math.max(0, input.existingEmi || 0);
  const emiHeadroom = Math.max(0, monthlyIncome * FOIR_CAP - existingEmi);
  const repaymentLimit =
    monthlyIncome > 0
      ? roundTo(principalForEmi(emiHeadroom, roi, TENURE_MONTHS), 1000)
      : null;
  const limit =
    repaymentLimit === null ? usableLimit : Math.min(usableLimit, repaymentLimit);

  const caps = [
    { key: "turnover", label: "Turnover limit", value: turnoverLimit },
  ];
  if (drawingPower !== null) {
    caps.push({
      key: "drawing",
      label: "Drawing power",
      value: drawingPower,
    });
  }
  if (repaymentLimit !== null) {
    caps.push({
      key: "foir",
      label: "Repayment capacity",
      value: repaymentLimit,
    });
  }

  const grossBinding =
    drawingPower !== null && drawingPower < turnoverLimit
      ? "Drawing power"
      : "Turnover limit";
  const binding =
    repaymentLimit !== null && repaymentLimit < usableLimit
      ? "Repayment capacity"
      : grossBinding;
  const currentRatioDenominator = otherCurrentLiabilities + limit;
  const currentRatio =
    hasBalanceSheet && currentRatioDenominator > 0
      ? currentAssets / currentRatioDenominator
      : null;
  const withinTurnoverMethod = turnover <= TURNOVER_METHOD_CAP;
  const warnings = [];

  if (currentRatio !== null && currentRatio < CURRENT_RATIO_WARNING) {
    warnings.push("Current ratio is below 1.33:1.");
  }
  if (!withinTurnoverMethod) {
    warnings.push(
      `Turnover exceeds ${money(TURNOVER_METHOD_CAP)}; the turnover-method estimate is only indicative.`,
    );
  }

  const odCc = {
    turnover,
    turnoverFinancePercent: Math.round(WC_TURNOVER_NORM * 100),
    turnoverLimit,
    stock,
    stockMarginPercent: Math.round(STOCK_MARGIN * 100),
    eligibleStock,
    debtors,
    debtorMarginPercent: Math.round(DEBTOR_MARGIN * 100),
    eligibleDebtors,
    drawingPowerBeforeDues,
    otherCurrentLiabilities,
    netWorkingCapital,
    drawingPower,
    grossLimit,
    existingLimit,
    additionalLimit,
    usableLimit,
    repaymentLimit,
    repaymentIncome: monthlyIncome,
    existingEmi,
    emiHeadroom,
    currentRatio,
    currentRatioWarningLine: CURRENT_RATIO_WARNING,
    warnings,
  };
  const foir =
    monthlyIncome > 0
      ? {
          used:
            (existingEmi + Math.max(0, limit * (roi / 1200))) /
            monthlyIncome,
          headroom: Math.max(0, emiHeadroom - Math.max(0, limit * (roi / 1200))),
          income: monthlyIncome,
          existing: existingEmi,
        }
      : null;

  if (turnover <= 0) {
    return holding(
      "Indicative OD / CC limit",
      "Projected annual turnover is the starting point for an OD / CC limit.",
      ["Use the annual turnover for the business."],
      "TURNOVER_MISSING",
    );
  }

  if (limit < MIN_LOAN) {
    return Object.assign(
      holding(
        "Indicative OD / CC limit",
        `The available OD / CC limit is below the ${money(MIN_LOAN)} minimum.`,
        [
          "A higher turnover or stronger eligible current-asset base may increase the limit.",
          ...warnings,
        ],
        "BELOW_MIN_LOAN",
      ),
      { caps, binding, roi, months: TENURE_MONTHS, odCc, foir },
    );
  }

  return {
    eligible: true,
    headline: limit,
    headlineLabel: "Indicative sanctioned limit",
    monthly: Math.round(limit * (roi / 1200)),
    monthlyLabel: "Interest at full draw",
    roi,
    months: TENURE_MONTHS,
    caps,
    binding,
    foir,
    odCc,
    message:
      `The turnover method supports ${money(turnoverLimit)}` +
      (drawingPower !== null
        ? `; eligible stock and receivables support ${money(drawingPower)} after short-term liabilities`
        : "") +
      `. The gross limit is ${money(grossLimit)}. After ${money(existingLimit)} of existing OD / CC limit, ${money(additionalLimit)} remains` +
      (repaymentLimit !== null
        ? `, subject to applicant repayment capacity of ${money(repaymentLimit)}`
        : "") +
      `; the usable limit is ${money(limit)}.` +
      (warnings.length ? ` ${warnings.join(" ")}` : ""),
    suggestions: [],
    reasonCode: null,
  };
};

module.exports = { odCcEligibility };
