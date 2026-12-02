/*
Term loans — Personal, Business, Home, LAP, Vehicle.
Live calculator ke term engine ka mirror.
*/

const {
  MIN_HEADROOM,
  MIN_LOAN,
  RENTAL_HAIRCUT,
  VEHICLE_LTV,
  assetLtvFor,
  creditPolicyFor,
  creditRefusal,
  emiForPrincipal,
  holding,
  maxTenureFor,
  money,
  principalForEmi,
  roundTo,
  tenureText,
} = require("./core");

const termEligibility = (input) => {
  const { product, monthlyIncome } = input;

  const refusal = creditRefusal(input.creditScore, "Indicative loan amount");
  if (refusal) return refusal;

  const credit = creditPolicyFor(input.creditScore || 0);
  const isVehicle = product.key === "vehicleLoan";
  const rental = Math.max(0, input.rentalIncome || 0) * RENTAL_HAIRCUT;
  /* Site co-applicant ki income aur EMIs dono applicant ke saath jodta hai. */
  const income =
    monthlyIncome + Math.max(0, input.coApplicantIncome || 0) + rental;
  const existing =
    Math.max(0, input.existingEmi || 0) + Math.max(0, input.coApplicantEmi || 0);
  const roi = input.roi && input.roi > 0 ? input.roi : product.roi;

  /* Live policy: unsecured aur secured dono par 70% FOIR, koi age cap nahi. */
  const foirCap = product.unsecured ? credit.foirCap : credit.securedFoirCap;
  const emiCap = income * foirCap;
  const headroom = Math.max(0, emiCap - existing);
  const tenure = maxTenureFor(product);
  const months = Math.min(product.maxTenureMonths, input.tenureMonths > 0 ? input.tenureMonths : tenure);

  if (income <= 0) {
    return holding(
      "Indicative loan amount",
      "Add your net monthly income and we will estimate the loan you can service.",
      ["Include only the take-home amount that reaches your bank account."],
      "INCOME_MISSING",
    );
  }

  if (headroom < MIN_HEADROOM) {
    return holding(
      "Indicative loan amount",
      existing > 0
        ? `Your existing EMIs of ${money(existing)} use up the income lenders will count, leaving no room for a new one.`
        : "This income does not leave enough room for a new EMI.",
      ["Closing or part-pre-paying an existing loan frees up EMI headroom."],
      "NO_EMI_HEADROOM",
    );
  }

  const capacity = principalForEmi(headroom, roi, months);
  const capacityAmount = roundTo(capacity, 1000);
  const caps = [{ key: "foir", label: "Repayment capacity", value: capacityAmount }];

  if (product.asset && input.assetValue > 0) {
    const effectiveLtv = isVehicle
      ? VEHICLE_LTV
      : assetLtvFor(product.asset, input.assetValue, input.assetType, input.cityCategory);
    let secured = Math.max(
      0,
      input.assetValue * effectiveLtv - Math.max(0, input.existingLoanOnAsset || 0),
    );
    let assetLabel = isVehicle ? "Loan supported by the vehicle" : "Loan supported by the property";

    /* Site: vehicle par down payment diya ho to "on-road price − down payment" bhi cap banta hai. */
    if (isVehicle) {
      const afterDownPayment = Math.max(0, input.assetValue - Math.max(0, input.downPayment || 0));
      if (afterDownPayment < secured) {
        secured = afterDownPayment;
        assetLabel = "On-road price less down payment";
      }
    }

    caps.push({
      key: "asset",
      label: assetLabel,
      value: roundTo(Math.round(secured), 1000),
    });
  }

  const loan = Math.min(...caps.map((cap) => cap.value));
  const binding = caps.reduce((lowest, cap) => (cap.value < lowest.value ? cap : lowest)).label;
  const emi = emiForPrincipal(loan, roi, months);

  if (loan < MIN_LOAN) {
    return Object.assign(
      holding(
        "Indicative loan amount",
        `On these figures the limit comes to under ${money(MIN_LOAN)}, the smallest most lenders will sanction.`,
        product.asset
          ? [`Declare a higher ${product.asset.label.toLowerCase()}.`]
          : ["A smaller loan amount brings the EMI within reach."],
        "BELOW_MIN_LOAN",
      ),
      { caps, binding, months, roi },
    );
  }

  return {
    eligible: true,
    headline: loan,
    headlineLabel: "Indicative loan amount",
    monthly: Math.round(emi),
    monthlyLabel: "Monthly EMI",
    roi,
    months,
    caps,
    binding,
    foir: {
      used: income > 0 ? (existing + emi) / income : 0,
      headroom: Math.max(0, headroom - emi),
      income,
      existing,
    },
    credit: credit ? { score: Math.round(input.creditScore || 0), band: credit.band, foirCap } : undefined,
    message: `You can service about ${money(loan)} at ${roi}% p.a. over ${tenureText(months)}.`,
    suggestions: [],
    reasonCode: null,
  };
};

module.exports = { termEligibility };
