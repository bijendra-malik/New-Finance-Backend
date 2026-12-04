/*
==========================================
Eligibility engine — core (1:1 port)

Source of truth: website ka eligibility/models/core.ts. Yahan formulas,
LTV slabs, messages aur rounding bilkul wahi hain — sirf TypeScript types
hataye gaye hain.

Ek hi extra field hai: `reasonCode`. UI ko iski zaroorat nahi, par API se
pata chalta hai ki applicant kis rule par ruka (CREDIT_SCORE_MISSING,
NO_EMI_HEADROOM, BELOW_MIN_LOAN...).
==========================================
*/

const FOIR_CAP = 0.7;
/* Education loan: course cost less scholarships ka 90% hi finance hota hai. */
const EDUCATION_MARGIN = 0.9;
const VEHICLE_LTV = 0.9;
const MIN_HEADROOM = 500;
const MIN_LOAN = 50000;
const MIN_GOLD_LOAN = 10000;
const TURNOVER_METHOD_CAP = 5 * 10000000; // ₹5 crore

const STOCK_MARGIN = 0.25;
const DEBTOR_MARGIN = 0.3;
const RENTAL_HAIRCUT = 0.75;

const DSCR_MIN = 1.25;
const COMMERCIAL_LTV = 0.9;

/* Commercial LTV: default 90% (max), band 30–90% — engine aur admin view dono yahi rule use karte hain. */
const commercialLtvFor = (pct) =>
  Math.min(0.9, Math.max(0.3, (Number.isFinite(pct) ? pct : COMMERCIAL_LTV * 100) / 100));
const WC_ASSESSMENT_PCT = 0.1875;
const WC_TURNOVER_REQUIREMENT = 0.25;
const WC_BANK_SHARE = 0.75;
const WC_TURNOVER_NORM = WC_TURNOVER_REQUIREMENT * WC_BANK_SHARE; // 18.75%

/* Doc: gold par flat 70% LTV, value ke slabs nahi. */
const GOLD_LTV = 0.7;

/* Website ke 13 products — key, ROI aur max tenure UI ke models se. */
const PRODUCTS = [
  { key: "personal", label: "Personal Loan", family: "term", roi: 12, maxTenureMonths: 60, unsecured: true },
  { key: "business", label: "Business Loan", family: "term", roi: 14, maxTenureMonths: 60, unsecured: true },
  {
    key: "home", label: "Home Loan", family: "term", roi: 8, maxTenureMonths: 360,
    asset: {
      field: "propertyValue",
      label: "Property Current Market Value",
      hint: "Up to 90% of the property market value",
      ltv: 0.9,
    },
  },
  {
    key: "lap", label: "Loan Against Property", family: "term", roi: 10.5, maxTenureMonths: 120,
    asset: {
      field: "propertyValue",
      label: "Property Current Market Value",
      hint: "Up to 65% of the property market value",
      ltv: 0.65,
      ltvByType: { Residential: 0.8, Commercial: 0.7, Industrial: 0.65 },
      ltvForOtherType: 0.7,
      cityAdjustment: { Metropolitan: 0, "Large City": 0.05, "Smaller Town": 0.1 },
    },
  },
  {
    key: "vehicleLoan", label: "Vehicle Loan", family: "term", roi: 8.5, maxTenureMonths: 60,
    asset: { field: "vehiclePrice", label: "On-Road Vehicle Price", hint: "Up to 90% of the on-road price", ltv: 0.9 },
  },
  { key: "educationLoan", label: "Education Loan", family: "education", roi: 6, maxTenureMonths: 120, unsecured: true },
  { key: "projectLoan", label: "Project Loan", family: "project", roi: 10.5, maxTenureMonths: 60 },
  { key: "commercialPurchase", label: "Commercial Purchase", family: "commercial", roi: 12, maxTenureMonths: 120 },
  { key: "workingCapital", label: "Working Capital", family: "turnover", roi: 12.5, maxTenureMonths: 12 },
  { key: "leaseRentalDiscounting", label: "Lease Rental Discounting", family: "lrd", roi: 10.5, maxTenureMonths: 120 },
  { key: "odCcLimit", label: "OD / CC Limit", family: "wc", roi: 10, maxTenureMonths: 12 },
  { key: "goldLoan", label: "Gold Loan", family: "gold", roi: 9, maxTenureMonths: 12 },
  { key: "loanAgainstShares", label: "Loan Against Shares", family: "share", roi: 11, maxTenureMonths: 120 },
];

/* ── Money maths ─────────────────────────────────────────────────────────── */

const principalForEmi = (emi, annualRate, months) => {
  if (months <= 0 || emi <= 0) return 0;
  const r = annualRate / 1200;
  if (r === 0) return emi * months;
  const growth = Math.pow(1 + r, months);
  return (emi * (growth - 1)) / (r * growth);
};

const emiForPrincipal = (principal, annualRate, months) => {
  if (months <= 0 || principal <= 0) return 0;
  const r = annualRate / 1200;
  if (r === 0) return principal / months;
  const growth = Math.pow(1 + r, months);
  return (principal * r * growth) / (growth - 1);
};

/* Doc §1: pehle rupee par round, phir step tak floor — value kabhi 0 se neeche nahi. */
const roundTo = (value, step) => Math.max(0, Math.floor(Math.round(value) / step) * step);

const money = (value) => `₹${Math.round(value).toLocaleString("en-IN")}`;

/* ── Asset LTV ───────────────────────────────────────────────────────────── */

/*
City select labels hi value hain (Metropolitan / Large City / Smaller Town).
Purane records me A / B / C pada hai, isliye LTV lagane se pehle naam me
normalize karte hain.
*/
const CITY_NAMES = {
  a: "Metropolitan",
  metropolitan: "Metropolitan",
  b: "Large City",
  "large city": "Large City",
  c: "Smaller Town",
  "smaller town": "Smaller Town",
};

const cityNameFor = (value) =>
  CITY_NAMES[
    String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
  ] || "";

const assetLtvFor = (asset, value, type, city) => {
  let ltv = asset.ltv;
  if (type && asset.ltvByType) {
    ltv = asset.ltvByType[type] !== undefined
      ? asset.ltvByType[type]
      : asset.ltvForOtherType !== undefined
        ? asset.ltvForOtherType
        : Math.min(...Object.values(asset.ltvByType));
  }
  if (asset.ltvSlabs && value > 0) {
    const slab = asset.ltvSlabs.find(({ upTo, ltv: slabLtv }) => value * slabLtv <= upTo);
    if (slab) ltv = slab.ltv;
  }
  if (city && asset.cityAdjustment) ltv -= asset.cityAdjustment[cityNameFor(city)] || 0;
  /* Float noise (0.8 − 0.1 = 0.7000000000000001) hatao — LTV 4 decimal tak. */
  return Math.max(0.3, Math.round(ltv * 10000) / 10000);
};

/* ── Tenure ──────────────────────────────────────────────────────────────── */

/*
Live calculator age par koi tenure cap nahi lagata — gold hamesha 12 mahine,
baaki products apne max tenure tak. (Purana maturity-age cap hata diya gaya hai.)
*/
const maxTenureFor = (product) => (product.family === "gold" ? 12 : product.maxTenureMonths);

const tenureText = (months) => {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [];
  if (years) parts.push(`${years} ${years === 1 ? "year" : "years"}`);
  if (rest) parts.push(`${rest} ${rest === 1 ? "month" : "months"}`);
  return parts.join(" ") || "0 months";
};

/* ── Outcome helpers ─────────────────────────────────────────────────────── */

const holding = (headlineLabel, message, suggestions, reasonCode) => ({
  eligible: false,
  headline: 0,
  headlineLabel,
  monthly: 0,
  monthlyLabel: "Monthly EMI",
  roi: 0,
  months: 0,
  caps: [],
  binding: null,
  foir: null,
  message,
  suggestions,
  reasonCode: reasonCode || "NOT_ELIGIBLE",
});

/* ── Credit score policy ─────────────────────────────────────────────────── */

const CREDIT_SCORE_FLOOR = 650;

/*
Floor se neeche score par bhi calculation poori chalti hai, taaki page bata
sake kitna loan mil sakta hai — par result not eligible rehta hai aur low-score
warning message ke saath amount jaata hai. Har band par FOIR 70%.
*/
const creditPolicyFor = (score) => {
  /* Ek hi refusal: score hi nahi diya (0 / NaN). */
  if (!Number.isFinite(score) || score <= 0) return null;
  const band =
    score >= 750
      ? "750 and above, excellent"
      : score >= 700
        ? "700 to 749, good"
        : score >= CREDIT_SCORE_FLOOR
          ? "650 to 699, fair"
          : `below ${CREDIT_SCORE_FLOOR}, caution`;
  return { band, foirCap: FOIR_CAP, securedFoirCap: FOIR_CAP };
};

const creditRefusal = (score, headlineLabel) => {
  const value = Number.isFinite(score) ? score : 0;
  if (creditPolicyFor(value)) return null;

  return holding(
    headlineLabel,
    "Add your credit bureau score and we will estimate the loan you can service.",
    ["A score of 750 or above usually gets the widest repayment room and the best rate."],
    "CREDIT_SCORE_MISSING",
  );
};

/* Doc §3 low-score banner — floor se neeche score par estimate ke saath. */
const lowScoreMessage = (headline) =>
  `As per your income, existing EMI obligations and the security offered, the amount a lender may offer is ${money(headline)}. However, your CIBIL score is below ${CREDIT_SCORE_FLOOR}. In such cases, the lender may offer a higher interest rate (ROI), reduce the eligible loan amount, or reject the application altogether. The final decision rests solely with the bank or NBFC.`;

module.exports = {
  FOIR_CAP,
  EDUCATION_MARGIN,
  VEHICLE_LTV,
  MIN_HEADROOM,
  MIN_LOAN,
  MIN_GOLD_LOAN,
  TURNOVER_METHOD_CAP,
  STOCK_MARGIN,
  DEBTOR_MARGIN,
  RENTAL_HAIRCUT,
  DSCR_MIN,
  COMMERCIAL_LTV,
  GOLD_LTV,
  commercialLtvFor,
  WC_ASSESSMENT_PCT,
  WC_TURNOVER_NORM,
  CREDIT_SCORE_FLOOR,
  PRODUCTS,
  principalForEmi,
  emiForPrincipal,
  roundTo,
  money,
  assetLtvFor,
  maxTenureFor,
  tenureText,
  holding,
  creditPolicyFor,
  creditRefusal,
  lowScoreMessage,
};
