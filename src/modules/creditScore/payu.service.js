const crypto = require("crypto");

/*
==========================================
PayU Hosted Checkout helpers (credit score module)

Browser PayU ke `/ _payment` page par normal form POST se jaata hai (redirect),
koi REST call nahi. Isliye yahan sirf do kaam hain:

  1) initiateParams()      — request hash + form params (surl/furl ke saath)
  2) verifyResponseHash()  — PayU callback ka reverse hash check

PAYU_KEY aur PAYU_SALT sirf backend env me rehte hain, frontend ko kabhi
nahi jaate (params me sirf key jaati hai, salt nahi).
==========================================
*/

const PAYU_TEST_URL = "https://test.payu.in";
const PAYU_LIVE_URL = "https://secure.payu.in";

const payuNotConfigured = () => {
  const error = new Error("PayU is not configured");
  error.statusCode = 503;
  error.code = "PAYU_NOT_CONFIGURED";
  return error;
};

const getPayuConfig = () => {
  const key = String(process.env.PAYU_KEY || "").trim();
  const salt = String(process.env.PAYU_SALT || "").trim();

  if (!key || !salt) throw payuNotConfigured();

  const env = String(process.env.PAYU_ENV || "test").trim().toLowerCase();
  const isLive = ["live", "prod", "production"].includes(env);

  const base = String(process.env.PAYU_BASE_URL || (isLive ? PAYU_LIVE_URL : PAYU_TEST_URL))
    .trim()
    .replace(/\/+$/, "");

  return { key, salt, base };
};

const sha512 = (value) => crypto.createHash("sha512").update(value).digest("hex");

const safeEqualHex = (a, b) => {
  const first = Buffer.from(String(a || "").toLowerCase());
  const second = Buffer.from(String(b || "").toLowerCase());
  return first.length === second.length && crypto.timingSafeEqual(first, second);
};

/* PayU callback URL — env se, warna Render ka apna URL, warna localhost. */
const callbackUrl = () => {
  const explicit = String(process.env.PAYU_SURL || "").trim();
  if (explicit) return explicit;

  const port = Number(process.env.PORT) || 5000;
  const base = String(
    process.env.BACKEND_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${port}`
  )
    .trim()
    .replace(/\/+$/, "");

  return `${base}/api/credit-score/payu/callback`;
};

/*
Request hash (PayU docs):
sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||SALT)
*/
const buildRequestHash = ({
  key,
  salt,
  txnid,
  amount,
  productinfo,
  firstname,
  email,
  udf1 = "",
  udf2 = "",
  udf3 = "",
  udf4 = "",
  udf5 = "",
}) =>
  sha512(
    [key, txnid, amount, productinfo, firstname, email, udf1, udf2, udf3, udf4, udf5, "", "", "", "", "", salt].join("|")
  );

/*
Reverse hash (PayU callback):
sha512(SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key)
*/
const buildReverseHash = ({ key, salt, response }) =>
  sha512(
    [
      salt,
      response.status,
      "",
      "",
      "",
      "",
      "",
      response.udf5,
      response.udf4,
      response.udf3,
      response.udf2,
      response.udf1,
      response.email,
      response.firstname,
      response.productinfo,
      response.amount,
      response.txnid,
      key,
    ].join("|")
  );

/* PayU ko bhejne ke liye form action + params. */
const initiateParams = ({ orderId, amount, productinfo, firstname, email, phone, bureau }) => {
  const { key, salt, base } = getPayuConfig();
  const amountText = Number(amount).toFixed(2);
  const surl = callbackUrl();
  const furl = String(process.env.PAYU_FURL || "").trim() || surl;

  const params = {
    key,
    txnid: orderId,
    amount: amountText,
    productinfo,
    firstname,
    email,
    phone,
    surl,
    furl,
    udf1: orderId,
    udf2: bureau,
  };

  params.hash = buildRequestHash({
    key,
    salt,
    txnid: params.txnid,
    amount: params.amount,
    productinfo: params.productinfo,
    firstname: params.firstname,
    email: params.email,
    udf1: params.udf1,
    udf2: params.udf2,
  });

  return { action: `${base}/_payment`, params };
};

const pick = (value) => (typeof value === "string" ? value : value == null ? "" : String(value));

/* Callback hash check — sirf yahi batata hai ki response asli PayU se aaya. */
const verifyResponseHash = (body = {}) => {
  const { key, salt } = getPayuConfig();

  const response = {
    status: pick(body.status),
    txnid: pick(body.txnid),
    amount: pick(body.amount),
    productinfo: pick(body.productinfo),
    firstname: pick(body.firstname),
    email: pick(body.email),
    udf1: pick(body.udf1),
    udf2: pick(body.udf2),
    udf3: pick(body.udf3),
    udf4: pick(body.udf4),
    udf5: pick(body.udf5),
  };

  const expected = buildReverseHash({ key, salt, response });
  return safeEqualHex(expected, pick(body.hash));
};

module.exports = {
  getPayuConfig,
  callbackUrl,
  buildRequestHash,
  buildReverseHash,
  initiateParams,
  verifyResponseHash,
};
