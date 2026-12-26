# Contract: Clinical Access Audit HTTP

**Feature**: `010-hardening-session-observability`

## `GET /api/v1/admin/clinical-access-audits`

Protected. `ADMIN` only.

### Query

| Name | Rule |
|---|---|
| `patientId` | optional UUID |
| `requesterId` | optional UUID |
| `resource` | optional string, max 64 |
| `outcome` | optional `GRANTED` or `REFUSED` |
| `from` | optional ISO-8601 instant, inclusive |
| `to` | optional ISO-8601 instant, inclusive |
| `page` | optional integer `>= 1`, default `1` |
| `pageSize` | optional integer `1..100`, default `20` |

Invalid query values use the existing localized validation envelope. `pageSize` above 100 is rejected, not clamped. Filters combine with AND. Results are newest `occurredAt` first.

### Success `200`

```json
{
  "items": [
    {
      "id": "uuid",
      "requesterId": "uuid",
      "requesterRole": "DOCTOR",
      "subjectPatientId": "uuid",
      "resource": "MEDICAL_RECORD",
      "resourceId": "uuid",
      "outcome": "GRANTED",
      "occurredAt": "2026-12-26T12:00:00.000Z"
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1
}
```

`subjectPatientId` and `resourceId` may be null, matching the stored row. The response never includes clinical note text, diagnoses, prescription text, or file bytes.

### Refusals

- Missing or invalid session: `401` `auth.access_invalid`
- Authenticated non-admin: `403` `auth.forbidden`
- Listing success or refusal does not insert a `ClinicalAccessAudit` row
