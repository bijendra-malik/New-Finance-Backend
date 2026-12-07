const { evaluate } = require("../src/modules/eligibility/engine");
const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");

const requestBody = {
  fullName: "Rahul Sharma",
  mobile: "9876543210",
  email: "rahul@example.com",
  dob: "1990-05-10",
  authorized: true,
  occupation: "Self Employed - Business",
  annualIncome: 2400000,
  existingEmi: 15000,
  coApplicantIncome: 50000,
  coApplicantEmi: 5000,
  propertyValue: 10000000,
  lapPropertyType: "Residential",
  lapCity: "Large City",
  lapUsage: "Self-occupied",
  lapExistingLoan: 1000000,
  creditScore: 750,
};

describe("Loan Against Property eligibility", () => {
  it("uses monthly income and applies property type, city, and existing-loan LTV", () => {
    const normalized = normalizeInput(requestBody, "lap");
    const result = evaluate(normalized.product, normalized.inputs);

    expect(normalized.inputs.monthlyIncome).toBe(200000);
    expect(result.headline).toBe(6500000);
    expect(result).not.toHaveProperty("suggestions");
  });

  it("accepts the UI's rented-out option without an unprovided rent field", () => {
    expect(() =>
      normalizeInput({ ...requestBody, lapUsage: "Rented Out" }, "lap"),
    ).not.toThrow();
  });

  it("uses the backend-fixed ROI and maximum tenure instead of request overrides", () => {
    const fixedTerms = normalizeInput(
      { ...requestBody, tenureMonths: 60, tenureYears: 5, roi: 15 },
      "lap",
    );

    expect(fixedTerms.inputs.tenureMonths).toBe(120);
    expect(fixedTerms.inputs.roi).toBe(10.5);
  });

  it("rejects a Home Loan-style body that omits required LAP property details", () => {
    const homeLoanBody = { ...requestBody, occupation: "Salaried", monthlyIncome: 200000 };
    delete homeLoanBody.annualIncome;
    delete homeLoanBody.lapPropertyType;
    delete homeLoanBody.lapCity;
    delete homeLoanBody.lapUsage;
    delete homeLoanBody.lapExistingLoan;

    expect(() => normalizeInput(homeLoanBody, "lap")).toThrow("Select the property type");
  });

  it("rejects invalid LAP property selections instead of silently defaulting them", () => {
    expect(() =>
      normalizeInput(
        { ...requestBody, lapCity: "Unknown City" },
        "lap",
      ),
    ).toThrow("Select a valid property city category");
  });

  it("returns public cap and property details for the UI", () => {
    const result = eligibilityService.toPublicResult({
      productKey: "lap",
      eligible: true,
      headline: 6500000,
      maxLoanAmount: 6500000,
      monthly: 87796,
      monthlyLabel: "Monthly EMI",
      tenureMonths: 120,
      roi: 10.5,
      monthlyIncome: 200000,
      existingEmi: 15000,
      creditScore: 750,
      creditBand: "750 and above, excellent",
      property: {
        type: "Residential",
        usage: "Self-occupied",
        city: "Large City",
        marketValue: 10000000,
        existingLoan: 1000000,
        ltvPercent: 75,
        coApplicantIncome: 50000,
        coApplicantEmi: 5000,
      },
      caps: [
        { key: "foir", label: "Repayment capacity", value: 10000000 },
        { key: "asset", label: "Loan supported by the property", value: 6500000 },
      ],
      binding: "Loan supported by the property",
      productData: { credit: { band: "750 and above, excellent" } },
    });

    expect(result.property.ltvPercent).toBe(75);
    expect(result.caps).toHaveLength(2);
    expect(result.binding).toBe("Loan supported by the property");
    expect(result.message).toContain("the lower figure");
    expect(result).not.toHaveProperty("suggestions");
  });
});
