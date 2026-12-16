# Careers API — Jobs & Applications

Careers module me do hisse hain:

- **Public APIs** (`/api/careers/...`) — website careers page ke liye. Koi admin login nahi.
- **Admin APIs** (`/api/admin/careers/...`) — Admin Dashboard ke liye. `adminAuth` + `careers.manage` permission zaruri.

Base URL examples:

| Environment | Base URL |
| --- | --- |
| Local backend | `http://localhost:5000` |
| Deployed backend | `https://<your-backend-host>` |

Admin APIs ke liye header:

```
Authorization: Bearer <admin_token>
```

Common response shape:

```json
{ "success": true, "message": "...", "data": {} }
```

List responses me `pagination` bhi aata hai:

```json
{ "success": true, "message": "...", "data": [], "pagination": { "total": 0, "page": 1, "limit": 20, "totalPages": 1 } }
```

Common errors:

| Status | Kab |
| --- | --- |
| `400` | Validation fail / invalid id / invalid status transition / job accepting nahi hai |
| `401` | Token missing / invalid / expired |
| `403` | Admin ke paas `careers.manage` permission nahi |
| `404` | Job / application / resume nahi mila |
| `409` | Duplicate application (same email + same job ki active application) |
| `429` | Rate limit |

---

## 1. Authentication & Permissions

- Admin jobs APIs: `adminAuth` → JWT verify (type `admin`), phir `requirePermission("careers.manage")`.
- Admin applications APIs: wahi guard, including resume download.
- `SuperAdmin` ke paas hamesha sab permissions hoti hain.
- `SubAdmin` ko permission tabhi milti hai jab super admin ne `careers.manage` di ho.
- Regular `Admin` ko `403` milta hai.
- Public APIs bina token chalte hain, isliye rate limited hain:
  - `GET /api/careers/jobs*` → 120 requests / minute / IP
  - `POST /api/careers/applications` → 20 requests / 10 minutes / IP

---

## 2. Public APIs

### 2.1 List published jobs

```
GET /api/careers/jobs
```

Sirf `status: "published"` jobs aate hain. Draft / closed / archived kabhi nahi aate.

Query parameters:

| Param | Type | Description |
| --- | --- | --- |
| `page` | number | Default `1` |
| `limit` | number | Default `10`, max `50` |
| `search` | string | Job title me case-insensitive search |
| `department` | string | Exact (case-insensitive) department |
| `employmentType` | string | `Full-time`, `Part-time`, `Contract`, `Internship` |
| `location` | string | Exact (case-insensitive) location |

Success `200`:

```json
{
  "success": true,
  "message": "Jobs fetched successfully",
  "data": [
    {
      "id": "64f000000000000000000001",
      "title": "Loan Officer",
      "slug": "loan-officer",
      "department": "Operations",
      "location": "Mumbai",
      "employmentType": "Full-time",
      "experience": "1-3 years",
      "genderPreference": "Female",
      "genderPreferenceLabel": "Female",
      "description": "Handle loan applications...",
      "requirements": ["Graduate"],
      "skills": ["Excel", "Communication"],
      "publishedAt": "2026-12-15T10:00:00.000Z",
      "isAcceptingApplications": true,
      "createdAt": "2026-12-15T09:00:00.000Z",
      "updatedAt": "2026-12-15T10:00:00.000Z"
    }
  ],
  "pagination": { "total": 1, "page": 1, "limit": 10, "totalPages": 1 }
}
```

Internal fields (`createdBy`, `updatedBy`, `status`, `sortOrder`) public response me nahi aate. `genderPreferenceLabel` display ke liye hai: `Both` / `Male` / `Female` / `Other`.

### 2.2 Get published job detail

```
GET /api/careers/jobs/:slug
```

Sirf published job milta hai. Draft/closed/archived slug par `404`.

Success `200`: same job object `data` me.

Errors: `404` — `{ "success": false, "message": "Job not found" }`.

Example:

```bash
curl https://<host>/api/careers/jobs/loan-officer
```

---

### 2.3 Submit application (multipart/form-data)

```
POST /api/careers/applications
Content-Type: multipart/form-data
```

Fields:

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `jobId` | string | No | Valid MongoDB ObjectId. Job exist + `published` + deadline ke andar ho. Bina `jobId` = Open Application |
| `fullName` | string | Yes | 2–120 chars |
| `email` | string | Yes | Valid email, lowercase store hota hai |
| `phone` | string | Yes | 10–15 digits (`+`, `-`, space allowed) |
| `gender` | string | No | `Male`, `Female`, `Prefer not to say` |
| `experience` | string | No | Max 120 chars |
| `about` | string | No | Max 3000 chars |
| `resume` | file | Yes | PDF / DOC / DOCX, max 3 MB |
| `website` | string | No | Honeypot spam field — bhara ho to reject |

Notes:

- `jobTitle` client se **nahi** liya jaata. `jobTitleSnapshot` backend `jobId` se resolve karta hai.
- Resume ka extension, size aur actual file bytes (signature) dono check hote hain. Client MIME par bharosa nahi.
- Resume private storage me `<uuid>.<ext>` naam se jaata hai. Original filename sirf metadata me store hota hai.
- Duplicate rule: same email + same job ki koi active application (status `rejected` ke alawa) ho to `409`.
- Rejected application ke baad candidate dobara apply kar sakta hai.
- Email confirmation fail ho jaye to bhi application save rehti hai.
- DB save fail ho to uploaded resume file delete ho jaati hai.

Success `201`:

```json
{
  "success": true,
  "message": "Application submitted successfully",
  "data": {
    "id": "64f000000000000000000010",
    "jobTitle": "Loan Officer",
    "receivedAt": "2026-12-15T10:30:00.000Z"
  }
}
```

Errors:

| Status | Example message |
| --- | --- |
| `400` | `Full name is required, A valid email address is required` |
| `400` | `Invalid jobId` |
| `400` | `Resume must be a PDF, DOC or DOCX file.` |
| `400` | `Resume file is too large. Maximum size is 3 MB.` |
| `400` | `Resume file content does not match its extension.` |
| `400` | `This job is not accepting applications` |
| `404` | `Job not found` |
| `409` | `You have already applied for this job` |
| `429` | `Too many application submissions from this device...` |

Example:

```bash
curl -X POST https://<host>/api/careers/applications \
  -F "jobId=64f000000000000000000001" \
  -F "fullName=Rahul Sharma" \
  -F "email=rahul@example.com" \
  -F "phone=9876543210" \
  -F "gender=Male" \
  -F "experience=2 years" \
  -F "about=Interested in the Loan Officer role." \
  -F "resume=@/path/to/resume.pdf"
```

---

## 3. Admin Jobs APIs

Sab routes par `Authorization: Bearer <token>` + `careers.manage` permission zaruri.

### 3.1 Create job

```
POST /api/admin/careers/jobs
Content-Type: application/json
```

Body:

| Field | Required | Rules |
| --- | --- | --- |
| `title` | Yes | 2–150 chars. Isse unique URL slug automatically generate hota hai |
| `department` | Yes | 1–120 chars |
| `location` | Yes | 1–150 chars |
| `employmentType` | No | `Full-time` (default), `Part-time`, `Contract`, `Internship` |
| `experience` | No | Max 120 chars |
| `genderPreference` | Yes | `Male`, `Female`, `Any` (Both), `Other` |
| `description` | Yes | 1–20000 chars |
| `requirements` | No | String array (ya comma/newline string) |
| `skills` | No | String array (ya comma/newline string) |
| `status` | No | `draft` (default), `published`, `closed`, `archived` |
| `sortOrder` | No | Whole number, default `0` |

- `published` status se create karne par `publishedAt` set hota hai; draft par `null`.
- `createdBy` / `updatedBy` logged-in admin se set hote hain (body se ignore).
- Client body me `createdBy`, `updatedBy`, `publishedAt` bheje to ignore hote hain.

Success `201`: `{ "success": true, "message": "Job created successfully", "data": { ...job } }`

Example:

```json
{
  "title": "Loan Officer",
  "department": "Operations",
  "location": "Mumbai",
  "employmentType": "Full-time",
  "experience": "1-3 years",
  "genderPreference": "Female",
  "description": "Handle loan applications and customer follow-ups.",
  "requirements": ["Graduate", "1+ year experience"],
  "skills": ["Excel", "Communication"],
  "status": "draft",
  "sortOrder": 1
}
```

### 3.2 List jobs (admin)

```
GET /api/admin/careers/jobs
```

Query parameters:

| Param | Description |
| --- | --- |
| `page`, `limit` | Default `1`, `20`; max limit `100` |
| `search` | Title search (case-insensitive) |
| `department` | Exact case-insensitive |
| `employmentType` | `Full-time` / `Part-time` / `Contract` / `Internship` |
| `status` | `draft` / `published` / `closed` / `archived` |
| `location` | Exact case-insensitive |
| `sortBy` | `createdAt` ya `sortOrder` (default `sortOrder`) |
| `order` | `asc` ya `desc` (default: `sortOrder` → `asc`, `createdAt` → `desc`) |

Success `200`: `data` me jobs, `pagination` metadata.

### 3.3 Get single job

```
GET /api/admin/careers/jobs/:id
```

Success `200` with complete job including `status`, `sortOrder`, `createdBy`, `updatedBy`, timestamps.
Invalid id → `400`, missing → `404`.

### 3.4 Update job details

```
PATCH /api/admin/careers/jobs/:id
Content-Type: application/json
```

Same fields as create, sab optional. Rules:

- `status` is endpoint se **nahi** badalta — `400` `Use PATCH /api/admin/careers/jobs/:id/status to change status`.
- Slug create ke waqt title se generate hota hai; duplicate title par unique suffix lagta hai. Edit par slug stable rehta hai taaki public URLs na tootein.
- `slug`, `openings`, aur `applicationDeadline` create/update body me nahi bhejne hain; ye job form/API contract ka hissa nahi hain.
- `updatedBy` logged-in admin se set hota hai.

Success `200`: `{ "success": true, "message": "Job updated successfully", "data": { ...job } }`

### 3.5 Update job status

```
PATCH /api/admin/careers/jobs/:id/status
Content-Type: application/json

{ "status": "published" }
```

Allowed: `draft`, `published`, `closed`, `archived`.

- `publish` karne par `publishedAt` current time set hota hai.
- `draft` par wapas laane par `publishedAt` `null` hota hai.
- `closed` / `archived` par purana `publishedAt` bana rehta hai.
- Job delete nahi hota — `archived` se public listing se hat jaata hai.

Success `200`: `{ "success": true, "message": "Job status updated successfully", "data": { ...job } }`

---

## 4. Admin Applications APIs

### 4.1 List applications

```
GET /api/admin/careers/applications
```

Query parameters:

| Param | Description |
| --- | --- |
| `page`, `limit` | Default `1`, `20`; max limit `100` |
| `search` | Candidate name / email / phone |
| `jobId` | Specific job id; `open` = bina job wali applications; `all` = sab |
| `status` | `new`, `reviewing`, `shortlisted`, `interview`, `rejected`, `hired` |
| `gender` | `Male`, `Female`, `Prefer not to say` |
| `fromDate` | `YYYY-MM-DD` ya ISO date (inclusive start) |
| `toDate` | `YYYY-MM-DD` ya ISO date (inclusive end) |
| `order` | `asc` / `desc` by `createdAt` (default `desc`) |

Success `200`:

```json
{
  "success": true,
  "message": "Applications fetched successfully",
  "data": [
    {
      "id": "64f000000000000000000010",
      "jobId": "64f000000000000000000001",
      "jobTitleSnapshot": "Loan Officer",
      "fullName": "Rahul Sharma",
      "email": "rahul@example.com",
      "phone": "9876543210",
      "gender": "Male",
      "experience": "2 years",
      "about": "Interested in the Loan Officer role.",
      "resume": {
        "originalName": "resume.pdf",
        "extension": "pdf",
        "mimeType": "application/pdf",
        "size": 24576,
        "uploadedAt": "2026-12-15T10:30:00.000Z",
        "downloadPath": "/api/admin/careers/applications/64f000000000000000000010/resume"
      },
      "status": "new",
      "createdAt": "2026-12-15T10:30:00.000Z",
      "updatedAt": "2026-12-15T10:30:00.000Z"
    }
  ],
  "pagination": { "total": 1, "page": 1, "limit": 20, "totalPages": 1 }
}
```

List response me `internalNotes` aur `statusHistory` nahi aate — wo detail API me hain. `storageKey` kabhi kisi response me nahi aata.

### 4.2 Get application detail

```
GET /api/admin/careers/applications/:id
```

`data` me upar wale fields + `internalNotes` + `statusHistory`:

```json
{
  "internalNotes": [
    {
      "note": "Good communication skills",
      "addedBy": "64f000000000000000000099",
      "addedByName": "Super Admin",
      "addedAt": "2026-12-15T11:00:00.000Z"
    }
  ],
  "statusHistory": [
    {
      "oldStatus": "new",
      "newStatus": "reviewing",
      "changedBy": "64f000000000000000000099",
      "changedByName": "Super Admin",
      "changedAt": "2026-12-15T11:05:00.000Z"
    }
  ]
}
```

### 4.3 Update application status

```
PATCH /api/admin/careers/applications/:id/status
Content-Type: application/json

{ "status": "reviewing" }
```

Allowed transitions:

| Current | Allowed next |
| --- | --- |
| `new` | `reviewing`, `shortlisted`, `rejected` |
| `reviewing` | `shortlisted`, `interview`, `rejected` |
| `shortlisted` | `interview`, `hired`, `rejected` |
| `interview` | `shortlisted`, `hired`, `rejected` |
| `rejected` | `reviewing` |
| `hired` | — (final) |

Har change par `statusHistory` me entry add hoti hai: `oldStatus`, `newStatus`, `changedBy` (admin id), `changedByName`, `changedAt`.

Invalid transition ya same status → `400`.

Success `200`: updated application detail `data` me.

### 4.4 Add internal note

```
POST /api/admin/careers/applications/:id/notes
Content-Type: application/json

{ "note": "Good communication skills" }
```

- `note`: required, 1–1000 chars.
- `addedBy` / `addedByName` / `addedAt` server set karta hai.
- Internal notes sirf admin detail/list me hain — public API kabhi expose nahi karta.

Success `201`: `{ "success": true, "message": "Note added successfully", "data": { ...application } }`

### 4.5 Download resume (authorized)

```
GET /api/admin/careers/applications/:id/resume
```

- `adminAuth` + `careers.manage` zaruri.
- File server se stream hoti hai (`Content-Disposition: attachment`) — koi public URL nahi.
- `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`.
- File missing → `404`.

Example:

```bash
curl -H "Authorization: Bearer <token>" \
  -o resume.pdf \
  https://<host>/api/admin/careers/applications/64f000000000000000000010/resume
```

---

## 5. Resume storage & configuration

Project me pehle se S3/Cloudinary jaisa koi storage provider nahi tha, isliye default implementation **private local disk** use karti hai:

- Default folder: `<project>/storage/careers/resumes`
- Override: env var `CAREERS_RESUME_DIR` (persistent disk path in production).
- Ye folder `src/app.js` se static serve **nahi** hota — files sirf authorized download endpoint se milti hain.
- File name server generate karta hai: `<uuid>.<pdf|doc|docx>`. Original filename sirf DB metadata me.
- Folder `.gitignore` me add hai (`storage/`).
- DB me sirf `storageKey`, `originalName`, `extension`, `mimeType`, `size`, `uploadedAt` — koi public URL nahi.

Production options:

1. **Recommended:** persistent disk / volume mount karke `CAREERS_RESUME_DIR` set karein (Render disk, VPS volume, etc.).
2. Object storage chahiye to private S3 bucket (public access blocked, encryption on) use karein aur `careerResumeStorage.js` ke 3 helpers (`saveResumeFile`, `removeResumeFile`, `resolveResumePath`) replace karein; download endpoint authorization ke baad short-lived signed URL de sakta hai.

Required env vars:

```
# Optional — private resume folder (default: <project>/storage/careers/resumes)
CAREERS_RESUME_DIR=
```

Existing env vars jo is module ke saath use hote hain: `JWT_SECRET`, `MONGO_URI`, `SMTP_*` (optional — email confirmation; fail ho to application safe rehti hai).

---

## 6. Postman testing quick start

1. Collection variable: `baseUrl = http://localhost:5000`.
2. Admin login se token lein, phir collection-level Bearer token set karein (ya per-request header).
3. `POST {{baseUrl}}/api/admin/careers/jobs` → job banayein (draft). Response se `id` save karein.
4. `PATCH {{baseUrl}}/api/admin/careers/jobs/{{jobId}}/status` body `{ "status": "published" }`.
5. `GET {{baseUrl}}/api/careers/jobs` (no token) → published job dikhna chahiye.
6. `POST {{baseUrl}}/api/careers/applications` → Body → `form-data`, `resume` type **File**, baaki text fields.
7. `GET {{baseUrl}}/api/admin/careers/applications` (Bearer token) → application dikhna chahiye.
8. `PATCH {{baseUrl}}/api/admin/careers/applications/{{applicationId}}/status` body `{ "status": "reviewing" }`.
9. `POST {{baseUrl}}/api/admin/careers/applications/{{applicationId}}/notes` body `{ "note": "Called candidate" }`.
10. `GET {{baseUrl}}/api/admin/careers/applications/{{applicationId}}/resume` → Send → Save Response → Save to file (PDF/DOC).
