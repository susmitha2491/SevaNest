# SevaNest Backend API Requirement Specification — Emergency Contact Update Request Management

**Status:** Backend Implementation Required (`404 Not Found` on dedicated request endpoints as of 2026-12-21)  
**Target Service:** `https://sevanest-backend.onrender.com/api/v1`  
**Frontend Integration Readiness:** Implemented in Admin Portal (`/support/emergency-contact-requests` & `/emergency-contact-requests`)

---

## 1. Existing Backend Gap Assessment

Inspected `docs/api/openapi.json` and live deployed Swagger (`/docs`) on `https://sevanest-backend.onrender.com/`:

- **`PATCH /api/v1/admin/workers/{workerId}/emergency-contact`** (`UpdateEmergencyContactDto: { name, mobile, supportTicketId? }`):
  - Performs an immediate, direct profile overwrite by staff (`If-Match` ETag required).
  - Does **not** persist `relationship`.
  - Does **not** provide a worker-submitted request record, `SUBMITTED -> IN_REVIEW -> APPROVED / REJECTED -> COMPLETED` state machine, review claiming, remarks history, rejection reason tracking, Super Admin override, or worker notification.
- **`POST /api/v1/admin/workers/{workerId}/emergency-contact/reveal`**:
  - Audited PII reveal returning `{ name, mobile }` (requires reason `>= 5` chars; governed by `worker.reveal_emergency_contact`).
- **`/api/v1/support/tickets` & `/api/v1/admin/support/tickets`**:
  - Generic free-text ticketing (`{ categoryId, description, bookingId? }`) with `OPEN`, `IN_PROGRESS`, `ESCALATED`, `CLOSED` statuses. No structured `{ requestedName, requestedMobile, relationship }`, no atomic worker profile update upon approval, and no emergency-contact request lifecycle.

---

## 2. Required Request Lifecycle

```text
SUBMITTED ──(start-review)──► IN_REVIEW ──(approve)──► APPROVED ──(auto/worker-sync)──► COMPLETED
                                  │
                                  ├──(reject)──► REJECTED (existing contact preserved)
                                  │
Super Admin Override ─────────────┴──(override on IN_REVIEW / APPROVED / REJECTED / escalated)──► APPROVED (COMPLETED) | REJECTED
```

### State Machine Rules
1. Workers cannot maintain multiple concurrent open requests (`SUBMITTED` or `IN_REVIEW`); duplicate attempts return `409 OPEN_REQUEST_EXISTS`.
2. Worker profile `emergencyContact` must **only** be updated inside the same database transaction as `approve` (or Super Admin `override` to `APPROVED`), never during submission, review claim, remark creation, or rejection.
3. Rejection requires a non-empty `reason` (`minLength: 5`, `maxLength: 500`) and leaves the worker's existing emergency contact untouched.
4. Concurrent reviewer conflicts (`start-review`, `approve`, `reject`, `override`) must fail deterministically with `409 CHECK_ALREADY_ASSIGNED` / `409 INVALID_TRANSITION` or `412 PRECONDITION_FAILED` on stale `If-Match` ETags.

---

## 3. Required Endpoints

### 3.1 Worker App Endpoints

1. **`POST /api/v1/workers/me/emergency-contact-requests`**
   - Auth: Worker Bearer JWT (`WORKER` role)
   - Headers: Optional `Idempotency-Key`
   - Body:
     ```json
     {
       "name": "Review",
       "mobile": "9764943191",
       "relationship": "Friend",
       "reason": "Previous contact number changed"
     }
     ```
   - Responses: `201 Created` (`EmergencyContactRequestView`), `409 OPEN_REQUEST_EXISTS`, `422 VALIDATION_FAILED` (including same-number check).

2. **`GET /api/v1/workers/me/emergency-contact-requests`**
   - Auth: Worker Bearer JWT (`WORKER` role)
   - Returns paginated list (`{ data: EmergencyContactRequestView[], meta }`) including current status, review remarks/rejection reason, and masked/updated contact confirmation.

---

### 3.2 Admin Portal Endpoints

#### A. List & Filter Requests
- **`GET /api/v1/admin/emergency-contact-requests`**
- Auth / Permission: `support.view` OR `worker.emergency_contact.update` OR `emergency_contact_request.view` (plus `SUPER_ADMIN` `*`)
- Query Parameters:
  - `page` (number, default `1`)
  - `limit` (number, default `20`, max `100`)
  - `status`: `SUBMITTED | IN_REVIEW | APPROVED | REJECTED | COMPLETED`
  - `search`: matches `requestId`, `workerId`, `workerApplicationReference`, or `workerName`
  - `escalated`: `boolean`
  - `assignedToUserId`: `string`
- Response `200 OK`:
  ```json
  {
    "data": [
      {
        "id": "01a28000-...",
        "etag": "W/\"1\"",
        "workerId": "01a2590a-...",
        "workerApplicationReference": "SEVA00000088",
        "workerName": "Raju",
        "workerMobileMasked": "+91 91822 *****",
        "currentEmergencyContact": {
          "hasEmergencyContact": true,
          "name": "M raju",
          "mobileMasked": "+91 91822 *****",
          "relationship": "Brother"
        },
        "requestedEmergencyContact": {
          "name": "Suresh",
          "mobile": "+919052101488",
          "relationship": "Brother"
        },
        "relationship": "Brother",
        "reason": "Changed emergency number",
        "status": "SUBMITTED",
        "escalated": false,
        "submittedAt": "2026-12-21T08:00:00.000Z",
        "assignedAdminId": null,
        "assignedAdminName": null,
        "assignedAdminRole": null,
        "claimedAt": null,
        "decidedAt": null,
        "completedAt": null
      }
    ],
    "meta": {
      "page": 1,
      "limit": 20,
      "total": 1,
      "totalPages": 1,
      "counts": {
        "submitted": 1,
        "inReview": 0,
        "approved": 0,
        "rejected": 0,
        "completed": 0,
        "escalated": 0
      }
    }
  }
  ```

#### B. Request Details (with Audit & Prior Request History)
- **`GET /api/v1/admin/emergency-contact-requests/{requestId}`**
- Response Headers: `ETag: W/"<version>"`
- Response `200 OK`: Full `EmergencyContactRequestDetailView` including `remarks[]`, `history[]`, and `previousRequests[]`.
- PII Rule: `currentEmergencyContact.mobile` remains masked/omitted unless caller holds `worker.reveal_emergency_contact` and calls `POST /api/v1/admin/workers/{workerId}/emergency-contact/reveal`.

#### C. Start Review (Claim Lock)
- **`POST /api/v1/admin/emergency-contact-requests/{requestId}/start-review`**
- Permissions: `support.manage` OR `worker.emergency_contact.update` OR `emergency_contact_request.review`
- Headers: `If-Match` (recommended)
- Transitions: `SUBMITTED -> IN_REVIEW`; persists `assignedAdminId`, `assignedAdminName`, `assignedAdminRole`, `claimedAt`.
- Errors: `409 CHECK_ALREADY_ASSIGNED` if held by another administrator, `409 INVALID_TRANSITION`, `412 PRECONDITION_FAILED`.

#### D. Add Review Remark
- **`POST /api/v1/admin/emergency-contact-requests/{requestId}/remarks`**
- Permissions: `support.manage` OR `worker.emergency_contact.update` OR `emergency_contact_request.review`
- Body: `{ "body": "Verified requested contact over telephonic check." }` (`minLength: 3`, `maxLength: 1000`)
- Appends remark without mutating `worker.emergencyContact`.

#### E. Approve & Atomically Update Worker Contact
- **`POST /api/v1/admin/emergency-contact-requests/{requestId}/approve`**
- Permissions: `worker.emergency_contact.update` (and/or `emergency_contact_request.review` / `SUPER_ADMIN`)
- Headers: `If-Match` (required), `Idempotency-Key` (recommended)
- Body: `{ "remarks": "Optional approval verification notes" }`
- Transaction behavior:
  1. Validates request is `IN_REVIEW` (owned by actor or Super Admin).
  2. Updates worker's emergency contact (`name`, `mobile`, `relationship`) atomically.
  3. Transitions request `IN_REVIEW -> APPROVED -> COMPLETED` (`completedAt` recorded).
  4. Writes immutable audit log entry (`emergency_contact_request.approved` & `worker.emergency_contact.update`) without exposing raw PII in unmasked audit logs.
  5. Enqueues/dispatches Worker App notification (`EMERGENCY_CONTACT_REQUEST_APPROVED`).

#### F. Reject Request
- **`POST /api/v1/admin/emergency-contact-requests/{requestId}/reject`**
- Permissions: `support.manage` OR `worker.emergency_contact.update` OR `emergency_contact_request.review`
- Headers: `If-Match` (required)
- Body: `{ "reason": "Requested mobile belongs to same worker account", "remarks": "Optional internal notes" }` (`reason` required, `5..500` chars)
- Transaction behavior:
  1. Transitions `IN_REVIEW -> REJECTED`.
  2. Preserves worker's existing `emergencyContact` unchanged.
  3. Writes immutable audit log (`emergency_contact_request.rejected`) and notifies worker (`EMERGENCY_CONTACT_REQUEST_REJECTED` with rejection reason).

#### G. Super Admin Override / Escalation Intervention
- **`POST /api/v1/admin/emergency-contact-requests/{requestId}/override`**
- Permissions: `SUPER_ADMIN` (`*`) or `emergency_contact_request.override` (`403 FORBIDDEN` for Support Executive / Operations Admin / Verification Executive)
- Headers: `If-Match` (required)
- Body: `{ "decision": "APPROVED" | "REJECTED", "reason": "Mandatory executive override rationale" }`
- Allows Super Admin to intervene on `SUBMITTED`, `IN_REVIEW`, `ESCALATED`, or disputed `REJECTED` requests cleanly with full audit logging (`emergency_contact_request.overridden`) and worker notification.

---

## 4. Authoritative Audit & RBAC Summary

| Role | List & View Details | Audited Reveal Existing Contact | Start Review / Remark / Reject | Approve & Update Profile | Super Admin Override |
|---|---|---|---|---|---|
| **Super Admin** | Allowed | Allowed (`worker.reveal_emergency_contact`) | Allowed | Allowed | Allowed |
| **Support Executive** | Allowed (`support.view`) | Masked unless `worker.reveal_emergency_contact` granted | Allowed (`support.manage`) | Allowed (`worker.emergency_contact.update`) | Denied (`403`) |
| **Operations Admin** | Allowed only if holding `support.view` & `worker.emergency_contact.update` | Denied unless `worker.reveal_emergency_contact` granted | Only if holding `support.manage` | Only if holding `worker.emergency_contact.update` | Denied (`403`) |
| **Verification Executive** | Denied (`403`) | N/A | Denied (`403`) | Denied (`403`) | Denied (`403`) |

**Audit Event Keys:**
- `emergency_contact_request.created`
- `emergency_contact_request.start_review`
- `emergency_contact_request.remark_added`
- `emergency_contact_request.approved`
- `emergency_contact_request.rejected`
- `emergency_contact_request.overridden`
- `worker.emergency_contact.update`
