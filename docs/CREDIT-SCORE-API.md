# CREDIT SCORE API — Know Your Score (website)

> Public API for the website page `/know-your-score`.
> Flow: form → **PayU payment** → payment verify hone ke baad credit report (CIBIL / CRIF via Total eKYC) → score.
>
> Credit report kabhi frontend se call nahi hoti. PayU key/salt aur Total eKYC token sirf backend me hain.
> Frontend ko sirf is doc ke 4 endpoints chahiye.

Base URL:
- Production: `https://new-finance-back.onrender.com/api/credit-score`
- Local: `http://localhost:5000/api/credit-score`

CORS: backend `FRONTEND_URL` me website origin hona chahiye (`https://indexia-finance-web.vercel.app`).

---

## 0) Price (abhi ke liye)

| Bureau | Price | Default |
|---|---|---|
| CIBIL (`cibil`) | **₹99** | `CREDIT_SCORE_PRICE_CIBIL` |
| CRIF (`crif`) | **₹49** | `CREDIT_SCORE_PRICE_CRIF` |

Price backend env se aata hai. Badalna ho to env change karo — frontend ko `GET /products` se naya price mil jayega.

---

## 1) Flow (frontend ke liye)

```text
1. GET  /products                      → CIBIL ₹99 / CRIF ₹49
2. User form bhare: First name, Last name, Mobile, Email, Consent ✔, Bureau
3. POST /order                         → { orderId, amount, payuAction, payuParams }
4. Website hidden HTML form POST kare payuAction par (payuParams ke saath)
   → browser PayU checkout par chala jata hai (UPI / card / netbanking)
5. User pay kare → PayU backend callback par aata hai (surl/furl)
6. Backend browser ko redirect karta hai:
   https://indexia-finance-web.vercel.app/know-your-score/verify?orderId=<orderId>
7. Verification page har 2.5 s par GET /status/:orderId poll kare:
   pending_payment / processing → ready (score + band + full bureau JSON) | failed (message)
```

**Zaroori:**
- `payuParams` ko waise hi bhejo jaisa mila hai — koi field badlo mat, warna hash fail hoga.
- Report call payment ke **baad** hoti hai. Payment cancel/fail ho to koi report call nahi hoti.
- `orderId` (`CS` + 16 hex) se status aur ready hone par full report milta hai.
  Order ID ko private rakhein; jiske paas ID hai woh report dekh/download kar sakta hai.
- Result page refresh/reload par bhi chalta hai — `orderId` URL query me hai.

---

## 2) GET /products

```bash
curl -s https://new-finance-back.onrender.com/api/credit-score/products
```

```json
{
  "success": true,
  "products": [
    { "bureau": "cibil", "label": "CIBIL", "price": 99 },
    { "bureau": "crif", "label": "CRIF", "price": 49 }
  ]
}
```

---

## 3) POST /order

```bash
curl -s -X POST https://new-finance-back.onrender.com/api/credit-score/order \
  -H 'Content-Type: application/json' \
  -d '{"firstName":"Amit","lastName":"Grover","mobile":"9876543210","email":"amit@example.com","bureau":"cibil","consent":true}'
```

Body:

| Field | Type | Required | Rule |
|---|---|---|---|
| `firstName` | string | yes | 2–60 chars, letters |
| `lastName` | string | yes | 2–60 chars, letters |
| `mobile` | string | yes | 10 digit, `6-9` se shuru |
| `bureau` | string | no | `cibil` (default) ya `crif` |
| `consent` | boolean | yes | `true` hi chalega |
| `email` | string | yes | customer ka valid email; isi email ko PayU checkout aur order record me use kiya jata hai |

**201:**
```json
{
  "success": true,
  "orderId": "CS8F2C1D9A4B7E6F10",
  "amount": 99,
  "payuAction": "https://test.payu.in/_payment",
  "payuParams": {
    "key": "gtKFFx",
    "txnid": "CS8F2C1D9A4B7E6F10",
    "amount": "99.00",
    "productinfo": "Credit Score Report - CIBIL",
    "firstname": "Amit",
    "email": "amit@example.com",
    "phone": "9876543210",
    "surl": "https://new-finance-back.onrender.com/api/credit-score/payu/callback",
    "furl": "https://new-finance-back.onrender.com/api/credit-score/payu/callback",
    "udf1": "CS8F2C1D9A4B7E6F10",
    "udf2": "cibil",
    "hash": "…"
  }
}
```

Frontend: `payuAction` par hidden form POST karo (sab `payuParams` hidden inputs ke saath).

**Errors:**
- `400` — validation (`{ "success": false, "message": "…" }`)
- `429` — rate limit (10 orders / 10 min per IP)
- `503` — PayU configured nahi hai

---

## 4) POST /payu/callback (PayU ke liye — frontend call nahi karta)

PayU apne `surl`/`furl` par form POST karta hai. Backend:
1. reverse hash verify karta hai
2. `status === "success"` → order `processing`, phir **tabhi** report API call
3. result ke hisaab se `ready` ya `failed`
4. browser ko `303` redirect karta hai: `FRONTEND_URL/know-your-score/verify?orderId=<orderId>`

Report call:

| Bureau | Endpoint (Total eKYC) | Body | Score path |
|---|---|---|---|
| CIBIL | `/api/credit-report/individual/cibil/v2/combine` | `firstName`, `middleName`, `lastName`, `mobileNumber`, `remark` | `data.cibilData…Borrower.CreditScore.riskScore` |
| CRIF | `/api/credit-report/individual/crif/v2/combine` | `name`, `mobile`, `consent`, `remark` | `consent: true` required, warna CRIF 400 "Missing required field consent" deta hai |

- Header: `Authorization: Bearer <TOTAL_EKYC_TOKEN>` (backend env).
- Ek order par **ek hi** report call (atomic claim) — duplicate callback par dobara nahi.
- Hash galat → order ka status nahi badalta, koi report call nahi.
- Payment fail/cancel → `failed`, report call nahi.

---

## 5) GET /status/:orderId

Verification page polling ke liye. Ready response me full provider JSON hai,
jisme sensitive customer, account aur credit-history data ho sakta hai. Status
aur PDF access order ID se hai; login/OTP nahi lagta.

```bash
curl -s https://new-finance-back.onrender.com/api/credit-score/status/CS8F2C1D9A4B7E6F10
```

**Payment abhi nahi hua:**
```json
{ "success": true, "orderId": "CS8F2C1D9A4B7E6F10", "status": "pending_payment", "paymentStatus": "pending", "bureau": "cibil", "amount": 99 }
```

**Report fetch ho rahi hai:**
```json
{ "success": true, "orderId": "CS8F2C1D9A4B7E6F10", "status": "processing", "paymentStatus": "success", "bureau": "cibil", "amount": 99 }
```

**Score mil gaya:**
```json
{
  "success": true, "orderId": "CS8F2C1D9A4B7E6F10", "status": "ready",
  "paymentStatus": "success", "bureau": "cibil", "amount": 99,
  "score": 762,
  "band": { "key": "excellent", "label": "Excellent" },
  "provider": "CIBIL",
  "checkedAt": "2026-12-25T10:12:00.000Z",
  "reportUrl": "https://new-finance-back.onrender.com/api/credit-score/report/CS8F2C1D9A4B7E6F10/pdf"
}
```

The response also includes `reportData`, the complete saved response object
from the selected bureau (CIBIL or CRIF), not a summary or a newly fetched
report. It is returned only when the order is ready, payment success/hash
verification are recorded, and consent is present. The exact JSON shape varies
by bureau. Treat the order ID as a secret because this public endpoint does not
require customer login or OTP.

`reportUrl` hamari apni PDF report ka link hai (bureau ke external link par
redirect nahi hota). Bureau response (CIBIL / CRIF) me jo `credit_report_link`
aata hai, wo PDF report fetch hote hi download karke order me save kar lete hain,
kyunki wo link sirf 1 hour valid rehta hai. PDF endpoint wahi saved PDF bhejta
hai. Agar order me PDF save nahi hua (ya link expire ho gaya), to 404 milta hai.

```http
GET /api/credit-score/report/CS8F2C1D9A4B7E6F10/pdf
```

- `score` `null` ho sakta hai (record mila par bureau me score nahi) — "—" dikhao.
- `band` keys: `excellent` (750+), `good` (700–749), `fair` (650–699), `caution` (<650).

**Fail:**
```json
{
  "success": true, "orderId": "CS8F2C1D9A4B7E6F10", "status": "failed",
  "paymentStatus": "success", "failureCode": "REPORT_REQUEST_REJECTED",
  "bureau": "cibil", "amount": 99,
  "message": "Your payment was successful, but we could not prepare the credit report. Please do not pay again. Contact support with your order ID."
}
```

`paymentStatus` is `pending`, `success`, `failed`, or `unknown`. A failed report
with `paymentStatus: "success"` means payment was verified but the bureau report
could not be prepared. The frontend should tell the customer not to pay again
and to contact support with the order ID. `failureCode` is a safe error code;
provider diagnostics remain super-admin only.

Messages:
- `Payment was not completed.`
- `No credit record found for this mobile number.`
- `The name and mobile number did not match the credit bureau record.`
- For other bureau request rejections, a generic report-fetch message is returned; inspect the super-admin order details for provider diagnostics.
- `We could not fetch your credit report right now. If money was deducted, contact support with your order ID.`

**Errors:** `404` order nahi mila, `429` rate limit (120/min per IP).

Verification page polling rule:
- `ready` / `failed` aaye → polling band.
- 2.5 s interval, ~40 tries (100 s — Render cold start). Uske baad "We could not confirm your payment. If money was deducted, contact support with order ID." dikhao.

---

## 6) Backend env vars

```env
# PayU
PAYU_KEY=...
PAYU_SALT=...
PAYU_ENV=test                                  # test | prod (prod → secure.payu.in)
# PAYU_BASE_URL=                               # optional override
# PAYU_SURL=                                   # optional; default: BACKEND_URL/RENDER_EXTERNAL_URL + /api/credit-score/payu/callback
# PAYU_FURL=                                   # optional; default = SURL

# Total eKYC (FinB) — PAN verification and credit reports use the same credentials
TOTAL_EKYC_BASE_URL=https://live.totalekyc.com
TOTAL_EKYC_TOKEN=...
CREDIT_SCORE_REPORT_TIMEOUT_MS=15000

# Price
CREDIT_SCORE_PRICE_CIBIL=99
CREDIT_SCORE_PRICE_CRIF=49

# Already used by app
FRONTEND_URL=https://indexia-finance-web.vercel.app
BACKEND_URL=https://new-finance-back.onrender.com   # ya Render ka RENDER_EXTERNAL_URL auto milta hai
```

PayU hosted checkout me `email` customer input ke roop me required hai. `CREDIT_SCORE_EMAIL` fallback use nahi hota. PayU CLI ke Client ID/Client Secret, `PAYU_KEY`/`PAYU_SALT` se alag hain; is checkout flow me CLI credentials nahi lagte.

SURL/FURL **public HTTPS** hona chahiye (localhost par PayU callback nahi aayega). Local testing ke liye ngrok/cloudflared use karo aur `PAYU_SURL` set karo.

## 7) Super-admin: retry a paid report blocked by missing provider config

Only a super-admin can retry a report request, and only once, when PayU's
verified successful payment was already recorded but the report failed with
`REPORT_NOT_CONFIGURED`. This may incur a provider charge. After adding the
Total eKYC token in the backend environment, call:

Paginated orders list — `page` (default 1), `limit` (default 20, max 100).
`search` order ID, naam, mobile ya email par filter karta hai; `status` ek
status par filter karta hai. Response me `total`, `page`, `limit` aur `pages`
aate hain.

```http
GET /api/admin/credit-score-orders?search=prabha&status=failed&page=1&limit=20
Authorization: Bearer <super-admin-token>
```

Order details (customer, payment proof, report result, failure reason, retry
state, and provider error diagnostics when available) dekhne ke liye ye call karo:

```http
GET /api/admin/credit-score-orders/CS88A28B9458B9663F
Authorization: Bearer <super-admin-token>
```

Ye `404` deta hai agar order nahi mila. Response me `canRetry` batata hai ki
order retry ke liye eligible hai ya nahi. `reportUrl` hamari apni PDF report ka
link hai aur `reportData` bureau ka poora raw response JSON hai (CIBIL / CRIF —
customer, accounts, inquiries, score, sab). Ready order ka `reportData` public
status API par bhi order ID se milta hai; keep order IDs private. Future
provider errors may include `providerDiagnostic` with the HTTP status and
provider response body. It is not exposed by the public status endpoint.

```http
POST /api/admin/credit-score-orders/CS88A28B9458B9663F/retry-report
Authorization: Bearer <super-admin-token>
Content-Type: application/json

{"confirm": true}
```

The endpoint returns `202` with `status: "processing"`. Poll
`GET /api/credit-score/status/CS88A28B9458B9663F` for the result. It rejects
unpaid, unverified, differently-failed, or already-retried orders; do not call
the PayU callback manually.

Order permanently delete karne ke liye (processing order delete nahi hota):

```http
DELETE /api/admin/credit-score-orders/CS88A28B9458B9663F
Authorization: Bearer <super-admin-token>
```

Ye DB se order record hata deta hai. `404` agar order nahi mila, `409` agar
order abhi `processing` hai. Dhyan rahe ki ready report ka raw `reportData`
public status response me order ID se milta hai; ID access logs ya chats me
share na karein.

---

## 7) Testing (PayU test mode)

1. Env: `PAYU_ENV=test` + PayU dashboard (Test Mode → Developer → API Keys) ka key/salt.
2. `POST /order` → response me `payuAction: https://test.payu.in/_payment` aana chahiye.
3. Browser me `payuParams` ka hidden form submit karo (ya Postman me HTML form bana ke kholo).
4. Test payment:
   - Card: `5123456789012346`, exp `05/30`, CVV `123`, OTP `123456`
   - NetBanking: bank `payu`, user `payu`, password `payu`, OTP `123456`
   - UPI: koi bhi id jaise `test@payu`
5. PayU callback → `status=success` → report call → result page `?orderId=...`.
6. `GET /status/:orderId` → `ready` + score.

Local callback test (bina PayU ke) — hash khud banao:

```js
const crypto = require("crypto");
const salt = process.env.PAYU_SALT;
const key = process.env.PAYU_KEY;
const b = {
  status: "success",
  txnid: "CS8F2C1D9A4B7E6F10",
  amount: "99.00",
  productinfo: "Credit Score Report - CIBIL",
  firstname: "Amit",
  email: "care@indexiafinance.com",
  udf1: "CS8F2C1D9A4B7E6F10",
  udf2: "cibil",
  udf3: "", udf4: "", udf5: "",
};
b.hash = crypto.createHash("sha512")
  .update([salt, b.status, "", "", "", "", "", b.udf5, b.udf4, b.udf3, b.udf2, b.udf1, b.email, b.firstname, b.productinfo, b.amount, b.txnid, key].join("|"))
  .digest("hex");
console.log(new URLSearchParams(b).toString());
```
```bash
curl -i -X POST http://localhost:5000/api/credit-score/payu/callback \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data '<output of the script above>'
```

---

## 8) Files (backend)

| File | Kaam |
|---|---|
| `src/modules/creditScore/creditScore.routes.js` | 4 public routes + rate limit |
| `src/modules/creditScore/creditScore.controller.js` | HTTP handlers + callback redirect |
| `src/modules/creditScore/creditScore.service.js` | validation, order, callback, status |
| `src/modules/creditScore/creditBureau.service.js` | Total eKYC CIBIL/CRIF call + score parse |
| `src/modules/creditScore/payu.service.js` | PayU hash + form params + reverse hash |
| `src/modules/creditScore/creditScore.model.js` | `CreditScoreOrder` collection |
| `src/middleware/rateLimit.middleware.js` | `creditScoreOrderLimiter`, `creditScoreStatusLimiter` |
| `src/app.js` | `app.use("/api/credit-score", …)` |

---

## 9) Limits / follow-ups (abhi nahi kiya)

- Refund: payment ho gaya par report fail (`failed` + `paidAt` set) — abhi manual refund, order ID se track karo.
- CRIF fallback: user ne jo bureau choose kiya, wahi call hota hai. CIBIL no-hit par CRIF auto-fallback abhi nahi hai.
