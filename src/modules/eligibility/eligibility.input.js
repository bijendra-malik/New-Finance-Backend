/*
==========================================
Eligibility input — flat website form ka mapping

Website ka form `FormState` flat hai (monthlyIncome, propertyValue, goldGrams,
turnover...). API bhi wahi field names leta hai — nested `inputs` nahi — taaki
frontend ko form state jaisa hi body bhejni pade.

Yahan wahi validation hai jo page ke handleSubmit() me hai, wahi defaults
(INITIAL_FORM) aur wahi `num()` behaviour: blank / negative / NaN => 0.
==========================================
*/

const { PRODUCTS, WC_ASSESSMENT_PCT } = require("./engine/core");
const { LRD_LTV_MIN, LRD_LTV_MAX } = require("./engine/lrd");

const MOBILE_REGEX = /^[6-9]\d{9}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MIN_AGE = 18;
const MAX_AGE = 65;

/* UI keys hi asli keys hain; purane code/label bhi accept hote hain. */
const LEGACY_CODES = {
  personal: "personal_loan",
  business: "business_loan",
  home: "home_loan",
  lap: "loan_against_property",
  vehicleLoan: "vehicle_loan",
  educationLoan: "education_loan",
  projectLoan: "project_loan",
  commercialPurchase: "commercial_purchase",
  workingCapital: "working_capital",
  leaseRentalDiscounting: "lease_rental_discounting",
  odCcLimit: "od_cc_limit",
  goldLoan: "gold_loan",
  loanAgainstShares: "loan_against_shares",
};

/* Sirf chhote codes yahan; poore purane codes (personal_loan...) LEGACY_CODES se banate hain. */
const SHORT_CODES = {
  pl: "personal",
  bl: "business",
  hl: "home",
  "car loan": "vehicleLoan",
  vl: "vehicleLoan",
  el: "educationLoan",
  cp: "commercialPurchase",
  wc: "workingCapital",
  lrd: "leaseRentalDiscounting",
  odcc: "odCcLimit",
  "od cc": "odCcLimit",
  gl: "goldLoan",
  las: "loanAgainstShares",
};

const PRODUCT_ALIASES = {
  ...Object.fromEntries(Object.entries(LEGACY_CODES).map(([key, code]) => [code, key])),
  ...SHORT_CODES,
};

/* Sirf salaried se monthly income; self-employed (business / professional) aur business owner se yearly income. */
const MONTHLY_INCOME_LABEL = "Monthly income";
const YEARLY_INCOME_LABEL = "Yearly income";

/*
Applications me occupation/employment type sirf teen values hain: "Salaried",
"Self Employed - Business", "Self Employed - Professional". Website bhi yahi
bhejti hai; dono self-employed types se yearly income li jaati hai.
*/
const YEARLY_OCCUPATIONS = ["self employed business", "self employed professional"];
const takesYearlyIncome = (occupation) => YEARLY_OCCUPATIONS.includes(normalizeLabel(occupation));

/* INITIAL_FORM ke wahi defaults jo calculation me use hote hain. */
const FORM_DEFAULTS = {
  lapPropertyType: "Residential",
  lapCity: "Metropolitan",
  lapUsage: "Self-occupied",
  vehicleLtv: 90,
  vehicleFoir: 70,
  commercialLtv: 90,
  projectDscr: 1.25,
  wcAssessment: WC_ASSESSMENT_PCT * 100,
  /* Site LRD form LTV/deduction/coverage nahi bhejta — engine ke defaults hi chalti hain. */
  lrdLtv: 70,
  lrdDeduction: 10,
  lrdCoverage: 70,
  odMode: "turnover",
  wcMethod: "turnover",
  wcMarginPct: 25,
  shareLtv: 60,
  goldCarat: 22,
};

const text = (value) => {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
};

/* Wahi behaviour jo website ka num() deta hai: sirf positive finite. */
const num = (value) => {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : 0;
  const cleaned = text(value).replace(/[,₹\s]/g, "");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(cleaned)) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const withDefault = (body, key) => {
  const raw = text(body[key]);
  return raw === "" ? FORM_DEFAULTS[key] : num(body[key]);
};

const normalizeLabel = (value) =>
  text(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/*
City ki asli value select ka label hai: Metropolitan / Large City / Smaller Town.
Sirf purane clients/records me A / B / C milta hai, isliye usse naam me badal
dete hain — store aur response dono me naam hi jaata hai.
*/
const CITY_NAMES = {
  a: "Metropolitan",
  metropolitan: "Metropolitan",
  b: "Large City",
  "large city": "Large City",
  c: "Smaller Town",
  "smaller town": "Smaller Town",
};

const lapCityName = (value) => CITY_NAMES[normalizeLabel(value)] || FORM_DEFAULTS.lapCity;

const resolveProduct = (value) => {
  const raw = text(value);
  if (!raw) return null;

  const direct = PRODUCTS.find((product) => product.key === raw);
  if (direct) return direct;

  const label = normalizeLabel(raw);
  const byLabel = PRODUCTS.find((product) => normalizeLabel(product.label) === label);
  if (byLabel) return byLabel;

  /* Purane codes (personal_loan) PRODUCT_ALIASES me LEGACY_CODES se hi aate hain. */
  const alias = PRODUCT_ALIASES[label] || PRODUCT_ALIASES[label.replace(/ /g, "_")];
  return alias ? PRODUCTS.find((product) => product.key === alias) || null : null;
};

const legacyCodeFor = (key) => LEGACY_CODES[key] || key;

/* Website page slug: personal -> personal-loan, lap -> loan-against-property. */
const productSlug = (key) => legacyCodeFor(key).replace(/_/g, "-");

/* "YYYY-MM-DD", "DD/MM/YYYY", "DD-MM-YYYY" ya dobDD/dobMM/dobYYYY. */
const parseDateOfBirth = (body = {}) => {
  const raw = text(body.dob ?? body.dateOfBirth ?? body.dobDate);
  const dd = text(body.dobDD ?? body.dobDay);
  const mm = text(body.dobMM ?? body.dobMonth);
  const yyyy = text(body.dobYYYY ?? body.dobYear);

  let parts = null;
  if (dd && mm && yyyy) {
    parts = [dd, mm, yyyy];
  } else if (raw) {
    const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (iso) parts = [iso[3], iso[2], iso[1]];
    else {
      const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
      if (dmy) parts = [dmy[1], dmy[2], dmy[3]];
    }
  }

  if (!parts) return null;

  const day = Number(parts[0]);
  const month = Number(parts[1]);
  const year = Number(parts[2]);
  if (!day || !month || !year) return null;

  const date = new Date(Date.UTC(year, month - 1, day));
  /* 31 Feb roll over ho jaati hai — usse reject karo. */
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
};

/* Pooray saal — DOB se aaj tak. */
const ageOn = (date, now = new Date()) => {
  let age = now.getUTCFullYear() - date.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - date.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < date.getUTCDate())) age -= 1;
  return age;
};

const badRequest = (errors) => {
  const first = Object.values(errors)[0] || "Invalid eligibility input";
  const error = new Error(first);
  error.statusCode = 400;
  error.code = "VALIDATION_ERROR";
  error.errors = errors;
  return error;
};

const readConsent = (value) => value === true || value === "true" || value === "yes" || value === 1;

/**
 * Flat body -> validated input.
 * Throw 400 (errors object ke saath) jab koi field page ki tarah invalid ho.
 */
const normalizeInput = (body = {}, productKey) => {
  /* Product-scoped route path se product deta hai; path hi final hota hai. */
  const productInput = productKey ?? body.product ?? body.productCode ?? body.loanProduct;
  const product = resolveProduct(productInput);
  const occupationRaw = text(body.occupation);
  const occupation =
    product && product.key === "personal"
      ? "Salaried"
      : product && product.key === "business" && (occupationRaw === "Salaried" || !occupationRaw)
        ? "Self Employed - Business"
        : occupationRaw || "Salaried";

  const dateOfBirth = parseDateOfBirth(body);
  const age = dateOfBirth ? ageOn(dateOfBirth) : null;

  const lapPropertyType = text(body.lapPropertyType) || FORM_DEFAULTS.lapPropertyType;
  const lapPropertyOther = text(body.lapPropertyOther);
  /* Site ki usage values: "Self-occupied" / "Rented Out" (capital O) — case-insensitive. */
  const lapUsage = normalizeLabel(body.lapUsage) === "rented out" ? "Rented Out" : "Self-occupied";

  /*
  Business loan: saal ki income (yearly income) hi bhejni chahiye. Yearly mile
  to /12 karke monthly assessed income banti hai; purana monthlyIncome sirf
  backward compatibility ke liye chalta hai.
  */
  const isBusinessLoan = Boolean(product && product.key === "business");
  /*
  Business loan ke saath-saath self-employed / business owner occupation me bhi
  saal ki income hi bheji jaati hai, isliye wahan bhi /12 karke monthly banate hain.
  */
  const usesYearlyIncome = isBusinessLoan || takesYearlyIncome(occupation);
  const annualIncomeInput = num(
    body.annualIncome ??
      body.yearlyIncome ??
      body.annualBusinessIncome ??
      body.yearlyBusinessIncome,
  );
  const monthlyIncomeInput = num(body.monthlyIncome ?? body.income);
  const monthlyIncome =
    usesYearlyIncome && annualIncomeInput > 0 ? annualIncomeInput / 12 : monthlyIncomeInput;

  const inputs = {
    age: age === null ? 0 : age,
    occupation,
    creditScore: num(body.creditScore),
    monthlyIncome,
    annualIncome: usesYearlyIncome ? annualIncomeInput || monthlyIncome * 12 : 0,
    existingEmi: num(body.existingEmi ?? body.emi),
    coApplicantIncome: num(body.coApplicantIncome),
    coApplicantEmi: num(body.coApplicantEmi),
    tenureMonths: num(body.tenureMonths),
    /* Purane clients ke liye rakha hai; live engine in fields ko use nahi karta. */
    vehicleFoir: num(body.vehicleFoir ?? body.foirPercent ?? body.foirPct) || FORM_DEFAULTS.vehicleFoir,
    roi: num(body.roi),
    lenderLimit: num(body.lenderLimit),
    existingLimit: num(body.existingLimit),
    existingExposure: num(body.existingExposure),
    shareLtv: withDefault(body, "shareLtv"),
    propertyValue: num(body.propertyValue),
    turnover: num(body.turnover),
    vehiclePrice: num(body.vehiclePrice),
    downPayment: num(body.downPayment ?? body.vehicleDownPayment),
    lapPropertyType,
    lapPropertyOther,
    lapAssetType:
      lapPropertyType === "Other" ? lapPropertyOther || "Other" : lapPropertyType,
    lapCity: lapCityName(body.lapCity),
    lapUsage,
    lapRent: num(body.lapRent),
    lapExistingLoan: num(body.lapExistingLoan),
    lrdRent: num(body.lrdRent),
    lrdLeaseYears: num(body.lrdLeaseYears),
    lrdPropertyValue: num(body.lrdPropertyValue),
    lrdLtv: withDefault(body, "lrdLtv"),
    lrdDeduction: withDefault(body, "lrdDeduction"),
    lrdCoverage: withDefault(body, "lrdCoverage"),
    vehicleLtv: withDefault(body, "vehicleLtv"),
    eduFees: num(body.eduFees),
    eduHostel: num(body.eduHostel),
    eduOther: num(body.eduOther),
    eduScholarship: num(body.eduScholarship),
    projectCost: num(body.projectCost),
    projectContribution: num(body.projectContribution),
    projectCashFlow: num(body.projectCashFlow),
    projectDscr: withDefault(body, "projectDscr"),
    commercialRent: num(body.commercialRent),
    commercialCoApplicant: num(body.commercialCoApplicant),
    commercialLtv: withDefault(body, "commercialLtv"),
    wcAssessment: withDefault(body, "wcAssessment"),
    wcMarginPct: withDefault(body, "wcMarginPct"),
    wcMargin: num(body.wcMargin),
    wcCurrentAssets: num(body.wcCurrentAssets),
    wcCurrentLiabilities: num(body.wcCurrentLiabilities),
    wcExistingLimit: num(body.wcExistingLimit),
    wcMethod: text(body.wcMethod) || FORM_DEFAULTS.wcMethod,
    odMode: text(body.odMode) || FORM_DEFAULTS.odMode,
    odMargin: num(body.odMargin),
    odExistingLimit: num(body.odExistingLimit),
    goldGrams: num(body.goldGrams),
    goldCarat: num(body.goldCarat) || FORM_DEFAULTS.goldCarat,
    goldRate: num(body.goldRate),
    stock: num(body.stock),
    debtors: num(body.debtors),
    otherCurrentLiabilities: num(body.otherCurrentLiabilities),
    shareValue: num(body.shareValue),
    shareExposure: num(body.shareExposure),
  };

  const fullName = text(body.fullName ?? body.name);
  const mobile = text(body.mobile ?? body.mobileNumber ?? body.phone).replace(/\D/g, "");
  const rawDob = text(body.dob ?? body.dateOfBirth ?? body.dobDate);
  const dobParts = text(body.dobDD ?? body.dobDay);
  const email = text(body.email ?? body.emailAddress).toLowerCase();
  const authorized = readConsent(body.authorized ?? body.consent);

  const errors = {};
  const family = product ? product.family : null;

  if (!text(productInput)) {
    errors.product = "Select a loan product";
  } else if (!product) {
    errors.product = `Unknown loan product. Supported: ${PRODUCTS.map((p) => p.label).join(", ")}`;
  }

  if (family === "term") {
    if (inputs.monthlyIncome <= 0) {
      const label = usesYearlyIncome ? YEARLY_INCOME_LABEL : MONTHLY_INCOME_LABEL;
      /* Yearly income wale occupation me error usi field par lagta hai. */
      errors[usesYearlyIncome ? "annualIncome" : "monthlyIncome"] = `Enter your ${label.toLowerCase()}`;
    }
    if (product.asset && inputs[product.asset.field] <= 0) {
      errors[product.asset.field] = `Enter the ${product.asset.label.toLowerCase()}`;
    }
    if (product.key === "lap" && lapPropertyType === "Other" && !lapPropertyOther) {
      errors.lapPropertyOther = "Name the property type";
    }
    if (product.key === "lap" && inputs.lapUsage === "Rented Out" && inputs.lapRent <= 0) {
      errors.lapRent = "Enter the monthly rent received";
    }
  }

  if (family === "lrd") {
    if (inputs.lrdRent <= 0) errors.lrdRent = "Enter the monthly rent your tenant pays";
    if (inputs.lrdLeaseYears <= 0) errors.lrdLeaseYears = "Enter the lease left to run in years";
    if (inputs.lrdPropertyValue <= 0) errors.lrdPropertyValue = "Enter the property's market value";
    if (!inputs.lrdLtv) inputs.lrdLtv = FORM_DEFAULTS.lrdLtv;
    if (inputs.lrdLtv < LRD_LTV_MIN * 100 || inputs.lrdLtv > LRD_LTV_MAX * 100) {
      errors.lrdLtv = `Lenders fund ${LRD_LTV_MIN * 100}% to ${LRD_LTV_MAX * 100}% of the discounted rent`;
    }
  }

  if (family === "education" && inputs.eduFees <= 0) {
    errors.eduFees = "Enter the course fees";
  }

  if (family === "project") {
    if (inputs.projectCost <= 0) errors.projectCost = "Enter the total project cost";
    else if (inputs.projectContribution <= 0) {
      errors.projectContribution = "Enter the promoter's own contribution";
    } else if (inputs.projectContribution < 0.2 * inputs.projectCost) {
      errors.projectContribution = "Promoter contribution must be at least 20% of the project cost";
    } else if (inputs.projectContribution >= inputs.projectCost) {
      errors.projectContribution = "Promoter contribution must be less than the project cost";
    }
  }

  if (family === "commercial" && inputs.propertyValue <= 0) {
    errors.propertyValue = "Enter the commercial property's market value";
  }

  if (family === "turnover") {
    if (inputs.turnover <= 0) errors.turnover = "Enter your projected annual turnover";
    if (!["turnover", "workingCapital", "drawingPower"].includes(inputs.wcMethod)) {
      errors.wcMethod = "Select a valid working capital assessment method";
    }
    if (["workingCapital", "drawingPower"].includes(inputs.wcMethod)) {
      if (inputs.wcCurrentAssets <= 0) {
        errors.wcCurrentAssets = "Enter current assets for the balance-sheet method";
      }
      if (
        body.wcCurrentLiabilities === undefined ||
        body.wcCurrentLiabilities === null ||
        text(body.wcCurrentLiabilities) === ""
      ) {
        errors.wcCurrentLiabilities = "Enter current liabilities for the balance-sheet method";
      }
    }
    const assessment = text(body.wcAssessment);
    if (assessment && (inputs.wcAssessment <= 0 || inputs.wcAssessment > 100)) {
      errors.wcAssessment = "Assessment must be between 1% and 100% of turnover";
    }
  }

  if (family === "gold") {
    if (inputs.goldGrams <= 0) errors.goldGrams = "Enter the gold weight in grams";
    if (inputs.goldRate <= 0) errors.goldRate = "Enter the rate per gram";
  }

  if (family === "wc" && inputs.turnover <= 0) {
    errors.turnover = "Enter your projected annual turnover";
  }

  if (!text(body.creditScore)) errors.creditScore = "Enter your credit score";
  else if (!Number.isInteger(inputs.creditScore) || inputs.creditScore < 300 || inputs.creditScore > 900) {
    errors.creditScore = "Credit scores run from 300 to 900";
  }

  if (family === "share" && inputs.shareValue <= 0) {
    errors.shareValue = "Enter the market value of the shares";
  }

  if (!rawDob && !dobParts) {
    errors.dob = "Enter your date of birth";
  } else if (!dateOfBirth) {
    errors.dob = "Enter a valid date of birth (DD/MM/YYYY)";
  } else if (age < 0) {
    errors.dob = "Date of birth cannot be in the future";
  } else if (age < MIN_AGE) {
    errors.dob = "You must be at least 18 years old to apply for a loan";
  } else if (age > MAX_AGE) {
    errors.dob = "Applicants must be 65 years old or younger";
  }

  if (fullName.length < 2) errors.fullName = "Enter your full name";
  if (!MOBILE_REGEX.test(mobile)) errors.mobile = "Enter a valid 10-digit mobile number";
  if (!EMAIL_REGEX.test(email)) errors.email = "Enter a valid email address";
  if (!authorized) errors.authorized = "Please accept the terms to continue";

  if (Object.keys(errors).length > 0) throw badRequest(errors);

  return {
    applicant: { fullName, mobile, email, dateOfBirth, age },
    product,
    legacyCode: legacyCodeFor(product.key),
    inputs,
  };
};

module.exports = { text, resolveProduct, legacyCodeFor, productSlug, normalizeInput };
