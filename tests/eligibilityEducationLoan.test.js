const { evaluate } = require("../src/modules/eligibility/engine");
const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");

const educationApplication = {
  fullName: "Rahul Sharma",
  mobile: "9876543210",
  email: "rahul@example.com",
  dob: "1980-05-10",
  authorized: true,
  monthlyIncome: 100000,
  eduFees: 850000,
  eduHostel: 0,
  eduOther: 0,
  eduScholarship: 0,
  existingEmi: 30000,
  creditScore: 750,
};

describe("Education Loan eligibility", () => {
  it("uses applicant income and returns course-cost and income caps", () => {
    const normalized = normalizeInput(educationApplication, "educationLoan");
    const outcome = evaluate(normalized.product, normalized.inputs);
    const response = eligibilityService.toPublicResult({
      productKey: normalized.product.key,
      eligible: outcome.eligible,
      headline: outcome.headline,
      maxLoanAmount: outcome.headline,
      monthly: outcome.monthly,
      monthlyLabel: outcome.monthlyLabel,
      tenureMonths: outcome.months,
      roi: outcome.roi,
      monthlyIncome: normalized.inputs.monthlyIncome,
      existingEmi: normalized.inputs.existingEmi,
      creditScore: normalized.inputs.creditScore,
      education: {
        courseFees: normalized.inputs.eduFees,
        hostelAndLivingCosts: normalized.inputs.eduHostel,
        otherEligibleExpenses: normalized.inputs.eduOther,
        scholarships: normalized.inputs.eduScholarship,
        courseCost:
          normalized.inputs.eduFees +
          normalized.inputs.eduHostel +
          normalized.inputs.eduOther,
      },
      caps: outcome.caps,
      binding: outcome.binding,
      productData: { credit: outcome.credit },
      message: outcome.message,
    });

    expect(outcome.headline).toBe(765000);
    expect(outcome.monthly).toBe(8493);
    expect(outcome.foir.income).toBe(100000);
    expect(response.education.courseCost).toBe(850000);
    expect(response.education.scholarships).toBe(0);
    expect(response.education).not.toHaveProperty("coApplicantIncome");
    expect(response).not.toHaveProperty("courseCost");
    expect(response).not.toHaveProperty("scholarships");
    expect(response).not.toHaveProperty("coApplicantIncome");
    expect(response).not.toHaveProperty("monthlyIncome");
    expect(response.tenureYears).toBe(10);
    expect(response.caps.map((cap) => cap.key)).toEqual(["foir", "cost"]);
    expect(response.message).toContain("₹36,02,000");
    expect(response.message).toContain("₹7,65,000");
    expect(response.bindingMessage).toBe(
      "Loan supported by the course cost is the tighter limit, so it sets the estimate.",
    );
    expect(response.creditBand).toBe("750 and above, excellent");
    expect(response.detailsMessage).not.toContain("co-applicant");
  });

  it("shows applicant income repayment capacity", () => {
    const normalized = normalizeInput(
      {
        ...educationApplication,
        monthlyIncome: 150000,
        existingEmi: 5000,
        eduFees: 2000000,
        eduHostel: 300000,
        eduOther: 100000,
        eduScholarship: 200000,
      },
      "educationLoan",
    );
    const outcome = evaluate(normalized.product, normalized.inputs);
    const response = eligibilityService.toPublicResult({
      productKey: normalized.product.key,
      eligible: outcome.eligible,
      headline: outcome.headline,
      maxLoanAmount: outcome.headline,
      monthly: outcome.monthly,
      monthlyLabel: outcome.monthlyLabel,
      tenureMonths: outcome.months,
      roi: outcome.roi,
      monthlyIncome: normalized.inputs.monthlyIncome,
      existingEmi: normalized.inputs.existingEmi,
      creditScore: normalized.inputs.creditScore,
      education: {
        courseFees: normalized.inputs.eduFees,
        hostelAndLivingCosts: normalized.inputs.eduHostel,
        otherEligibleExpenses: normalized.inputs.eduOther,
        scholarships: normalized.inputs.eduScholarship,
        courseCost:
          normalized.inputs.eduFees +
          normalized.inputs.eduHostel +
          normalized.inputs.eduOther,
      },
      caps: outcome.caps,
      binding: outcome.binding,
      productData: { credit: outcome.credit },
      message: outcome.message,
    });

    expect(outcome.foir.income).toBe(150000);
    expect(response.caps.map((cap) => cap.key)).toEqual(["foir", "cost"]);
    expect(response.caps[0].label).toBe("Repayment capacity");
    expect(response.education).not.toHaveProperty("coApplicantIncome");
    expect(response).not.toHaveProperty("coApplicantIncome");
    expect(response.detailsMessage).not.toContain("co-applicant");
    expect(response.message).toContain("Your income can repay");
  });

  it("requires the form's course fees and existing EMI fields", () => {
    const missingRequired = { ...educationApplication };
    delete missingRequired.eduFees;

    expect(() => normalizeInput(missingRequired, "educationLoan")).toThrow(
      "Enter the course fees",
    );
    expect(() => {
      const missingEmi = { ...educationApplication };
      delete missingEmi.existingEmi;
      normalizeInput(missingEmi, "educationLoan");
    }).toThrow("Enter your total existing monthly EMI");
  });
});
