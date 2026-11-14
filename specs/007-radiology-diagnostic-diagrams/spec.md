# Feature Specification: Radiology Files & Diagnostic Diagrams

**Feature Branch**: `007-radiology-diagnostic-diagrams`

**Created**: 2026-11-14

**Status**: Draft

**Input**: Phase 4 / SPEC-040, SPEC-041, SPEC-042 from PLAN.md: "Let clinic staff send PDF and image files straight into private storage under a short-lived permission, confirm the stored file matches what was authorized, attach verified radiology images to the correct patient, and record structured diagnostic charts (line, bar, and radar) that patients and their clinicians can read back — without the clinic system ever holding the file itself."

## Clarifications

### Session 2026-11-14

- Q: When should the system save the cleaned display name of an uploaded file? → A: Only when a radiology record is attached. The upload permission returns the cleaned name but does not store it. Lab-test uploads keep no name in this phase.
- Q: Who is allowed to confirm that an uploaded file arrived and matches what was authorized? → A: Any doctor or administrator, and a receptionist only when that patient has a non-cancelled appointment at one of their clinics. Anyone else is refused without revealing whether the file exists.
- Q: Must each diagnostic chart say what unit its numbers are in? → A: One optional unit label for the whole chart, plain text, at most 40 characters. Charts with no unit are allowed.
- Q: What time does each point on a line chart carry? → A: A date and time. Two points in one chart may not share the same instant.
- Q: When an authorized reader downloads a radiology file, which name does the file carry? → A: The cleaned display name stored on the radiology record.
- Q: May a line chart include a point whose date and time is later than the time the chart itself was recorded? → A: No. Reject the whole chart if any point is later than the chart's recorded time.
- Q: When a line chart is read back, in what order are its points returned? → A: Oldest point first.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Authorizing a direct file upload (Priority: P1)

A doctor, receptionist, or administrator needs to add a PDF or image to a patient's file — a scan, a lab printout — without that file passing through the clinic system. They ask for permission to upload. The system checks who they are, that the patient exists, and that the file type and size are allowed, then hands them a short-lived permission to send the file straight to private storage. The permission is good only for the type and size they declared. Afterwards they can ask the system whether the file actually arrived and matches.

**Why this priority**: Nothing in this phase can be attached or reviewed until a file can be placed in private storage and confirmed. The permission itself is useful on its own: staff can land a file safely before any radiology record exists.

**Independent Test**: Can be fully tested by requesting an upload permission for an allowed file, sending exactly that file, and confirming the system reports a match — with no radiology record or diagram capability existing.

**Acceptance Scenarios**:

1. **Given** an existing patient, **When** a doctor requests permission to upload a JPEG under the size limit in the radiology category, **Then** they receive a permission that expires 15 minutes from issue, a new system-generated file identity, and the exact file type the upload must use.
2. **Given** a receptionist assigned to a clinic where the patient has a non-cancelled appointment, **When** they request permission to upload an allowed PDF in the lab-test category, **Then** the permission is granted on the same terms.
3. **Given** a receptionist, **When** they request an upload for a patient who has no non-cancelled appointment at any clinic they are assigned to, **Then** the request is refused and no permission is issued.
4. **Given** a patient, **When** they request an upload permission for anyone including themselves, **Then** the request is refused and no permission is issued.
5. **Given** a file type other than JPEG, PNG, or PDF, **When** an authorized staff member requests permission, **Then** the request is rejected with a localized message and no permission is issued.
6. **Given** a declared size of zero, a negative size, or a size above the configured maximum (default 50 megabytes), **When** permission is requested, **Then** the request is rejected with a localized message and no permission is issued.
7. **Given** a patient identifier that does not exist, **When** an authorized staff member requests permission, **Then** the request is rejected with a localized not-found message and no permission is issued.
8. **Given** a valid permission, **When** the file sent differs in type or size from what was authorized, **Then** the file is not accepted, and a later confirmation reports a localized mismatch rather than success.
9. **Given** a permission that has not been used, or a send that was rejected, **When** a doctor, an administrator, or a receptionist allowed to upload for that patient asks the system to confirm the file, **Then** the confirmation fails with a localized not-found message.
10. **Given** a file identity, **When** a patient, an unrelated receptionist, or anyone else who could not request that patient's upload asks for confirmation, **Then** the request is refused without revealing whether the file exists.
11. **Given** a permission older than 15 minutes, **When** the upload is attempted, **Then** it is rejected; requesting permission again yields a new file identity and does not reuse or overwrite the expired one.
12. **Given** two permissions for the same patient and the same display name, **When** both are issued, **Then** they refer to two distinct file identities.
13. **Given** a display name that contains a folder path or unusual characters, **When** permission is granted, **Then** the file identity ignores that name, and the permission returns a cleaned display label that is not stored.
14. **Given** the system is configured for production use with the storage provider's publicly documented default credentials, **When** it is started, **Then** it refuses to run.

---

### User Story 2 - Attaching a verified radiology scan (Priority: P1)

After a radiology file has been uploaded, the doctor (or an administrator) attaches it to the patient as a scan record: what kind of scan it is, which body part, the original display name, and an optional impression. The system attaches it only after confirming the file exists, belongs to that patient, is a radiology file, and matches the declared type and size. The record starts as available.

**Why this priority**: An uploaded file that is not tied to the right patient, with the right scan facts, cannot be used in care. Attachment is the moment a file becomes part of the medical record.

**Independent Test**: Can be fully tested by uploading a radiology file for a patient, attaching it with scan type and body part, and reading the stored record back — without the patient-facing list or diagrams existing.

**Acceptance Scenarios**:

1. **Given** a confirmed radiology file for a patient, **When** a doctor attaches it with a supported scan type, a body part, the display name, and the type and size that were authorized, **Then** a radiology record is stored as available, attributed to that doctor and patient, and returned with those facts and the time it was recorded.
2. **Given** a file stored for a different patient, **When** a doctor tries to attach it to this patient, **Then** the attempt is rejected with a localized message and no record is stored.
3. **Given** a file stored in the lab-test category, **When** a doctor tries to attach it as a radiology scan, **Then** the attempt is rejected with a localized message and no record is stored.
4. **Given** a file identity that was never uploaded or failed confirmation, **When** a doctor tries to attach it, **Then** the attempt is rejected with a localized not-found message and no record is stored.
5. **Given** a file whose stored type or size differs from the values submitted with the attachment, **When** a doctor tries to attach it, **Then** the attempt is rejected with a localized mismatch message and no record is stored.
6. **Given** a radiology file that already has a record, **When** a second attachment of that same file is attempted, **Then** it is rejected with a localized message and the original record is unchanged.
7. **Given** an attachment missing the scan type or body part, or naming a scan type outside X-ray, MRI, CT scan, and ultrasound, **When** it is submitted, **Then** it is rejected with a localized validation message and nothing is stored.
8. **Given** a confirmed radiology file, **When** a doctor attaches it with no impression, **Then** the record is stored with the impression empty.
9. **Given** an available radiology record, **When** its recording doctor or an administrator replaces the impression, **Then** the new impression is what readers see and the previous text is kept with who changed it and when.
10. **Given** an available radiology record, **When** its recording doctor or an administrator archives it, **Then** it is marked archived, remains on the patient's radiology list, and can still be downloaded by anyone allowed to read it; restoring it returns it to available.
11. **Given** a patient or a receptionist, **When** they attempt to attach, archive, restore, or edit an impression, **Then** the attempt is refused and the record is unchanged.
12. **Given** two staff members attaching the same confirmed file at the same moment, **When** both requests are processed, **Then** exactly one record is stored and the other request is rejected with a localized conflict message.

---

### User Story 3 - Reading radiology without leaking it (Priority: P1)

A patient reviews their own scans and opens a file. Their treating doctors and practice administrators can review the same images. A doctor who recorded a scan but has never treated the patient can still open the scans they themselves recorded. Nobody else can see or download any of it. Every download link is freshly issued, lasts 15 minutes, and is never saved as part of the record.

**Why this priority**: A scan that cannot be opened by the people responsible for care has no clinical value, and an image of the wrong patient is the failure this product cannot allow. The confidentiality rules are testable as soon as one record exists.

**Independent Test**: Can be fully tested by seeding scans for two patients and confirming each patient downloads only their own, a treating doctor sees their patient's scans, an authoring doctor sees only the scans they recorded when they have never treated the patient, and every other requester is refused.

**Acceptance Scenarios**:

1. **Given** a patient with several radiology records, **When** they request their radiology list, **Then** they receive their records newest first, each showing scan type, body part, display name, impression, status, recording doctor, and recorded time, plus a working download link for the file.
2. **Given** a patient, **When** they request another patient's radiology list or a single record, **Then** the request is refused without disclosing whether that patient or those records exist.
3. **Given** a doctor who has treated a patient, **When** they request that patient's radiology list, **Then** they receive every radiology record for that patient, including those recorded by other doctors.
4. **Given** a doctor who has never treated the patient but recorded one of their scans, **When** they request that patient's radiology list, **Then** they receive only the records they recorded.
5. **Given** a doctor who has neither treated the patient nor recorded any of their scans, **When** they request that patient's radiology list, **Then** the request is refused without disclosing whether records exist.
6. **Given** an administrator, **When** they request any patient's radiology list, **Then** the full list is returned with working download links.
7. **Given** a receptionist, **When** they request a radiology list or a download, **Then** the request is refused without disclosing whether records exist.
8. **Given** a download link that was issued with a record, **When** it is used within 15 minutes, **Then** the file contents match what was uploaded and the file carries the record's cleaned display name; **When** it is used after 15 minutes, **Then** the download is rejected.
9. **Given** a record that was read once, **When** it is read again, **Then** a new download link is issued and the previous link continues to work until its own expiry; the stored record does not keep either link.
10. **Given** a patient with no radiology records, **When** they request their list, **Then** an empty list is returned rather than an error.
11. **Given** a patient with many scans, **When** they page through the list, **Then** results arrive page by page with the total count reported, and archived records are included and marked archived.
12. **Given** an archived record, **When** an authorized reader opens it, **Then** the download link still yields the original file.

---

### User Story 4 - Recording a diagnostic chart (Priority: P2)

A doctor records the numbers behind a diagnostic chart for a patient — a glucose trend, a lipid panel, a hormone profile — already checked so a screen can draw it later. The patient, their treating doctors, and administrators can read those charts back, filtered by the kind of chart. The clinic system stores the numbers; it does not draw the picture.

**Why this priority**: Charts improve how results are reviewed, but the clinic can operate with files and written records alone, so this follows upload and radiology.

**Independent Test**: Can be fully tested by saving one valid chart of each kind for a patient and reading them back filtered by kind, while invalid charts are rejected and leave nothing stored.

**Acceptance Scenarios**:

1. **Given** an existing patient, **When** a doctor saves a line chart whose points each have a distinct date and time at or before the recorded time, a test name, the time the result was recorded, and an optional unit such as "mmol/L", **Then** the chart is stored against that patient and returned in full, including the unit when one was supplied, with points ordered oldest first.
2. **Given** a bar chart with one or more labeled values, or a radar chart with at least three labeled axes, **When** a doctor saves it with a test name and a recorded time, **Then** it is stored and returned in full.
3. **Given** a line or bar chart with no values, a radar chart with fewer than three axes, a blank label, a duplicate label within one chart, a non-numeric value, a reference band whose lower bound exceeds its upper bound, a line chart with two points at the same instant, or a line chart with a point later than the chart's recorded time, **When** it is submitted, **Then** the whole chart is rejected with a localized validation message and nothing is stored.
4. **Given** a chart whose recorded time is in the future, or whose test name is missing, **When** it is submitted, **Then** it is rejected with a localized validation message and nothing is stored.
5. **Given** a chart with more data points than the configured maximum (default 500), or a unit label longer than 40 characters, **When** it is submitted, **Then** it is rejected with a localized validation message and nothing is stored.
6. **Given** a chart submitted with no unit, **When** it is otherwise valid, **Then** it is stored with no unit.
7. **Given** a patient with charts of more than one kind, **When** they request charts of one kind, **Then** only that kind is returned, newest recorded time first; requesting without a kind returns every kind.
8. **Given** a patient, **When** they request another patient's charts, **Then** the request is refused without disclosing whether charts exist.
9. **Given** a doctor who has treated the patient, **When** they request that patient's charts, **Then** they receive the full set, including charts recorded by other doctors.
10. **Given** a doctor who has never treated the patient, **When** they request that patient's charts, **Then** they receive only charts they themselves recorded; if they recorded none, the request is refused without disclosing whether charts exist.
11. **Given** an administrator, **When** they request any patient's charts, **Then** the full set is returned.
12. **Given** a receptionist, **When** they try to save or read a patient's charts, **Then** the attempt is refused without disclosing whether charts exist.
13. **Given** a patient, **When** they try to save a chart, **Then** the attempt is refused and nothing is stored.
14. **Given** a stored chart, **When** anyone tries to change or delete it, **Then** the attempt is rejected; a correction is made by recording a new chart.

---

### Edge Cases

- What happens when an upload permission expires mid-transfer? The file is not accepted, confirmation fails, and staff must request a new permission, which creates a new file identity.
- What happens when a radiology file is uploaded and never attached? It remains in private storage, appears on no patient's radiology list, and cannot be downloaded through this feature. Removing such files is out of scope.
- What happens when a lab-test file is uploaded? It can be confirmed the same way as a radiology file, and it cannot be attached as a scan or downloaded through a clinical list in this phase.
- What happens when the display name is empty or only path characters? The request is rejected with a localized validation message; the system does not invent a name from the file identity.
- What happens when a doctor who recorded a scan later leaves the practice? The record, impression history, and file remain, still attributed to them; only their ability to record new ones is removed.
- What happens when a patient has scans from more than one doctor? Authorized readers see them in one list, newest first, regardless of who recorded them.
- What happens when an impression is cleared? Clearing is treated as a replacement: the empty impression is what readers see, and the previous text stays in the history.
- What happens when a download link is copied and reused by someone who was never authorized? The link works until it expires, because it was issued to an authorized reader; links are therefore short-lived and never stored. Issuing a link to an unauthorized reader is refused before any link exists.
- What happens when the same test is recorded twice? Both charts are kept. Charts are a history of results, not a single current value.
- What happens when two points on one line chart fall at the same instant? The chart is rejected with a localized validation message and nothing is stored. Point times are a date and time in the clinic's timezone, not a calendar date alone.
- What happens when a line-chart point is later than the chart's recorded time, including a point still in the future? The chart is rejected with a localized validation message and nothing is stored. A point at the same instant as the recorded time is allowed.
- What happens when a reference band is omitted? The chart is stored without one. A band is optional on every chart kind; when supplied, its lower bound must be less than or equal to its upper bound.
- What happens when storage cannot be reached to confirm a file or to issue a download link? The request fails with a localized unavailable message, and no radiology record is created or altered.

## Requirements *(mandatory)*

### Functional Requirements

#### File upload

- **FR-001**: A doctor or an administrator MUST be able to request an upload permission for any existing patient. A receptionist MUST be able to request one only for a patient who has at least one non-cancelled appointment at a clinic that receptionist is assigned to. A patient MUST NOT be able to request an upload permission.
- **FR-002**: Each upload permission MUST name a category of either radiology or lab test, a file type of JPEG, PNG, or PDF, and a size greater than zero and no larger than a configurable maximum defaulting to 50 megabytes. Any other category, type, or size MUST be rejected with a localized message and MUST NOT yield a permission.
- **FR-003**: The file type MUST be taken from the declared type. The caller's display name MUST NOT be used to decide the type or the stored identity.
- **FR-004**: Every granted permission MUST expire a configurable time after it is issued, defaulting to 15 minutes, MUST apply only to the declared type and size, and MUST refer to a new system-generated file identity. An upload that differs in type or size, or that arrives after expiry, MUST be rejected and MUST NOT be confirmable as stored.
- **FR-005**: The system-generated file identity MUST encode the category and the patient, MUST NOT contain the caller's display name, and MUST be unique for every permission issued.
- **FR-006**: The caller MUST supply a display name when requesting an upload permission and when attaching a radiology record. The system MUST remove folder separators and control characters, MUST reject a name that is empty after cleaning or longer than 255 characters with a localized validation message, and MUST return the cleaned label with the upload permission. That label MUST NOT be stored at permission time. It MUST be stored only as the display name on the radiology record at attachment, using the cleaned name supplied then. A lab-test upload MUST NOT cause a display name to be stored.
- **FR-007**: A doctor or an administrator MUST be able to confirm a file for any existing patient. A receptionist MUST be able to confirm a file only for a patient who has at least one non-cancelled appointment at a clinic that receptionist is assigned to. Every other requester MUST be refused without revealing whether the file exists. Confirmation MUST succeed only when the file exists and its type and size match what was authorized. For an allowed requester, a missing file MUST yield a localized not-found message and a type or size mismatch MUST yield a localized mismatch message.
- **FR-008**: The clinic system MUST NOT accept or store file contents itself. Files MUST go directly from the sender to private storage under a permission the clinic system issued.
- **FR-009**: Stored files MUST NOT be publicly listable or downloadable except through a download link this feature issues to an authorized reader of a radiology record.
- **FR-010**: When configured for production use, the system MUST refuse to start if storage is set to the provider's publicly documented default credentials.

#### Radiology records

- **FR-011**: A doctor or an administrator MUST be able to attach one radiology record to one confirmed radiology file for the same patient. Patients and receptionists MUST NOT be able to attach records.
- **FR-012**: Attachment MUST succeed only when the file identity is a radiology file for that same patient, the file exists, and the stored type and size match the values submitted with the attachment. A lab-test file, a file for another patient, a missing file, or a mismatch MUST be rejected with a localized message and MUST leave no record.
- **FR-013**: A file identity MUST have at most one radiology record. A second attachment MUST be rejected with a localized message. Simultaneous attachments of the same file MUST result in exactly one record.
- **FR-014**: A radiology record MUST capture the patient, the recording doctor (or the acting administrator), the scan type, the body part, the display name, the file type, the file size, the status, an optional impression, and the time it was recorded.
- **FR-015**: Scan type MUST be one of X-ray, MRI, CT scan, or ultrasound. Body part MUST be required text of 1 to 100 characters. Impression MUST be optional and at most 4,000 characters. Invalid values MUST reject the whole attachment with a localized validation message.
- **FR-016**: A new radiology record MUST start as available. The recording doctor or an administrator MUST be able to archive it and later restore it to available. Archiving MUST NOT hide the record from authorized lists and MUST NOT prevent download.
- **FR-017**: The recording doctor or an administrator MUST be able to replace the impression at any time. Each replacement MUST keep the previous impression with its author and time. Impressions MUST NOT be discarded without that history. No other field of a radiology record may be edited, and radiology records MUST NOT be deletable.
- **FR-018**: A patient MUST be able to list their own radiology records, newest first. An administrator MUST be able to list any patient's records. A doctor who has treated the patient MUST be able to list all of that patient's records. A doctor who has not treated the patient MUST be able to list only records they recorded, and MUST be refused when they recorded none. Receptionists and every other requester MUST be refused.
- **FR-019**: Unauthorized radiology reads MUST be refused without revealing whether the patient or the record exists.
- **FR-020**: Each radiology record returned to an authorized reader MUST include a newly issued download link that expires a configurable time after issue, defaulting to 15 minutes, and that yields the original file until it expires. The downloaded file MUST carry the cleaned display name stored on that radiology record, not the system-generated file identity. Download links MUST NOT be stored on the record. An archived record MUST still receive a working link.
- **FR-021**: A patient with no radiology records MUST receive an empty list rather than an error.
- **FR-022**: Radiology lists MUST be paginated with a default page size of 20 and a hard maximum of 100, MUST report the total number of matching records, and MUST reject a requested page size above the maximum with a localized validation message.

#### Diagnostic diagrams

- **FR-023**: A doctor or an administrator MUST be able to record a diagnostic diagram for any existing patient. Patients and receptionists MUST NOT be able to record diagrams.
- **FR-024**: A diagram MUST name the test, the chart kind (line, bar, or radar), the time the result was recorded, and the dataset. The recorded time MUST NOT be in the future. The test name MUST be required and at most 120 characters. A diagram MAY carry one unit label for the whole chart. The unit MUST be plain text of at most 40 characters after trimming. A blank unit MUST be stored as no unit. A unit longer than 40 characters MUST reject the whole diagram with a localized validation message.
- **FR-025**: A line chart MUST contain one or more points, each with a date and time and a finite number, and MAY carry one reference band for the series. Each point's date and time MUST be at or before the chart's recorded time; a later point MUST reject the whole chart with a localized validation message. Two points in one line chart MUST NOT share the same instant; a duplicate instant MUST reject the whole chart with a localized validation message. A bar chart MUST contain one or more bars, each with a non-empty label and a finite number, and MAY carry a reference band on each bar. A radar chart MUST contain at least three axes, each with a non-empty label and a finite number, and MAY carry a reference band on each axis.
- **FR-026**: Labels within one chart MUST be unique and at most 80 characters. A reference band, when present, MUST have a lower bound less than or equal to its upper bound. A chart MUST contain at most a configurable maximum of points, defaulting to 500.
- **FR-027**: A diagram that violates any rule in FR-024, FR-025, or FR-026 MUST be rejected in full with a localized validation message. No partial diagram may be stored.
- **FR-028**: Diagrams MUST be immutable once stored. Changes and deletions MUST be rejected. A corrected result MUST be recorded as a new diagram. A patient MAY have any number of diagrams, including more than one for the same test.
- **FR-029**: A patient MUST be able to read their own diagrams. An administrator MUST be able to read any patient's diagrams. A doctor who has treated the patient MUST be able to read all of that patient's diagrams. A doctor who has not treated the patient MUST be able to read only diagrams they recorded, and MUST be refused when they recorded none. Receptionists and every other requester MUST be refused. Unauthorized reads MUST NOT reveal whether diagrams exist.
- **FR-030**: Diagram reads MUST support an optional filter by chart kind and MUST return matching diagrams newest recorded time first. Omitting the filter MUST return every kind. Points inside a returned line chart MUST be ordered oldest first, regardless of the order in which they were submitted.
- **FR-031**: Diagram lists MUST be paginated with a default page size of 20 and a hard maximum of 100, MUST report the total count, and MUST reject a requested page size above the maximum with a localized validation message. A patient with no diagrams MUST receive an empty list rather than an error.

#### Cross-cutting

- **FR-032**: All validation, mismatch, not-found, conflict, forbidden, and unavailable messages introduced by this feature MUST be keyed and available in both English and Arabic, resolved per the requester's language preference.
- **FR-033**: Recorded times on radiology records and diagnostic diagrams, and each line-chart point time, MUST be interpreted in the clinic's fixed local timezone and returned unambiguously. Permission and download-link expiry MUST be an absolute instant, independent of timezone display.
- **FR-034**: Every read of a radiology record or diagnostic diagram — granted or refused — MUST be recorded in the same clinical access audit trail defined for medical history, naming the requester, the patient, what was requested, the outcome, and the time, readable only by administrators. A patient reading their own radiology or diagrams MUST NOT generate an entry. Every refused read MUST be recorded. Audit entries for this feature follow the same immutability and retention rules as medical-history audit entries.
- **FR-035**: If private storage cannot be reached to confirm a file or to issue a download link, the operation MUST fail with a localized unavailable message and MUST NOT create or modify a radiology record.

### Key Entities *(include if feature involves data)*

- **Upload Permission**: A short-lived authorization for one staff member to place one file directly into private storage — the patient, the category (radiology or lab test), the allowed file type, the allowed size, the expiry instant, and the system-generated file identity. The response includes the cleaned display name, which is not stored on the permission. Not itself a clinical record.
- **Stored File**: A file held in private storage under a system-generated identity. Carries its category, patient, type, and size. The caller's display name is not part of the identity and is not stored with the file. Lab-test files and unattached radiology files have no clinical record and no stored display name in this phase.
- **Radiology Record**: The clinical account of one radiology file for one patient — scan type, body part, display name, file type, file size, status (available or archived), optional impression, recording clinician, and recorded time. Bound to exactly one stored radiology file.
- **Impression Revision**: A retained previous impression on a radiology record, with the author and time of the replacement.
- **Diagnostic Diagram**: An immutable set of chart numbers for one patient — test name, chart kind (line, bar, or radar), dataset, optional reference bands, an optional unit label for the whole chart, recording clinician, and the time the result was recorded.
- **Download Link**: A temporary, non-stored means for an authorized reader to retrieve one radiology file under that record's cleaned display name, expiring 15 minutes after it is issued.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A staff member can request an upload permission, send an allowed file of 10 megabytes or less, and receive a successful confirmation in under 1 minute.
- **SC-002**: 100% of requests for a disallowed file type, an empty file, or a file above the size limit are rejected before any permission is issued.
- **SC-003**: 100% of uploads whose type or size differs from the permission fail confirmation, and 0% of those uploads become a radiology record.
- **SC-004**: 0% of radiology records reference a missing file, a lab-test file, a file for a different patient, or a file whose type or size does not match the record.
- **SC-005**: Under two simultaneous attachments of the same file, exactly one radiology record is stored.
- **SC-006**: 0% of attempts by a patient, a receptionist, or a doctor who neither treated the patient nor authored the item succeed in reading another person's radiology records or diagnostic diagrams.
- **SC-007**: An authorized reader receives a working download link with the radiology list in under 3 seconds, and 100% of those links stop working within 15 minutes of issue and are not kept on the stored record.
- **SC-008**: A patient with 5 years of scans can page through their full radiology list, and a patient with 5 years of charts can page through their diagrams, with every page returning in under 3 seconds.
- **SC-009**: 100% of invalid diagnostic diagrams are rejected with nothing stored, verified across empty series, short radar charts, duplicate labels, duplicate line-chart instants, points later than the chart's recorded time, inverted reference bands, future recorded times, over-long unit labels, and over-limit datasets.
- **SC-010**: 100% of impression replacements retain the previous text, so replaying a record's impression history reconstructs every impression it has held.
- **SC-011**: 100% of user-facing messages introduced by this feature are available in both English and Arabic.
- **SC-012**: 100% of auditable radiology and diagram reads — every refused attempt and every granted read other than a patient reading their own data — produce exactly one audit entry, and patient self-reads produce none.

## Assumptions

- Authentication, the four roles, receptionist clinic assignments, clinics, appointments, and the clinical access audit trail from earlier phases are already in place and reused unchanged.
- "Treating doctor" has the same meaning as in the clinical-records feature: a doctor with at least one non-cancelled appointment with that patient.
- A doctor or administrator may upload and attach radiology for any existing patient, because imaging often arrives before or outside that doctor's own visits. Read access stays narrower, as specified in FR-018 and FR-029.
- A receptionist may upload and confirm files only for patients who already have a non-cancelled appointment at one of their clinics. Receptionists do not attach scans, do not read radiology, and do not read or write diagrams. Patients cannot confirm files.
- Patients never upload files, never attach records, and never author diagrams in this phase.
- Allowed files are JPEG, PNG, and PDF only. The size limit defaults to 50 megabytes and is configurable per deployment. DICOM, other image types, archives, and files over the limit are out of scope.
- Upload permissions and download links both default to a 15-minute lifetime, configurable per deployment.
- The clinic system never receives the file itself. Files live in private storage operated for the clinic. Choosing the storage product and how the store is deployed are planning decisions. Files are not publicly listable.
- The cleaned display name is returned with the upload permission and stored only on the radiology record at attachment. Lab-test files and unattached radiology files have no stored display name in this phase.
- The lab-test category exists so a file can be stored and confirmed, ready for a later feature. This phase does not attach, list, or download lab-test files, and does not define a lab-result record.
- Unattached files, including expired permissions that never received a file, are not cleaned up in this phase. No one can download them through this feature.
- One radiology record refers to one file. A study with several images is several records. Deleting a file from storage, thumbnails, and image processing are out of scope.
- Scan types are the fixed set X-ray, MRI, CT scan, and ultrasound. Body part is free text. Impression notes are free text with a retained replacement history. A second clinician's countersignature is out of scope.
- Diagnostic diagrams are patient-level, not tied to an appointment or a radiology record. They are immutable. The product stores the numbers for a screen to draw; it does not render images.
- Chart kinds are line, bar, and radar only. A diagram holds at most 500 points by default, configurable per deployment. Reference bands are optional. One optional plain-text unit applies to the whole chart; per-point units and a coded unit catalog are out of scope. Each line-chart point is a date and time in the clinic's timezone, at or before the chart's recorded time, and instants within one chart are unique. A line chart is read back oldest point first. The list of charts remains newest recorded time first.
- Whoever holds a download link can use it until it expires. Links are issued only to authorized readers, expire quickly, and are never stored. The file name on download is the cleaned display name stored on the radiology record.
- Clinical retention matches the medical-record rule: radiology records, impression history, and diagnostic diagrams are never hard-deleted by this feature. Audit entries follow the existing retention rule.
- Billing, radiology worklists, modality work orders, and external imaging-network exchange are out of scope.
