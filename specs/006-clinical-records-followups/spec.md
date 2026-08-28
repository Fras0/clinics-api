# Feature Specification: Clinical Records, Prescriptions & Follow-ups

**Feature Branch**: `006-clinical-records-followups`

**Created**: 2026-08-27

**Status**: Draft

**Input**: Phase 3 / SPEC-030, SPEC-031, SPEC-032 from PLAN.md: "Let doctors record what happened during a visit, issue digital prescriptions tied to that visit, and flag a patient for a follow-up visit that receptionists can turn into a real appointment — while patients can read their own complete medical history and nobody else's."

## Clarifications

### Session 2026-08-27 (second pass)

- Q: Who may dismiss a pending follow-up so it leaves the queue without being booked? → A: The recommending doctor and administrators only. Receptionists may not; the contradicting acceptance scenario was corrected.
- Q: How long after a visit ends may its doctor first create the clinical record? → A: Within a configurable deadline defaulting to 72 hours. Beyond that, creation requires administrator authorization and the record is marked a late entry.
- Q: When should the follow-up reminder fire — on flagging, or as the recommended date approaches? → A: Both. Keep the state-change events and add a due reminder emitted a configurable lead time before the recommended date (default 7 days), suppressed once the follow-up is scheduled or cancelled.

### Session 2026-08-27

- Q: When a doctor saves a clinical record, which parts must be filled in for the save to succeed? → A: Only the chief complaint is required; diagnosis, clinical notes, and vitals are each optional.
- Q: Which vital sign measurements should a clinical record accept, and should that list be fixed? → A: A fixed core set of eight — temperature, systolic and diastolic blood pressure, pulse, respiratory rate, oxygen saturation, weight, and height — each individually range-validated and each optional. No free-form measurements.
- Q: Who may link a booked appointment to a pending follow-up, and must it be with the recommending doctor? → A: Receptionists assigned to the clinic, administrators, and the patient themselves. The appointment must be with the recommending doctor by default; a receptionist or administrator may link one with a different doctor if they supply a reason, and a patient may not.
- Q: Can anyone correct a clinical record after the author's 24-hour amendment window closes? → A: The authoring doctor may append a dated addendum at any time, leaving the original content intact. Direct edits remain limited to the 24-hour window.
- Q: How long is the clinical access audit trail kept, and is every successful read logged? → A: Every access is logged except a patient reading their own data; entries are retained for 7 years.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Recording the clinical outcome of a visit (Priority: P1)

The doctor seeing a patient writes down what the patient came in for, the vital signs taken, what the doctor concluded, and any free-text clinical notes — attached to the specific appointment being conducted. The record becomes the permanent clinical account of that visit.

**Why this priority**: Without a written clinical record there is no medical history, nothing for a prescription to hang off, and no reason to schedule a follow-up. Everything else in this phase depends on it.

**Independent Test**: Can be fully tested by taking an appointment that a doctor has started, recording a clinical entry against it as that doctor, and reading the entry back — with no prescription or follow-up capability existing.

**Acceptance Scenarios**:

1. **Given** an appointment the doctor has started (in progress), **When** its assigned doctor records the chief complaint, diagnosis, clinical notes, and vitals, **Then** the record is stored against that appointment and returned with the recording doctor and timestamp.
2. **Given** an appointment still scheduled and not yet started, **When** its assigned doctor tries to record a clinical entry, **Then** the attempt is rejected with a localized message explaining the visit has not begun, and nothing is stored.
3. **Given** a cancelled or no-show appointment, **When** anyone tries to record a clinical entry against it, **Then** the attempt is rejected with a localized message and nothing is stored.
4. **Given** an appointment that already has a clinical record, **When** a second record is attempted for it, **Then** the attempt is rejected with a localized message stating one record exists per visit.
5. **Given** a doctor who is not the appointment's assigned doctor, **When** they try to record or amend its clinical entry, **Then** the request is rejected as forbidden without revealing whether the appointment exists.
6. **Given** a completed visit with a clinical record, **When** its assigned doctor corrects the diagnosis within the permitted amendment window, **Then** the current record shows the corrected text and the previous version remains retrievable as an amendment history entry.
7. **Given** a clinical record older than the amendment window, **When** its doctor tries to change it, **Then** the change is rejected with a localized message and the record is unchanged; the doctor may instead append a dated addendum, which is stored alongside the original and returned whenever the record is read.
8. **Given** a visit that ended more than 72 hours ago and was never written up, **When** its doctor tries to create the record, **Then** the attempt is rejected with a localized message; once an administrator authorizes it, the record is stored and permanently marked as a late entry showing both the visit date and its actual creation time.
9. **Given** a visit where the diagnosis is still pending test results, **When** the doctor saves a record carrying only the chief complaint, **Then** the record is stored with the remaining fields empty and can be completed later by amendment; a submission with no chief complaint at all is rejected with a localized validation message.

---

### User Story 2 - Reading a patient's medical history (Priority: P1)

A patient looks back over their own visits: what they were seen for, what was diagnosed, and what was prescribed. Their treating doctors and practice administrators can read the same history to inform care. Nobody else can see any of it.

**Why this priority**: A clinical record that cannot be read back has no value, and the confidentiality boundary is the single most sensitive requirement in the product. It is testable the moment records exist.

**Independent Test**: Can be fully tested by seeding visits for two patients and confirming each patient sees exactly their own history, a treating doctor sees their patient's history, and every other requester is refused.

**Acceptance Scenarios**:

1. **Given** a patient with several past visits, **When** they request their medical history, **Then** they receive their visit records ordered from most recent, each showing the visit date, doctor, clinic, complaint, diagnosis, and any prescriptions issued.
2. **Given** a patient, **When** they request another patient's medical history, **Then** the request is refused without disclosing whether that patient or their records exist.
3. **Given** a doctor who has treated a patient, **When** they request that patient's history, **Then** they receive the full history including entries authored by other doctors of the practice.
4. **Given** a doctor who has never treated a patient, **When** they request that patient's history, **Then** the request is refused.
5. **Given** an administrator, **When** they request any patient's history, **Then** the full history is returned.
6. **Given** a receptionist, **When** they request a patient's medical history, **Then** clinical content is withheld; they see only non-clinical visit facts (date, doctor, clinic, status).
7. **Given** a patient with many years of visits, **When** they page through their history, **Then** results are returned page by page with the total count reported.
8. **Given** a patient with no visits, **When** they request their history, **Then** an empty history is returned rather than an error.

---

### User Story 3 - Issuing a prescription for a visit (Priority: P2)

Having recorded the visit, the doctor issues a prescription listing one or more medications, each with its dosage, how often it is taken, for how many days, and any special instructions, plus a closing note signed off by the doctor. The patient can read it, and reception can pull it up when the patient asks for a copy.

**Why this priority**: Prescribing is the most common concrete output of a consultation, but a clinic can still operate for a period with clinical notes alone, so it follows the record itself.

**Independent Test**: Can be fully tested against an existing clinical record by issuing a prescription with several medication items and reading it back as the patient, the doctor, and a receptionist.

**Acceptance Scenarios**:

1. **Given** a clinical record for a visit, **When** its author issues a prescription with two medication items, **Then** the prescription is stored against that record with both items, the issuing doctor, and the issue date, and is returned in full when read.
2. **Given** a prescription request with no medication items, **When** it is submitted, **Then** it is rejected with a localized validation message.
3. **Given** a medication item missing a name, dosage, frequency, or duration, or with a duration that is zero or negative, **When** it is submitted, **Then** the whole prescription is rejected with a localized validation message and no partial prescription is stored.
4. **Given** a prescription, **When** the patient it belongs to reads it, **Then** they receive its full contents.
5. **Given** a prescription, **When** a receptionist at the clinic where the visit happened reads it, **Then** they receive it so it can be printed or handed over.
6. **Given** a prescription, **When** a patient other than its owner or an unrelated doctor reads it, **Then** the request is refused without disclosing whether it exists.
7. **Given** a doctor who did not author the clinical record, **When** they attempt to attach a prescription to it, **Then** the request is rejected as forbidden.
8. **Given** an issued prescription, **When** its doctor cancels it with a reason, **Then** it is marked cancelled with the reason retained and is still readable, and its medication items are never silently deleted.

---

### User Story 4 - Flagging and fulfilling a follow-up (Priority: P3)

At the end of a visit the doctor decides the patient should be seen again — in two weeks, in three months — and records that recommendation with the reason. The recommendation lands in a queue that reception works through, and when reception books the recommended appointment the follow-up is linked to it and disappears from the queue.

**Why this priority**: Follow-ups improve continuity of care but are an enhancement on top of a working record-and-prescribe loop; the clinic functions without them.

**Independent Test**: Can be fully tested by flagging a follow-up on a completed visit, confirming it appears in the pending queue with its recommended date, then linking a booked appointment to it and confirming it leaves the queue.

**Acceptance Scenarios**:

1. **Given** a visit the doctor has recorded, **When** its assigned doctor flags a follow-up needed in 14 days with a reason, **Then** a pending follow-up is created with a recommended date 14 days after the visit date and the reason retained.
2. **Given** a follow-up request with a timeframe of zero, a negative number, or beyond the permitted horizon, **When** it is submitted, **Then** it is rejected with a localized validation message.
3. **Given** a visit that already has an open follow-up, **When** another is flagged for the same visit, **Then** the request is rejected with a localized message.
4. **Given** pending follow-ups across several doctors, **When** a receptionist requests the pending queue, **Then** they see only follow-ups for clinics they are assigned to, ordered by recommended date soonest first, each showing the patient, doctor, reason, and recommended date.
5. **Given** a pending follow-up, **When** a receptionist books an appointment for that patient with that doctor and links it, **Then** the follow-up becomes scheduled, records the booked appointment, and no longer appears in the pending queue.
6. **Given** a pending follow-up, **When** the patient themselves books and links an appointment with the recommending doctor, **Then** the follow-up becomes scheduled; if they attempt to link an appointment with a different doctor, the request is rejected with a localized message.
7. **Given** a recommending doctor unavailable for months, **When** a receptionist links an appointment with a different doctor and supplies a reason, **Then** the follow-up becomes scheduled and retains both the substituted doctor and the reason.
8. **Given** a pending follow-up, **When** the recommending doctor or an administrator dismisses it with a reason, **Then** it becomes cancelled with the reason retained and leaves the pending queue; the same attempt by a receptionist is rejected as forbidden.
9. **Given** a follow-up already scheduled or cancelled, **When** an attempt is made to link another appointment to it, **Then** the attempt is rejected with a localized message.
10. **Given** a follow-up whose recommended date has passed while still pending, **When** the pending queue is read, **Then** it is still listed and flagged as overdue rather than being hidden or auto-cancelled.
11. **Given** a follow-up is created, scheduled, or cancelled, **When** the change is applied, **Then** a notification event is emitted for downstream delivery and recorded, with no external message actually sent in this phase.
12. **Given** a follow-up recommended for three months' time and still pending, **When** the configured lead time before the recommended date is reached, **Then** a due reminder event is emitted and recorded; the same follow-up emits none if it was already booked or dismissed by that point, and never emits a second one.

---

### Edge Cases

- What happens when a clinical record is written for an in-progress visit that is subsequently cancelled? Cancellation of an in-progress visit is already prohibited by the appointment lifecycle, so the record can never be orphaned this way.
- What happens when a doctor leaves the practice? Their authored records, prescriptions, and follow-ups remain intact and attributed to them; only the ability to author new ones is removed.
- What happens when a patient's history spans clinics? All visits are returned in one chronological history regardless of clinic.
- What happens when a follow-up appointment is later cancelled? The follow-up reverts to pending and reappears in the queue so reception rebooks it.
- What happens when the recommended follow-up date falls on a day the doctor does not work? The recommendation is still recorded as-is; reception books the nearest available slot, which need not match the recommended date exactly.
- What happens when vitals are submitted with implausible values (for example a negative temperature)? The submission is rejected with a localized validation message; no partial record is stored.
- What happens when the same medication appears twice in one prescription? It is accepted, since staggered dosing regimens are legitimate, and both items are retained.
- What happens when a patient requests a prescription belonging to a visit at a clinic the reading receptionist is not assigned to? The receptionist is refused, identically to any other unauthorized read.
- How is a correction to a finalized record distinguished from the original? Within the amendment window every edit retains the superseded version with its author and timestamp; after it closes, corrections are appended as dated addenda that sit beside the original. Nothing is overwritten without a trace either way.

## Requirements *(mandatory)*

### Functional Requirements

#### Clinical records

- **FR-001**: A doctor MUST be able to record exactly one clinical record per appointment, capturing chief complaint, diagnosis, clinical notes, and a structured set of vital signs. Only the chief complaint is mandatory; diagnosis, clinical notes, and vitals are each optional and MAY be supplied later via amendment. A submission without a chief complaint MUST be rejected with a localized validation message.
- **FR-002**: A clinical record MUST be creatable only by the appointment's assigned doctor, and only while the appointment is in progress or completed. Attempts against scheduled, cancelled, or no-show appointments MUST be rejected with a localized message.
- **FR-002a**: A clinical record MUST be created within a configurable deadline after the appointment's end time, defaulting to 72 hours. Beyond the deadline the assigned doctor MUST be refused with a localized message unless an administrator authorizes the entry.
- **FR-002b**: A record created after the deadline MUST be permanently marked as a late entry, retaining the authorizing administrator and the actual creation time alongside the visit date, and MUST be identifiable as such wherever it is read.
- **FR-003**: A second clinical record for an appointment that already has one MUST be rejected with a localized message.
- **FR-004**: Every clinical record MUST retain the authoring doctor, the patient, the appointment, the clinic, and the creation timestamp.
- **FR-005**: Vital signs MUST consist of a fixed set of eight measurements — temperature, systolic blood pressure, diastolic blood pressure, pulse, respiratory rate, oxygen saturation, weight, and height — each recorded in a defined metric unit. Every measurement is individually optional, and any measurement not supplied MUST be stored as absent rather than as a default or zero value.
- **FR-005a**: Each supplied vital sign value MUST be validated against a plausible clinical range for that measurement; an out-of-range, non-numeric, or unrecognized measurement MUST reject the whole submission with a localized validation message and store nothing.
- **FR-005b**: Measurements outside the fixed set MUST NOT be accepted; clinical observations that do not fit it belong in the clinical notes.
- **FR-006**: The authoring doctor MUST be able to amend a clinical record within a configurable amendment window after creation (default 24 hours); amendments outside the window MUST be rejected with a localized message.
- **FR-007**: Each amendment MUST preserve the superseded content together with its author and timestamp; clinical records MUST NOT be overwritten without trace and MUST NOT be deletable.
- **FR-007a**: The authoring doctor MUST be able to append a dated addendum to their clinical record at any time after the amendment window has closed. An addendum MUST NOT alter or replace any existing content; it is stored alongside the record with its author and timestamp and is returned whenever the record is read.
- **FR-007b**: Addenda MUST be readable by exactly the parties permitted to read the record itself, and MUST NOT be editable or deletable once written. A record MAY carry any number of addenda, presented in the order written.

#### Reading medical history

- **FR-008**: A patient MUST be able to read their own complete medical history, ordered most recent first, showing for each visit the date, doctor, clinic, chief complaint, diagnosis, clinical notes, vitals, and prescriptions issued.
- **FR-009**: A doctor MUST be able to read the full medical history of any patient they have treated, including entries authored by other doctors; a doctor who has never treated the patient MUST be refused.
- **FR-010**: An administrator MUST be able to read any patient's medical history.
- **FR-011**: A receptionist MUST NOT receive clinical content; requests from a receptionist MUST return only non-clinical visit facts (date, doctor, clinic, appointment status) for clinics they are assigned to.
- **FR-012**: Unauthorized history and record reads MUST be refused without revealing whether the patient, visit, or record exists.
- **FR-013**: Medical history listings MUST be paginated with a default page size of 20 and a hard maximum of 100, MUST report the total number of matching visits, and MUST reject a requested page size above the maximum with a localized validation message.
- **FR-014**: A patient with no recorded visits MUST receive an empty history rather than an error.

#### Prescriptions

- **FR-015**: A doctor MUST be able to issue a prescription attached to a clinical record they authored, consisting of one or more medication items plus an optional closing note; a doctor who did not author the record MUST be refused.
- **FR-016**: Each medication item MUST specify a medication name, dosage, frequency, and duration in days, and MAY carry free-text instructions. Duration MUST be a positive whole number of days.
- **FR-017**: A prescription with zero medication items, or with any invalid item, MUST be rejected in full with a localized validation message; no partial prescription or orphaned item may be stored.
- **FR-018**: Every prescription MUST retain the issuing doctor, the linked clinical record, the patient, and the issue date.
- **FR-019**: A prescription MUST be readable by its patient, the issuing doctor, any doctor permitted to read that patient's history, an administrator, and a receptionist assigned to the clinic where the visit took place. All other readers MUST be refused without disclosing existence.
- **FR-020**: The issuing doctor or an administrator MUST be able to cancel a prescription with a reason; a cancelled prescription MUST remain readable with its cancellation reason and MUST retain all of its medication items. Prescriptions and their items MUST NOT be deletable.
- **FR-021**: A clinical record MAY carry more than one prescription.

#### Follow-ups

- **FR-022**: The assigned doctor of a recorded visit MUST be able to flag a follow-up by supplying a timeframe in days and a reason; the system MUST derive a recommended date by adding that timeframe to the visit date.
- **FR-023**: A follow-up timeframe MUST be a positive whole number of days within the configured booking horizon; other values MUST be rejected with a localized validation message.
- **FR-024**: A visit MUST NOT have more than one open (pending) follow-up; a duplicate request MUST be rejected with a localized message.
- **FR-025**: A follow-up MUST be in exactly one of the states PENDING, SCHEDULED, or CANCELLED. The only permitted transitions are PENDING → SCHEDULED and PENDING → CANCELLED, plus SCHEDULED → PENDING when the linked appointment is cancelled. All other transitions MUST be rejected with a localized invalid-transition message.
- **FR-026**: Receptionists MUST be able to list pending follow-ups for clinics they are assigned to, ordered by recommended date soonest first; administrators MUST see them practice-wide; doctors MUST see those arising from their own visits.
- **FR-027**: Pending follow-up listings MUST flag entries whose recommended date has passed as overdue and MUST continue to list them; the system MUST NOT auto-cancel or hide them.
- **FR-028**: Linking an appointment to a pending follow-up MUST require that the appointment belongs to the same patient, MUST move the follow-up to SCHEDULED, and MUST record the linked appointment. Linking to a follow-up that is not pending MUST be rejected with a localized message.
- **FR-028a**: Linking MUST be permitted to a receptionist assigned to the follow-up's clinic, an administrator, or the follow-up's own patient. Doctors and all other requesters MUST be refused.
- **FR-028b**: The linked appointment MUST be with the recommending doctor unless a receptionist or administrator supplies a reason for substituting a different doctor, in which case the substitution and its reason MUST be retained on the follow-up. A patient MUST only link an appointment with the recommending doctor; a patient-supplied substitution MUST be rejected with a localized message.
- **FR-029**: When an appointment linked to a follow-up is cancelled, the follow-up MUST return to PENDING and reappear in the pending queue.
- **FR-030**: The recommending doctor or an administrator MUST be able to dismiss a pending follow-up with a reason, moving it to CANCELLED with the reason retained. Receptionists, other doctors, and the patient MUST be refused, since withdrawing a follow-up is a clinical judgment.
- **FR-031**: Creating, scheduling, or cancelling a follow-up MUST emit a recorded notification event for downstream delivery; no external message channel may be contacted in this phase.
- **FR-031a**: A follow-up that is still PENDING MUST additionally emit a due reminder event a configurable lead time before its recommended date, defaulting to 7 days. A follow-up already SCHEDULED or CANCELLED when the lead time arrives MUST NOT emit one.
- **FR-031b**: A follow-up MUST emit at most one due reminder; if it returns to PENDING after its reminder has already been emitted, no further due reminder is emitted. A follow-up whose recommended date is nearer than the lead time when flagged MUST emit its due reminder immediately.
- **FR-031c**: Every emitted event MUST be recorded with its type, the follow-up it concerns, and the time of emission, so that delivery can be attached later without redesigning when reminders occur.

#### Cross-cutting

- **FR-032**: All validation, conflict, forbidden, and invalid-transition messages introduced by this feature MUST be keyed and available in both English and Arabic, resolved per the requester's language preference.
- **FR-033**: All clinical, prescription, and follow-up dates and times MUST be interpreted in the clinic's fixed local timezone and returned unambiguously.
- **FR-034**: Every access to clinical content — successful or refused — MUST be recorded in an audit trail naming the requester, the patient whose data was requested, what was requested, the outcome, and the time, readable only by administrators. A patient reading their own clinical data is the sole exception and MUST NOT generate an entry; every refused access MUST be recorded regardless of who attempted it.
- **FR-035**: Audit entries MUST be immutable and MUST be retained for a configurable period defaulting to 7 years, after which they MAY be purged. Purging MUST NOT remove any clinical record, prescription, or follow-up.

### Key Entities *(include if feature involves data)*

- **Clinical Record**: The permanent clinical account of a single visit — chief complaint, diagnosis, clinical notes, and vitals, bound to one appointment, its patient, and its authoring doctor. Carries its creation time and, when written after the creation deadline, a late-entry marker naming the authorizing administrator.
- **Vital Signs**: The fixed set of eight measurements captured during a visit — temperature, systolic blood pressure, diastolic blood pressure, pulse, respiratory rate, oxygen saturation, weight, and height — each in a defined metric unit, each optional, and each validated against a plausible clinical range.
- **Clinical Record Amendment**: A retained superseded version of a clinical record's content, with the author and timestamp of the change.
- **Clinical Record Addendum**: An append-only note added to a finalized record after the amendment window, carrying its own author and timestamp and leaving the original content untouched.
- **Prescription**: A dated medication order issued by a doctor against one clinical record, carrying a closing note and, when withdrawn, a cancellation reason.
- **Prescription Item**: A single medication line on a prescription — medication name, dosage, frequency, duration in days, and optional instructions.
- **Follow-up**: A doctor's recommendation that a patient be seen again — the originating visit, the recommended date, the reason, the current state, the appointment eventually booked to satisfy it, and, where the booked appointment is with a different doctor, the substitution reason.
- **Follow-up Notification Event**: A recorded, undelivered notification arising from a follow-up — either a state change (created, scheduled, cancelled) or a single due reminder emitted before the recommended date — carrying its type, the follow-up, and the emission time.
- **Clinical Access Audit Entry**: An immutable record of one attempt to read clinical content — who asked, whose data, what was requested, whether it was granted, and when. Patient self-reads are not recorded; refused attempts always are.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 0% of cross-patient, unrelated-doctor, and receptionist attempts to read clinical content succeed, verified across every read path (history, single record, prescription, follow-up).
- **SC-002**: A doctor can record a complete visit — complaint, diagnosis, notes, and vitals — in under 2 minutes, and the record is readable by the patient immediately afterwards.
- **SC-003**: 100% of visits conducted have exactly one clinical record or none; no appointment ever carries two.
- **SC-004**: A patient with 5 years of visit history can page through their entire history with every page returning in under 3 seconds.
- **SC-005**: 100% of clinical record amendments preserve the superseded version; replaying a record's amendment history reconstructs every version ever stored.
- **SC-006**: 0% of prescriptions are stored partially: every rejected prescription leaves no medication items behind, verified across all invalid-input cases.
- **SC-007**: A prescription issued during a visit is retrievable by reception for handover in under 3 seconds.
- **SC-008**: 100% of flagged follow-ups appear in the appropriate pending queue within 1 second of being flagged, and 0% remain in the queue after being linked to an appointment or dismissed.
- **SC-009**: 0% of disallowed follow-up state transitions succeed across every state pair.
- **SC-010**: 100% of user-facing messages introduced by this feature are available in both English and Arabic.
- **SC-011**: 100% of auditable clinical content accesses — every refused attempt and every granted access other than a patient reading their own data — produce exactly one audit entry, and patient self-reads produce none.
- **SC-012**: 100% of follow-ups still pending at their lead time emit exactly one due reminder, and 0% of follow-ups already booked or dismissed emit one — verified by advancing time across a set of follow-ups in every state.

## Assumptions

- Authentication, the four roles, role-based authorization, clinics, doctor schedules, appointments, the appointment lifecycle, and receptionist clinic assignments from Phases 1 and 2 are already in place and reused unchanged.
- "Treating doctor" means a doctor who has at least one non-cancelled appointment with that patient; this is the basis of the doctor-side history permission.
- One clinical record per appointment is the correct granularity; multi-encounter or episode-spanning records are out of scope.
- The clinical record creation deadline defaults to 72 hours after the visit and is configurable per deployment, so a visit at the end of a week can still be written up after the weekend.
- The clinical record amendment window for direct edits defaults to 24 hours and is configurable per deployment; late corrections are made by appending an addendum instead. A formal countersigned-correction workflow requiring a second clinician's approval is out of scope.
- Vital signs use the fixed set of eight measurements defined in FR-005 with metric units; custom, clinic-defined, or specialty-specific vitals templates are out of scope, as is unit conversion for imperial input.
- Medication names are entered as free text; a coded drug catalogue, interaction checking, allergy alerts, and dosage safety validation are out of scope.
- Pharmacy integration, dispensing status, stock tracking, and prescription refills are out of scope.
- Follow-up notifications are emitted as recorded internal events only; email, SMS, and WhatsApp delivery are out of scope for this phase. The due-reminder lead time defaults to 7 days and is configurable per deployment.
- Booking the follow-up appointment itself uses the existing Phase 2 booking flow unchanged; this feature only links the resulting appointment.
- File attachments, radiology scans, and diagnostic diagrams attached to a visit are out of scope and covered by Phase 4.
- Billing, fees, and insurance claims arising from a visit are out of scope.
- Clinical data retention follows standard medical-records practice: records are never hard-deleted by the application. Audit entries are the one exception, purgeable after their 7-year retention period.
