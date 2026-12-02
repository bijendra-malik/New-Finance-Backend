/* Commercial purchase — live calculator ke commercial engine ka mirror. */

const {
  FOIR_CAP,
  MIN_HEADROOM,
  MIN_LOAN,
  RENTAL_HAIRCUT,
  commercialLtvFor,
  creditRefusal,
  emiForPrincipal,
  holding,
  money,
  principalForEmi,
  roundTo,
  tenureText,
} = require("./core");

const commercialEligibility = (input) => {
  const { product } = input;

  const refusal = creditRefusal(input.creditScore, "Indicative commercial property loan");
  if (refusal) return refusal;

  const roi =
    input.roi !== undefined && Number.isFinite(input.roi) && input.roi >= 0 ? input.roi : product.roi;
  const months = Math.min(product.maxTenureMonths, Math.max(0, Math.round(input.months)));
  const propertyValue = Math.max(0, input.propertyValue);
  /* Site rent ka 75% income me jodta hai; DSCR cap nahi lagta. */
  const rent = Math.max(0, input.monthlyRent || 0) * RENTAL_HAIRCUT;
  const coApplicant = Math.max(0, input.coApplicantIncome || 0);
  const income = Math.max(0, input.monthlyIncome) + coApplicant + rent;
  const existing =
    Math.max(0, input.existingEmi) + Math.max(0, input.coApplicantEmi || 0);
  const ltv = commercialLtvFor(input.ltvPct);
  const foirCap = FOIR_CAP;
  const caps = [];

  if (propertyValue > 0) {
    caps.push({
      key: "asset",
      label: "Loan supported by the property",
      value: roundTo(Math.round(propertyValue * ltv), 1000),
    });
  }

  if (income > 0) {
    const headroom = Math.max(0, income * foirCap - existing);
    if (headroom >= MIN_HEADROOM) {
      caps.push({
        key: "foir",
        label: "Repayment capacity",
        value: roundTo(principalForEmi(headroom, roi, months), 1000),
      });
    } else {
      return Object.assign(
        holding(
          "Indicative commercial property loan",
          existing > 0
            ? `Your existing EMIs of ${money(existing)} use up the ${money(income * foirCap)} of income lenders will count, leaving no room for a new one.`
            : "This income does not leave enough room for a new EMI.",
          [
            "Closing or part-pre-paying an existing loan frees up EMI headroom.",
            "Add the rent the property earns, or a co-applicant's income, to widen the room.",
          ],
          "NO_EMI_HEADROOM",
        ),
        { caps, roi, months },
      );
    }
  }

  if (caps.length === 0) {
    return holding(
      "Indicative commercial property loan",
      "Add the property's market value to see what it can support.",
      ["Your income and existing EMIs can lower the final figure."],
      "PROPERTY_DETAILS_MISSING",
    );
  }

  const loan = Math.min(...caps.map((cap) => cap.value));
  const binding = caps.reduce((lowest, cap) => (cap.value < lowest.value ? cap : lowest)).label;
  const emi = emiForPrincipal(loan, roi, months);

  if (loan < MIN_LOAN) {
    return Object.assign(
      holding(
        "Indicative commercial property loan",
        `These figures support less than ${money(MIN_LOAN)}, below the smallest loan lenders sanction on commercial property.`,
        ["A more valuable property or a higher income supports a larger loan."],
        "BELOW_MIN_LOAN",
      ),
      { caps, binding, roi, months },
    );
  }

  const assetCap = caps.find((cap) => cap.key === "asset");
  const foirCapValue = caps.find((cap) => cap.key === "foir");

  return {
    eligible: true,
    headline: loan,
    headlineLabel: "Indicative commercial property loan",
    monthly: Math.round(emi),
    monthlyLabel: "Monthly EMI",
    roi,
    months,
    caps,
    binding,
    foir:
      income > 0
        ? { used: (existing + emi) / income, headroom: Math.max(0, income * foirCap - existing - emi), income, existing }
        : null,
    message: foirCapValue
      ? `The property supports ${money(assetCap.value)} as security, and your income${rent > 0 ? " and the rent together support" : " supports"} ${money(foirCapValue.value)} on repayment capacity; the lower of the two sets the loan at about ${money(loan)} over ${tenureText(months)}.`
      : `The ${money(propertyValue)} property at ${Math.round(ltv * 100)}% LTV supports about ${money(loan)} over ${tenureText(months)}.`,
    suggestions: [],
    reasonCode: null,
  };
};

module.exports = { commercialEligibility };
