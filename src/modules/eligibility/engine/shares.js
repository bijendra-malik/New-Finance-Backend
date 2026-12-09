/* Loan against shares. Doc §8. */

const {
  FOIR_CAP,
  MIN_HEADROOM,
  creditRefusal,
  emiForPrincipal,
  holding,
  money,
  principalForEmi,
  roundTo,
  tenureText,
} = require("./core");

/* Live calculator ka default LTV 60% (20%–60% band). */
const SHARE_LTV = 0.6;
const MIN_SHARE_LOAN = 25000;

const shareEligibility = (input) => {
  const { product } = input;
  const income =
    Math.max(0, input.monthlyIncome || 0) + Math.max(0, input.coApplicantIncome || 0);
  const existing =
    Math.max(0, input.existingEmi || 0) + Math.max(0, input.coApplicantEmi || 0);

  const refusal = creditRefusal(input.creditScore, "Indicative loan against shares");
  if (refusal) return refusal;

  const roi = input.roi && input.roi > 0 ? input.roi : product.roi;
  const months = Math.max(6, Math.min(product.maxTenureMonths, Math.round(input.months) || product.maxTenureMonths));
  const value = Math.max(0, input.marketValue);
  const ltv = Math.min(0.6, Math.max(0.2, (input.ltvPct !== undefined ? input.ltvPct : SHARE_LTV * 100) / 100));
  const existingExposure = Math.max(0, input.existingExposure || 0);
  const grossAssetLimit = roundTo(value * ltv, 1000);
  const availableAssetLimit = roundTo(Math.max(0, grossAssetLimit - existingExposure), 1000);

  if (value <= 0) {
    return holding(
      "Indicative loan against shares",
      "Add the market value of the shares you will pledge to see the limit they support.",
      ["Only approved, fully paid-up listed shares are accepted as security."],
      "SHARE_VALUE_MISSING",
    );
  }

  const caps = [
    { key: "asset", label: "Loan supported by the pledged shares", value: availableAssetLimit },
  ];

  if (income > 0) {
    const headroom = Math.max(0, income * FOIR_CAP - existing);
    const capacity = roundTo(principalForEmi(headroom, roi, months), 1000);
    if (capacity > 0) caps.push({ key: "foir", label: "Repayment capacity", value: capacity });
  }

  const loan = Math.min(...caps.map((cap) => cap.value));
  const binding = caps.reduce((lowest, cap) => (cap.value < lowest.value ? cap : lowest)).label;
  const emi = emiForPrincipal(loan, roi, months);
  const share = {
    value,
    ltv,
    gross: grossAssetLimit,
    available: availableAssetLimit,
    existingExposure,
  };
  const assetCap = caps.find((cap) => cap.key === "asset");
  const repaymentCap = caps.find((cap) => cap.key === "foir");

  if (existing > 0 && income <= 0) {
    return holding(
      "Indicative loan against shares",
      "You have other EMIs on record but no income — add your monthly income so we can weigh them, or clear the EMI field.",
      ["Lenders check that the total EMI bill, including this loan, fits within your income."],
      "INCOME_MISSING",
    );
  }

  if (income > 0 && income * FOIR_CAP - existing < MIN_HEADROOM) {
    return holding(
      "Indicative loan against shares",
      existing > 0
        ? `Other EMIs of ${money(existing)} already use up the ${money(income * FOIR_CAP)} of income a lender will count, so this loan cannot be serviced.`
        : "This income does not leave enough room for a new EMI.",
      [
        "Closing or part-pre-paying an existing loan frees up room for a share-backed loan.",
        "Leave the income and EMI fields blank to value the loan on the shares alone.",
      ],
      "NO_EMI_HEADROOM",
    );
  }

  if (loan < MIN_SHARE_LOAN) {
    return Object.assign(
      holding(
        "Indicative loan against shares",
        existingExposure > 0
          ? `After netting the ${money(existingExposure)} already drawn against this holding, less than the ${money(MIN_SHARE_LOAN)} most lenders will sanction is left.`
          : `A ${money(value)} holding at ${Math.round(ltv * 100)}% LTV supports less than the ${money(MIN_SHARE_LOAN)} most lenders will sanction.`,
        ["Pledge a larger holding, or add a monthly income so repayment capacity sets the limit."],
        "BELOW_MIN_LOAN",
      ),
      { caps, binding, roi, months, share },
    );
  }

  return {
    eligible: true,
    headline: loan,
    headlineLabel: "Indicative loan against shares",
    monthly: Math.round(emi),
    monthlyLabel: "Monthly EMI",
    roi,
    months,
    caps,
    binding,
    foir: income > 0
      ? { used: (existing + emi) / income, headroom: Math.max(0, income * FOIR_CAP - existing - emi), income, existing }
      : null,
    message: repaymentCap
      ? `Shares worth ${money(value)} at a ${Math.round(
          ltv * 100,
        )}% LTV support ${money(grossAssetLimit)}; after netting ${money(
          existingExposure,
        )} already drawn, the share-backed limit is ${money(
          assetCap.value,
        )}. Repayment capacity supports ${money(repaymentCap.value)}, so the lower limit sets the loan at ${money(loan)} over ${tenureText(months)}.`
      : `Shares worth ${money(value)} at a ${Math.round(
          ltv * 100,
        )}% LTV support ${money(grossAssetLimit)}; after netting ${money(
          existingExposure,
        )} already drawn, the share-backed loan limit is ${money(assetCap.value)} over ${tenureText(months)}.`,
    suggestions: [],
    reasonCode: null,
    share,
  };
};

module.exports = { MIN_SHARE_LOAN, shareEligibility };
