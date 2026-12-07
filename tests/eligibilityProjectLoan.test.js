const { evaluate } = require("../src/modules/eligibility/engine");
const { normalizeInput } = require("../src/modules/eligibility/eligibility.input");
const eligibilityService = require("../src/modules/eligibility/eligibility.service");

const projectApplication = {
  fullName: "Ananya Verma",
  mobile: "9876501234",
  email: "ananya.verma@example.com",
  dob: "1985-01-15",
  authorized: true,
  creditScore: 750,
  projectCost: 15000000,
  projectContribution: 10000000,
  projectCashFlow: 120000,
};

describe("Project Loan public response", () => {
  it("returns project caps and details without generic income or interest fields", () => {
    const normalized = normalizeInput(projectApplication, "projectLoan");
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
      project: {
        projectCost: normalized.inputs.projectCost,
        promoterContribution: normalized.inputs.projectContribution,
        monthlyCashFlow: normalized.inputs.projectCashFlow,
        fundingGap:
          normalized.inputs.projectCost - normalized.inputs.projectContribution,
        dscr: outcome.dscr,
      },
      caps: outcome.caps,
      binding: outcome.binding,
      message: outcome.message,
    });

    expect(response.headline).toBe(4466000);
    expect(response.monthly).toBe(95992);
    expect(response.project).toEqual({
      projectCost: 15000000,
      promoterContribution: 10000000,
      monthlyCashFlow: 120000,
      fundingGap: 5000000,
      dscr: 1.25,
    });
    expect(response.caps.map((cap) => cap.key)).toEqual(["cost", "dscr"]);
    expect(response).not.toHaveProperty("totalInterest");
    expect(response).not.toHaveProperty("monthlyIncome");
    expect(response).not.toHaveProperty("existingEmi");
    expect(response.bindingMessage).toBe(
      "You get the lowest of these — the smallest figure becomes your estimate.",
    );
    expect(response.detailsMessage).toBe(
      "Based on a ₹1,50,00,000 project with ₹1,00,00,000 from the promoters.",
    );
    expect(response.message).toContain("The funding gap is ₹50,00,000");
    expect(response.message).toContain("supports ₹44,66,000 at a 1.25× DSCR");
  });
});
