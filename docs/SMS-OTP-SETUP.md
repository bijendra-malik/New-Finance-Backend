# SMS OTP setup

The backend sends SMS OTPs through 2Factor's AUTOGEN endpoint and verifies them
through its VERIFY endpoint. Configure both environment variables before
starting the backend:

```env
TWO_FACTOR_API_KEY=your-rotated-2factor-api-key
TWO_FACTOR_OTP_TEMPLATE_NAME=your-approved-otp-template-name
```

Use the approved template name configured in your 2Factor account. Keep the API
key in the deployment environment or a local, ignored `.env` file; never commit
it or include it in logs. The repository's `.env.example` contains placeholders
only.

In non-production environments, leaving both variables unset keeps the local
console OTP fallback available. A partial configuration fails explicitly.
Production requires both variables and will not fall back to a local OTP.

The provider-backed flow is used for customer entry/login, customer and
franchise status lookups, franchise customer registration, and eligibility OTP
verification. Admin password OTP remains email-based.
