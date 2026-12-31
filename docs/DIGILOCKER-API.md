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
  "url": "https://digilocker-sdk.notbot.in/?...",
  "expiresIn": 1200
}
```

Redirect the user to the returned `url` (for example, `window.location.assign`
or a user-clicked link). The URL contains a temporary session credential: do
not log it, persist it, or include it in analytics. The backend does not return
the provider's separate session token.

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

```json
{
  "success": true,
  "transactionId": "TXN-...",
  "status": "completed",
  "completed": true,
  "failed": false,
  "aadhaarLinked": true,
  "errorCount": 0
}
```

This route does not fetch or expose Aadhaar XML or profile information.
