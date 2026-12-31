require("./config/env");

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
const morgan = require("morgan");
const mongoSanitize = require("express-mongo-sanitize");
const xss = require("xss-clean");

const app = express();

/* ============================
   Security Middlewares
============================ */
app.use(helmet());

// Bade JSON responses (dashboard, lists) gzip/brotli me bhejo.
app.use(compression());

// Prevent NoSQL injection attacks
app.use((req, res, next) => {
    Object.defineProperty(req, "query", {
        configurable: true,
        enumerable: true,
        writable: true,
        value: req.query,
    });
    next();
});
app.use(mongoSanitize());

// Prevent XSS (Cross-Site Scripting) attacks
app.use(xss());

// Explicit origin allowlist — never leave this as bare cors() in a project
// handling financial/PII data (see SECURITY-PLAN.md §3).
const allowedOrigins = [process.env.FRONTEND_URL, process.env.ADMIN_URL].filter(Boolean);
if (process.env.NODE_ENV !== "production") {
    allowedOrigins.push("http://localhost:5174");
}

app.use(
    cors({
        origin: allowedOrigins,
        credentials: true,
    })
);

app.use(express.json({ limit: "1mb" }));

app.use(express.urlencoded({ extended: true, limit: "1mb" }));

app.use(morgan("dev"));

/* ============================
   Health Check
============================ */
app.get("/", (req, res) => {
    res.status(200).json({
        success: true,
        message: "Indexia Finance Backend Running"
    });
});

/* ============================
   Routes
============================ */

app.use("/api/auth", require("./modules/auth/auth.routes"));
app.use("/api/kyc/pan", require("./modules/kyc/panVerification.routes"));
app.use("/api/kyc/digilocker", require("./modules/kyc/digilocker.routes"));

app.use("/api/franchise", require("./modules/franchise/franchise.routes"));

app.use("/api/customer", require("./modules/customer/customer.routes"));

app.use("/api/personal-loan", require("./modules/loans/personal-loan/personalLoan.routes"));
app.use("/api/business-loan", require("./modules/loans/business-loan/businessLoan.routes"));
app.use("/api/home-loan", require("./modules/loans/home-loan/homeLoan.routes"));
app.use("/api/commercial-purchase", require("./modules/loans/commercial-purchase/commercialPurchase.routes"));
app.use("/api/loan-against-property", require("./modules/loans/loan-against-property/loanAgainstProperty.routes"));
app.use("/api/working-capital", require("./modules/loans/working-capital/workingCapital.routes"));
app.use("/api/od-cc-limit", require("./modules/loans/od-cc-limit/odCcLimit.routes"));
app.use("/api/lease-rental-discounting", require("./modules/loans/lease-rental-discounting/leaseRentalDiscounting.routes"));
app.use("/api/film-funding", require("./modules/loans/film-funding/filmFunding.routes"));
app.use("/api/fdi-loan", require("./modules/loans/fdi-loan/fdiLoan.routes"));
app.use("/api/npa-loan", require("./modules/loans/npa-loan/npaLoan.routes"));
app.use("/api/gold-loan", require("./modules/loans/gold-loan/goldLoan.routes"));
app.use("/api/loan-against-share", require("./modules/loans/loan-against-share/loanAgainstShare.routes"));
app.use("/api/balance-transfer", require("./modules/loans/balance-transfer/balanceTransfer.routes"));
app.use("/api/project-loan", require("./modules/loans/project-loan/projectLoan.routes"));
app.use("/api/vehicle-loan", require("./modules/loans/vehicle-loan/vehicleLoan.routes"));
app.use("/api/education-loan", require("./modules/loans/education-loan/educationLoan.routes"));
app.use("/api/credit-card", require("./modules/loans/credit-card/creditCard.routes"));

/*
Website contact form (public). Admin panel isi data ko /api/admin/contacts se
padhta hai, isliye yahan sirf POST khula hai aur rate-limited hai.
*/
app.use("/api/contact", require("./modules/contact/contact.routes"));

/*
Human verification ("I am not a robot" + chhota calculation) — public
aur kisi bhi form se pehle chalta hai. In-memory store, koi DB collection
nahi. Routes: GET /api/captcha/new, POST /api/captcha/verify.
*/
app.use("/api/captcha", require("./modules/captcha/captcha.routes"));

/*
Loan eligibility calculator (public). Website ke /eligibility-calculator pages
POST /api/eligibility/check ya product-scoped /api/eligibility/calculator/:slug
se result lete hain; har check DB me save hota hai aur super admin
/api/admin/eligibility-checks se dekhta hai.
*/
app.use("/api/eligibility", require("./modules/eligibility/eligibility.routes"));

/*
Careers (public) — published job listings + candidate application submit.
Admin panel /api/admin/careers se manage karta hai.
*/
app.use("/api/careers", require("./modules/careers/career.routes"));

/*
Website email OTP (public) — POST /api/otp/email/send aur /verify.
OTP mail Hostinger SMTP se jati hai, isliye Render free par /send 503 dega.
*/
app.use("/api/otp", require("./modules/emailOtp/emailOtp.routes"));

app.use("/api/masters", require("./modules/masters/master.routes"));

/*
Website "Know Your Score" (public) — order → PayU payment → credit report
(CIBIL / CRIF via Total eKYC) → score. Report sirf paid order par fetch hoti hai.
*/
app.use("/api/credit-score", require("./modules/creditScore/creditScore.routes"));
app.use("/api/employment-types", require("./modules/masters/employmentType.routes"));

app.use("/api/admin", require("./modules/admin"));

/* ============================
   Error Handler
============================ */

app.use(require("./middleware/error.middleware"));

module.exports = app;
