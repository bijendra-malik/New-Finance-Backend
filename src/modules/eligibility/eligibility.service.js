const crypto = require("crypto");
const mongoose = require("mongoose");

const { EligibilityCheck } = require("./eligibility.model");
const { rateCard, calculateEligibility } = require("./eligibility.rules");
const { normalizeInput, resolveProduct, legacyCodeFor, text } = require("./eligibility.input");
const {
  FOIR_CAP,
  PRODUCTS,
  RENTAL_HAIRCUT,
  assetLtvFor,
  commercialLtvFor,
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
const PUBLIC_HEADLINE_LABEL = "A bank or NBFC may offer";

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

  return {
    propertyValue: Number(inputs.propertyValue) || 0,
    ltvPercent: Math.round(commercialLtvFor(Number(inputs.commercialLtv)) * 100),
    monthlyRent: Number(inputs.commercialRent) || 0,
    coApplicantIncome: Number(inputs.commercialCoApplicant) || 0,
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
  const caps = Array.isArray(item.caps)
    ? item.caps.map((cap) => ({ key: cap.key || "", label: cap.label || "", value: cap.value || 0 }))
    : [];

  return compact({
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
    suggestions: Array.isArray(outcome.suggestions) ? outcome.suggestions : [],

    source: item.source || "",
    checkedAt: item.createdAt || null,
  });
};

/*
Public calculator ka response — website ke result card jitna hi (11 fields eligible,
14 rejection par).

`toCheckView` admin list/drawer aur public, dono ka shape hai; isliye usko chheda
nahi. Public response yahan se alag banta hai. Engine ke internals (productData,
caps, binding, foirPercent, maxEmi, foirIncome, emiHeadroom, netIncome,
maxLoanAmount, emi, PII, id/checkNo/source/checkedAt) website par nahi jaate — wo
admin endpoints me poore record ke saath rehte hain. `productData.credit.band`
bhi nahi jaata: card par band kahin dikhta nahi.

Koi fallback nahi chahiye: har eligible engine outcome `headline` aur `monthly`
> 0 set karta hai, aur refusal (`holding`) unhe 0 rakhta hai — jise `compact()`
hata deta hai, isliye not-eligible par woh keys apne aap null ban jaati hain.

`message` aur `suggestions` eligible card par dikhte hi nahi, isliye eligible
response me nahi bhejte; rejection par `reason` ke saath aate hain.
*/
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

    /* "Based on ₹90,000 monthly net income, ₹0 of EMIs and a credit score of 700." */
    monthlyIncome: view.monthlyIncome ?? 0,
    existingEmi: view.existingEmi ?? 0,
    creditScore: view.creditScore ?? 0,
  };

  /*
  Eligible card par message aur suggestions kahin dikhte nahi (wo sirf rejection
  card par reason ke saath aate hain) — isliye eligible response me ye keys hain
  hi nahi. Rejection par teeno bhare hue jaate hain.
  */
  if (!eligible) {
    result.reason = view.reason ?? null;
    result.message = view.message || "";
    result.suggestions = view.suggestions ?? [];
  }

  return result;
};

/**
 * Naya check: validate -> calculate -> save.
 * Same applicant + same product + same inputs 1 minute me dobara aaye to naya
 * row nahi banta (double click / retry), wahi result wapas milta hai.
 */
const createEligibilityCheck = async (body = {}, productKey) => {
  const input = normalizeInput(body, productKey);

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
    maxLoanAmount: eligible ? outcome.headline : null,
    emi: eligible ? outcome.monthly : null,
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
      workCapital: outcome.workCapital || null,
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

const listEligibilityChecks = async (filters = {}) => {
  const safeLimit = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(filters.limit) || 25));
  const safePage = Math.max(1, Number(filters.page) || 1);
  const filter = buildFilter(filters);

  const [docs, total] = await Promise.all([
    EligibilityCheck.find(filter)
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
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
const getEligibilityCheck = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw notFound();

  const doc = await EligibilityCheck.findById(id).lean();
  if (!doc) throw notFound();

  /* Admin drawer ko poora audit snapshot bhi milta hai — list halka rehta hai. */
  return Object.assign(toCheckView(doc), {
    inputs: doc.inputs || {},
    outcome: doc.outcome || {},
  });
};

/* Permanent delete — route already super-admin only hai, isliye kuch return nahi karta. */
const deleteEligibilityCheck = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw notFound();

  if (!(await EligibilityCheck.findByIdAndDelete(id))) throw notFound();
};

/* Dashboard ke top cards + product-wise breakdown. */
const eligibilityCheckStats = async () => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const [total, eligible, notEligible, today, todayEligible, byProduct, income] =
    await Promise.all([
      EligibilityCheck.countDocuments(),
      EligibilityCheck.countDocuments({ eligible: true }),
      EligibilityCheck.countDocuments({ eligible: false }),
      EligibilityCheck.countDocuments({ createdAt: { $gte: startOfToday } }),
      EligibilityCheck.countDocuments({ eligible: true, createdAt: { $gte: startOfToday } }),
      EligibilityCheck.aggregate([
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
  toPublicResult,
  createEligibilityCheck,
  getEligibilityCheck,
  deleteEligibilityCheck,
  listEligibilityChecks,
  eligibilityCheckStats,
};
