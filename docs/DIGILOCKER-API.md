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

Use the `clientId` returned by initialize as `client_id`. The endpoint is
limited to five checks per IP per ten minutes; use delayed/backoff polling
because each provider status check is billable.

The backend calls
`GET {TOTAL_EKYC_BASE_URL}/api/kyc/digilocker/status` with the server-side
Bearer token and returns only the flow status, completion/failure flags,
`aadhaarLinked`, and `errorCount`. Provider error descriptions are not exposed
to the public caller. Responses use `Cache-Control: no-store`.

To obtain XML access, send the initialization `sessionProof` in the
`Authorization` header:

```http
Authorization: Bearer <sessionProof>
```

Only when the provider reports `completed: true`, `failed: false`, and
`aadhaar_linked: true`, the status response also includes `xmlAccessToken`.
This token is bound to the same `clientId` and expires in five minutes. A
status request without `sessionProof` can still read status but will not
receive an XML access token.

```json
{
  "success": true,
  "transactionId": "TXN-...",
  "status": "completed",
  "completed": true,
  "failed": false,
  "aadhaarLinked": true,
  "errorCount": 0,
  "xmlAccessToken": "<five-minute-proof>"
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
