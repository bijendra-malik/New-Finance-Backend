const { evaluate } = require("../src/modules/eligibility/engine");
const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");
const { principalForEmi } = require("../src/modules/eligibility/engine/core");

const applicant = {
  fullName: "Aarav Mehta",
  mobile: "9876543210",
  email: "aarav.mehta@example.com",
  dob: "1988-09-17",
  authorized: true,
  creditScore: 760,
  occupation: "Self Employed - Business",
  monthlyIncome: 100000,
  annualIncome: 1200000,
  existingEmi: 20000,
  coApplicantIncome: 50000,
  coApplicantEmi: 5000,
  turnover: 20000000,
};

const getPublicResponse = (productKey, body) => {
  const normalized = normalizeInput(body, productKey);
  const outcome = evaluate(normalized.product, normalized.inputs);
  const check = eligibilityService.toCheckView({
    productKey,
    productCode: normalized.legacyCode,
    productLabel: normalized.product.label,
    family: normalized.product.family,
    inputs: normalized.inputs,
    outcome,
    productData: { workCapital: outcome.workCapital, credit: outcome.credit },
    caps: outcome.caps,
    headline: outcome.headline,
    maxLoanAmount: outcome.headline,
    monthly: outcome.monthly,
    monthlyLabel: outcome.monthlyLabel,
    roi: outcome.roi,
    tenureMonths: outcome.months,
    eligible: outcome.eligible,
    creditScore: normalized.inputs.creditScore,
    monthlyIncome: normalized.inputs.monthlyIncome,
    existingEmi: normalized.inputs.existingEmi,
    binding: outcome.binding,
    message: outcome.message,
  });

  return { normalized, outcome, response: eligibilityService.toPublicResult(check) };
};

describe("Working Capital eligibility", () => {
  it("uses the higher of the turnover and working-capital-gap limits, capped by applicant FOIR", () => {
    const { normalized, outcome, response } = getPublicResponse("workingCapital", {
      ...applicant,
      wcCurrentAssets: 6000000,
      wcCurrentLiabilities: 1000000,
      wcExistingLimit: 500000,
    });

    expect(normalized.inputs.monthlyIncome).toBe(100000);
    expect(normalized.inputs.occupation).toBe("");
    expect(normalized.inputs.coApplicantIncome).toBe(0);
    expect(normalized.inputs.coApplicantEmi).toBe(0);
    expect(normalized.inputs.workingCapital).toEqual({
      currentAssets: 6000000,
      currentLiabilities: 1000000,
      existingLimit: 500000,
    });
    expect(normalized.inputs).not.toHaveProperty("odCc");
    expect(outcome.workCapital.turnoverLimit).toBe(3500000);
    expect(outcome.workCapital.workingCapitalLimit).toBe(3000000);
    expect(outcome.caps).toEqual([
      { key: "turnover", label: "Turnover method", value: 3500000 },
      { key: "workingCapital", label: "Working-capital gap method", value: 3000000 },
      {
        key: "foir",
        label: "Repayment capacity",
        value: Math.floor(
          principalForEmi(50000, outcome.roi, 12) / 1000,
        ) * 1000,
      },
    ]);
    expect(outcome.headline).toBe(outcome.workCapital.repaymentLimit);
    expect(outcome.months).toBe(12);
    expect(response.workCapital).toEqual(outcome.workCapital);
    expect(response).not.toHaveProperty("coApplicantIncome");
    expect(response).not.toHaveProperty("coApplicantEmi");
    expect(response).not.toHaveProperty("occupation");
  });

  it("accepts working-capital inputs without a form method selector", () => {
    expect(() =>
      normalizeInput(
        {
          ...applicant,
          wcCurrentAssets: 6000000,
          wcCurrentLiabilities: 1000000,
          wcMethod: "invalid-legacy-value",
        },
        "workingCapital",
      ),
    ).not.toThrow();
  });
});
