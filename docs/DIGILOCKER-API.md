# DigiLocker initialization API

The backend calls Total eKYC using the existing `TOTAL_EKYC_BASE_URL` and
`TOTAL_EKYC_TOKEN` environment variables. The provider token must never be
sent to or stored in the browser.

Configure `DIGILOCKER_REDIRECT_URL` in the backend environment with the
public HTTPS frontend page that should receive the user after completing
DigiLocker. If it is unset, the backend falls back to `FRONTEND_URL`. The
redirect is intentionally configured server-side instead of accepted from
each request. Configure the dedicated URL in production so it points to the
frontend's DigiLocker return page.

## Initialize a DigiLocker session

`POST /api/kyc/digilocker/initialize`

```json
{
  "signup_flow": true,
  "expiry_minutes": 20,
  "remark": "optional internal reference"
}
```

- `signup_flow` is required: `true` for a new DigiLocker signup, `false` for
  an existing account.
- `expiry_minutes` is optional and defaults to 20; accepted range is 15–30.
- `remark` is optional and limited to 100 characters. Avoid personal data.
- The endpoint is limited to five initialize requests per IP per ten minutes
  and sends `Cache-Control: no-store`.

The backend adds `redirect_url` from `DIGILOCKER_REDIRECT_URL` and calls
`POST {TOTAL_EKYC_BASE_URL}/api/kyc/digilocker/initialize` with
`Authorization: Bearer {TOTAL_EKYC_TOKEN}`.

Success response:

```json
{
  "success": true,
  "transactionId": "TXN-...",
  "clientId": "digilocker_...",
  "sessionProof": "<short-lived-backend-proof>",
  "url": "https://digilocker-sdk.notbot.in/?...",
  "expiresIn": 1200
}
```

Redirect the user to the returned `url` (for example, `window.location.assign`
or a user-clicked link). The URL contains a temporary session credential: do
not log it, persist it, or include it in analytics. The backend does not return
the provider's separate session token. Keep `sessionProof` in memory or
`sessionStorage`; it is a short-lived proof bound to this `clientId`, not the
provider API token.

The configured redirect URL only receives the user after the flow; returning
to it does not by itself prove KYC success. Use the provider's documented
status API to verify completion before marking an applicant verified or
processing Aadhaar documents. This endpoint only initializes the session.

## Check a DigiLocker session

`GET /api/kyc/digilocker/status?client_id=digilocker_...&remark=optional`

Use the `clientId` returned by initialize as `client_id`, and send its
matching `sessionProof` in the `Authorization` header. The endpoint is limited
to five checks per IP per ten minutes; use delayed/backoff polling because
each provider status check is billable.

The backend calls
`GET {TOTAL_EKYC_BASE_URL}/api/kyc/digilocker/status` with the server-side
Bearer token and returns only the flow status, completion/failure flags,
`aadhaarLinked`, and `errorCount`. Provider error descriptions are not exposed
to the public caller. Responses use `Cache-Control: no-store`.

Send the initialization `sessionProof` in the `Authorization` header:

```http
Authorization: Bearer <sessionProof>
```

Only when the provider reports `completed: true`, `failed: false`, and
`aadhaar_linked: true`, the status response also includes `xmlAccessToken`
and the Aadhaar address (`address`, auto-filled from the Aadhaar XML). This
token is bound to the same `clientId` and expires in five minutes. Missing or
mismatched session proofs are rejected. When the flow is complete, each
status call makes one provider XML call, so stop polling after `completed`.
If the XML call fails, status returns a `502` error and no partial response.

```json
{
  "success": true,
  "transactionId": "TXN-...",
  "status": "completed",
  "completed": true,
  "failed": false,
  "aadhaarLinked": true,
  "errorCount": 0,
  "xmlAccessToken": "<five-minute-proof>",
  "address": {
    "fullAddress": "12 Example Road, Pune, Maharashtra 411001, India",
    "city": "Pune",
    "state": "Maharashtra",
    "pincode": "411001",
    "country": "India"
  }
}
```

## Retrieve Aadhaar XML data

`GET /api/kyc/digilocker/aadhar-xml?client_id=digilocker_...&remark=optional`

Call this only after the status response says completed and Aadhaar-linked.
Send the status response's `xmlAccessToken`:

```http
Authorization: Bearer <xmlAccessToken>
```

The backend verifies the proof is unexpired and bound to the requested
`client_id`, then calls the provider's
`GET {TOTAL_EKYC_BASE_URL}/api/kyc/digilocker/aadhar-xml`. This route is
limited to three requests per IP per ten minutes and uses `Cache-Control:
no-store` / `Pragma: no-cache`.

On success the response includes the provider's complete JSON, including
`digilocker_metadata`, `aadhaar_xml_data`, profile image, masked Aadhaar,
address, signed `xml_url`, and provider identifiers. This is highly sensitive
PII: deliver it only to the same applicant session, do not log it, put it in
analytics, or persist it in browser storage. Clear the access proof and
response from the client after use. The signed XML URL is temporary and
should not be shared.

The XML endpoint does not repeat the billable status call; its five-minute
proof is issued only from a completed, Aadhaar-linked provider status result.

## Compare the applicant address with Aadhaar

`POST /api/kyc/digilocker/address-match`

Send the same `xmlAccessToken` returned by a successful status check. The
backend fetches the provider XML directly, checks the entered Aadhaar number's
last four digits against DigiLocker’s masked Aadhaar, compares the entered
address, and returns only the mapped address fields—not the XML, photo, full
Aadhaar number, or signed XML URL. The full Aadhaar number is not stored.

```http
Authorization: Bearer <xmlAccessToken>
Content-Type: application/json
```

```json
{
  "client_id": "digilocker_...",
  "aadhaarNumber": "123456781627"
}
```

`aadhaarNumber` must be a 12-digit number. Since DigiLocker returns a masked
number, this endpoint can only compare the last four digits; the completed
DigiLocker flow is what verifies the linked Aadhaar. It does not perform
independent full-number Aadhaar OTP verification.

`address` is optional. Do not send it to auto-fill the address from Aadhaar:
the response returns the mapped Aadhaar address, `addressMatch: true`, and
`autoFilled: true`. If `address` is sent, `fullAddress`, `city`, `state`,
`pincode`, and `country` are all required and the backend compares them with
the Aadhaar address. `pincode` must be a six-digit Indian PIN code. Comparison
ignores letter case, Unicode compatibility differences, whitespace, and
punctuation; it does not perform fuzzy or semantic matching. The provider's
`vtc` is used as city when available, falling back to district. Missing
required Aadhaar address data fails closed rather than returning an unverified
proof.

Success response (including when fields differ):

```json
{
  "success": true,
  "aadhaarNumberMatch": true,
  "addressMatch": false,
  "mismatches": ["fullAddress", "city", "pincode"],
  "address": {
    "fullAddress": "12 Example Road, Pune, Maharashtra 411001, India",
    "city": "Pune",
    "state": "Maharashtra",
    "pincode": "411001",
    "country": "India"
  },
  "addressProof": "<ten-minute-backend-proof>",
  "proofExpiresIn": 600
}
```

If `aadhaarNumberMatch` is false, no address or proof is returned. If the
number suffix matches but address fields differ, replace the entered fields
with `address` before continuing. The short-lived `addressProof` is
signed by the backend and bound to the `client_id`, the Aadhaar number's last
four digits, and the normalized Aadhaar address; it contains an address
digest, not the address or full Aadhaar number. Keep it only in
memory/session storage and do not log or persist sensitive values
unnecessarily. The endpoint is limited to three checks per IP per ten minutes
and responses use `Cache-Control: no-store` / `Pragma: no-cache`.

## Capture an Aadhaar number in auth

The customer auth entry request can include an `aadhaarNumber` field containing
12 digits. Login remains phone-and-OTP-only and does not accept or capture
Aadhaar. The backend stores and returns only `aadhaarNumberMasked`, for example
`XXXX XXXX 1627`; the full Aadhaar number is not persisted or returned.

```json
{
  "name": "Applicant Name",
  "dob": "1990-05-20",
  "panNumber": "ABCDE1234F",
  "panVerificationToken": "<pan-verification-token>",
  "aadhaarNumber": "<12-digit-Aadhaar-number>",
  "continent": "Asia",
  "country": "India",
  "state": "Maharashtra",
  "city": "Pune",
  "pincode": "411001",
  "email": "applicant@example.com",
  "mobile": "9876543210"
}
```

After signup mobile OTP verification, the auth response includes
`user.aadhaarNumberMasked` and `user.aadhaarVerified`. A number supplied only
to auth is captured but **not verified**; `aadhaarVerified` is `false`.
The separate DigiLocker address-match flow compares the entered number's last
four digits with the provider's masked Aadhaar and checks address fields; it
does not verify the full Aadhaar number. Its `addressProof` is not required by
auth and should not be sent in the auth request. Do not log the request body
or retain the full Aadhaar number in frontend storage.
