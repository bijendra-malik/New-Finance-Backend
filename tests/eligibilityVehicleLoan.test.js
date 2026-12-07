const { evaluate } = require("../src/modules/eligibility/engine");
const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");

const vehicleApplication = {
  fullName: "Rahul Sharma",
  mobile: "9876543210",
  email: "rahul@example.com",
  dob: "1990-05-10",
  authorized: true,
  occupation: "Salaried",
  monthlyIncome: 200000,
  existingEmi: 15000,
  vehicleCompanyName: "Honda",
  vehicleModelNumber: "Swift VXi",
  vehiclePrice: 1500000,
  creditScore: 750,
};

describe("Vehicle Loan eligibility inputs", () => {
  it("preserves vehicle company and model details with the price", () => {
    const result = normalizeInput(vehicleApplication, "vehicleLoan");
    const numericModel = normalizeInput(
      { ...vehicleApplication, vehicleModelNumber: 12345 },
      "vehicleLoan",
    );

    expect(result.inputs.vehicleCompanyName).toBe("Honda");
    expect(result.inputs.vehicleModelNumber).toBe("Swift VXi");
    expect(numericModel.inputs.vehicleModelNumber).toBe("12345");
    expect(result.inputs.vehiclePrice).toBe(1500000);
  });

  it("uses annual net profit when the vehicle applicant is self-employed", () => {
    const normalized = normalizeInput(
      {
        ...vehicleApplication,
        occupation: "Self Employed - Business",
        monthlyIncome: undefined,
        annualIncome: 2400000,
      },
      "vehicleLoan",
    );
    const outcome = evaluate(normalized.product, normalized.inputs);

    expect(normalized.inputs.monthlyIncome).toBe(200000);
    expect(outcome.foir.income).toBe(200000);
  });

  it("counts co-applicant income and EMI in vehicle loan repayment capacity", () => {
    const normalized = normalizeInput(
      { ...vehicleApplication, coApplicantIncome: 50000, coApplicantEmi: 5000 },
      "vehicleLoan",
    );
    const outcome = evaluate(normalized.product, normalized.inputs);

    expect(outcome.foir.income).toBe(250000);
    expect(outcome.foir.existing).toBe(20000);
  });

  it("rejects vehicle-specific fields on another calculator", () => {
    expect(() => normalizeInput(vehicleApplication, "home")).toThrow(
      "Vehicle details can only be used with the Vehicle Loan calculator",
    );
  });

  it("keeps vehicle details and calculation fields in the public response", () => {
    const result = eligibilityService.toPublicResult({
      productKey: "vehicleLoan",
      eligible: true,
      headline: 1000000,
      maxLoanAmount: 1000000,
      monthly: 20484,
      monthlyLabel: "Monthly EMI",
      tenureMonths: 60,
      roi: 8.5,
      monthlyIncome: 200000,
      existingEmi: 15000,
      creditScore: 750,
      vehicle: {
        companyName: "Honda",
        modelNumber: "Swift VXi",
        price: 1500000,
        coApplicantIncome: 50000,
        coApplicantEmi: 5000,
      },
      caps: [{ key: "asset", label: "Loan supported by the vehicle", value: 1350000 }],
      binding: "Loan supported by the vehicle",
      productData: { credit: { band: "750 and above, excellent" } },
      message: "Indicative vehicle loan estimate.",
    });

    expect(result.vehicle).toEqual({
      companyName: "Honda",
      modelNumber: "Swift VXi",
      price: 1500000,
    });
    expect(result.coApplicantIncome).toBe(50000);
    expect(result.coApplicantEmi).toBe(5000);
    expect(result.caps).toHaveLength(1);
    expect(result.binding).toBe("Loan supported by the vehicle");
    expect(result.message).toBe("Indicative vehicle loan estimate.");
  });
});
