const { evaluate } = require("../src/modules/eligibility/engine");
const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");

const shareApplication = {
  fullName: "Riya Kapoor",
  mobile: "9876543210",
  email: "riya.kapoor@example.com",
  dob: "1988-09-17",
  authorized: true,
  creditScore: 780,
  monthlyIncome: 20000,
  existingEmi: 10000,
  shareValue: 1000000,
  shareExposure: 100000,
};

describe("Loan Against Shares eligibility", () => {
  it("nets existing exposure from the asset cap before applying repayment capacity", () => {
    const normalized = normalizeInput(shareApplication, "loanAgainstShares");
    const outcome = evaluate(normalized.product, normalized.inputs);
    const check = eligibilityService.toCheckView({
      productKey: normalized.product.key,
      productCode: normalized.legacyCode,
      productLabel: normalized.product.label,
      family: normalized.product.family,
      inputs: normalized.inputs,
      outcome,
      productData: { share: outcome.share, credit: outcome.credit },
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

    expect(outcome.share).toEqual({
      value: 1000000,
      ltv: 0.6,
      gross: 600000,
      available: 500000,
      existingExposure: 100000,
    });
    expect(outcome.caps).toEqual([
      { key: "asset", label: "Loan supported by the pledged shares", value: 500000 },
      { key: "foir", label: "Repayment capacity", value: 290000 },
    ]);
    expect(response.headline).toBe(290000);
    expect(response.monthly).toBe(3995);
    expect(response.share).toEqual({
      marketValue: 1000000,
      ltvPercent: 60,
      grossLtvLimit: 600000,
      existingLoanAgainstShares: 100000,
      loanSupportedByShares: 500000,
      repaymentLimit: 290000,
    });
    expect(response.binding).toBe("Repayment capacity");
    expect(response.message).toContain("share-backed limit is ₹5,00,000");
    expect(response.message).toContain("sets the loan at ₹2,90,000");
    expect(response.creditBand).toBe("750 and above, excellent");
  });

  it("requires the market value, monthly income, and existing EMI fields", () => {
    expect(() =>
      normalizeInput({ ...shareApplication, shareValue: 0 }, "loanAgainstShares"),
    ).toThrow("Enter the market value of the shares");
    expect(() =>
      normalizeInput({ ...shareApplication, monthlyIncome: 0 }, "loanAgainstShares"),
    ).toThrow("Enter your monthly income");
    expect(() =>
      normalizeInput({ ...shareApplication, existingEmi: undefined }, "loanAgainstShares"),
    ).toThrow("Enter your total existing monthly EMI");
  });

  it("includes optional co-applicant income and EMI in repayment capacity", () => {
    const normalized = normalizeInput(
      { ...shareApplication, coApplicantIncome: 15000, coApplicantEmi: 1000 },
      "loanAgainstShares",
    );
    const outcome = evaluate(normalized.product, normalized.inputs);
    const withoutCoApplicant = evaluate(normalized.product, {
      ...normalized.inputs,
      coApplicantIncome: 0,
      coApplicantEmi: 0,
    });
    const response = eligibilityService.toPublicResult(
      eligibilityService.toCheckView({
        productKey: normalized.product.key,
        productCode: normalized.legacyCode,
        productLabel: normalized.product.label,
        family: normalized.product.family,
        inputs: normalized.inputs,
        outcome,
        productData: { share: outcome.share, credit: outcome.credit },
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

    expect(outcome.foir.income).toBe(35000);
    expect(outcome.foir.existing).toBe(11000);
    expect(outcome.caps.find((cap) => cap.key === "foir").value).toBeGreaterThan(
      withoutCoApplicant.caps.find((cap) => cap.key === "foir").value,
    );
    expect(response.coApplicantIncome).toBe(15000);
    expect(response.coApplicantEmi).toBe(1000);
  });
});
