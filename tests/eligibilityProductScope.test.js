const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");

const applicantAndProperty = {
  fullName: "Rahul Sharma",
  mobile: "9876543210",
  email: "rahul@example.com",
  dob: "1990-05-10",
  authorized: true,
  occupation: "Salaried",
  monthlyIncome: 200000,
  existingEmi: 15000,
  coApplicantIncome: 50000,
  coApplicantEmi: 5000,
  propertyValue: 10000000,
  creditScore: 750,
};

const lapBody = {
  ...applicantAndProperty,
  lapPropertyType: "Residential",
  lapCity: "Large City",
  lapUsage: "Self-occupied",
  lapExistingLoan: 1000000,
};

describe("product-scoped eligibility calculator inputs", () => {
  it("rejects LAP-only details when the Home Loan endpoint is used", () => {
    expect(() => normalizeInput(lapBody, "home")).toThrow(
      "LAP property details can only be used with the Loan Against Property calculator",
    );
  });

  it("accepts the same property details on the LAP endpoint", () => {
    expect(() => normalizeInput(lapBody, "lap")).not.toThrow();
  });

  it("continues accepting shared fields on the Home Loan endpoint", () => {
    expect(() => normalizeInput(applicantAndProperty, "home")).not.toThrow();
  });
});
