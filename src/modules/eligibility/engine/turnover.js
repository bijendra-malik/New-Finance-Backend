/* Working Capital — turnover and working-capital-gap limits. */

const {
  FOIR_CAP,
  MIN_LOAN,
  STOCK_MARGIN,
  TURNOVER_METHOD_CAP,
  WC_ASSESSMENT_PCT,
  creditRefusal,
  holding,
  money,
  principalForEmi,
  roundTo,
} = require("./core");

const CURRENT_RATIO_WARNING = 1.33;
const TENURE_MONTHS = 12;

const turnoverEligibility = (input) => {
  const { product } = input;

  const refusal = creditRefusal(input.creditScore, "Indicative working capital limit");
  if (refusal) return refusal;

  const roi =
    input.roi !== undefined && Number.isFinite(input.roi) && input.roi >= 0
      ? input.roi
      : product.roi;
  const turnover = Math.max(0, input.turnover || 0);
  const existingLimit = roundTo(Math.max(0, input.existingLimit || 0), 1000);
  const currentAssets = Math.max(0, input.currentAssets || 0);
  const currentLiabilities = Math.max(0, input.currentLiabilities || 0);
  const hasCurrentAssets = currentAssets > 0;
  const turnoverGrossLimit = roundTo(turnover * WC_ASSESSMENT_PCT, 1000);
  const turnoverLimit = roundTo(Math.max(0, turnoverGrossLimit - existingLimit), 1000);
  const workingCapitalGrossLimit = hasCurrentAssets
    ? roundTo(Math.max(0, currentAssets * (1 - STOCK_MARGIN) - currentLiabilities), 1000)
    : null;
  const workingCapitalLimit =
    workingCapitalGrossLimit === null
      ? null
      : roundTo(Math.max(0, workingCapitalGrossLimit - existingLimit), 1000);
  const methodCaps = [
    { key: "turnover", label: "Turnover method", value: turnoverLimit },
  ];
  if (workingCapitalLimit !== null) {
    methodCaps.push({
      key: "workingCapital",
      label: "Working-capital gap method",
      value: workingCapitalLimit,
    });
  }

  const selectedMethod = methodCaps.reduce((highest, cap) =>
    cap.value > highest.value ? cap : highest,
  );
  const monthlyIncome = Math.max(0, input.monthlyIncome || 0);
  const existingEmi = Math.max(0, input.existingEmi || 0);
  const emiHeadroom = Math.max(0, monthlyIncome * FOIR_CAP - existingEmi);
  const repaymentLimit =
    monthlyIncome > 0
      ? roundTo(principalForEmi(emiHeadroom, roi, TENURE_MONTHS), 1000)
      : null;
  const caps = [...methodCaps];
  if (repaymentLimit !== null) {
    caps.push({ key: "foir", label: "Repayment capacity", value: repaymentLimit });
  }

  const methodMaximum = selectedMethod.value;
  const limit =
    repaymentLimit === null ? methodMaximum : Math.min(methodMaximum, repaymentLimit);
  const binding =
    repaymentLimit !== null && repaymentLimit < methodMaximum
      ? "Repayment capacity"
      : selectedMethod.label;
  const denominator = currentLiabilities + limit;
  const currentRatio =
    hasCurrentAssets && denominator > 0 ? currentAssets / denominator : null;
  const warnings = [];

  if (currentRatio !== null && currentRatio < CURRENT_RATIO_WARNING) {
    warnings.push("Current ratio is below 1.33:1.");
  }
  if (turnover > TURNOVER_METHOD_CAP) {
    warnings.push(
      `Turnover exceeds ${money(TURNOVER_METHOD_CAP)}; the turnover-method estimate is only indicative.`,
    );
  }

  const workCapital = {
    turnover,
    turnoverFinancePercent: Math.round(WC_ASSESSMENT_PCT * 100),
    existingLimit,
    turnoverGrossLimit,
    turnoverLimit,
    eligibleCurrentAssets: currentAssets,
    currentLiabilities,
    workingCapitalGrossLimit,
    workingCapitalLimit,
    workingCapitalBankSharePercent: Math.round((1 - STOCK_MARGIN) * 100),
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
          used: (existingEmi + Math.max(0, limit ? Math.round(limit * (roi / 1200)) : 0)) /
            monthlyIncome,
          headroom: Math.max(0, emiHeadroom - Math.max(0, limit * (roi / 1200))),
          income: monthlyIncome,
          existing: existingEmi,
        }
      : null;

  if (turnover <= 0) {
    return holding(
      "Indicative working capital limit",
      "Projected annual turnover is the starting point for a working-capital limit.",
      ["Use the turnover you expect in the next 12 months, not last year's audited figure."],
      "TURNOVER_MISSING",
    );
  }

  if (limit < MIN_LOAN) {
    return Object.assign(
      holding(
        "Indicative working capital limit",
        `The available working-capital limit is below the ${money(MIN_LOAN)} minimum.`,
        [
          "A higher projected turnover or eligible current-asset base may increase the limit.",
          ...warnings,
        ],
        "BELOW_MIN_LOAN",
      ),
      { caps, binding, roi, months: TENURE_MONTHS, workCapital, foir },
    );
  }

  return {
    eligible: true,
    headline: limit,
    headlineLabel: "Indicative working capital limit",
    monthly: Math.round(limit * (roi / 1200)),
    monthlyLabel: "Interest at full draw",
    roi,
    months: TENURE_MONTHS,
    caps,
    binding,
    foir,
    workCapital,
    message:
      `The turnover method leaves ${money(turnoverLimit)} after existing limits` +
      (workingCapitalLimit !== null
        ? `, while the working-capital-gap method leaves ${money(workingCapitalLimit)}`
        : "") +
      `. The higher method limit is ${money(methodMaximum)}${
        repaymentLimit !== null ? `, subject to a repayment-capacity limit of ${money(repaymentLimit)}` : ""
      }; the available limit is ${money(limit)}.` +
      (warnings.length ? ` ${warnings.join(" ")}` : ""),
    suggestions: [],
    reasonCode: null,
  };
};

module.exports = { turnoverEligibility };
