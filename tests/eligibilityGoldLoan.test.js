const { evaluate } = require("../src/modules/eligibility/engine");
const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");

const goldApplication = {
  fullName: "Meera Iyer",
  mobile: "8123456789",
  email: "meera.iyer@example.com",
  dob: "1996-04-14",
  authorized: true,
  creditScore: 780,
  monthlyIncome: 52000,
  existingEmi: 18000,
  goldGrams: 48,
  goldRate: 7350,
  goldCarat: 22,
};

describe("Gold Loan eligibility", () => {
  it("calculates and returns gold value, purity, LTV cap, and repayment cap", () => {
    const normalized = normalizeInput(goldApplication, "goldLoan");
    const outcome = evaluate(normalized.product, normalized.inputs);
    const check = eligibilityService.toCheckView({
      productKey: normalized.product.key,
      productCode: normalized.legacyCode,
      productLabel: normalized.product.label,
      family: normalized.product.family,
      inputs: normalized.inputs,
      outcome,
      productData: { gold: outcome.gold, credit: outcome.credit },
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
    const response = eligibilityService.toPublicResult(check);

    expect(outcome.gold.value).toBe(352800);
    expect(outcome.caps).toEqual([
      { key: "gold", label: "Loan supported by the gold", value: 246000 },
      { key: "foir", label: "Repayment capacity", value: 210000 },
    ]);
    expect(response.headline).toBe(210000);
    expect(response.monthly).toBe(18365);
    expect(response.goldValue).toBe(352800);
    expect(response.gold).toEqual({
      weightGrams: 48,
      purityCarat: 22,
      ratePerGram: 7350,
      goldValue: 352800,
      ltvPercent: 70,
      loanSupportedByGold: 246000,
    });
    expect(response.creditBand).toBe("750 and above, excellent");
    expect(response.message).toContain("70% LTV supports ₹2,46,000");
    expect(response.message).toContain("repayment capacity supports ₹2,10,000");
  });

  it("accepts only the purity options shown by the calculator", () => {
    expect(() => normalizeInput({ ...goldApplication, goldCarat: 21 }, "goldLoan")).toThrow(
      "Select a valid gold purity",
    );
  });

  it("includes optional co-applicant income and EMI in repayment capacity", () => {
    const normalized = normalizeInput(
      { ...goldApplication, coApplicantIncome: 30000, coApplicantEmi: 6000 },
      "goldLoan",
    );
    const outcome = evaluate(normalized.product, normalized.inputs);
    const response = eligibilityService.toPublicResult(
      eligibilityService.toCheckView({
        productKey: normalized.product.key,
        productCode: normalized.legacyCode,
        productLabel: normalized.product.label,
        family: normalized.product.family,
        inputs: normalized.inputs,
        outcome,
        productData: { gold: outcome.gold, credit: outcome.credit },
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
      }),
    );

    expect(outcome.foir.income).toBe(82000);
    expect(outcome.foir.existing).toBe(24000);
    expect(response.coApplicantIncome).toBe(30000);
    expect(response.coApplicantEmi).toBe(6000);
  });
});
