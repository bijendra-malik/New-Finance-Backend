const { evaluate } = require("../src/modules/eligibility/engine");
const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");

const lrdApplication = {
  fullName: "Kavita Shah",
  mobile: "9876501234",
  email: "kavita.shah@example.com",
  dob: "1980-08-16",
  authorized: true,
  creditScore: 750,
  lrdRent: 10000000,
  lrdLeaseYears: 12,
  lrdPropertyValue: 20000000,
};

describe("Lease Rental Discounting eligibility", () => {
  it("returns rent and property limits without generic income or EMI fields", () => {
    const normalized = normalizeInput(lrdApplication, "leaseRentalDiscounting");
    const outcome = evaluate(normalized.product, normalized.inputs);
    const check = eligibilityService.toCheckView({
      _id: "lrd-check",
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
      productData: { lease: outcome.lease },
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const response = eligibilityService.toPublicResult(check);

    expect(outcome.lease.netRent).toBe(9000000);
    expect(outcome.lease.supportedEmi).toBe(6300000);
    expect(outcome.lease.rentalLimit).toBe(514646000);
    expect(outcome.lease.propertyLimit).toBe(14000000);
    expect(response.headline).toBe(14000000);
    expect(response.monthly).toBe(188909);
    expect(response.creditBand).toBe("750 and above, excellent");
    expect(response.lease).toEqual({
      monthlyRent: 10000000,
      annualRent: 120000000,
      remainingLeaseMonths: 144,
      remainingLeaseYears: 12,
      propertyValue: 20000000,
      ltvPercent: 70,
      deductionPercent: 10,
      coveragePercent: 70,
      netMonthlyRent: 9000000,
      supportedEmi: 6300000,
      rentalLimit: 514646000,
      propertyLimit: 14000000,
    });
    expect(response.caps.map((cap) => cap.key)).toEqual(["lease", "asset"]);
    expect(response.binding).toBe("Loan supported by the property");
    expect(response).not.toHaveProperty("monthlyIncome");
    expect(response).not.toHaveProperty("existingEmi");
    expect(response.bindingMessage).toBe(
      "You get the lowest of these — the smallest figure becomes your estimate.",
    );
    expect(response.detailsMessage).toBe(
      "Based on ₹1,00,00,000 of monthly rent, 12 years of lease left and a property valued at ₹2,00,00,000.",
    );
    expect(response.message).toContain("Rent of ₹1,00,00,000 a month");
    expect(response.disclaimer).toContain("subject to property valuation");
  });
});
