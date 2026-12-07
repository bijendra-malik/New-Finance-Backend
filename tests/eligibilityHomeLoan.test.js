const { evaluate } = require("../src/modules/eligibility/engine");
const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");

const baseApplication = {
  fullName: "Rahul Sharma",
  mobile: "9876543210",
  email: "rahul@example.com",
  dob: "1990-05-10",
  authorized: true,
  occupation: "Salaried",
  monthlyIncome: 200000,
  existingEmi: 15000,
  creditScore: 750,
  propertyValue: 20000000,
};

describe("home-loan eligibility response", () => {
  it("uses the backend-fixed ROI and maximum tenure instead of request overrides", () => {
    const fixedTerms = normalizeInput(
      { ...baseApplication, tenureMonths: 120, tenureYears: 10, roi: 12 },
      "home",
    );
    const personalLoanTerms = normalizeInput(
      { ...baseApplication, tenureMonths: 12, tenureYears: 1, roi: 1 },
      "personal",
    );

    expect(fixedTerms.inputs.tenureMonths).toBe(360);
    expect(fixedTerms.inputs.roi).toBe(8);
    expect(personalLoanTerms.inputs.tenureMonths).toBe(60);
    expect(personalLoanTerms.inputs.roi).toBe(12);
  });

  it("uses both income capacity and property LTV, plus co-applicant figures", () => {
    const applicantOnly = normalizeInput(baseApplication, "home");
    const jointApplication = normalizeInput(
      { ...baseApplication, coApplicantIncome: 100000, coApplicantEmi: 5000 },
      "home",
    );
    const applicantOnlyResult = evaluate(applicantOnly.product, applicantOnly.inputs);
    const jointResult = evaluate(jointApplication.product, jointApplication.inputs);

    expect(applicantOnlyResult.headline).toBeLessThan(18000000);
    expect(jointResult.headline).toBe(18000000);
    expect(jointResult).not.toHaveProperty("suggestions");
  });

  it("returns cap breakdown, comparison message, co-applicant fields, and EMI", () => {
    const result = eligibilityService.toPublicResult({
      productKey: "home",
      eligible: true,
      headline: 18000000,
      maxLoanAmount: 18000000,
      monthly: 150559,
      monthlyLabel: "Monthly EMI",
      tenureMonths: 240,
      roi: 8,
      monthlyIncome: 200000,
      existingEmi: 15000,
      creditScore: 750,
      home: { coApplicantIncome: 100000, coApplicantEmi: 5000 },
      caps: [
        { key: "foir", label: "Repayment capacity", value: 22715000 },
        { key: "asset", label: "Loan supported by the property", value: 18000000 },
      ],
      binding: "Loan supported by the property",
      productData: { credit: { band: "750 and above, excellent" } },
    });

    expect(result.monthly).toBe(150559);
    expect(result.tenureYears).toBe(20);
    expect(result.caps).toHaveLength(2);
    expect(result.coApplicantIncome).toBe(100000);
    expect(result.coApplicantEmi).toBe(5000);
    expect(result.creditBand).toBe("750 and above, excellent");
    expect(result.message).toContain("the lower figure");
    expect(result).not.toHaveProperty("suggestions");
  });
});
