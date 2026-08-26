# Contract: i18n Keys (EN & AR)

**Feature**: `005-appointment-scheduling-engine`

Every key below MUST exist in **both** `src/i18n/en/*.json` and `src/i18n/ar/*.json`. `test/unit/i18n-parity.spec.ts` already fails the build on any gap, satisfying Constitution V. Domain errors reference these by dot path; `HttpExceptionFilter` resolves them with the `errors.` prefix (e.g. `i18nKey: 'appointments.slot_already_booked'` → `errors.appointments.slot_already_booked`).

## `errors.json` — new namespaces

```json
{
  "clinics": {
    "not_found": "...",
    "name_taken": "...",
    "user_not_receptionist": "..."
  },
  "scheduling": {
    "doctor_not_found": "...",
    "window_overlap": "...",
    "time_off_conflicts_appointments": "..."
  },
  "appointments": {
    "not_found": "...",
    "slot_not_bookable": "...",
    "slot_already_booked": "...",
    "patient_overlap": "...",
    "invalid_transition": "...",
    "cutoff_passed": "...",
    "no_show_too_early": "...",
    "reschedule_immutable_fields": "...",
    "booking_unavailable": "..."
  }
}
```

Existing `errors.auth.forbidden` is reused unchanged for role-shaped denials — this feature adds no second "forbidden" message.

### Intended English wording

| Key | English |
|-----|---------|
| `clinics.not_found` | Clinic not found. |
| `clinics.name_taken` | A clinic with this name already exists. |
| `clinics.user_not_receptionist` | Clinic assignments can only be granted to receptionists. |
| `scheduling.doctor_not_found` | Doctor not found. |
| `scheduling.window_overlap` | This working window overlaps an existing one. |
| `scheduling.time_off_conflicts_appointments` | Time off cannot be saved while appointments remain booked in this period. |
| `appointments.not_found` | Appointment not found. |
| `appointments.slot_not_bookable` | This time is not available for booking. |
| `appointments.slot_already_booked` | This time slot has already been booked. |
| `appointments.patient_overlap` | You already have an appointment at this time. |
| `appointments.invalid_transition` | This appointment cannot move to the requested state. |
| `appointments.cutoff_passed` | This appointment can no longer be changed online. Please contact the clinic. |
| `appointments.no_show_too_early` | An appointment cannot be marked as a no-show before it ends. |
| `appointments.reschedule_immutable_fields` | Only the time can be rescheduled. Cancel and book again to change doctor or clinic. |
| `appointments.booking_unavailable` | Booking is temporarily unavailable. Please try again shortly. |

Arabic wording is authored alongside, not machine-translated placeholders. Note `cutoff_passed` and `booking_unavailable` deliberately avoid naming internals (the cutoff length, or Redis) so the message stays truthful under configuration change.

## `validation.json` — new field keys

```json
{
  "clinic": {
    "name": "...",
    "addressLine": "...",
    "phone": "...",
    "timezone": "..."
  },
  "clinicIds": { "invalid": "..." },
  "schedule": {
    "weekday": "...",
    "start_before_end": "...",
    "minute_range": "...",
    "slot_minutes": "..."
  },
  "timeOff": {
    "start_before_end": "...",
    "reason_length": "..."
  },
  "date": {
    "format": "...",
    "past": "...",
    "beyond_horizon": "..."
  },
  "pagination": {
    "page_min": "...",
    "page_size_min": "...",
    "page_size_max": "..."
  },
  "appointment": {
    "starts_at": "...",
    "patient_required": "...",
    "reason_required": "...",
    "status": "...",
    "date_range_required": "..."
  }
}
```

These are referenced directly in DTO constraint `message` options (e.g. `@Min(1, { message: 'validation.pagination.page_min' })`), matching how `LoginDto` and `RegisterDto` already work, and are resolved by the global `I18nValidationPipe`.

## Verification

- `npm test` — `i18n-parity.spec.ts` asserts EN/AR key-set equality across both catalogs.
- Integration suites assert the localized body for at least one error per namespace under `Accept-Language: ar`, mirroring `errors.contract.integration.spec.ts`.
