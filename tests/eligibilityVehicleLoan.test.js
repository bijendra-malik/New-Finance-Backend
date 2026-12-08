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
    const alphanumericModel = normalizeInput(
      { ...vehicleApplication, vehicleModelNumber: "Swift VXi 2024" },
      "vehicleLoan",
    );

    expect(result.inputs.vehicleCompanyName).toBe("Honda");
    expect(result.inputs.vehicleModelNumber).toBe("Swift VXi");
    expect(numericModel.inputs.vehicleModelNumber).toBe("12345");
    expect(alphanumericModel.inputs.vehicleModelNumber).toBe("Swift VXi 2024");
    expect(result.inputs.vehiclePrice).toBe(1500000);
  });

  it("allows numeric or alphabetic model values through eligibility calculation", () => {
    for (const vehicleModelNumber of [12345, "Swift VXi"]) {
      const normalized = normalizeInput(
        { ...vehicleApplication, vehicleModelNumber },
        "vehicleLoan",
      );
      const outcome = evaluate(normalized.product, normalized.inputs);

      expect(outcome.eligible).toBe(true);
      expect(outcome.headline).toBeGreaterThan(0);
    }
  });

  it("accepts vehicleCompanyName and vehicleModelNumber with a numeric model", () => {
    const body = {
      occupation: "Salaried",
      monthlyIncome: 100000,
      existingEmi: 0,
      vehiclePrice: 1000000,
      vehicleCompanyName: "Tata Nexon",
      vehicleModelNumber: 123,
      fullName: "TV",
      mobile: "7065119000",
      email: "tv@example.com",
      dob: "2002-10-11",
      creditScore: 780,
      authorized: true,
    };
    const normalized = normalizeInput(body, "vehicleLoan");
    const outcome = evaluate(normalized.product, normalized.inputs);

    expect(normalized.inputs.vehicleCompanyName).toBe("Tata Nexon");
    expect(normalized.inputs.vehicleModelNumber).toBe("123");
    expect(outcome.eligible).toBe(true);
    expect(outcome.headline).toBe(900000);
    expect(outcome.monthly).toBe(18465);

    const check = eligibilityService.toCheckView({
      _id: "vehicle-check",
      productCode: "vehicle_loan",
      productKey: "vehicleLoan",
      productLabel: "Vehicle Loan",
      family: "term",
      name: normalized.applicant.fullName,
      mobile: normalized.applicant.mobile,
      email: normalized.applicant.email,
      dateOfBirth: normalized.applicant.dateOfBirth,
      age: normalized.applicant.age,
      monthlyIncome: normalized.inputs.monthlyIncome,
      existingEmi: normalized.inputs.existingEmi,
      creditScore: normalized.inputs.creditScore,
      roi: outcome.roi,
      tenureMonths: outcome.months,
      maxLoanAmount: outcome.headline,
      headline: outcome.headline,
      monthly: outcome.monthly,
      eligible: outcome.eligible,
      message: outcome.message,
      binding: outcome.binding,
      caps: outcome.caps,
      inputs: normalized.inputs,
      outcome,
      productData: { credit: outcome.credit },
    });
    const response = eligibilityService.toPublicResult(check);

    expect(response.vehicle).toEqual({
      companyName: "Tata Nexon",
      modelNumber: "123",
      price: 1000000,
    });
  });

  it("requires both canonical vehicle company and model fields", () => {
    expect(() =>
      normalizeInput(
        { ...vehicleApplication, vehicleCompanyName: "", vehicleModelNumber: "" },
        "vehicleLoan",
      ),
    ).toThrow("Enter the vehicle company name");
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
        companyName: "Tata Nexon 2025",
        modelNumber: "123 VXi",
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
      companyName: "Tata Nexon 2025",
      modelNumber: "123 VXi",
      price: 1500000,
    });
    expect(result.coApplicantIncome).toBe(50000);
    expect(result.coApplicantEmi).toBe(5000);
    expect(result.caps).toHaveLength(1);
    expect(result.binding).toBe("Loan supported by the vehicle");
    expect(result.message).toBe("Indicative vehicle loan estimate.");
  });
});
