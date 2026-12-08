const { evaluate } = require("../src/modules/eligibility/engine");
const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");

const commercialApplication = {
  fullName: "Ananya Verma",
  mobile: "9876501234",
  email: "ananya.verma@example.com",
  dob: "1985-01-15",
  authorized: true,
  creditScore: 750,
  propertyValue: 10000000,
  commercialRent: 40000,
  monthlyIncome: 250000,
  existingEmi: 5000,
  commercialCoApplicant: 0,
  coApplicantEmi: 10000,
};

describe("Commercial Purchase eligibility", () => {
  it("counts co-applicant EMI and returns property, rent, and repayment caps", () => {
    const normalized = normalizeInput(commercialApplication, "commercialPurchase");
    const outcome = evaluate(normalized.product, normalized.inputs);
    const withoutCoApplicantEmi = evaluate(normalized.product, {
      ...normalized.inputs,
      coApplicantEmi: 0,
    });
    const check = eligibilityService.toCheckView({
      _id: "commercial-check",
      name: normalized.applicant.fullName,
      mobile: normalized.applicant.mobile,
      email: normalized.applicant.email,
      dateOfBirth: normalized.applicant.dateOfBirth,
      age: normalized.applicant.age,
      productCode: normalized.legacyCode,
      productKey: normalized.product.key,
      productLabel: normalized.product.label,
      family: normalized.product.family,
      monthlyIncome: normalized.inputs.monthlyIncome,
      existingEmi: normalized.inputs.existingEmi,
      creditScore: normalized.inputs.creditScore,
      netIncome: normalized.inputs.monthlyIncome - normalized.inputs.existingEmi,
      foirPercent: 70,
      maxEmi: Math.round(outcome.foir.income * 0.7),
      roi: outcome.roi,
      tenureMonths: outcome.months,
      maxLoanAmount: outcome.headline,
      emi: outcome.monthly,
      headline: outcome.headline,
      monthly: outcome.monthly,
      monthlyLabel: outcome.monthlyLabel,
      eligible: outcome.eligible,
      message: outcome.message,
      binding: outcome.binding,
      caps: outcome.caps,
      inputs: normalized.inputs,
      outcome,
      productData: {},
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const response = eligibilityService.toPublicResult(check);

    expect(outcome.foir.income).toBe(280000);
    expect(outcome.foir.existing).toBe(15000);
    expect(outcome.caps.find((cap) => cap.key === "foir").value).toBe(12615000);
    expect(withoutCoApplicantEmi.caps.find((cap) => cap.key === "foir").value).toBeGreaterThan(
      12615000,
    );
    expect(response.headline).toBe(9000000);
    expect(response.monthly).toBe(129124);
    expect(response.commercial).toEqual({
      propertyValue: 10000000,
      ltvPercent: 90,
      propertyLoanAmount: 9000000,
      downPayment: 1000000,
      monthlyRent: 40000,
      rentCounted: 30000,
    });
    expect(response.downPayment).toBe(1000000);
    expect(response.coApplicantIncome).toBe(0);
    expect(response.coApplicantEmi).toBe(10000);
    expect(response.binding).toBe("Loan supported by the property");
    expect(response.message).toContain("Your income and the rent together can repay ₹1,26,15,000");
    expect(response.message).toContain("supports only ₹90,00,000");
    expect(response.detailsMessage).toContain("The property supports ₹90,00,000 as security");
  });

  it("calculates down payment from the final loan estimate, not the property LTV cap", () => {
    const normalized = normalizeInput(
      {
        ...commercialApplication,
        propertyValue: 50000000,
        commercialRent: 100000,
        monthlyIncome: 150000,
        existingEmi: 20000,
        commercialCoApplicant: 50000,
        coApplicantEmi: 0,
        creditScore: 780,
      },
      "commercialPurchase",
    );
    const outcome = evaluate(normalized.product, normalized.inputs);
    const check = eligibilityService.toCheckView({
      productKey: normalized.product.key,
      productCode: normalized.legacyCode,
      productLabel: normalized.product.label,
      family: normalized.product.family,
      inputs: normalized.inputs,
      caps: outcome.caps,
      outcome,
      headline: outcome.headline,
      maxLoanAmount: outcome.headline,
      monthly: outcome.monthly,
      monthlyLabel: outcome.monthlyLabel,
      roi: outcome.roi,
      tenureMonths: outcome.months,
      eligible: outcome.eligible,
      creditScore: normalized.inputs.creditScore,
      binding: outcome.binding,
      message: outcome.message,
    });
    const response = eligibilityService.toPublicResult(check);

    expect(outcome.headline).toBe(12023000);
    expect(response.commercial.propertyLoanAmount).toBe(45000000);
    expect(response.commercial.downPayment).toBe(37977000);
    expect(response.downPayment).toBe(37977000);
  });
});
