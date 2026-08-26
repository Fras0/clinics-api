# Feature Specification: Clinic Scheduling & Appointment Engine

**Feature Branch**: `005-appointment-scheduling-engine`

**Created**: 2026-08-25

**Status**: Draft

**Input**: Phase 2 / SPEC-020, SPEC-021, SPEC-022 from PLAN.md: "Model clinic locations and doctor availability, compute bookable slots without double-booking under concurrency, and manage the appointment lifecycle from booking through completion."

## Clarifications

### Session 2026-08-25 (second pass)

- Q: When may an appointment be marked NO_SHOW? → A: Only once the slot's end time has passed; earlier attempts are rejected.
- Q: How should appointment list results be bounded? → A: Paged with a default size of 20 and a hard maximum of 100, ordered by start time; staff-wide queries must supply a date range.
- Q: May a doctor cancel appointments assigned to them? → A: Yes — the assigned doctor may cancel with a reason and is exempt from the patient cutoff; rescheduling remains a patient/receptionist/administrator action.
- Q: Which transitions are legal from SCHEDULED and IN_PROGRESS? → A: SCHEDULED may move to IN_PROGRESS, CANCELLED, or NO_SHOW; IN_PROGRESS may only move to COMPLETED. No transition may leave a terminal state.

### Session 2026-08-25

- Q: How should receptionist/administrator access to appointments be scoped? → A: Receptionists are assigned to one or more clinics and may only act on appointments at those clinics; administrators have practice-wide access.
- Q: How should time off conflicting with existing bookings be handled? → A: Reject the time-off declaration and return the list of blocking appointments; staff must cancel or reschedule them first.
- Q: What may a reschedule change? → A: Time only — the doctor and clinic are immutable; changing doctor or clinic requires cancelling and booking anew.
- Q: What cancellation/reschedule window applies to patients? → A: Patients may cancel or reschedule up to a configurable cutoff before the start time (default 2 hours); receptionists and administrators are exempt from the cutoff.
- Q: How should appointment changes be recorded? → A: Persist an immutable history entry per change (actor, previous state, new state, timestamp, reason), readable by authorized staff.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Clinic locations and doctor availability (Priority: P1)

An administrator registers the clinic locations the practice operates from and keeps their details current. Each doctor then defines the weekly working hours they hold at a given clinic (day of week, start time, end time, and the length of a single consultation), plus dated time-off periods such as vacation or a conference. Availability is meaningless without a place and a person, so this is the foundation everything else stands on.

**Why this priority**: Nothing can be offered or booked until the system knows where care happens and when each doctor works. It delivers standalone value immediately: staff can see the practice's operating map and each doctor's published working pattern.

**Independent Test**: Can be fully tested by creating clinics as an administrator, defining a doctor's weekly hours and a time-off period as that doctor, and reading both back — without any booking capability existing.

**Acceptance Scenarios**:

1. **Given** an authenticated administrator, **When** they register a clinic with a name, address, and contact details, **Then** the clinic is stored and appears in the list of clinics for all staff.
2. **Given** an authenticated doctor, **When** they publish a weekly working window at a clinic with a start time earlier than its end time and a consultation length that divides the window, **Then** the window is saved and returned as part of their schedule.
3. **Given** a doctor who already has a Monday 09:00–13:00 window at a clinic, **When** they attempt to add a Monday 12:00–15:00 window at that same clinic, **Then** the request is rejected with a localized overlap message and the existing schedule is unchanged.
4. **Given** a doctor with published weekly hours and no bookings in the period, **When** they declare a dated time-off period, **Then** that period is recorded and marked as non-working regardless of the weekly pattern.
5. **Given** a doctor with active appointments inside a period, **When** they declare time off covering it, **Then** the declaration is rejected with a localized conflict message listing those appointments, and no appointment is cancelled.
6. **Given** an authenticated patient, **When** they attempt to create a clinic or modify another person's schedule, **Then** the attempt is rejected as forbidden with zero side effects.

---

### User Story 2 - Discovering bookable slots (Priority: P1)

A patient or receptionist asks which appointment times a specific doctor has open at a specific clinic on a specific date. The system answers with concrete, ready-to-book start times derived from that doctor's working window for that day, minus time already taken by existing appointments, minus any declared time off, minus times that have already passed.

**Why this priority**: Slot discovery is the entry point of every booking journey and the single most requested read in the product. It is valuable on its own — staff can answer "when can I see the doctor?" even before online booking exists.

**Independent Test**: Can be fully tested by seeding a doctor's working hours, some pre-existing appointments, and a time-off period, then requesting slots for several dates and confirming exactly the expected times are returned.

**Acceptance Scenarios**:

1. **Given** a doctor working 09:00–12:00 with 30-minute consultations and no bookings, **When** slots are requested for that day and clinic, **Then** six consecutive start times from 09:00 through 11:30 are returned.
2. **Given** the same doctor with an existing appointment at 10:00, **When** slots are requested, **Then** 10:00 is absent and all other slots are present.
3. **Given** a date fully covered by a declared time-off period, **When** slots are requested, **Then** an empty list is returned rather than an error.
4. **Given** a request for today where part of the working window is already in the past, **When** slots are requested, **Then** only future start times are returned.
5. **Given** a doctor who works at two clinics on the same day, **When** slots are requested for one clinic, **Then** only that clinic's window is offered and time committed at the other clinic is excluded.
6. **Given** a request for a date outside the permitted booking horizon or in the past, **When** slots are requested, **Then** the request is rejected with a localized validation message.

---

### User Story 3 - Booking an appointment without double-booking (Priority: P1)

A patient books a slot for themselves, or a receptionist books it on a patient's behalf. Exactly one booking can ever hold a given doctor-and-time combination: when several people submit for the same slot at the same instant, one confirmation is issued and every other request is told the slot is already taken.

**Why this priority**: Double-booking is the failure mode that destroys trust in a clinic system, and preventing it is the core promise of this phase.

**Independent Test**: Can be fully tested by booking a free slot and confirming it disappears from availability, then firing ten simultaneous booking requests at one remaining slot and confirming exactly one confirmation and nine localized conflict rejections.

**Acceptance Scenarios**:

1. **Given** an available slot, **When** a patient books it, **Then** an appointment in the SCHEDULED state is created for that patient, doctor, clinic, and time, and the slot no longer appears as available.
2. **Given** one available slot, **When** ten booking requests for it arrive simultaneously, **Then** exactly one succeeds and the other nine are rejected with a localized "slot already booked" message, and exactly one appointment exists afterwards.
3. **Given** a receptionist, **When** they book on behalf of an identified patient, **Then** the appointment is created for that patient.
4. **Given** a patient, **When** they attempt to book on behalf of a different patient, **Then** the request is rejected as forbidden.
5. **Given** a time that does not align with the doctor's published slot boundaries, or lies outside working hours, **When** a booking is attempted, **Then** it is rejected with a localized validation message.
6. **Given** a patient who already holds a SCHEDULED appointment overlapping the requested time, **When** they book, **Then** the request is rejected with a localized conflict message.

---

### User Story 4 - Rescheduling, cancelling, and progressing appointments (Priority: P2)

Plans change and visits progress. A patient or receptionist moves an appointment to another open slot or cancels it with a reason; a doctor or administrator advances it through the day — starting the consultation, completing it, or marking the patient as a no-show. Only sensible transitions are allowed: a completed or cancelled visit is final.

**Why this priority**: Booking alone is usable, but a clinic cannot run a day without cancellations, moves, and status progression. It depends on booking existing first.

**Independent Test**: Can be fully tested against pre-existing appointments by attempting every transition from every state and confirming allowed ones succeed while forbidden ones are rejected, with slot availability updating accordingly.

**Acceptance Scenarios**:

1. **Given** a SCHEDULED appointment, **When** the patient reschedules it to another available slot of the same doctor at the same clinic, **Then** the appointment moves to the new time, the previous time becomes available again, and double-booking protection applies to the new time.
2. **Given** a SCHEDULED appointment, **When** a reschedule attempts to change the doctor or the clinic, **Then** it is rejected with a localized validation message and the appointment is unchanged.
3. **Given** a SCHEDULED appointment, **When** the patient, its assigned doctor, or a receptionist cancels it with a reason, **Then** its state becomes CANCELLED, the reason is retained, and the freed time becomes available again.
4. **Given** a SCHEDULED appointment starting in less than the configured cutoff, **When** its patient tries to cancel or reschedule it, **Then** the request is rejected with a localized message, while a receptionist at that clinic or an administrator can still do so.
5. **Given** an appointment in CANCELLED, COMPLETED, or NO_SHOW state, **When** any transition out of it is attempted, **Then** it is rejected with a localized invalid-transition message.
6. **Given** an IN_PROGRESS appointment, **When** anyone attempts to cancel it or return it to SCHEDULED, **Then** it is rejected with a localized invalid-transition message; only completion is permitted.
7. **Given** a SCHEDULED appointment, **When** the assigned doctor starts the consultation, **Then** its state becomes IN_PROGRESS; on finishing, it becomes COMPLETED.
8. **Given** a SCHEDULED appointment whose end time has passed without attendance, **When** a doctor or administrator marks it NO_SHOW, **Then** the state is recorded and the appointment is closed to further transitions; the same attempt before the end time is rejected.
9. **Given** a doctor who is not the assigned doctor, **When** they attempt to change an appointment's status, **Then** the request is rejected as forbidden.
10. **Given** an appointment, **When** a patient other than the appointment's patient requests or modifies it, **Then** the request is rejected without disclosing whether the appointment exists.

---

### Edge Cases

- What happens when a doctor declares time off that covers already-booked appointments? The declaration is rejected and the blocking appointments are listed; the doctor cancels them (or a receptionist reschedules them) and retries, so no patient booking is ever cancelled automatically.
- What happens when a doctor's weekly window is shortened after bookings exist outside the new window? Those appointments remain valid; no new slots are offered outside the new window.
- What happens when a working window does not divide evenly by the consultation length? The trailing remainder is not offered as a slot.
- What happens when two requests reschedule two different appointments into the same free slot simultaneously? Exactly one succeeds; the other receives the slot-conflict rejection and keeps its original time.
- What happens when a booking request arrives for a slot whose start time passes mid-request? The booking is rejected as no longer bookable.
- What happens when the coordination mechanism that guards a slot becomes unavailable? Booking fails closed with a localized service-unavailable message rather than risking a double-booking.
- What happens when a receptionist acts on an appointment at a clinic they are not assigned to? The request is rejected without revealing whether the appointment exists, identically to an unassigned-clinic read.
- What happens when a clinic is deactivated while future appointments exist? Existing appointments remain visible and cancellable, but no new slots are offered at that clinic.
- What happens when a doctor is booked at two clinics for the same instant? Impossible by construction: availability is computed against all of the doctor's commitments, not per clinic in isolation.
- How are times interpreted across daylight-saving or locale differences? All schedule and appointment times are anchored to the clinic's fixed local timezone.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Administrators MUST be able to create, update, list, and deactivate clinic locations; all authenticated staff MUST be able to read the clinic list.
- **FR-002**: Doctors MUST be able to define recurring weekly working windows per clinic, each specifying day of week, start time, end time, and consultation length.
- **FR-003**: The system MUST reject a working window whose start time is not strictly earlier than its end time, and MUST reject any window overlapping an existing window for the same doctor on the same day.
- **FR-004**: Doctors MUST be able to declare dated time-off periods that suppress availability regardless of the weekly pattern.
- **FR-005**: A time-off declaration overlapping one or more active appointments MUST be rejected with a localized conflict message that lists the blocking appointments; the time off is recorded only once those appointments have been cancelled or rescheduled. The system MUST NOT cancel patient appointments automatically.
- **FR-006**: Doctors MUST be able to manage only their own schedule; administrators MAY manage any doctor's schedule.
- **FR-007**: The system MUST compute bookable slot start times for a given doctor, clinic, and date by subdividing that day's working window by the consultation length and excluding times occupied by non-cancelled appointments, times within declared time off, and times already in the past.
- **FR-008**: Slot computation MUST account for all of a doctor's commitments across every clinic, so the same doctor is never offered concurrently at two locations.
- **FR-009**: A date with no working window, or fully covered by time off, MUST return an empty slot list rather than an error.
- **FR-010**: Slot queries MUST reject dates in the past or beyond the configured booking horizon with a localized validation message.
- **FR-011**: Patients MUST be able to book a slot for themselves; receptionists MUST be able to book on behalf of an identified patient; patients MUST NOT be able to book for anyone else.
- **FR-012**: The system MUST guarantee that at most one active appointment exists for a given doctor-and-time combination, enforced under concurrent requests so that exactly one of N simultaneous requests for the same slot succeeds.
- **FR-013**: Losing concurrent booking requests MUST receive a localized conflict response and MUST NOT create any appointment record or partial state.
- **FR-014**: Bookings MUST be rejected when the requested time does not align to a published slot boundary, falls outside working hours, falls within time off, or is in the past.
- **FR-015**: The system MUST reject a booking that overlaps another active appointment for the same patient.
- **FR-016**: Every appointment MUST record patient, doctor, clinic, start time, end time, current state, and — when cancelled — a cancellation reason.
- **FR-017**: Appointment state MUST be one of SCHEDULED, IN_PROGRESS, COMPLETED, CANCELLED, or NO_SHOW. The only permitted transitions are SCHEDULED → IN_PROGRESS, SCHEDULED → CANCELLED, SCHEDULED → NO_SHOW, and IN_PROGRESS → COMPLETED. COMPLETED, CANCELLED, and NO_SHOW are terminal; every other transition, including any move out of a terminal state and IN_PROGRESS → CANCELLED, MUST be rejected with a localized invalid-transition message.
- **FR-018**: Rescheduling MUST change only the appointment's time, keeping the same patient, doctor, and clinic; it MUST apply the same availability, alignment, and single-occupancy guarantees as an original booking, and MUST release the previously held time.
- **FR-019**: A reschedule request that attempts to change the doctor or clinic MUST be rejected with a localized validation message directing the requester to cancel and book anew.
- **FR-020**: Cancellation MUST be available to the appointment's patient, its assigned doctor, a receptionist assigned to its clinic, or an administrator, MUST capture a reason, and MUST return the time to availability. The assigned doctor is exempt from the patient cutoff in FR-021 but MUST NOT reschedule on the patient's behalf.
- **FR-021**: Patient-initiated cancellation and rescheduling MUST be rejected with a localized message once the appointment is within a configurable cutoff of its start time (default 2 hours); receptionists and administrators MUST remain able to cancel or reschedule inside that window.
- **FR-022**: Status progression (start, complete, no-show) MUST be restricted to the appointment's assigned doctor and administrators.
- **FR-023**: An appointment MUST NOT be marked NO_SHOW before its scheduled end time has passed; earlier attempts MUST be rejected with a localized validation message.
- **FR-024**: Patients MUST be able to read only their own appointments; doctors only appointments assigned to them; receptionists only appointments at clinics they are assigned to; administrators all appointments practice-wide. Unauthorized reads MUST NOT reveal whether an appointment exists.
- **FR-025**: Appointment listings MUST be paginated with a default page size of 20 and a hard maximum of 100, ordered by start time, and MUST report the total number of matching appointments. A requested page size above the maximum MUST be rejected with a localized validation message rather than silently capped.
- **FR-026**: Listings spanning multiple patients (receptionist and administrator views) MUST require an explicit date range; requests without one MUST be rejected with a localized validation message. Patients and doctors listing their own appointments MAY omit the range.
- **FR-027**: Administrators MUST be able to assign a receptionist to one or more clinics and revoke those assignments; a receptionist with no clinic assignment MUST be able to act on no appointments.
- **FR-028**: Every appointment change (creation, reschedule, cancellation, and each status transition) MUST create an immutable history entry recording the acting user, the previous and new state, the previous and new time where applicable, the timestamp, and any supplied reason. History entries MUST NOT be editable or deletable.
- **FR-029**: An appointment's history MUST be readable by the same parties permitted to read the appointment itself, following the scoping in FR-024.
- **FR-030**: All validation, conflict, forbidden, and invalid-transition messages MUST be keyed and available in both English and Arabic, resolved per the requester's language preference.
- **FR-031**: All schedule and appointment times MUST be interpreted in the clinic's fixed local timezone and returned unambiguously.
- **FR-032**: Booking MUST fail closed with a localized service-unavailable message if the single-occupancy guarantee cannot be enforced.

### Key Entities *(include if feature involves data)*

- **Clinic**: A physical location where care is delivered — name, address, contact details, fixed local timezone, and active/inactive status.
- **Doctor Working Window**: A recurring weekly availability block for one doctor at one clinic — day of week, start time, end time, and consultation length that determines slot granularity.
- **Doctor Time Off**: A dated period during which a doctor is unavailable, overriding the weekly pattern.
- **Bookable Slot**: A computed, non-persisted candidate start time derived from working windows minus existing commitments, time off, and elapsed time.
- **Appointment History Entry**: An immutable record of a single change to an appointment — who acted, what changed (state and/or time), when, and why.
- **Receptionist Clinic Assignment**: The link between a receptionist and the clinics they are permitted to act on; administrators are exempt and act practice-wide.
- **Appointment**: A reserved consultation binding a patient, doctor, and clinic to a specific time range, carrying its lifecycle state and, when applicable, a cancellation reason.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Under 10 simultaneous booking attempts for a single slot, exactly 1 appointment is created and 9 requests receive a localized conflict response — reproducible across 100 repeated trials with zero double-bookings.
- **SC-002**: Slot listings are correct in 100% of cases: no returned slot is ever unbookable due to an existing appointment, time off, or elapsed time, and no genuinely free slot is omitted.
- **SC-003**: Staff can find a doctor's open times for a chosen day in under 3 seconds, and a patient can complete a booking end to end in under 1 minute.
- **SC-004**: 0% of attempts to perform a disallowed lifecycle transition succeed across every state pair.
- **SC-005**: 0% of cross-role and cross-patient access attempts (booking for others, editing another doctor's appointments, reading another patient's appointments) succeed.
- **SC-006**: Cancelling or rescheduling returns the released time to availability within 1 second in 100% of cases.
- **SC-007**: 100% of appointment changes produce exactly one history entry naming the actor, the change, and the time — verifiable by replaying an appointment's full lifecycle and reading back its history.
- **SC-008**: 100% of user-facing messages introduced by this feature are available in both English and Arabic.
- **SC-009**: Slot listings remain within the 3-second target for a doctor with a full 8-hour day and a year of historical appointments.
- **SC-010**: No appointment listing ever returns more than 100 records in a single response, and a patient with 5 years of visit history can page through their full history without any page exceeding the 3-second target.

## Assumptions

- Roles, authentication, and role-based authorization from Phase 1 are already in place and reused unchanged.
- Doctors work in fixed-length consultation slots; variable-duration or overlapping/parallel-capacity appointments are out of scope for this phase.
- Slot boundaries are aligned to the start of the working window; arbitrary start times are not bookable.
- The booking horizon defaults to 90 days ahead; the exact value is configurable per deployment.
- Each clinic operates in a single fixed local timezone; multi-timezone clinics are out of scope.
- Buffer/turnaround time between consultations, overbooking policies, and waiting lists are out of scope for this phase.
- Patient notifications (email, SMS, push) for booking, rescheduling, and cancellation are out of scope; follow-up scheduling arrives in Phase 3.
- Payments, fees, and insurance handling are out of scope.
- Clinical content of the visit (notes, diagnoses, prescriptions) is out of scope and covered by Phase 3.
- A patient-facing cancellation cutoff is enforced (default 2 hours, configurable per deployment); financial penalties and no-show fees for late cancellation remain out of scope.
