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
  occupation: "Self Employed - Professional",
  monthlyIncome: 100000,
  annualIncome: 1200000,
  existingEmi: 20000,
  coApplicantIncome: 50000,
  coApplicantEmi: 5000,
  turnover: 20000000,
  stock: 4000000,
  debtors: 2000000,
  otherCurrentLiabilities: 500000,
  odExistingLimit: 500000,
};

const getPublicResponse = (body) => {
  const normalized = normalizeInput(body, "odCcLimit");
  const outcome = evaluate(normalized.product, normalized.inputs);
  const check = eligibilityService.toCheckView({
    productKey: normalized.product.key,
    productCode: normalized.legacyCode,
    productLabel: normalized.product.label,
    family: normalized.product.family,
    inputs: normalized.inputs,
    outcome,
    productData: { odCc: outcome.odCc, credit: outcome.credit },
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

describe("OD / CC eligibility", () => {
  it("limits usable drawing power by turnover, existing limit, and applicant FOIR", () => {
    const { normalized, outcome, response } = getPublicResponse(applicant);
    const expectedFoirLimit =
      Math.floor(principalForEmi(50000, outcome.roi, 12) / 1000) * 1000;

    expect(normalized.inputs.monthlyIncome).toBe(100000);
    expect(normalized.inputs.occupation).toBe("");
    expect(normalized.inputs.coApplicantIncome).toBe(0);
    expect(normalized.inputs.coApplicantEmi).toBe(0);
    expect(normalized.inputs.odCc).toEqual({
      stock: 4000000,
      debtors: 2000000,
      otherCurrentLiabilities: 500000,
      existingLimit: 500000,
    });
    expect(normalized.inputs).not.toHaveProperty("workingCapital");
    expect(outcome.odCc.turnoverLimit).toBe(4000000);
    expect(outcome.odCc.drawingPowerBeforeDues).toBe(4200000);
    expect(outcome.odCc.netWorkingCapital).toBe(5500000);
    expect(outcome.odCc.drawingPower).toBe(4200000);
    expect(outcome.odCc.grossLimit).toBe(4000000);
    expect(outcome.odCc.additionalLimit).toBe(3500000);
    expect(outcome.odCc.usableLimit).toBe(3500000);
    expect(outcome.odCc.repaymentLimit).toBe(expectedFoirLimit);
    expect(outcome.headline).toBe(expectedFoirLimit);
    expect(outcome.months).toBe(12);
    expect(response.monthlyLabel).toBe("Interest at full draw");
    expect(response.odCc).toEqual(outcome.odCc);
    expect(response.workCapital).toEqual(outcome.odCc);
    expect(response).not.toHaveProperty("coApplicantIncome");
    expect(response).not.toHaveProperty("coApplicantEmi");
    expect(response).not.toHaveProperty("occupation");
  });

  it("reports the current-ratio warning using the final OD / CC limit", () => {
    const { outcome } = getPublicResponse({
      ...applicant,
      monthlyIncome: 1000000,
      stock: 200000,
      debtors: 0,
      otherCurrentLiabilities: 1000000,
      odExistingLimit: 0,
    });

    expect(outcome.odCc.currentRatio).toBeLessThan(1.33);
    expect(outcome.odCc.warnings).toContain("Current ratio is below 1.33:1.");
  });
});
