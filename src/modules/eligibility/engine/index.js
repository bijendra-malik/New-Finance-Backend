/*
==========================================
Eligibility engine — family dispatcher

Website ke EligibilityCalculatorPage ke computeOutcome() ka 1:1 port:
product.family dekh kar wahi family engine chalta hai aur wahi fields
bheje jaate hain. Inputs flat FormState keys me aate hain (numbers).
==========================================
*/

const { CREDIT_SCORE_FLOOR, lowScoreMessage, maxTenureFor } = require("./core");
const { termEligibility } = require("./term");
const { goldEligibility } = require("./gold");
const { educationEligibility } = require("./education");
const { projectEligibility } = require("./project");
const { commercialEligibility } = require("./commercial");
const { turnoverEligibility } = require("./turnover");
const { workingCapitalEligibility } = require("./workingCapital");
const { lrdEligibility, LRD_ROI, LRD_TENURE_YEARS, formulaFor } = require("./lrd");
const { shareEligibility } = require("./shares");

const evaluateProduct = (product, inputs) => {
  const tenure = maxTenureFor(product);

  if (product.family === "lrd") {
    return lrdEligibility({
      product,
      roi: LRD_ROI,
      monthlyRent: inputs.lrdRent,
      leaseMonths: Math.round(inputs.lrdLeaseYears * 12),
      propertyValue: inputs.lrdPropertyValue,
      repaymentMonths: LRD_TENURE_YEARS * 12,
      ltvPercent: inputs.lrdLtv,
      deductionPct: inputs.lrdDeduction,
      coveragePct: inputs.lrdCoverage,
      creditScore: inputs.creditScore,
    });
  }

  if (product.family === "education") {
    return educationEligibility({
      product,
      roi: inputs.roi,
      months: tenure,
      courseFees: inputs.eduFees,
      hostelCost: inputs.eduHostel,
      otherCost: inputs.eduOther,
      scholarships: inputs.eduScholarship,
      monthlyIncome: inputs.monthlyIncome,
      existingEmi: inputs.existingEmi,
      creditScore: inputs.creditScore,
    });
  }

  if (product.family === "project") {
    return projectEligibility({
      product,
      months: tenure,
      projectCost: inputs.projectCost,
      promoterContribution: inputs.projectContribution,
      monthlyCashFlow: inputs.projectCashFlow,
      dscr: inputs.projectDscr,
      creditScore: inputs.creditScore,
    });
  }

  if (product.family === "commercial") {
    return commercialEligibility({
      product,
      roi: inputs.roi,
      months: tenure,
      propertyValue: inputs.propertyValue,
      monthlyRent: inputs.commercialRent,
      monthlyIncome: inputs.monthlyIncome,
      existingEmi: inputs.existingEmi,
      coApplicantIncome: inputs.commercialCoApplicant,
      coApplicantEmi: inputs.coApplicantEmi,
      ltvPct: inputs.commercialLtv,
      creditScore: inputs.creditScore,
    });
  }

  if (product.family === "turnover") {
    return turnoverEligibility({
      product,
      turnover: inputs.turnover,
      assessmentPct: inputs.wcAssessment,
      marginPct: inputs.wcMarginPct,
      currentAssets: inputs.wcCurrentAssets,
      currentLiabilities: inputs.wcCurrentLiabilities,
      mode: inputs.wcMethod,
      existingLimit: inputs.wcExistingLimit,
      creditScore: inputs.creditScore,
    });
  }

  if (product.family === "gold") {
    return goldEligibility({
      product,
      roi: inputs.roi,
      grams: inputs.goldGrams,
      ratePerGram: inputs.goldRate,
      months: tenure,
      monthlyIncome: inputs.monthlyIncome,
      existingEmi: inputs.existingEmi,
      coApplicantIncome: inputs.coApplicantIncome,
      coApplicantEmi: inputs.coApplicantEmi,
      creditScore: inputs.creditScore,
    });
  }

  if (product.family === "wc") {
    return workingCapitalEligibility({
      product,
      turnover: inputs.turnover,
      stock: inputs.stock,
      debtors: inputs.debtors,
      otherCurrentLiabilities: inputs.otherCurrentLiabilities,
      existingLimit: inputs.odExistingLimit,
      creditScore: inputs.creditScore,
    });
  }

  if (product.family === "share") {
    return shareEligibility({
      product,
      roi: inputs.roi,
      marketValue: inputs.shareValue,
      monthlyIncome: inputs.monthlyIncome,
      existingEmi: inputs.existingEmi,
      coApplicantIncome: inputs.coApplicantIncome,
      coApplicantEmi: inputs.coApplicantEmi,
      months: tenure,
      ltvPct: inputs.shareLtv,
      existingExposure: inputs.shareExposure,
      creditScore: inputs.creditScore,
    });
  }

  const asset = product.asset;
  return termEligibility({
    product,
    monthlyIncome: inputs.monthlyIncome,
    existingEmi: inputs.existingEmi,
    coApplicantIncome: inputs.coApplicantIncome,
    coApplicantEmi: inputs.coApplicantEmi,
    tenureMonths: inputs.tenureMonths > 0 ? inputs.tenureMonths : tenure,
    roi: inputs.roi,
    assetValue: asset ? inputs[asset.field] : 0,
    assetType: product.key === "lap" ? inputs.lapAssetType : undefined,
    cityCategory: product.key === "lap" ? inputs.lapCity : undefined,
    existingLoanOnAsset: product.key === "lap" ? inputs.lapExistingLoan : 0,
    rentalIncome: product.key === "lap" && inputs.lapUsage === "Rented Out" ? inputs.lapRent : 0,
    creditScore: inputs.creditScore,
  });
};

/*
Score floor se neeche: family engine ka poora calculation wahi rehta hai
(headline, EMI, caps), bas result not eligible hota hai aur message me
low-score warning + amount chala jaata hai.
*/
const evaluate = (product, inputs) => {
  const outcome = evaluateProduct(product, inputs);
  delete outcome.suggestions;

  const score = Number(inputs.creditScore) || 0;
  if (!outcome.eligible || score <= 0 || score >= CREDIT_SCORE_FLOOR) return outcome;

  return {
    ...outcome,
    eligible: false,
    reasonCode: "CREDIT_SCORE_LOW",
    message: lowScoreMessage(outcome.headline),
  };
};

module.exports = { evaluate, formulaFor };
