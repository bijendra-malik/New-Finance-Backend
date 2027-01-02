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
The DigiLocker flow does not verify the full Aadhaar number; it only checks
the linked Aadhaar through the provider status. Do not log the request body
or retain the full Aadhaar number in frontend storage.
