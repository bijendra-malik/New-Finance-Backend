# Email OTP API — Website

Website ke liye email OTP verification. Do public endpoints hain, koi token nahi chahiye.

Base URL examples:

| Environment | Base URL |
| --- | --- |
| Local backend | `http://localhost:5000` |
| Deployed backend | `https://<your-backend-host>` |

Common response shape:

```json
{ "success": true, "message": "..." }
```

> **TEMP (abhi):** Email OTP mail abhi nahi jati (SMTP ports Render free par blocked hain). OTP static hai: `.env` ka `STATIC_OTP`, na ho to `123456` — har environment me. Non-production me OTP server console me log hota hai. Frontend flow wahi hai: `/send` call karo, phir static OTP se `/verify`.

---

## 1. OTP bhejo

```
POST /api/otp/email/send
Content-Type: application/json
```

Request:

```json
{ "email": "user@example.com" }
```

Success `200`:

```json
{
  "success": true,
  "message": "OTP sent to your email",
  "expiresInSeconds": 300,
  "resendAfterSeconds": 60
}
```

- `email` trim + lowercase hota hai.
- `resendAfterSeconds` se "Resend" button ka 60 second timer chalao.
- `expiresInSeconds` OTP ki expiry batata hai (5 minute).
- OTP kabhi response me nahi aata.

## 2. OTP verify karo

```
POST /api/otp/email/verify
Content-Type: application/json
```

Request:

```json
{ "email": "user@example.com", "otp": "123456" }
```

Success `200`:

```json
{
  "success": true,
  "message": "Email verified",
  "verified": true,
  "verificationToken": "<jwt>",
  "tokenType": "Bearer",
  "expiresInSeconds": 900
}
```

- `verificationToken` 15 minute valid hai. Agla step (form submit) ise `Authorization: Bearer <token>` me bhej sakte hain.
- Agar sirf "email verified" check chahiye, to token ignore karo.
- Token me `purpose: "email-verification"` aur verified `email` hota hai. Abhi koi protected route ise check nahi karta.

---

## 3. Errors (dono endpoints)

Error response:

```json
{ "success": false, "message": "Enter a valid email address" }
```

| Status | Kab | Message |
| --- | --- | --- |
| `400` | Email galat / OTP 6 digit ka nahi | `Enter a valid email address` / `Enter a valid 6-digit OTP` |
| `400` | OTP galat, expire, ya use ho chuka | `Invalid or expired OTP` |
| `429` | 60 second cooldown se pehle dobara send | `Please wait 45s before requesting another OTP` |
| `429` | Ek email par 1 ghante me 5 se zyada OTP | `Too many OTP requests for this email. Please try again later.` |
| `429` | Ek IP se bahut requests | `Too many OTP requests. Please try again later.` / `Too many OTP attempts. Please try again later.` |
| `503` | Mail bhejne me problem / SMTP band | `Unable to send OTP. Please try again later.` |

`429` par `retryAfter` object bhi aa sakta hai:

```json
{ "retryAfter": { "seconds": 45, "availableAt": "2026-12-25T10:00:00.000Z" } }
```

`400` validation par `errors` array bhi aata hai.

---

## 4. Rules

- OTP 6 digit ka hoga, 5 minute me expire hoga.
- Ek OTP sirf ek baar chalega. Verify ke baad wahi OTP dobara fail karega.
- 5 galat attempts ke baad OTP mar jayega. Naya OTP mangna padega.
- Resend par purana OTP cancel ho jayega (naya OTP hi chalega).
- Same email par 60 second ka cooldown.
- Ek email par 1 ghante me max 5 OTP.
- Ek IP se 15 minute me max 5 OTP send requests.
- Verify attempts: 10 minute me max 10 per IP.
- OTP DB me plain text me save nahi hota (HMAC-SHA256 hash).
- Mail fail ho to OTP save nahi hota, user turant dobara try kar sakta hai.
- Abhi OTP static hai: `STATIC_OTP` (default `123456`), dev aur production dono me.

---

## 5. Frontend flow

1. User email daale, "Send OTP" dabaye.
2. Button 60 second disable karo, 5:00 ka timer dikhao.
3. User 6 digit OTP daale, "Verify" dabaye.
4. Success par token lo aur form aage badhao.
5. `400` par "Invalid or expired OTP" dikhao. "Resend" button do.
6. `429` par message dikhao, thodi der baad try kare.
7. `503` par "Unable to send OTP" dikhao.

Example:

```bash
curl -X POST https://<host>/api/otp/email/send \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"user@example.com\"}"
```

---

## 6. Deployment note (TEMP)

Abhi email OTP mail nahi jati. `src/utils/sendEmailOtp.js` dummy delivery hai (number OTP ke `sendOTP.js` jaisa), isliye Render free par bhi `/send` 200 dega.

Mail wapas chalu karte waqt:

- `sendEmailOtp.js` me real `sendEmail(...)` call karo aur `emailOtp.service.js` me OTP wapas `makeOtp()` par le jao.
- Mail Hostinger SMTP (`smtp.hostinger.com`, port 465) se jati hai, nodemailer ke through.
- **Render free:** outbound ports 25, 465, 587 blocked hain, mail nahi jayegi. **Render paid ya VPS** chahiye.

Env vars: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `JWT_SECRET`.

Database: `EmailOtp` collection (unique `email`, TTL `expireAt` 24 ghante).
