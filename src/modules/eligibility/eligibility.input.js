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

const MONTHLY_INCOME_LABEL = "Monthly income";
const YEARLY_INCOME_LABEL = "Annual income";

/*
Applications me occupation/employment type sirf teen values hain: "Salaried",
"Self Employed - Business", "Self Employed - Professional". Salaried applicants
provide monthly income; self-employed applicants provide annual income.
*/
const YEARLY_OCCUPATIONS = ["self employed business", "self employed professional"];
const takesYearlyIncome = (occupation) => YEARLY_OCCUPATIONS.includes(normalizeLabel(occupation));

/* INITIAL_FORM ke wahi defaults jo calculation me use hote hain. */
const FORM_DEFAULTS = {
  lapPropertyType: "Residential",
  lapCity: "Metropolitan",
  commercialLtv: 90,
  projectDscr: 1.25,
  wcAssessment: WC_ASSESSMENT_PCT * 100,
  /* Site LRD form LTV/deduction/coverage nahi bhejta — engine ke defaults hi chalti hain. */
  lrdLtv: 70,
  lrdDeduction: 10,
  lrdCoverage: 70,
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

const LAP_PROPERTY_TYPES = ["Residential", "Commercial", "Industrial", "Other"];
const LAP_USAGES = ["self occupied", "rented out"];

const lapCityName = (value) => CITY_NAMES[normalizeLabel(value)] || FORM_DEFAULTS.lapCity;
const lapPropertyTypeName = (value) =>
  LAP_PROPERTY_TYPES.find((type) => normalizeLabel(type) === normalizeLabel(value)) || "";

const LAP_SPECIFIC_FIELDS = [
  "lapPropertyType",
  "lapPropertyOther",
  "lapCity",
  "lapUsage",
  "lapRent",
  "lapExistingLoan",
];

const VEHICLE_SPECIFIC_FIELDS = [
  "vehicleCompanyName",
  "vehicleModelNumber",
  "vehiclePrice",
];

const hasLapSpecificDetails = (body = {}) =>
  LAP_SPECIFIC_FIELDS.some(
    (field) => body[field] !== undefined && body[field] !== null && text(body[field]) !== "",
  );

const hasVehicleSpecificDetails = (body = {}) =>
  VEHICLE_SPECIFIC_FIELDS.some(
    (field) => body[field] !== undefined && body[field] !== null && text(body[field]) !== "",
  );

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
  /*
  Occupation sirf term products ke form me select hota hai. Baaki products
  (LRD, working capital, OD/CC, gold, project...) occupation nahi bhejte, isliye
  yahan default "Salaried" invent nahi karte — jo aaya wahi rakhte hain.
  */
  const occupationRaw = text(body.occupation);
  const occupation =
    product && product.key === "personal"
      ? "Salaried"
      : product && product.key === "business" && (occupationRaw === "Salaried" || !occupationRaw)
        ? "Self Employed - Business"
        : occupationRaw;

  const dateOfBirth = parseDateOfBirth(body);
  const age = dateOfBirth ? ageOn(dateOfBirth) : null;

  const lapPropertyTypeInput = text(body.lapPropertyType);
  const lapPropertyType = lapPropertyTypeName(lapPropertyTypeInput) || FORM_DEFAULTS.lapPropertyType;
  const lapPropertyOther = text(body.lapPropertyOther);
  const lapUsageInput = normalizeLabel(body.lapUsage);
  const lapUsage = lapUsageInput === "rented out" ? "Rented Out" : "Self-occupied";

  const isBusinessLoan = Boolean(product && product.key === "business");
  const usesYearlyIncome = isBusinessLoan || takesYearlyIncome(occupation);
  const annualIncomeInput = num(
    body.annualIncome ??
      body.yearlyIncome ??
      body.annualBusinessIncome ??
      body.yearlyBusinessIncome,
  );
  const monthlyIncomeInput = num(body.monthlyIncome ?? body.income);
  const monthlyIncome =
    usesYearlyIncome ? annualIncomeInput / 12 : monthlyIncomeInput;
  const tenureMonths = product ? product.maxTenureMonths : 0;
  const existingEmiInput = body.existingEmi ?? body.emi;
  const vehicleModelNumber = text(body.vehicleModelNumber);

  const inputs = {
    age: age === null ? 0 : age,
    occupation,
    creditScore: num(body.creditScore),
    monthlyIncome,
    annualIncome: usesYearlyIncome ? annualIncomeInput : 0,
    existingEmi: num(existingEmiInput),
    coApplicantIncome: num(body.coApplicantIncome),
    coApplicantEmi: num(body.coApplicantEmi),
    tenureMonths,
    roi: product ? product.roi : 0,
    shareLtv: withDefault(body, "shareLtv"),
    propertyValue: num(body.propertyValue),
    turnover: num(body.turnover),
    vehicleCompanyName: text(body.vehicleCompanyName),
    vehicleModelNumber,
    vehiclePrice: num(body.vehiclePrice),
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
    wcCurrentAssets: num(body.wcCurrentAssets),
    wcCurrentLiabilities: num(body.wcCurrentLiabilities),
    wcExistingLimit: num(body.wcExistingLimit),
    wcMethod: text(body.wcMethod) || FORM_DEFAULTS.wcMethod,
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

  if (product && product.key !== "lap" && hasLapSpecificDetails(body)) {
    errors.product = "LAP property details can only be used with the Loan Against Property calculator";
  }

  if (product && product.key !== "vehicleLoan" && hasVehicleSpecificDetails(body)) {
    errors.product = "Vehicle details can only be used with the Vehicle Loan calculator";
  }

  if (product && product.key === "lap") {
    if (!lapPropertyTypeInput) {
      errors.lapPropertyType = "Select the property type";
    } else if (!lapPropertyTypeName(lapPropertyTypeInput)) {
      errors.lapPropertyType = "Select a valid LAP property type";
    }

    const lapCityInput = normalizeLabel(body.lapCity);
    if (!lapCityInput) {
      errors.lapCity = "Select the property city category";
    } else if (!CITY_NAMES[lapCityInput]) {
      errors.lapCity = "Select a valid property city category";
    }

    if (!lapUsageInput) {
      errors.lapUsage = "Select how the property is used";
    } else if (!LAP_USAGES.includes(lapUsageInput)) {
      errors.lapUsage = "Select a valid property usage";
    }
  }

  if (family === "term") {
    if (inputs.monthlyIncome <= 0) {
      const incomeField = usesYearlyIncome ? "annualIncome" : "monthlyIncome";
      const incomeLabel = usesYearlyIncome ? YEARLY_INCOME_LABEL : MONTHLY_INCOME_LABEL;
      errors[incomeField] = `Enter your ${incomeLabel.toLowerCase()}`;
    }
    if (product.asset && inputs[product.asset.field] <= 0) {
      errors[product.asset.field] = `Enter the ${product.asset.label.toLowerCase()}`;
    }
    if (product.key === "lap" && lapPropertyType === "Other" && !lapPropertyOther) {
      errors.lapPropertyOther = "Name the property type";
    }
    if (product.key === "vehicleLoan") {
      if (!inputs.vehicleCompanyName) errors.vehicleCompanyName = "Enter the vehicle company name";
      if (!inputs.vehicleModelNumber) errors.vehicleModelNumber = "Enter the vehicle model number";
    }
  }

  if (family === "lrd") {
    if (inputs.lrdRent <= 0) errors.lrdRent = "Enter the monthly rent your tenant pays";
    if (inputs.lrdLeaseYears <= 0) errors.lrdLeaseYears = "Enter the lease left to run in years";
    if (inputs.lrdPropertyValue <= 0) errors.lrdPropertyValue = "Enter the property's market value";
    /* LRD LTV 50%–90% ke beech engine me clamp hota hai, isliye yahan validation nahi. */
  }

  if (family === "education") {
    if (inputs.eduFees <= 0) errors.eduFees = "Enter the course fees";
    if (text(existingEmiInput) === "") {
      errors.existingEmi = "Enter your total existing monthly EMI";
    }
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
    if (inputs.monthlyIncome <= 0) errors.monthlyIncome = "Enter your monthly income";
    if (text(existingEmiInput) === "") {
      errors.existingEmi = "Enter your total existing monthly EMI";
    }
    if (
      body.goldCarat !== undefined &&
      body.goldCarat !== null &&
      text(body.goldCarat) !== "" &&
      ![18, 20, 22, 24].includes(Number(body.goldCarat))
    ) {
      errors.goldCarat = "Select a valid gold purity";
    }
  }

  if (family === "wc" && inputs.turnover <= 0) {
    errors.turnover = "Enter your projected annual turnover";
  }

  if (!text(body.creditScore)) errors.creditScore = "Enter your credit score";
  else if (!Number.isInteger(inputs.creditScore) || inputs.creditScore < 300 || inputs.creditScore > 900) {
    errors.creditScore = "Credit scores run from 300 to 900";
  }

  if (family === "share") {
    if (inputs.shareValue <= 0) errors.shareValue = "Enter the market value of the shares";
    if (inputs.monthlyIncome <= 0) errors.monthlyIncome = "Enter your monthly income";
    if (text(existingEmiInput) === "") {
      errors.existingEmi = "Enter your total existing monthly EMI";
    }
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
