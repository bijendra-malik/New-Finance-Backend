const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");

const applicantDetails = {
  fullName: "Rahul Sharma",
  mobile: "9876543210",
  email: "rahul@example.com",
  dob: "1990-05-10",
  authorized: true,
  creditScore: 750,
  propertyValue: 10000000,
  lapPropertyType: "Residential",
  lapCity: "Metropolitan",
  lapUsage: "Self-occupied",
};

describe("eligibility income period", () => {
  it("uses monthly income for salaried applicants", () => {
    const result = normalizeInput(
      {
        ...applicantDetails,
        occupation: "Salaried",
        monthlyIncome: 200000,
      },
      "lap",
    );

    expect(result.inputs.monthlyIncome).toBe(200000);
    expect(result.inputs.annualIncome).toBe(0);
  });

  it.each(["Self Employed - Business", "Self Employed - Professional"])(
    "uses annual income for %s applicants",
    (occupation) => {
      const result = normalizeInput(
        {
          ...applicantDetails,
          occupation,
          annualIncome: 2400000,
          monthlyIncome: 999999,
        },
        "lap",
      );

      expect(result.inputs.monthlyIncome).toBe(200000);
      expect(result.inputs.annualIncome).toBe(2400000);
    },
  );

  it("requires annual income for self-employed applicants", () => {
    expect(() =>
      normalizeInput(
        {
          ...applicantDetails,
          occupation: "Self Employed - Business",
          monthlyIncome: 200000,
        },
        "lap",
      ),
    ).toThrow("Enter your annual income");
  });
});
