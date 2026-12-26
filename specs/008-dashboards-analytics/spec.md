# Feature Specification: Dashboards & Clinic Analytics

**Feature Branch**: `008-dashboards-analytics`

**Created**: 2026-11-14

**Status**: Draft

**Input**: Phase 5 / SPEC-050, SPEC-051 from PLAN.md: "Give each doctor a daily operational summary of their own queue — who is in progress, who is still to be seen, and which visits still need a clinical record — and give administrators a date-bounded view of visit volume, cancellation, how fully doctors' published time was booked, the busiest local start times, and a comparison across clinics."

## Clarifications

### Session 2026-11-23

- Q: When a doctor opens their day, which clinics should the summary name a local date for? → A: Clinics where this doctor has a published window on that date's weekday, plus any clinic where they have a visit on that date.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Seeing the doctor's own day (Priority: P1)

A doctor opens their day and sees how many visits they have, how many are finished, how many are under way, and how many are still waiting. They see the visit currently under way and the rest of the day's queue in time order, each with the patient's name, the clinic, the time, and whether a clinical record already exists. They can ask for another calendar date. They cannot see another doctor's day, and the summary never includes the clinical content of a visit.

**Why this priority**: The day's queue is what a doctor needs in order to work. It stands alone: a doctor can run a clinic day from this summary even if charting gaps and admin analytics are not available yet.

**Independent Test**: Can be fully tested by giving one doctor a known set of visits on one date, in every visit state, and confirming the counts, the current visit, and the waiting queue. A second doctor, a receptionist, a patient, and an administrator are refused.

**Acceptance Scenarios**:

1. **Given** a doctor with 5 completed visits, 1 in progress, 4 still scheduled, 1 cancelled, and 1 marked no-show on the requested date, **When** they open that day, **Then** the summary reports 12 total, 4 remaining, 1 in progress, 5 completed, 1 cancelled, and 1 no-show, and those six figures add up to the total.
2. **Given** those same visits belong to 10 different patients, and 6 of those patients have a visit that is in progress or completed, **When** the doctor opens that day, **Then** the summary also reports 10 distinct patients and 6 distinct patients seen.
3. **Given** one visit is in progress, **When** the doctor opens that day, **Then** that visit is the current visit, and the still-scheduled visits appear as the waiting queue, soonest start first.
4. **Given** two visits are in progress, **When** the doctor opens that day, **Then** the current visit is the one with the earlier start, the other is listed separately as also open, both are counted as in progress, and neither appears in the waiting queue.
5. **Given** a still-scheduled visit whose start time has already passed, **When** the doctor opens that day, **Then** it stays in the waiting queue and is marked as waiting to be started.
6. **Given** a completed, cancelled, or no-show visit, **When** the doctor opens that day, **Then** it affects the counts and does not appear in the current visit or the waiting queue.
7. **Given** the doctor names no date, **When** they open their day, **Then** each visit is included only when its start falls on today at that visit's own clinic, and the summary names today's local date for each clinic where the doctor has a published window on today's weekday or a visit today.
8. **Given** the doctor names a calendar date, **When** they open that day, **Then** the summary includes only visits whose start falls on that date at the visit's own clinic, including a future date that has only scheduled visits and a past date that has only finished ones.
9. **Given** a date on which the doctor has no visits, **When** they open that day, **Then** every count is zero, the current visit is absent, and the waiting queue is empty. The summary names that date only for clinics where the doctor has a published window on that weekday.
10. **Given** a doctor, **When** a receptionist, a patient, an administrator, or a different doctor requests that doctor's day, **Then** the request is refused.
11. **Given** a visit on the day, **When** the doctor reads the summary, **Then** each listed visit shows the patient's name, the clinic, the start and end, the state, the appointment identifier, and whether a clinical record exists, and it does not show the complaint, diagnosis, notes, vitals, or prescriptions.
12. **Given** the doctor has just opened their day and nothing about their visits has changed, **When** they open it again within 60 seconds, **Then** they may receive that same summary. **When** a visit of theirs is booked, moved, cancelled, or changes state, **Then** the next time they open either affected day the summary matches the visits as they stand.
13. **Given** the means of remembering a recent summary is unavailable, **When** the doctor opens their day, **Then** the summary is still produced from their visits.
14. **Given** a doctor with a published Tuesday window and no visit at Clinic A, a Tuesday visit and no published window at Clinic B, and neither a window nor a visit at Clinic C, **When** they open Tuesday, **Then** the summary names Tuesday for Clinic A and Clinic B and does not name Clinic C.

---

### User Story 2 - Seeing visits that still need a clinical record (Priority: P1)

A doctor uses the same daily summary to see which of the day's started or finished visits have no clinical record yet, including those whose recording deadline has already passed. They also see their other visits that are still inside the recording deadline and have no record, so looking at today does not hide a note that is about to become late. Visits that are only scheduled, cancelled, or marked no-show are not treated as missing a record.

**Why this priority**: A queue without the charting gaps leaves the doctor believing the day is finished when notes are still owed. The list is useful on its own as soon as visits and clinical records exist.

**Independent Test**: Can be fully tested by mixing visits that have a clinical record with visits that do not, on the selected date and on nearby dates, and confirming only the unfinished charting appears, with deadlines marked correctly.

**Acceptance Scenarios**:

1. **Given** a selected date with an in-progress visit and a completed visit, neither of which has a clinical record, **When** the doctor opens that day, **Then** both appear in that day's missing-record list, soonest start first, each marked whether its recording deadline has passed.
2. **Given** a completed visit on the selected date that already has a clinical record, **When** the doctor opens that day, **Then** it is counted as completed and does not appear in the missing-record list.
3. **Given** a scheduled, cancelled, or no-show visit, **When** the doctor opens that day, **Then** it does not appear in the missing-record list.
4. **Given** the doctor has a completed visit on another date that still has no clinical record and whose recording deadline has not passed, **When** they open the selected day, **Then** that visit appears on the still-open list, ordered by soonest deadline first, and is not mixed into the selected day's list.
5. **Given** the doctor has a completed visit on another date with no clinical record whose recording deadline has passed, **When** they open the selected day, **Then** that visit is included in the past-deadline count and is not listed in full.
6. **Given** a missing record on the selected date whose deadline has passed, **When** the doctor opens that day, **Then** it stays on that day's missing-record list and is marked past deadline, and it is not also included in the past-deadline count.
7. **Given** a visit that was missing a record, **When** its clinical record is created and the doctor opens that day again, **Then** the visit no longer appears as missing a record.
8. **Given** any missing-record entry, **When** the doctor reads it, **Then** it shows the patient's name, the clinic, the start, the state, the appointment identifier, and the recording deadline, and it does not show clinical content.

---

### User Story 3 - Reviewing clinic activity over a period (Priority: P2)

An administrator chooses a start date and an end date, and may limit the view to one clinic. They see how many visits occurred in each state, the cancellation rate, how much of each doctor's published time was booked, the busiest local start times, and the same picture clinic by clinic. The figures describe appointments and published schedules. They do not name patients, and they do not include fees or revenue. The administrator can ask for the figures to be calculated anew; otherwise a repeat request may reuse a calculation from the last 5 minutes.

**Why this priority**: The practice can deliver care without this view. It becomes valuable once visits and schedules exist and an administrator needs to compare clinics over a period.

**Independent Test**: Can be fully tested by loading a known set of visits, working windows, and time off across two clinics and confirming every reported count, rate, utilization figure, and ranked start time against that set. A doctor, receptionist, and patient are refused.

**Acceptance Scenarios**:

1. **Given** an administrator and a period that contains visits in every state, **When** they request analytics for that period with no clinic selected, **Then** they receive practice-wide counts for scheduled, in progress, completed, cancelled, and no-show visits, and the five counts add up to the total.
2. **Given** 2 cancelled visits out of 10 in the period, **When** the administrator reads the cancellation rate, **Then** it is 20.0%. A period with no visits reports the rate as not applicable and the volume as zero.
3. **Given** 1 cancelled visit out of 3, **When** the rate is shown, **Then** it is 33.3%. **Given** 2 cancelled visits out of 3, **Then** it is 66.7%.
4. **Given** a doctor whose published window on a day in the period is 09:00–12:00 in 30-minute consultations, with time off from 09:00–10:00 and three non-cancelled visits of 30 minutes, **When** the administrator reads that doctor's utilization, **Then** available time is 120 minutes, booked time is 90 minutes, and utilization is 75.0%.
5. **Given** a cancelled visit inside that window, **When** utilization is read, **Then** the cancelled visit does not add to booked time. A no-show, a visit still scheduled, a visit in progress, and a completed visit do add their duration.
6. **Given** a doctor who has booked time in the period and no published minutes in scope, **When** the administrator reads utilization, **Then** booked minutes are shown and utilization is not applicable.
7. **Given** booked minutes greater than published minutes, **When** utilization is read, **Then** the percentage is the true ratio and may exceed 100.0%.
8. **Given** non-cancelled visits starting at a handful of local times, **When** the administrator reads the busiest start times, **Then** they receive up to ten local start times, busiest first, with the earlier time first when counts are equal, and cancelled visits do not contribute.
9. **Given** two active clinics, one with visits and one without, **When** the administrator requests the period with no clinic selected, **Then** the response includes practice-wide totals and one block per active clinic, the quiet clinic showing zero visits, ordered by clinic name.
10. **Given** a clinic identifier, **When** the administrator limits the period to that clinic, **Then** every figure covers only that clinic. **When** the identifier matches no clinic, **Then** the request is rejected with a localized not-found message.
11. **Given** a deactivated clinic that has visits in the period, **When** the administrator reviews the practice or that clinic, **Then** those visits are included. A deactivated clinic with no visits in the period appears only when the administrator asks for it specifically.
12. **Given** the administrator requests the same period again within 5 minutes without asking for a fresh calculation, **When** the visits have changed in between, **Then** they may receive the earlier figures. **When** they ask for a fresh calculation, **Then** the figures match the visits and the published schedules at that moment.
13. **Given** a doctor, receptionist, or patient, **When** they request clinic analytics or a fresh calculation, **Then** the request is refused, and an existing recent calculation is left unchanged.
14. **Given** a period whose end date is before its start, or whose inclusive length is more than 366 days, or a date that is not a real calendar date, **When** the administrator submits it, **Then** the request is rejected with a localized validation message and no figures are returned.
15. **Given** the means of remembering a recent calculation is unavailable, **When** the administrator requests analytics, **Then** the figures are still calculated and returned.
16. **Given** any analytics result, **When** it is read, **Then** it contains no patient name, no patient identifier, and no clinical content.

---

### Edge Cases

- What happens when a doctor's clinics are on different local dates at the same moment? Omitting the date includes each visit on its own clinic's current local date. The summary names a clinic when the doctor has a published window on that clinic's current weekday or a visit on that clinic's current local date. Naming a date keeps a single calendar date, classifies every visit by its own clinic's local start date, and names a clinic when the doctor has a published window on that weekday or a visit on that date.
- What happens when a visit is rescheduled from one date to another? The next time the doctor opens either date, the visit is on the new date only, and both dates' counts match.
- What happens when the doctor asks for a date far in the past or far in the future? The summary is returned for that date. A date with no visits is an empty day, not an error, and still names each clinic where the doctor has a published window on that weekday.
- What happens when a published window remains at a clinic that has been deactivated? That clinic is still named when the window's weekday matches the applied date. Visits there follow the same date rules as any other clinic.
- What happens when a working window does not divide evenly by the consultation length? Only whole consultations count as available time. The trailing remainder is not available time.
- What happens when time off covers part of a consultation? That consultation is not available time. Time off outside a published window removes nothing further. The same time off is not removed twice when clinic figures are added into the practice total.
- What happens when a past day is measured? Consultations that have already elapsed still count as available time if the published window offers them. Elapsed time suppresses new bookings elsewhere; it does not erase a day's published time from this review.
- What happens when a weekly window or a time-off entry is edited after the period being reviewed? The next fresh calculation uses the schedules as they stand at calculation time. Visit counts and cancellation stay tied to the visits themselves and do not change because a window was edited.
- What happens when two clinics use different local clocks? A start time of 09:00 is 09:00 at the clinic where the visit takes place. Practice-wide popularity adds those local clock times together.
- What happens when fewer than ten distinct start times exist? Only the start times that occurred are returned. A period with no non-cancelled visits returns an empty ranking.
- What happens when a tie would cross the tenth place? Start times are ordered by count, then by earlier time, and only the first ten in that order are returned.
- What happens when the same summary is requested by two doctors, or for two dates, or for two different periods or clinics? Each reader and each combination of dates and clinic receives its own result. One reader's day is never returned as another's, and one period is never returned as another.
- What happens when a visit already has a clinical record and the doctor is inside the amendment window? The visit is not listed as missing a record. Amendments and addenda are outside this feature.
- What happens when the recording deadline is configured to something other than 72 hours? Missing-record deadlines follow that configured deadline. This feature does not change it.
- What happens around a daylight-saving change? A visit stays on the calendar date of its start in its clinic's timezone. Two visits that share the same local clock time after a clock change still count as that same clock time for popularity.

## Requirements *(mandatory)*

### Functional Requirements

#### The doctor's day

- **FR-001**: A signed-in doctor MUST be able to read a daily operational summary of their own visits only. Receptionists, patients, administrators, and every other requester MUST be refused. The summary MUST NOT accept a request to read another doctor's day.
- **FR-002**: The doctor MUST be able to choose a calendar date. When they do not choose one, a visit MUST be included when its start falls on the current local date of that visit's clinic, and the date applied at each clinic is that clinic's current local date. When they choose a date, a visit MUST be included when its start falls on that calendar date in its own clinic's timezone, and that same calendar date is applied at every clinic. The summary MUST name the applied local date for a clinic when the doctor has a published working window whose weekday matches that date at that clinic, or when the doctor has a visit that falls on that date at that clinic. A clinic that meets neither condition MUST NOT be named.
- **FR-003**: The summary counts MUST report total visits, remaining visits (still scheduled), visits in progress, completed visits, cancelled visits, and no-show visits. The total MUST equal the sum of the other five counts. A date with no visits MUST return zeros, no current visit, and an empty waiting queue.
- **FR-004**: The summary MUST report the number of distinct patients among the day's visits, and the number of distinct patients who have at least one visit that is in progress or completed. One patient with two visits counts once as a patient.
- **FR-005**: The current visit MUST be the in-progress visit with the earliest start, or absent when none is in progress. Every other in-progress visit MUST be listed separately, earliest start first. The waiting queue MUST list only still-scheduled visits, earliest start first. A still-scheduled visit whose start instant is already past MUST stay in the waiting queue and MUST be marked as waiting to be started. Completed, cancelled, and no-show visits MUST appear in the counts only.
- **FR-006**: Each visit shown on the doctor's day MUST include the patient's name, the clinic, the start and end, the state, the appointment identifier, and whether a clinical record exists. It MUST NOT include the chief complaint, diagnosis, clinical notes, vitals, or prescriptions.
- **FR-007**: A repeat read of the same doctor's same day, when none of that doctor's visits have been booked, rescheduled, cancelled, or changed state and no clinical record has been added for that doctor, MAY reuse a summary produced within the previous 60 seconds. After any of those changes, the next read of each affected day MUST match the visits as they then stand. A change to another doctor's visits MUST NOT alter this doctor's summary.

#### Missing clinical records

- **FR-008**: The selected day's missing-record list MUST include every visit of that doctor on that day that is in progress or completed and has no clinical record, ordered by start, earliest first. Each entry MUST say whether the recording deadline has passed. Scheduled, cancelled, and no-show visits MUST NOT appear. A visit that already has a clinical record MUST NOT appear.
- **FR-009**: The summary MUST also list the doctor's in-progress or completed visits on other dates that have no clinical record and whose recording deadline has not passed, ordered by deadline, soonest first. Visits on other dates whose deadline has passed MUST be reported as a count only. A visit on the selected day MUST NOT also be included in that other-date list or in that count.
- **FR-010**: The recording deadline MUST be the same deadline already used for creating a clinical record, defaulting to 72 hours after the visit's end and following the deployment's configured value. This feature MUST NOT change that deadline and MUST NOT create or amend clinical records.
- **FR-011**: Each missing-record entry that is listed MUST include the patient's name, the clinic, the start, the state, the appointment identifier, and the recording deadline, and MUST NOT include clinical content.

#### Clinic analytics

- **FR-012**: An administrator MUST be able to read clinic analytics for an inclusive start date and end date. Doctors, receptionists, patients, and every other requester MUST be refused. A refused request MUST NOT discard a recent calculation.
- **FR-013**: Both dates are required. The end date MUST NOT be before the start date. The inclusive span MUST be at most 366 days. A date that is not a real calendar date MUST be rejected. Violations MUST be rejected with a localized validation message and MUST return no figures.
- **FR-014**: The administrator MUST be able to limit the review to one clinic. An unknown clinic MUST be rejected with a localized not-found message. Omitting the clinic MUST cover the whole practice.
- **FR-015**: Visit volume MUST count each visit whose start falls on a clinic-local date inside the period, and MUST be broken down by scheduled, in progress, completed, cancelled, and no-show. Those five counts MUST add up to the total. Cancelled visits remain in the total.
- **FR-016**: The cancellation rate MUST be the number of cancelled visits divided by the total number of visits, shown as a percentage to one decimal place, halves rounded away from zero. When the total is zero, the rate MUST be reported as not applicable and the volume MUST be zero.
- **FR-017**: For each doctor who has published time or at least one visit in scope, the review MUST report booked minutes, available minutes, and utilization. Booked minutes MUST be the summed duration of that doctor's non-cancelled visits in scope. Cancelled visits MUST NOT contribute booked minutes. Scheduled, in-progress, completed, and no-show visits MUST contribute their full duration.
- **FR-018**: Available minutes MUST be the summed length of whole consultations the doctor's published windows would offer, on each date in the period, at the clinics in scope, after removing any consultation that overlaps recorded time off. A remainder shorter than one consultation MUST NOT count. Time off outside a window MUST remove nothing. Elapsed time MUST still count as available when measuring a day. When available minutes are zero, utilization MUST be reported as not applicable and booked minutes MUST still be shown. When booked minutes exceed available minutes, utilization MUST be the true percentage and MAY exceed 100%.
- **FR-019**: Utilization and the cancellation rate MUST be shown to one decimal place, halves rounded away from zero. Practice-wide and per-clinic utilization MUST be the summed booked minutes divided by the summed available minutes in that scope, not an average of the doctors' percentages. Adding clinics together MUST NOT subtract the same time off twice.
- **FR-020**: Doctors in the review MUST be ordered by utilization, highest first, with not-applicable utilization after every numeric rate, and by name ascending when utilization is equal. A doctor with neither published minutes nor visits in scope MUST be omitted.
- **FR-021**: The review MUST rank local start times of non-cancelled visits by how many visits share that clock time at their own clinic, busiest first, at most ten. Equal counts MUST rank the earlier clock time first. A tie at the cutoff MUST NOT add an eleventh time. Cancelled visits MUST NOT be ranked. Fewer than ten times MUST return only the times that occurred.
- **FR-022**: The review MUST include an overall block for the requested scope and one block per clinic in scope. Each block MUST carry the visit breakdown, the cancellation rate, and the utilization of that scope. Clinic blocks MUST be ordered by clinic name. A practice-wide review MUST include every active clinic, including an active clinic with no visits in the period. A deactivated clinic MUST be included when it has visits in the period or when the administrator asked for that clinic specifically.
- **FR-023**: Utilization MUST follow the working windows and time off recorded at the time of the calculation. Visit counts, cancellation, and start-time ranking MUST follow the visits themselves.
- **FR-024**: Clinic analytics MUST NOT include a patient name, a patient identifier, or any clinical content.
- **FR-025**: A repeat read of the same period and clinic scope MAY reuse a calculation produced within the previous 5 minutes. When the administrator asks for a fresh calculation, the result MUST match the visits and published schedules at that moment and MUST replace the remembered calculation for that same period and clinic scope. Different periods, different clinics, and the doctor's daily summary MUST NOT share a remembered result.

#### Cross-cutting

- **FR-026**: This feature is read-only. It MUST NOT create, reschedule, cancel, or change the state of a visit, and it MUST NOT create or change a clinical record, a schedule, or a time-off entry.
- **FR-027**: If a recent summary or calculation cannot be remembered or retrieved, the doctor's day and the clinic analytics MUST still be calculated and returned.
- **FR-028**: All validation, not-found, and forbidden messages introduced by this feature MUST be keyed and available in both English and Arabic, resolved per the requester's language preference.
- **FR-029**: Every date in this feature MUST be a clinic-local calendar date, and every start, end, and deadline MUST be returned unambiguously in the clinic's timezone. Popularity MUST group by the clinic-local clock time of the visit's start.
- **FR-030**: Because neither view returns clinical content, this feature MUST NOT write clinical-access audit entries. It MUST NOT introduce a new retained business record; the figures are derived from visits, clinical-record existence, working windows, and time off.

### Key Entities *(include if feature involves data)*

- **Doctor's Day**: A derived view of one doctor's visits on the applied clinic-local calendar dates — the six visit counts, the two patient counts, the current visit, any other open visits, the waiting queue, that day's missing records, the still-open records from other dates, the count of other records already past their deadline, and the applied local date for each clinic where the doctor has a matching published window or a visit. Not stored as its own record.
- **Queue Entry**: The operational facts of one visit on that day — patient name, clinic, start and end, state, appointment identifier, whether a clinical record exists, and, for a still-scheduled visit, whether its start has passed. It does not carry clinical content.
- **Missing-Record Entry**: A visit that is in progress or completed and has no clinical record — patient name, clinic, start, state, appointment identifier, and the recording deadline, plus whether that deadline has passed. It does not carry clinical content.
- **Clinic Activity Review**: A derived view over a date range, optionally for one clinic — visit counts by state, cancellation rate, per-doctor booked and available minutes and utilization, the busiest local start times, and the same measures clinic by clinic. It does not name patients and is not stored as its own record.
- **Published Time**: The doctor's current working windows and recorded time off, used only to measure how many whole consultations were offered. This feature does not change them.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A doctor can open their day, including a day with a full schedule across every clinic they work in, and see the counts, the current visit, and the waiting queue in under 3 seconds.
- **SC-002**: On 100% of days, the six visit counts add up to the total, each visit is counted in exactly one state, and no completed, cancelled, or no-show visit appears in the current visit or the waiting queue.
- **SC-003**: 0% of requests by a receptionist, a patient, an administrator, or a different doctor succeed in reading a doctor's day.
- **SC-004**: After a visit is booked, moved, cancelled, or changes state, the next reading of each affected day matches the visits in 100% of cases. When nothing relevant has changed, a reading is never more than 60 seconds behind the last reading.
- **SC-005**: 100% of the doctor's in-progress and completed visits without a clinical record appear either on the selected day's missing-record list, on the still-open list, or in the past-deadline count, and 0% of visits that already have a record, or that are scheduled, cancelled, or no-show, appear as missing a record.
- **SC-006**: An administrator receives a year-long review of a clinic in under 3 seconds, including a fresh calculation.
- **SC-007**: On a fixed set of visits, windows, and time off, 100% of reported counts, cancellation rates, utilization figures, and ranked start times match the rules in FR-015 through FR-021, including a zero-visit clinic, a doctor with booked time and no published minutes, a rate of one-third, and a utilization result above 100%.
- **SC-008**: 0% of requests by a doctor, a receptionist, or a patient succeed in reading clinic analytics or in forcing a fresh calculation.
- **SC-009**: A fresh calculation matches the visits and published schedules at that moment in 100% of cases. A repeat request that does not ask for a fresh calculation is never served a calculation older than 5 minutes.
- **SC-010**: 0% of daily summaries and 0% of clinic reviews contain a chief complaint, diagnosis, clinical notes, vitals, or prescriptions, and 0% of clinic reviews contain a patient name or patient identifier.
- **SC-011**: 100% of user-facing messages introduced by this feature are available in both English and Arabic.
- **SC-012**: When a recent summary cannot be remembered, 100% of doctor-day and clinic-review requests still return a calculated result.

## Assumptions

- Authentication, the four roles, clinics and their timezones, doctor working windows, time off, receptionist clinic assignments, visits and their five states, and clinical records from earlier phases are already in place and reused unchanged.
- A visit belongs to the calendar date of its start in its clinic's timezone. Clinics do not share one practice-wide timezone. A doctor who omits the date therefore sees each clinic's own current local date. Choosing a date applies that one calendar date at every clinic. The summary names a clinic only when the doctor has a published window on the applied date's weekday there, or a visit on that applied date there.
- "Remaining" means visits still scheduled. Cancelled and no-show visits are reported on their own so the day's counts always add up. The sample day in the roadmap, with no cancellations and no no-shows, is the special case where remaining plus in progress plus completed equals the total.
- Patient statistics on the doctor's day are the visit counts plus the two distinct-patient counts. New-versus-returning patients, age bands, and other demographics are out of scope.
- The waiting queue is every still-scheduled visit on the viewed date, not only those whose start is still in the future. A scheduled visit that should already have started stays visible and is marked waiting to be started.
- Completed visits that already have a clinical record are counted and are not listed again. The doctor's day lists the current visit, any other open visits, the waiting queue, and the missing records.
- Whether a clinical record exists is an operational flag. The text of the record stays in the clinical-records feature. This feature does not write clinical-access audit entries.
- The recording deadline stays the one already defined for clinical records, 72 hours after the visit ends unless the deployment has configured another value. Visits past that deadline remain visible as owed work and still require an administrator before a late record can be written, which is unchanged here.
- Clinic analytics cover visit volume, cancellation, booking utilization, local start-time popularity, and clinic comparison. Revenue, fees, payments, and insurance are out of scope: the practice has no billing record to measure, and financial summaries are outside this phase. Exporting the figures to a document or a spreadsheet is out of scope.
- Cancellation uses every visit in the period as its denominator, including cancelled visits. No-show visits are not cancellations. A no-show still counts as booked time, because the time was held. A cancellation does not, because the time was released.
- Utilization is measured from the working windows and time off as they stand when the figures are calculated, applied to each date in the period. It is not a reconstruction of a schedule that has since been edited. Visit counts do not depend on the schedule.
- Available time counts whole consultations only, including consultations earlier in a past day. Time off removes a consultation when the consultation overlaps it.
- Popular start times are clinic-local clock times. The same hour at two clinics is the same rank entry when the review covers both clinics. At most ten times are returned.
- An active clinic with no visits still appears in a practice-wide comparison so a quiet site is visible. A deactivated clinic appears when it has visits in the period or when it was requested directly.
- Remembered results last at most 60 seconds for a doctor's day and at most 5 minutes for a clinic review, and they are discarded for the affected day as soon as that doctor's visits or charting change. An administrator can demand a fresh clinic review. The doctor's day has no separate refresh request, because a relevant change is already visible on the next read. Remembered results are never shared across doctors, dates, periods, or clinics.
- If a recent result cannot be stored or retrieved, the summary is calculated anyway. A failure of that memory must not hide the day's queue or the clinic review.
- Both views are read-only. Receptionists do not receive a queue of their own in this phase. Patients do not receive a dashboard. Doctors do not receive the practice review.
- Percentages are shown to one decimal place, with halves rounded away from zero. One cancelled visit out of three is 33.3%. Two out of three is 66.7%.
