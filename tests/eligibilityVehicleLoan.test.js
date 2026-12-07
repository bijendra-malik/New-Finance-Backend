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
  vehicleModelNumber: 12345,
  vehiclePrice: 1500000,
  creditScore: 750,
};

describe("Vehicle Loan eligibility inputs", () => {
  it("preserves vehicle company and model details with the price", () => {
    const result = normalizeInput(vehicleApplication, "vehicleLoan");

    expect(result.inputs.vehicleCompanyName).toBe("Honda");
    expect(result.inputs.vehicleModelNumber).toBe(12345);
    expect(result.inputs.vehiclePrice).toBe(1500000);
  });

  it("rejects a text model name in the numeric model-number field", () => {
    expect(() =>
      normalizeInput(
        { ...vehicleApplication, vehicleModelNumber: "City" },
        "vehicleLoan",
      ),
    ).toThrow("Enter a valid numeric vehicle model number");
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
      vehicle: { companyName: "Honda", modelNumber: 12345, price: 1500000 },
      caps: [{ key: "asset", label: "Loan supported by the vehicle", value: 1350000 }],
      binding: "Loan supported by the vehicle",
      productData: { credit: { band: "750 and above, excellent" } },
      message: "Indicative vehicle loan estimate.",
    });

    expect(result.vehicle).toEqual({ companyName: "Honda", modelNumber: 12345, price: 1500000 });
    expect(result.caps).toHaveLength(1);
    expect(result.binding).toBe("Loan supported by the vehicle");
    expect(result.message).toBe("Indicative vehicle loan estimate.");
  });
});
