const crypto = require("crypto");
const mongoose = require("mongoose");

const { EligibilityCheck } = require("./eligibility.model");
const Admin = require("../admin/admin.model");
const { rateCard, calculateEligibility } = require("./eligibility.rules");
const { normalizeInput, resolveProduct, legacyCodeFor, text } = require("./eligibility.input");
const {
  FOIR_CAP,
  PRODUCTS,
  RENTAL_HAIRCUT,
  GOLD_LTV,
  assetLtvFor,
  commercialLtvFor,
  creditPolicyFor,
  money,
  roundTo,
} = require("./engine/core");
const { nextEligibilityCheckNo } = require("../../utils/sequence");

/*
==========================================
Eligibility service

Public POST /api/eligibility/check (ya /calculator/:slug):
  flat form body -> validate -> family engine -> snapshot save -> response.

Admin panel isi collection ko list/stats se padhta hai; purane flat fields
(product, maxLoanAmount, emi, reason...) waise hi rehte hain taaki panel ko
badalna na pade.
==========================================
*/

const MAX_PAGE_SIZE = 100;
const DUPLICATE_WINDOW_MS = 60 * 1000;
const MAX_MESSAGE = 1200;

/* Website result card ka top label (badge) — engine ka per-product label
   ("Indicative gold loan" / "Indicative sanctioned limit"…) card par dikhta
   nahi, isliye public response me yahi ek text jaata hai. */
const PUBLIC_HEADLINE_LABEL = "A Bank or NBFC may offer";

const clampText = (value, max) => {
  const trimmed = text(value);
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
};

const notFound = (message = "Eligibility check not found") => {
  const error = new Error(message);
  error.statusCode = 404;
  return error;
};

const LAP_PRODUCT = PRODUCTS.find((product) => product.key === "lap");
const HOME_PRODUCT = PRODUCTS.find((product) => product.key === "home");

/* Dono secured products par form ke same co-applicant fields aate hain. */
const coApplicantOf = (inputs) => ({
  coApplicantIncome: Number(inputs.coApplicantIncome) || 0,
  coApplicantEmi: Number(inputs.coApplicantEmi) || 0,
});

/*
LAP ka property block — admin drawer me "Property" section isi se banta hai.
Values saved inputs snapshot se aati hain, isliye purane checks par bhi
retroactively dikhti hain. Rent sirf tab count hota hai jab usage
"Rented Out" ho, aur 75% haircut ke saath (engine ka RENTAL_HAIRCUT).
*/
const propertyView = (item) => {
  /* productKey purane records me khaali ho sakta hai — legacy code se bhi pehchano. */
  if (item.productKey !== "lap" && item.productCode !== "loan_against_property") return null;

  const inputs = item.inputs || {};
  const marketValue = Number(inputs.propertyValue) || 0;
  const usage = text(inputs.lapUsage) || "Self-occupied";
  const monthlyRent = Number(inputs.lapRent) || 0;
  const rentCounted = usage === "Rented Out" ? Math.round(monthlyRent * RENTAL_HAIRCUT) : 0;
  const ltv =
    marketValue > 0
      ? assetLtvFor(LAP_PRODUCT.asset, marketValue, text(inputs.lapAssetType), text(inputs.lapCity))
      : 0;

  return {
    type: text(inputs.lapPropertyType),
    typeOther: text(inputs.lapPropertyOther),
    usage,
    city: text(inputs.lapCity),
    marketValue,
    monthlyRent,
    rentCounted,
    existingLoan: Number(inputs.lapExistingLoan) || 0,
    ltvPercent: ltv > 0 ? Math.round(ltv * 1000) / 10 : null,
    ...coApplicantOf(inputs),
  };
};

/*
Commercial purchase ka property block — LAP ke propertyView jaisa, saved
inputs se. LTV engine ke helper se aata hai, isliye cap label aur yahan ka
number kabhi alag nahi ho sakte.
*/
const commercialView = (item) => {
  /* Purane records me family khaali ho sakta hai — productKey se bhi pehchano. */
  if (item.family !== "commercial" && item.productKey !== "commercialPurchase") return null;

  const inputs = item.inputs || {};
  const propertyValue = Number(inputs.propertyValue) || 0;
  const ltv = commercialLtvFor(Number(inputs.commercialLtv));
  const propertyCap = Array.isArray(item.caps)
    ? item.caps.find((cap) => cap.key === "asset")
    : null;
  const propertyLoanAmount = propertyCap
    ? Number(propertyCap.value) || 0
    : roundTo(propertyValue * ltv, 1000);
  const estimatedLoan = Number(item.headline) || Number(item.maxLoanAmount) || 0;
  const monthlyRent = Number(inputs.commercialRent) || 0;

  return {
    propertyValue,
    ltvPercent: Math.round(ltv * 100),
    propertyLoanAmount,
    downPayment: Math.max(0, propertyValue - estimatedLoan),
    monthlyRent,
    rentCounted: Math.round(monthlyRent * RENTAL_HAIRCUT),
    coApplicantIncome: Number(inputs.commercialCoApplicant) || 0,
    coApplicantEmi: Number(inputs.coApplicantEmi) || 0,
  };
};

/*
Home loan ka asset block — form ka property value aur co-applicant. LAP ke
property block se alag, kyunki home me property type, city aur rent nahi hote.
*/
const homeView = (item) => {
  const isHome = item.productKey === "home" || item.productCode === "home_loan";
  const inputs = item.inputs || {};
  const propertyValue = Number(inputs.propertyValue) || 0;
  if (!isHome || propertyValue <= 0) return null;

  return {
    propertyValue,
    ltvPercent: Math.round(HOME_PRODUCT.asset.ltv * 100),
    ...coApplicantOf(inputs),
  };
};

/*
Response me sirf wahi fields jaate hain jinka value hai. Income/EMI, property ya
FOIR wale blocks un products me 0 / null hote hain jo unhe poochhte hi nahi
(OD/CC, working capital...), isliye unhe response se hata dete hain. Admin
parser missing key ko 0 / null hi samajhta hai, isliye shape badalne se kuch
nahi tootta.
*/
const blankValue = (value) => {
  if (value === null || value === undefined || value === "") return true;
  if (typeof value === "number") return value === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (value instanceof Date) return false;
  if (typeof value === "object") return Object.keys(value).length === 0;
  return false;
};

const compact = (view) => {
  const result = {};
  for (const [key, value] of Object.entries(view)) {
    if (blankValue(value)) continue;
    if (value instanceof Date || Array.isArray(value) || typeof value !== "object") {
      result[key] = value;
      continue;
    }
    const nested = {};
    for (const [innerKey, innerValue] of Object.entries(value)) {
      if (!blankValue(innerValue)) nested[innerKey] = innerValue;
    }
    if (Object.keys(nested).length > 0) result[key] = nested;
  }
  return result;
};

/* Ek hi flat view — public response aur admin list dono isi shape par chalte hain. */
const toCheckView = (doc) => {
  const item = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  const outcome = item.outcome || {};
  const inputs = item.inputs || {};
  const caps = Array.isArray(item.caps)
    ? item.caps.map((cap) => ({ key: cap.key || "", label: cap.label || "", value: cap.value || 0 }))
    : [];
  const vehicle =
    item.productKey === "vehicleLoan"
      ? {
          companyName: text(inputs.vehicleCompanyName),
          modelNumber: inputs.vehicleModelNumber || null,
          price: inputs.vehiclePrice || 0,
          coApplicantIncome: inputs.coApplicantIncome || 0,
          coApplicantEmi: inputs.coApplicantEmi || 0,
        }
      : null;
  const education =
    item.productKey === "educationLoan"
      ? {
          courseFees: inputs.eduFees || 0,
          hostelAndLivingCosts: inputs.eduHostel || 0,
          otherEligibleExpenses: inputs.eduOther || 0,
          scholarships: inputs.eduScholarship || 0,
          courseCost: (inputs.eduFees || 0) + (inputs.eduHostel || 0) + (inputs.eduOther || 0),
          coApplicantIncome: inputs.coApplicantIncome || 0,
        }
      : null;
  const project =
    item.productKey === "projectLoan"
      ? {
          projectCost: Number(inputs.projectCost) || 0,
          promoterContribution: Number(inputs.projectContribution) || 0,
          monthlyCashFlow: Number(inputs.projectCashFlow) || 0,
          fundingGap: Math.max(
            0,
            (Number(inputs.projectCost) || 0) - (Number(inputs.projectContribution) || 0),
          ),
          dscr: Number(outcome.dscr) || Number(inputs.projectDscr) || 1.25,
        }
      : null;
  const goldSnapshot = outcome.gold || (item.productData && item.productData.gold) || {};
  const workCapitalSnapshot =
    outcome.workCapital || (item.productData && item.productData.workCapital) || {};
  const odCcSnapshot =
    outcome.odCc ||
    outcome.workCapital ||
    (item.productData && (item.productData.odCc || item.productData.workCapital)) ||
    {};
  const goldCaps = Array.isArray(item.caps) ? item.caps : [];
  const goldWeightGrams = Number(inputs.goldGrams) || Number(goldSnapshot.netWeight) || 0;
  const goldRatePerGram = Number(inputs.goldRate) || 0;
  const goldValue = Number(goldSnapshot.value) || goldWeightGrams * goldRatePerGram;
  const goldCap = goldCaps.find((cap) => cap.key === "gold");
  const gold =
    item.productKey === "goldLoan"
        ? {
            weightGrams: goldWeightGrams,
            purityCarat: Number(inputs.goldCarat) || 22,
            ratePerGram: goldRatePerGram,
            goldValue: Math.round(goldValue),
            ltvPercent: Math.round((Number(goldSnapshot.ltv) || GOLD_LTV) * 100),
            loanSupportedByGold: Number(goldCap && goldCap.value) || 0,
            coApplicantIncome: Number(inputs.coApplicantIncome) || 0,
            coApplicantEmi: Number(inputs.coApplicantEmi) || 0,
          }
        : null;
  const shareSnapshot = outcome.share || (item.productData && item.productData.share) || {};
  const shareCaps = Array.isArray(item.caps) ? item.caps : [];
  const shareMarketValue = Number(inputs.shareValue) || Number(shareSnapshot.value) || 0;
  const shareLtv =
    Number(shareSnapshot.ltv) || (Number(inputs.shareLtv) || 60) / 100;
  const shareAssetCap = shareCaps.find((cap) => cap.key === "asset");
  const share =
    item.productKey === "loanAgainstShares"
    ? {
        marketValue: shareMarketValue,
        ltvPercent: Math.round(shareLtv * 100),
        grossLtvLimit:
          Number(shareSnapshot.gross) || roundTo(shareMarketValue * shareLtv, 1000),
        existingLoanAgainstShares:
          Number(inputs.shareExposure) || Number(shareSnapshot.existingExposure) || 0,
        loanSupportedByShares:
          Number(shareAssetCap && shareAssetCap.value) ||
          Number(shareSnapshot.available) ||
          0,
        repaymentLimit:
          Number(shareCaps.find((cap) => cap.key === "foir")?.value) || 0,
        coApplicantIncome: Number(inputs.coApplicantIncome) || 0,
        coApplicantEmi: Number(inputs.coApplicantEmi) || 0,
      }
    : null;
  const leaseSnapshot = outcome.lease || (item.productData && item.productData.lease) || {};
  const leaseCaps = Array.isArray(item.caps) ? item.caps : [];
  const lease =
    item.productKey === "leaseRentalDiscounting"
      ? {
          monthlyRent: Number(inputs.lrdRent) || Number(leaseSnapshot.rent) || 0,
          annualRent: Number(leaseSnapshot.annualRent) || 0,
          remainingLeaseMonths:
            Number(leaseSnapshot.leaseMonths) || Math.round((Number(inputs.lrdLeaseYears) || 0) * 12),
          remainingLeaseYears: Number(inputs.lrdLeaseYears) || 0,
          propertyValue: Number(inputs.lrdPropertyValue) || Number(leaseSnapshot.propertyValue) || 0,
          ltvPercent: Math.round(
            (Number(leaseSnapshot.ltv) || (Number(inputs.lrdLtv) || 70) / 100) * 100,
          ),
          deductionPercent: Number(inputs.lrdDeduction) || 10,
          coveragePercent: Number(inputs.lrdCoverage) || 70,
          netMonthlyRent: Number(leaseSnapshot.netRent) || 0,
          supportedEmi: Number(leaseSnapshot.supportedEmi) || 0,
          rentalLimit:
            Number(leaseCaps.find((cap) => cap.key === "lease")?.value) ||
            Number(leaseSnapshot.rentalLimit) ||
            0,
          propertyLimit:
            Number(leaseCaps.find((cap) => cap.key === "asset")?.value) ||
            Number(leaseSnapshot.propertyLimit) ||
            0,
        }
      : null;

  const view = compact({
    id: String(item._id || item.id || ""),
    checkNo: item.checkNo || null,
    name: item.name || "",
    mobile: item.mobile || "",
    email: item.email || "",
    dateOfBirth: item.dateOfBirth || null,
    age: item.age !== undefined && item.age !== null ? item.age : null,
    /*
    Occupation sirf term products (jinke form me select hai) ka jawab hai.
    Purane records me baaki products ke liye default "Salaried" save ho gaya
    tha — response me wahi default dikhana galat hai, isliye chhupa dete hain.
    */
    occupation: item.family === "term" ? item.occupation || "" : "",

    product: item.productCode || "",
    productKey: item.productKey || "",
    productLabel: item.productLabel || "",
    family: item.family || "",

    monthlyIncome: item.monthlyIncome || 0,
    annualIncome: item.annualIncome || 0,
    property: propertyView(item),
    commercial: commercialView(item),
    home: homeView(item),
    vehicle,
    education,
    project,
    gold,
    share,
    lease,
    workCapital: item.productKey === "workingCapital" ? workCapitalSnapshot : null,
    odCc: item.productKey === "odCcLimit" ? odCcSnapshot : null,
    existingEmi: item.existingEmi || 0,
    creditScore: item.creditScore || 0,
    netIncome: item.netIncome || 0,
    foirPercent: item.foirPercent !== undefined && item.foirPercent !== null ? item.foirPercent : null,
    maxEmi: item.maxEmi || 0,
    /*
    FOIR income = engine ki counted income (LAP me rent ka 75% included).
    maxEmi isi income par foir% lagakar banta hai, isliye admin drawer dono
    dikhata hai — warna maxEmi income × FOIR se match nahi lagta.
    */
    foirIncome:
      outcome.foir && Number.isFinite(outcome.foir.income) ? outcome.foir.income : 0,
    /* Naye loan se pehle available EMI room = maxEmi − existing EMI. */
    emiHeadroom:
      outcome.foir && Number.isFinite(outcome.foir.income)
        ? Math.max(0, (item.maxEmi || 0) - (item.existingEmi || 0))
        : 0,

    roi: item.roi !== undefined && item.roi !== null ? item.roi : null,
    tenureMonths: item.tenureMonths !== undefined && item.tenureMonths !== null ? item.tenureMonths : null,
    maxLoanAmount: item.maxLoanAmount !== undefined && item.maxLoanAmount !== null ? item.maxLoanAmount : null,
    emi: item.emi !== undefined && item.emi !== null ? item.emi : null,
    headline: item.headline || 0,
    headlineLabel: outcome.headlineLabel || item.headlineLabel || "",
    monthly: outcome.monthly || item.monthly || 0,
    monthlyLabel: outcome.monthlyLabel || item.monthlyLabel || "",
    /** Family-specific engine blocks — saved snapshot se. */
    productData: item.productData || {},
    binding: item.binding || null,
    caps,

    eligible: Boolean(item.eligible),
    decision: item.eligible ? "eligible" : "not_eligible",
    reason: item.reason || null,
    reasonCode: item.reasonCode || null,
    message: item.message || "",

    source: item.source || "",
    checkedAt: item.createdAt || null,
    assignedTo: item.assignedAdmin
      ? {
          id: String(item.assignedAdmin._id || item.assignedAdmin),
          name: item.assignedAdmin.name || "",
          email: item.assignedAdmin.email || "",
          role: item.assignedAdmin.role || "",
        }
      : null,
    assignedBy: item.assignedBy
      ? {
          id: String(item.assignedBy._id || item.assignedBy),
          name: item.assignedBy.name || "",
        }
      : null,
    assignedAt: item.assignedAt || null,
  });
  view.assignedTo = view.assignedTo || null;
  view.assignedBy = view.assignedBy || null;
  view.assignedAt = view.assignedAt || null;
  return view;
};

/* Website card fields plus the secured-property breakdown used by the UI. */
const toPublicResult = (view) => {
  const { monthly } = view;
  const eligible = Boolean(view.eligible);

  /* Total interest engine nahi deta: EMI × tenure − principal. Interest-only
     products (OD/CC: monthly = interest at full draw) par ye negative aata hai,
     isliye null hi rehta hai. */
  const interest =
    view.maxLoanAmount > 0 && monthly > 0 && view.tenureMonths > 0
      ? Math.round(monthly * view.tenureMonths - view.maxLoanAmount)
      : 0;

  const result = {
    eligible,

    /* Engine refusal par 0 deta hai (aur `compact()` use gira deta hai) —
       dono surat me response me null hi jaana chahiye. */
    headline: view.headline || null,
    /* Badge sirf eligible card par hota hai; rejection par site apna
       "Not eligible" dikhati hai, isliye label null jaata hai. */
    headlineLabel: eligible ? PUBLIC_HEADLINE_LABEL : null,
    monthly: monthly || null,
    monthlyLabel: view.monthlyLabel ?? null,
    totalInterest: interest > 0 ? interest : null,

    roi: view.roi ?? null,
    tenureMonths: view.tenureMonths ?? null,
    tenureYears:
      view.tenureMonths > 0 ? Math.round((view.tenureMonths / 12) * 100) / 100 : null,

    /* "Based on ₹90,000 monthly net income, ₹0 of EMIs and a credit score of 700." */
    monthlyIncome: view.monthlyIncome ?? 0,
    existingEmi: view.existingEmi ?? 0,
    creditScore: view.creditScore ?? 0,
    creditBand:
      (view.productData && view.productData.credit && view.productData.credit.band) ||
      (creditPolicyFor(Number(view.creditScore)) || {}).band ||
      null,
  };

  if (view.productKey === "home" || view.productKey === "lap") {
    const securedProperty = view.productKey === "home" ? view.home || {} : view.property || {};
    result.coApplicantIncome = securedProperty.coApplicantIncome || 0;
    result.coApplicantEmi = securedProperty.coApplicantEmi || 0;
    if (view.annualIncome > 0) result.annualIncome = view.annualIncome;
    result.caps = view.caps || [];
    result.binding = view.binding ?? null;

    result.reason = view.reason ?? null;
    if (view.productKey === "lap") result.property = securedProperty;

    const incomeCap = result.caps.find((cap) => cap.key === "foir");
    const propertyCap = result.caps.find((cap) => cap.key === "asset");
    if (incomeCap && propertyCap) {
      const incomeAmount = money(incomeCap.value);
      const propertyAmount = money(propertyCap.value);
      const loanAmount = money(view.headline || 0);
      result.message =
        incomeCap.value <= propertyCap.value
          ? `Your income can repay ${incomeAmount}, while the property supports ${propertyAmount}. A bank or NBFC may lend up to the lower figure — ${loanAmount}.`
          : `Your income can repay ${incomeAmount}, but the security you offer supports only ${propertyAmount}. A bank or NBFC may lend up to the lower figure — ${loanAmount}.`;
    } else {
      result.message = view.message || "";
    }
  }

  if (view.productKey === "vehicleLoan") {
    const vehicle = view.vehicle || {};
    result.vehicle = {
      companyName: vehicle.companyName || "",
      modelNumber: vehicle.modelNumber || null,
      price: vehicle.price || 0,
    };
    result.coApplicantIncome = vehicle.coApplicantIncome || 0;
    result.coApplicantEmi = vehicle.coApplicantEmi || 0;
    result.caps = view.caps || [];
    result.binding = view.binding ?? null;
    result.message = view.message || "";
  }

  if (view.productKey === "goldLoan") {
    const gold = view.gold || {};
    result.gold = {
      weightGrams: gold.weightGrams || 0,
      purityCarat: gold.purityCarat || 22,
      ratePerGram: gold.ratePerGram || 0,
      goldValue: gold.goldValue || 0,
      ltvPercent: gold.ltvPercent || 0,
      loanSupportedByGold: gold.loanSupportedByGold || 0,
    };
    result.goldValue = gold.goldValue || 0;
    result.coApplicantIncome = gold.coApplicantIncome || 0;
    result.coApplicantEmi = gold.coApplicantEmi || 0;
    result.caps = view.caps || [];
    result.binding = view.binding ?? null;
    result.detailsMessage = `${gold.weightGrams || 0} g of ${
      gold.purityCarat || 22
    }K gold valued at ${money(gold.goldValue || 0)} (${money(gold.ratePerGram || 0)} per gram).`;
    result.message = view.message || "";
  }

  if (view.productKey === "loanAgainstShares") {
    const share = view.share || {};
    result.share = {
      marketValue: share.marketValue || 0,
      ltvPercent: share.ltvPercent || 0,
      grossLtvLimit: share.grossLtvLimit || 0,
      existingLoanAgainstShares: share.existingLoanAgainstShares || 0,
      loanSupportedByShares: share.loanSupportedByShares || 0,
      repaymentLimit: share.repaymentLimit || 0,
    };
    result.coApplicantIncome = share.coApplicantIncome || 0;
    result.coApplicantEmi = share.coApplicantEmi || 0;
    result.caps = view.caps || [];
    result.binding = view.binding ?? null;
    result.detailsMessage = `Based on shares valued at ${money(
      share.marketValue || 0,
    )} with a ${share.ltvPercent || 0}% LTV, after accounting for ${money(
      share.existingLoanAgainstShares || 0,
    )} already drawn against them.`;
    result.message = view.message || "";
  }

  if (view.productKey === "workingCapital") {
    const workCapital = {
      ...(view.workCapital || {}),
      warnings: Array.isArray(view.workCapital && view.workCapital.warnings)
        ? view.workCapital.warnings
        : [],
    };
    result.workCapital = workCapital;
    result.caps = view.caps || [];
    result.binding = view.binding ?? null;
    result.warnings = Array.isArray(workCapital.warnings) ? workCapital.warnings : [];
    result.detailsMessage = view.message || "";
    result.message = view.message || "";
  }

  if (view.productKey === "odCcLimit") {
    const odCc = {
      ...(view.odCc || view.workCapital || {}),
      warnings: Array.isArray((view.odCc || view.workCapital) && (view.odCc || view.workCapital).warnings)
        ? (view.odCc || view.workCapital).warnings
        : [],
    };
    result.odCc = odCc;
    result.workCapital = odCc;
    result.caps = view.caps || [];
    result.binding = view.binding ?? null;
    result.warnings = odCc.warnings;
    result.detailsMessage = view.message || "";
    result.message = view.message || "";
  }

  if (view.productKey === "commercialPurchase") {
    const commercial = view.commercial || {};
    const caps = view.caps || [];
    const assetCap = caps.find((cap) => cap.key === "asset");
    const incomeCap = caps.find((cap) => cap.key === "foir");
    result.commercial = {
      propertyValue: commercial.propertyValue || 0,
      ltvPercent: commercial.ltvPercent || 0,
      propertyLoanAmount: commercial.propertyLoanAmount || 0,
      downPayment: commercial.downPayment || 0,
      monthlyRent: commercial.monthlyRent || 0,
      rentCounted: commercial.rentCounted || 0,
    };
    result.downPayment = commercial.downPayment || 0;
    result.coApplicantIncome = commercial.coApplicantIncome || 0;
    result.coApplicantEmi = commercial.coApplicantEmi || 0;
    result.caps = caps;
    result.binding = view.binding ?? null;
    result.bindingMessage = "You get the lowest of these — the smallest figure becomes your estimate.";
    result.detailsMessage = view.message || "";
    result.reason = view.reason ?? null;

    if (assetCap && incomeCap) {
      const propertyAmount = money(assetCap.value);
      const incomeAmount = money(incomeCap.value);
      const loanAmount = money(view.headline || 0);
      const incomeSource = commercial.monthlyRent > 0
        ? "Your income and the rent together"
        : "Your income";
      result.message =
        incomeCap.value <= assetCap.value
          ? `${incomeSource} can repay ${incomeAmount}, while the property supports ${propertyAmount}. A bank or NBFC may lend up to the lower figure — ${loanAmount}.`
          : `${incomeSource} can repay ${incomeAmount}, but the security you offer supports only ${propertyAmount}. A bank or NBFC may lend up to the lower figure — ${loanAmount}.`;
    } else {
      result.message = view.message || "";
    }
  }

  if (view.productKey === "projectLoan") {
    const project = view.project || {};
    delete result.totalInterest;
    delete result.monthlyIncome;
    delete result.existingEmi;
    result.project = {
      projectCost: project.projectCost || 0,
      promoterContribution: project.promoterContribution || 0,
      monthlyCashFlow: project.monthlyCashFlow || 0,
      fundingGap: project.fundingGap || 0,
      dscr: project.dscr || 1.25,
    };
    result.caps = view.caps || [];
    result.binding = view.binding ?? null;
    result.bindingMessage = "You get the lowest of these — the smallest figure becomes your estimate.";
    result.detailsMessage = `Based on a ${money(project.projectCost || 0)} project with ${money(
      project.promoterContribution || 0,
    )} from the promoters.`;

    const dscrCap = result.caps.find((cap) => cap.key === "dscr");
    result.message =
      project.monthlyCashFlow > 0 && dscrCap
        ? `The funding gap is ${money(project.fundingGap)}, projected cash flow of ${money(
            project.monthlyCashFlow,
          )} a month supports ${money(dscrCap.value)} at a ${project.dscr}× DSCR, and the lower of the two sets the loan.`
        : view.message || "";
  }

  if (view.productKey === "leaseRentalDiscounting") {
    const lease = view.lease || {};
    delete result.monthlyIncome;
    delete result.existingEmi;
    result.lease = {
      monthlyRent: lease.monthlyRent || 0,
      annualRent: lease.annualRent || 0,
      remainingLeaseMonths: lease.remainingLeaseMonths || 0,
      remainingLeaseYears: lease.remainingLeaseYears || 0,
      propertyValue: lease.propertyValue || 0,
      ltvPercent: lease.ltvPercent || 0,
      deductionPercent: lease.deductionPercent || 0,
      coveragePercent: lease.coveragePercent || 0,
      netMonthlyRent: lease.netMonthlyRent || 0,
      supportedEmi: lease.supportedEmi || 0,
      rentalLimit: lease.rentalLimit || 0,
      propertyLimit: lease.propertyLimit || 0,
    };
    result.caps = view.caps || [];
    result.binding = view.binding ?? null;
    result.bindingMessage = view.binding
      ? "You get the lowest of these — the smallest figure becomes your estimate."
      : view.message || "";
    result.detailsMessage = `Based on ${money(lease.monthlyRent || 0)} of monthly rent, ${
      lease.remainingLeaseYears || 0
    } years of lease left and a property valued at ${money(lease.propertyValue || 0)}.`;
    result.disclaimer =
      "Loan eligibility shown is indicative and subject to property valuation, tenant profile, lease documentation, lender policies, credit assessment and final approval. Actual loan amount may vary.";
    result.message = view.message || "";
  }

  if (view.productKey === "educationLoan") {
    const education = view.education || {};
    const caps = view.caps || [];
    const incomeCap = caps.find((cap) => cap.key === "foir");
    const courseCap = caps.find((cap) => cap.key === "cost");
    const courseCost = education.courseCost || 0;
    const scholarships = education.scholarships || 0;

    delete result.monthlyIncome;
    result.education = {
      courseFees: education.courseFees || 0,
      hostelAndLivingCosts: education.hostelAndLivingCosts || 0,
      otherEligibleExpenses: education.otherEligibleExpenses || 0,
      scholarships: education.scholarships || 0,
      courseCost,
    };
    result.caps = caps;
    result.binding = view.binding ?? null;
    result.reason = view.reason ?? null;
    result.bindingMessage = view.binding
      ? `${view.binding} is the tighter limit, so it sets the estimate.`
      : view.message || "";
    result.detailsMessage = `Based on ${money(courseCost)} of course cost, less ${money(scholarships)} of scholarships.`;

    if (incomeCap && courseCap) {
      result.message =
        incomeCap.value <= courseCap.value
          ? `Your income can repay ${money(incomeCap.value)}, while the course cost supports ${money(
              courseCap.value,
            )}. A bank or NBFC may lend up to the lower figure — ${money(view.headline || 0)}.`
          : `Your income can repay ${money(incomeCap.value)}, but the course cost supports only ${money(
              courseCap.value,
            )}. A bank or NBFC may lend up to the lower figure — ${money(view.headline || 0)}.`;
    } else {
      result.message = view.message || "";
    }
  }

  /* The public card needs the reason and message on rejection, not suggestions. */
  if (!eligible) {
    result.reason = view.reason ?? null;
    result.message = view.message || "";
  }

  return result;
};

/**
 * Naya check: validate -> calculate -> save.
 * Same applicant + same product + same inputs 1 minute me dobara aaye to naya
 * row nahi banta (double click / retry), wahi result wapas milta hai.
 */
const createEligibilityCheck = async (body = {}, productKey, verifiedIdentity) => {
  const input = normalizeInput(body, productKey);
  if (
    !verifiedIdentity ||
    input.applicant.mobile !== verifiedIdentity.mobile ||
    input.applicant.email !== verifiedIdentity.email ||
    input.product.key !== verifiedIdentity.productKey
  ) {
    const error = new Error(
      "Eligibility details must match the verified mobile, email, and loan product",
    );
    error.statusCode = 403;
    throw error;
  }

  const { outcome, eligible, reasonCode, reasonLabel } = calculateEligibility({
    product: input.product,
    inputs: input.inputs,
  });

  const inputHash = crypto
    .createHash("sha1")
    .update(JSON.stringify({ mobile: input.applicant.mobile, product: input.product.key, inputs: input.inputs }))
    .digest("hex");

  const duplicate = await EligibilityCheck.findOne({
    inputHash,
    createdAt: { $gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
  })
    .sort({ createdAt: -1 })
    .lean();

  if (duplicate) {
    return { check: toCheckView(duplicate), duplicate: true };
  }

  /* LRD ka foir block rent coverage hai, income FOIR nahi — usse chhod dete hain. */
  const foirCap =
    outcome.foir && input.product.family !== "lrd"
      ? outcome.credit
        ? outcome.credit.foirCap
        : FOIR_CAP
      : null;
  const monthlyCap = outcome.foir ? Math.round(outcome.foir.income * (foirCap || FOIR_CAP)) : 0;

  const created = await EligibilityCheck.create({
    checkNo: await nextEligibilityCheckNo(),

    name: input.applicant.fullName,
    mobile: input.applicant.mobile,
    email: input.applicant.email,
    dateOfBirth: input.applicant.dateOfBirth,
    age: input.applicant.age,
    occupation: input.inputs.occupation,

    productCode: input.legacyCode,
    productKey: input.product.key,
    productLabel: input.product.label,
    family: input.product.family,

    monthlyIncome: input.inputs.monthlyIncome,
    annualIncome: input.inputs.annualIncome || 0,
    existingEmi: input.inputs.existingEmi,
    creditScore: input.inputs.creditScore,

    netIncome: Math.max(0, input.inputs.monthlyIncome - input.inputs.existingEmi),
    foirPercent: foirCap ? Math.round(foirCap * 1000) / 10 : null,
    maxEmi: monthlyCap,
    roi: outcome.roi || input.product.roi,
    tenureMonths: outcome.months || null,
    /* Low-score estimate par bhi amount save hota hai (eligible false rehta
       hai) — warna calculation admin aur card dono me gayab ho jaati. */
    maxLoanAmount: outcome.headline || null,
    emi: outcome.monthly || null,
    headline: outcome.headline || 0,
    headlineLabel: outcome.headlineLabel || "",
    monthly: outcome.monthly || 0,
    monthlyLabel: outcome.monthlyLabel || "",

    eligible,
    reason: eligible ? null : reasonLabel,
    reasonCode,
    message: clampText(outcome.message, MAX_MESSAGE),
    binding: outcome.binding || null,
    caps: outcome.caps || [],

    inputs: input.inputs,
    outcome,
    productData: {
      credit: outcome.credit || null,
      foir: outcome.foir || null,
      gold: outcome.gold || null,
      share: outcome.share || null,
      workCapital:
        input.product.family === "turnover" ? outcome.workCapital || null : null,
      odCc: input.product.family === "wc" ? outcome.odCc || null : null,
      lease: outcome.lease || null,
    },
    inputHash,

    source: text(body.source) || "website-eligibility-calculator",
  });

  return { check: toCheckView(created), duplicate: false };
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeEligibleFilter = (value) => {
  const raw = text(value).toLowerCase();
  if (["yes", "true", "eligible", "1"].includes(raw)) return true;
  if (["no", "false", "not-eligible", "not_eligible", "0"].includes(raw)) return false;
  return null;
};

const buildFilter = ({ search, product, eligible, from, to } = {}) => {
  const filter = {};

  const term = text(search);
  if (term) {
    const rx = new RegExp(escapeRegex(term), "i");
    filter.$or = [{ name: rx }, { mobile: rx }, { email: rx }, { checkNo: rx }];
  }

  const wantedProduct = text(product);
  if (wantedProduct && wantedProduct.toLowerCase() !== "all") {
    const match = resolveProduct(wantedProduct);
    filter.productCode = match ? legacyCodeFor(match.key) : wantedProduct;
  }

  const wantedEligible = normalizeEligibleFilter(eligible);
  if (wantedEligible !== null) filter.eligible = wantedEligible;

  const createdAt = {};
  const fromDate = text(from);
  if (fromDate) {
    const parsed = new Date(fromDate);
    if (!Number.isNaN(parsed.getTime())) createdAt.$gte = parsed;
  }
  const toDate = text(to);
  if (toDate) {
    const parsed = new Date(toDate);
    if (!Number.isNaN(parsed.getTime())) {
      /* Date-only input ka poora din cover ho. */
      parsed.setHours(23, 59, 59, 999);
      createdAt.$lte = parsed;
    }
  }
  if (Object.keys(createdAt).length) filter.createdAt = createdAt;

  return filter;
};

const isSuperAdmin = (admin) => admin?.role === "SuperAdmin";

const scopedFilter = (filter, admin) => {
  if (isSuperAdmin(admin)) return filter;
  if (!admin?.id || !["Admin", "SubAdmin"].includes(admin.role)) {
    const error = new Error("Admin access is required");
    error.statusCode = 403;
    throw error;
  }
  return { ...filter, assignedAdmin: new mongoose.Types.ObjectId(admin.id) };
};

const listEligibilityChecks = async (filters = {}, admin) => {
  const safeLimit = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(filters.limit) || 25));
  const safePage = Math.max(1, Number(filters.page) || 1);
  const filter = scopedFilter(buildFilter(filters), admin);

  const [docs, total] = await Promise.all([
    EligibilityCheck.find(filter)
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate("assignedAdmin", "name email role")
      .populate("assignedBy", "name")
      .lean(),
    EligibilityCheck.countDocuments(filter),
  ]);

  return {
    checks: docs.map(toCheckView),
    total,
    page: safePage,
    limit: safeLimit,
    pages: Math.max(1, Math.ceil(total / safeLimit)),
  };
};

/*
Admin drawer: ek check ka poora record.
Invalid / purani id par bhi 404 milta hai — mongoose ka cast error 500 na bane.
*/
const getEligibilityCheck = async (id, admin) => {
  if (!mongoose.isValidObjectId(id)) throw notFound();

  const filter = isSuperAdmin(admin)
    ? { _id: id }
    : { _id: id, ...scopedFilter({}, admin) };
  const doc = await EligibilityCheck.findOne(filter)
    .populate("assignedAdmin", "name email role")
    .populate("assignedBy", "name")
    .lean();
  if (!doc) throw notFound();

  const outcome = { ...(doc.outcome || {}) };
  delete outcome.suggestions;

  /* Admin drawer ko poora audit snapshot bhi milta hai — list halka rehta hai. */
  return Object.assign(toCheckView(doc), {
    inputs: doc.inputs || {},
    outcome,
  });
};

const listEligibilityAssignees = async () =>
  Admin.find({
    role: { $in: ["Admin", "SubAdmin"] },
    isActive: true,
  })
    .select("name email role loginId loanAccess")
    .sort({ name: 1 })
    .lean();

const assignEligibilityCheck = async (id, adminId, actorId) => {
  if (!mongoose.isValidObjectId(id)) throw notFound();
  if (adminId !== null && !mongoose.isValidObjectId(adminId)) {
    const error = new Error("A valid adminId or null is required");
    error.statusCode = 400;
    throw error;
  }

  const check = await EligibilityCheck.findById(id);
  if (!check) throw notFound();

  if (adminId === null) {
    check.assignedAdmin = null;
    check.assignedBy = null;
    check.assignedAt = null;
  } else {
    const assignee = await Admin.findOne({
      _id: adminId,
      role: { $in: ["Admin", "SubAdmin"] },
      isActive: true,
    }).select("_id");
    if (!assignee) {
      const error = new Error("Choose an active Admin or SubAdmin");
      error.statusCode = 400;
      throw error;
    }

    check.assignedAdmin = assignee._id;
    check.assignedBy = actorId;
    check.assignedAt = new Date();
  }

  await check.save();
  const updated = await EligibilityCheck.findById(id)
    .populate("assignedAdmin", "name email role")
    .populate("assignedBy", "name")
    .lean();
  return toCheckView(updated);
};

/* Permanent delete — route already super-admin only hai, isliye kuch return nahi karta. */
const deleteEligibilityCheck = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw notFound();

  if (!(await EligibilityCheck.findByIdAndDelete(id))) throw notFound();
};

/* Dashboard ke top cards + product-wise breakdown. */
const eligibilityCheckStats = async (admin) => {
  const filter = scopedFilter({}, admin);
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const [total, eligible, notEligible, today, todayEligible, byProduct, income] =
    await Promise.all([
      EligibilityCheck.countDocuments(filter),
      EligibilityCheck.countDocuments({ ...filter, eligible: true }),
      EligibilityCheck.countDocuments({ ...filter, eligible: false }),
      EligibilityCheck.countDocuments({ ...filter, createdAt: { $gte: startOfToday } }),
      EligibilityCheck.countDocuments({ ...filter, eligible: true, createdAt: { $gte: startOfToday } }),
      EligibilityCheck.aggregate([
        { $match: filter },
        {
          $group: {
            _id: "$productCode",
            label: { $first: "$productLabel" },
            total: { $sum: 1 },
            eligible: { $sum: { $cond: ["$eligible", 1, 0] } },
          },
        },
        { $sort: { total: -1 } },
      ]),
      EligibilityCheck.aggregate([
        { $match: filter },
        { $group: { _id: null, avgNetIncome: { $avg: "$netIncome" } } },
      ]),
    ]);

  return {
    total,
    eligible,
    notEligible,
    today,
    todayEligible,
    eligibleRate: total === 0 ? 0 : Number(((eligible / total) * 100).toFixed(1)),
    avgNetIncome: Math.round(income[0]?.avgNetIncome ?? 0),
    byProduct: byProduct.map((row) => ({
      product: row._id,
      label: row.label,
      total: row.total,
      eligible: row.eligible,
    })),
  };
};

module.exports = {
  rateCard,
  toCheckView,
  toPublicResult,
  createEligibilityCheck,
  getEligibilityCheck,
  listEligibilityAssignees,
  assignEligibilityCheck,
  deleteEligibilityCheck,
  listEligibilityChecks,
  eligibilityCheckStats,
};
