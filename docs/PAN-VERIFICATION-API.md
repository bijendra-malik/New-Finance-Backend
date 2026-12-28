# PAN verification API

PAN verification provider credentials stay on the backend. The public website
must never call Total eKYC directly or receive `TOTAL_EKYC_TOKEN`.
The backend needs `TOTAL_EKYC_TOKEN` and `JWT_SECRET`; `TOTAL_EKYC_BASE_URL`
defaults to `https://live.totalekyc.com` and can be set for another environment.

## Flow

1. Ask the applicant for consent to verify their PAN with the verification provider.
2. Call `POST /api/kyc/pan/verify` with the entered name, PAN, date of birth, and consent.
3. Continue only when `verified` is `true`; keep the returned
   `verificationToken` in memory for the next registration request.
4. Include that token as `panVerificationToken` in `POST /api/auth/:product`.
   The backend verifies its signature, expiry, and binding to the exact
   normalized name, PAN, and date of birth before it sends an OTP.

The proof expires after five minutes. If it expires or either identity field is
changed, verify the PAN again. PAN/name matching is case-insensitive and ignores
extra spaces and punctuation; word order must match. DOB must match the provider
record's calendar date.

## Verify PAN

`POST /api/kyc/pan/verify`

```json
{
  "name": "Applicant name as printed on PAN",
  "panNumber": "ABCDE1234F",
  "dob": "1995-05-15",
  "consent": true
}
```

The backend sends Total eKYC `POST /api/kyc/pan/comprehensive` with
`{ "id_number": "<PAN>", "remark": "customer-pan-verification" }` and the
server-side `Authorization: Bearer <TOTAL_EKYC_TOKEN>` header.
The provider response must include the verified DOB as `data.dob` or
`data.date_of_birth`; it is compared as a calendar date. A missing DOB is treated
as an incomplete provider response, not as a successful verification.

Verified response:

```json
{
  "success": true,
  "verified": true,
  "message": "PAN, name, and date of birth matched successfully.",
  "verificationToken": "<short-lived-signed-proof>"
}
```

Invalid PAN, name mismatch, or DOB mismatch returns `success: true`,
`verified: false`, a machine-readable `code` (`INVALID_PAN`, `NAME_MISMATCH`,
or `DOB_MISMATCH`), and a user-facing message. Provider configuration,
authentication, and outage failures return an error status; they are not
reported as invalid identity details.

The endpoint is rate-limited to five attempts per IP per ten minutes. Provider
response fields containing additional personal information are not returned.

## Continue registration

Include the proof with the existing entry request:

```json
{
  "name": "Applicant name as printed on PAN",
  "email": "applicant@example.com",
  "mobile": "9876543210",
  "dob": "1995-05-15",
  "panNumber": "ABCDE1234F",
  "panVerificationToken": "<short-lived-signed-proof>"
}
```

The token is only an attestation for the normalized name/PAN/DOB tuple. It does
not contain the raw PAN or the provider's returned identity details.
