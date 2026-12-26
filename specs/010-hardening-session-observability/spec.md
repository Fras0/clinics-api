# Feature Specification: Clinic Hardening, Session Security & Multi-Copy Observability

**Feature Branch**: `010-hardening-session-observability`

**Created**: 2026-12-26

**Status**: Draft

**Input**: User description: "Harden the running clinic system for real clinic use: sign-out must end the whole session including renewal; suspended or missing accounts must not keep calling protected work or renewing; a doctor may upload files, attach radiology, or write diagnostic charts only for a patient they treat, unless the caller is an administrator; production must refuse weak session secrets and must not publish the API catalog by default; every request must be followable across several running copies through structured logs, a request identifier, separate live and ready probes, and shared measurements and traces; background jobs and clinical-audit retention must stay correct when more than one copy is running."

## Clarifications

### Session 2026-12-26

- Q: After a suspended account is made active again, may that person’s previously issued session credentials work, or must they sign in again? → A: Suspension ends every session of that account. After reactivation, old access and renewal credentials stay unusable. The person must sign in again.
- Q: When an administrator lists the clinical-access audit trail, must that listing itself be stored as a clinical-access audit entry? → A: No. Listing the trail does not write a clinical-access audit entry.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign-out ends the whole session (Priority: P1)

A staff member finishes work on a shared clinic workstation and signs out. Sign-out must mean the session is over, not merely that the short-lived access credential stopped working. After sign-out, the access credential they just used is refused, any earlier access credential from the same session is refused, and the renewal credential can no longer mint a new pair. A stolen renewal credential left on that workstation cannot reopen the session. If the same person is signed in on a second device, that other session keeps working.

**Why this priority**: Shared clinic workstations and stolen seven-day renewal credentials are the immediate session risk. Earlier sign-out left the renewal lineage alive, so logout on a shared desk did not actually end the session.

**Independent Test**: Can be fully tested by signing in, signing out, then trying the old access credential and the old renewal credential; both must fail. A second independent session for the same account must still succeed.

**Acceptance Scenarios**:

1. **Given** an authenticated session, **When** the user signs out, **Then** the presented access credential is refused on every later protected request, including on every running copy of the clinic system, and that refusal takes effect within 1 second of sign-out completing.
2. **Given** a session that has already been renewed at least once, **When** the user signs out with the newest access credential, **Then** every still-unexpired access credential from that same session is refused.
3. **Given** a completed sign-out, **When** the client presents the renewal credential from that session, **Then** renewal is refused with the same generic localized invalid-renewal result already used for a bad renewal, and no new credential pair is issued.
4. **Given** one account signed in on two independent sessions, **When** the user signs out of one session, **Then** the other session continues to accept its own access and renewal credentials.
5. **Given** a sign-out that has completed, **When** the old access or renewal credential is presented after a restart of the clinic system, **Then** the refusal still holds until those credentials would have expired anyway.
6. **Given** a sign-out attempt that presents an already-invalid, expired, or revoked access credential, **When** it is processed, **Then** it is refused with the standard unauthorized result, matching the existing sign-out rule that a valid access credential is required.

---

### User Story 2 - A suspended or missing account cannot keep a session (Priority: P1)

An administrator suspends an account, or an account is removed. From that moment the person must not keep using a still-unexpired access credential, and they must not renew. Suspension ends every session of that account: after the account is made active again, the old access and renewal credentials stay unusable, and the person must sign in again. Every protected request re-checks the live account: it must still exist, still be active, and still hold the same role the credential claims. A credential signed with a method the clinic system does not use is refused the same way as any other invalid credential.

**Why this priority**: Sign-in already rejects a suspended account, but a session issued before suspension can currently continue until the access credential expires, and renewal currently skips the status check. A clinic cannot treat suspension as real until existing sessions stop, including after the account is later reactivated.

**Independent Test**: Can be fully tested by signing in, suspending the account, then calling a protected capability and attempting renewal; both must fail. Reactivating the account must still refuse those old credentials. A still-active account with a valid session that was never suspended must continue to succeed.

**Acceptance Scenarios**:

1. **Given** a signed-in account that is then suspended, **When** the existing access credential is presented to a protected capability, **Then** the request is refused with the same generic localized unauthorized result used for any other invalid session, and no business data is returned.
2. **Given** a signed-in account that is then suspended, **When** the client presents that session's renewal credential, **Then** renewal is refused, no new pair is issued, and the session lineage is ended so later renewal attempts also fail.
3. **Given** an access credential whose account no longer exists, **When** it is presented to a protected capability, **Then** the request is refused as unauthorized.
4. **Given** an access credential whose claimed role no longer matches the live account role, **When** it is presented to a protected capability, **Then** the request is refused as unauthorized until the person signs in again.
5. **Given** an active account with a valid, unrevoked access credential, **When** they call a protected capability their role allows, **Then** the request proceeds as already specified.
6. **Given** a credential signed with a method other than the one the clinic system uses to issue credentials, **When** it is presented, **Then** it is refused as unauthorized.
7. **Given** a suspended account, **When** the person tries to sign in, **Then** sign-in still fails with the existing generic refusal.
8. **Given** a signed-in account with two independent sessions that is then suspended, **When** either session's access or renewal credential is presented, **Then** both sessions are refused.
9. **Given** an account that was suspended and is later made active again, **When** a still-unexpired access or renewal credential issued before that reactivation is presented, **Then** the credential is refused and the person must sign in again to obtain a new session.
10. **Given** an account that was suspended and reactivated with no request arriving while it was suspended, **When** a credential issued before reactivation is presented, **Then** that credential is still refused.

---

### User Story 3 - Doctors write clinical files and charts only for patients they treat (Priority: P1)

A doctor adding a scan, confirming an upload, attaching radiology, or recording a diagnostic chart may do so only for a patient they treat. A treating relationship is a non-cancelled appointment pairing that doctor with that patient. An administrator may still do these writes for any existing patient. A receptionist keeps the existing rule: they may request and confirm an upload only when the patient has a non-cancelled appointment at a clinic that receptionist is assigned to. A doctor who has never treated the patient is refused without being told whether the patient exists, and no new clinical object is created. After this change, a doctor can no longer author a radiology record or chart for an untreated patient and then read it back as its author.

**Why this priority**: Medical-record writes already require the appointment doctor, but file upload, upload confirmation, radiology attachment, and chart creation currently allow any doctor to write for any patient. That is a patient-privacy gap.

**Independent Test**: Can be fully tested by using two doctors and one patient who has a non-cancelled appointment with only the first doctor: the treating doctor succeeds at upload, confirm, attach, and chart create; the other doctor is refused and creates nothing; an administrator still succeeds.

**Acceptance Scenarios**:

1. **Given** a doctor and a patient who share at least one non-cancelled appointment, **When** that doctor requests an upload permission, confirms the file, attaches a radiology record, or creates a diagnostic chart for that patient, **Then** each of those writes is allowed on the same terms already specified for an authorized writer.
2. **Given** a doctor and a patient who have never shared a non-cancelled appointment, **When** that doctor requests an upload permission, confirms a file, attaches radiology, or creates a diagnostic chart for that patient, **Then** each attempt is refused with the same not-found style refusal already used when a caller is outside storage scope, the refusal does not reveal whether the patient exists, and no permission, file confirmation, radiology record, or chart is created.
3. **Given** a doctor whose only appointments with the patient are cancelled, **When** they attempt any of those four writes, **Then** the attempt is refused on the same terms as an untreated doctor.
4. **Given** an administrator and any existing patient, **When** the administrator performs those writes, **Then** they remain allowed.
5. **Given** a receptionist assigned to a clinic where the patient has a non-cancelled appointment, **When** they request or confirm an upload, **Then** the existing receptionist rule still allows it. **When** the patient has no such appointment, **Then** the receptionist is still refused.
6. **Given** a patient, **When** they attempt any of those writes, **Then** they are still refused.
7. **Given** a doctor who was refused a radiology attach or chart create for an untreated patient, **When** they later try to read radiology or charts for that patient, **Then** they still cannot read records they did not author and do not treat.

---

### User Story 4 - Confirmed files must be the type they claim (Priority: P2)

Staff send a file straight to private storage under a permission that names JPEG, PNG, or PDF. Confirmation and radiology attachment must check the stored bytes, not only the declared type and size. A text file renamed to look like a JPEG must not be confirmed or attached as a scan. The clinic system still never holds the complete file; it inspects only the leading bytes needed to recognise the allowed types.

**Why this priority**: Type and size are currently declared and signed, but the stored bytes are never inspected. A renamed file can enter the clinical store as a scan.

**Independent Test**: Can be fully tested by uploading real JPEG bytes declared as JPEG and confirming success, then uploading text bytes declared as JPEG and confirming a localized mismatch with no successful confirmation or attachment.

**Acceptance Scenarios**:

1. **Given** a permission for JPEG, PNG, or PDF, **When** the stored file's leading bytes match that declared type and the size matches, **Then** confirmation succeeds as already specified.
2. **Given** a permission that declared JPEG, PNG, or PDF, **When** the stored file's leading bytes do not match that type, **Then** confirmation fails with the existing localized upload-mismatch result and the file is not treated as confirmed.
3. **Given** a stored radiology file whose leading bytes do not match the declared type, **When** a doctor or administrator tries to attach it, **Then** attachment fails with the same localized mismatch result and no radiology record is stored.
4. **Given** a file whose declared type, size, and leading bytes all match, **When** an authorized writer attaches it as radiology, **Then** attachment succeeds as already specified.
5. **Given** any confirmation or attachment check, **When** the clinic system inspects the file, **Then** it reads only a short leading portion and does not load the complete file into the clinic system.

---

### User Story 5 - Production starts only with safe settings (Priority: P2)

An operator preparing a production deployment must not be able to start the clinic system with the publicly documented example session secrets, with the same secret used for both access and renewal, or with the file store's publicly documented default credentials. Production does not publish the interactive API catalog unless the operator explicitly turns it on. Local development may keep the catalog on. Responses carry standard browser security headers. The production package runs the clinic process without administrator privileges on the host, and the short-lived memory store is not published outside the package and requires a password in production.

**Why this priority**: Weak secrets, a published catalog, and a privileged process are deploy-time risks. They do not block a local demonstration, but a clinic production start must refuse them.

**Independent Test**: Can be fully tested by starting production with example secrets and confirming the system refuses to run; starting with distinct non-example secrets and confirming it runs with the catalog off; requesting the catalog and receiving the existing localized not-found result; and confirming a local development start may still publish the catalog.

**Acceptance Scenarios**:

1. **Given** production settings whose access secret and renewal secret are identical, **When** the clinic system starts, **Then** it refuses to run and reports the configuration problem.
2. **Given** production settings that still use either publicly documented example session secret, **When** the clinic system starts, **Then** it refuses to run.
3. **Given** production settings that still use the file store's publicly documented default credentials, **When** the clinic system starts, **Then** it still refuses to run, as already specified.
4. **Given** production settings with distinct non-example secrets and no explicit catalog setting, **When** the clinic system starts, **Then** it runs and the interactive catalog is not available.
5. **Given** a production deployment that explicitly turns the catalog on, **When** an integrator opens it, **Then** the catalog behaves as already specified.
6. **Given** a local development start with no catalog setting, **When** an integrator opens the catalog, **Then** it remains available.
7. **Given** a running clinic system, **When** any response is returned, **Then** it includes the standard browser security headers for that response.
8. **Given** the production package, **When** it is running, **Then** the clinic process does not run as the host administrator, the short-lived memory store is not reachable from outside the package, and that store requires a password supplied from the environment.
9. **Given** any environment, **When** the access secret and renewal secret are identical, **Then** startup refuses to run, including outside production.

---

### User Story 6 - Follow one request across several running copies (Priority: P2)

An operator running more than one copy of the clinic system needs to follow a single request from the caller's first contact to the outcome, even when later work lands on a different copy. Every request receives a request identifier: the caller's value when it is valid, otherwise a newly generated one. The same identifier is returned to the caller and appears on every operational log line for that request. Logs are structured, written where a shared collector can gather them, and never contain passwords, raw credentials, clinical notes, diagnoses, prescription text, or file bytes. Operators also get two probes: one that only says the process is alive, and one that says the copy is ready for traffic. The existing combined health report remains for compatibility. Readiness requires the relational store and the short-lived memory store, because booking, session revocation, and request limits depend on them.

**Why this priority**: Several copies already share stores, but a request cannot currently be joined across those copies, and orchestrators cannot tell "process up" from "ready for traffic".

**Independent Test**: Can be fully tested by sending a request with a valid identifier and confirming it is echoed and present on that request's logs; sending a request with no identifier and confirming one is generated; calling the live probe while the process is up; and calling the ready probe while the relational store or memory store is unavailable and confirming the copy is not ready.

**Acceptance Scenarios**:

1. **Given** a caller who sends a valid request identifier, **When** the clinic system handles the request, **Then** the same identifier is returned to the caller and appears on every operational log line for that request.
2. **Given** a caller who sends no request identifier, or an invalid one, **When** the clinic system handles the request, **Then** it generates a new identifier, returns it, and uses it on that request's log lines.
3. **Given** two running copies of the clinic system, **When** an operator searches shared logs for one request identifier, **Then** they can find the log lines for that request regardless of which copy handled it.
4. **Given** any completed request, **When** its completion is logged, **Then** the log records the time, severity, service identity, copy identity, environment, request identifier, method, route, outcome status, and duration, plus the account, session, and credential identifiers when those are known.
5. **Given** an authentication, request-limit, dependency, or background-job outcome, **When** it is logged, **Then** the entry uses the same structured shape and names the kind of event.
6. **Given** operational logs, **When** an operator inspects them, **Then** they never contain passwords, raw access credentials, raw renewal credentials, clinical notes, diagnoses, prescription text, or file bytes.
7. **Given** a running copy, **When** the live probe is called, **Then** it reports that the process is up and does not depend on the relational store, memory store, or file store.
8. **Given** a running copy whose relational store is unreachable, **When** the ready probe is called, **Then** the copy reports not ready.
9. **Given** a running copy whose short-lived memory store is unreachable, **When** the ready probe is called, **Then** the copy reports not ready.
10. **Given** a running copy whose relational store and memory store are both reachable, **When** the ready probe is called, **Then** the copy reports ready.
11. **Given** the existing combined health report, **When** it is called, **Then** it continues to report the health states already defined.
12. **Given** the production package, **When** it decides whether a copy may receive traffic, **Then** it uses the ready probe, not the live probe.
13. **Given** any of the live, ready, or combined health probes, **When** they are called, **Then** they remain public and are not refused for exceeding a request limit.

---

### User Story 7 - Administrators review clinical access records, and old records expire (Priority: P3)

An administrator investigating who looked at a patient's clinical data can list the existing clinical-access audit trail, filtered by patient, requester, resource, outcome, and time range, and paged so a long trail remains usable. Doctors, receptionists, and patients cannot list that trail. The listing never includes clinical note text. Listing the trail does not itself write a new clinical-access audit entry. Entries older than the configured retention period, defaulting to the seven years already specified, are deleted by a background job.

**Why this priority**: Clinical reads already write an audit trail that administrators are supposed to be able to read, and a retention period was already chosen, but there is currently no administrator listing and no retention job. This completes that earlier promise.

**Independent Test**: Can be fully tested by generating granted and refused clinical accesses, listing them as an administrator with a filter, confirming a non-administrator is refused, confirming the listing contains no clinical note text, confirming the listing itself adds no new clinical-access audit entry, and confirming a retention run deletes only entries older than the configured period.

**Acceptance Scenarios**:

1. **Given** an administrator and existing clinical-access audit entries, **When** they request the listing, **Then** they receive a paged list of granted and refused entries naming the requester, the patient, the resource, the outcome, and the time.
2. **Given** an administrator, **When** they filter the listing by patient, requester, resource, outcome, or time range, **Then** only matching entries are returned.
3. **Given** a doctor, receptionist, or patient, **When** they request the audit listing, **Then** the request is refused as forbidden and no audit entries are returned.
4. **Given** any audit listing result, **When** an administrator reads it, **Then** it never includes clinical note text, diagnoses, prescription text, or file bytes.
5. **Given** audit entries older than the configured retention period and newer entries, **When** the retention job runs, **Then** only the older entries are deleted and the newer entries remain.
6. **Given** a deployment that has configured a different retention period, **When** the retention job runs, **Then** that configured period is used in place of the seven-year default.
7. **Given** an administrator listing the clinical-access audit trail, **When** the listing succeeds or is refused, **Then** that listing does not create a new clinical-access audit entry.

---

### User Story 8 - Background jobs run on one copy at a time (Priority: P3)

When several copies of the clinic system are running, the follow-up reminder scan and the clinical-audit retention job must not all run at once. Each job takes a shared lock. If another copy already holds the lock, this copy skips the run and records that it skipped. If the shared lock cannot be taken because the memory store is unavailable, the copy skips the job rather than running it unlocked on every copy. The existing uniqueness rule for a due reminder remains the last defence if two scans still overlap.

**Why this priority**: Duplicate reminder rows are mostly absorbed today, but every copy still scans, and retention does not yet exist. Multi-copy operation needs one runner at a time.

**Independent Test**: Can be fully tested by starting two copies, triggering overlapping reminder scans, and confirming only one due-reminder record is created; then making the memory store unavailable and confirming a copy skips the job instead of running it.

**Acceptance Scenarios**:

1. **Given** two running copies and a due follow-up reminder, **When** both copies reach the reminder scan at the same time, **Then** only one copy performs the scan and exactly one due-reminder record is stored.
2. **Given** a copy that finds the reminder or retention lock already held, **When** the scheduled run starts, **Then** that copy skips the work and records a structured skip event.
3. **Given** a copy that cannot take the lock because the short-lived memory store is unavailable, **When** the scheduled run starts, **Then** that copy skips the work, records that the lock was unavailable, and does not run the job unlocked.
4. **Given** two overlapping reminder scans that still both start, **When** they try to store the same due reminder, **Then** the existing uniqueness rule still keeps a single due-reminder record.
5. **Given** only one running copy, **When** a scheduled reminder or retention run starts and the lock is free, **Then** that copy performs the job.

---

### User Story 9 - Shared measurements and traces join the same request (Priority: P3)

An operator who already follows request identifiers in logs can also send measurements and traces to a collector that lives outside this clinic repository. Traces cover incoming requests and the clinic system's calls to its relational store, short-lived memory store, and private file store. Each trace carries the same request identifier used in the logs, so a slow or failing request can be followed from the log line to the trace. The clinic repository does not ship the collector, dashboards, or log store.

**Why this priority**: Logs and request identifiers make a first multi-copy investigation possible. Shared traces and measurements complete the observability story once those join fields already exist.

**Independent Test**: Can be fully tested by handling a request with tracing export configured, confirming a trace exists for that request, and confirming the trace carries the same request identifier returned to the caller. With export left unconfigured, clinic requests still succeed.

**Acceptance Scenarios**:

1. **Given** a deployment that has configured an external collector address, **When** a request is handled, **Then** a trace for that request is exported and carries the same request identifier returned to the caller.
2. **Given** tracing export is configured, **When** the clinic system talks to the relational store, the short-lived memory store, or private file storage during a request, **Then** those dependency calls appear on the same request's trace.
3. **Given** tracing export is configured, **When** the clinic system handles requests, **Then** request measurements are exported to the same external collector.
4. **Given** a deployment that has not configured an external collector, **When** callers use the clinic system, **Then** requests still succeed and logs plus request identifiers still work.
5. **Given** this feature, **When** an operator looks for dashboards, a log store, or a trace store inside the clinic repository, **Then** those products are not shipped here.

---

### Edge Cases

- What happens when sign-out races with a protected request that already presented the same access credential? No request carrying that session's credentials completes successfully after the sign-out takes effect.
- What happens when a client renews after sign-out? Renewal is refused with the existing generic invalid-renewal result. The refusal does not reveal whether the session was signed out, replayed, or never existed.
- What happens when the short-lived memory store is unavailable during sign-out or during a later revocation check? The clinic system fails closed: sign-out does not report success unless the session is actually ended, and a protected request is refused rather than allowed.
- What happens when an account is suspended while a request is already in flight? The next protected request and any renewal are refused. A request that already passed the live-account check may finish; later requests cannot.
- What happens when a suspended account is made active again? Every access and renewal credential issued before that reactivation stays unusable, even if no request arrived while the account was suspended. The person must sign in again. Other accounts' sessions are unaffected.
- What happens when the relational store is unavailable during the live-account check? The protected request is refused. The clinic system does not fall back to trusting the credential's stored role or status.
- What happens when a doctor has a completed, non-cancelled appointment with the patient? That still counts as a treating relationship. Only cancelled appointments fail to create or keep the relationship.
- What happens when a doctor treated the patient in the past and the appointment was later cancelled? After cancellation, that appointment no longer grants write access. If no other non-cancelled appointment remains, the doctor is treated as untreated for these writes.
- What happens when an untreated doctor is refused a write? The refusal uses the existing not-found style used for storage scope, does not reveal whether the patient exists, and creates no row.
- What happens when a file's declared type and size match but the leading bytes do not? Confirmation and radiology attachment both fail with the existing localized mismatch result.
- What happens when a file is shorter than the leading-byte check needs? It cannot match JPEG, PNG, or PDF and is treated as a mismatch.
- What happens when production is started with valid secrets but the catalog is left unset? The catalog stays off. An operator who wants it in production must turn it on explicitly.
- What happens when a caller sends a request identifier that is empty, too long, or contains characters outside the allowed set? The clinic system ignores it and generates a new identifier.
- What happens when the live probe is called while the relational store is down? Liveness still reports that the process is up. Readiness reports not ready. Traffic control uses readiness.
- What happens when file storage is down? Readiness still follows the relational-store and memory-store rule. Upload and download failures remain visible on those operations, as already specified.
- What happens when a non-administrator guesses the audit listing? They receive a forbidden refusal and no entries.
- What happens when an administrator lists the clinical-access audit trail? The listing returns matching entries and does not write a new clinical-access audit entry. The administrator request may still appear in ordinary operational logs.
- What happens when retention and a new clinical access happen at the same time? An entry newer than the retention cutoff remains. An entry older than the cutoff may be deleted.
- What happens when two copies skip a job because the lock is held? Skipping is success for that copy. The copy that holds the lock performs the work.
- What happens when someone asks for lab-test attach, list, or download; administrator tools to create staff accounts; rewritten roadmap or README copy; in-repository dashboards; or a change of chart storage shape? Those remain outside this feature.

## Requirements *(mandatory)*

### Functional Requirements

#### Session sign-out

- **FR-001**: Sign-out MUST end the whole session lineage, not only the presented access credential. After sign-out, every still-unexpired access credential from that session MUST be refused on every running copy, and the session's renewal credential MUST NOT mint a new pair.
- **FR-002**: Sign-out MUST keep refusing the presented access credential until that credential's original expiry, matching the existing immediate-revocation rule, and MUST take effect within 1 second of sign-out completing.
- **FR-003**: Renewal after sign-out MUST return the existing generic localized invalid-renewal result and MUST NOT issue a new credential pair.
- **FR-004**: Sign-out of one session MUST NOT end any other independent session of the same account.
- **FR-005**: Session ending MUST remain enforced after a restart of the clinic system until the affected credentials would have expired anyway.
- **FR-006**: If the clinic system cannot record that a session has ended, sign-out MUST NOT report success, and later protected requests MUST fail closed rather than honour a credential that should have been refused.

#### Live account state

- **FR-007**: Every protected request MUST, after credential and revocation checks, confirm against the live account record that the account still exists, is active, and still holds the role claimed by the credential. A missing account, a non-active account, or a role mismatch MUST be refused with the same generic localized unauthorized result used for any other invalid session.
- **FR-008**: Renewal MUST apply the same live-account check before issuing a new pair. A suspended or missing account MUST NOT renew, and that session lineage MUST be ended.
- **FR-008a**: Suspension MUST end every session of that account. After the account is made active again, every access credential and renewal credential issued before that reactivation MUST remain unusable, including when no request arrived while the account was suspended. The person MUST sign in again to obtain a new session.
- **FR-009**: The live account record MUST remain the source of truth for status and role. A short-lived cache MAY be added later; this feature MUST NOT treat a cache as authoritative.
- **FR-010**: If the live account record cannot be read, the protected request MUST be refused. The clinic system MUST NOT honour a credential solely because it has not yet expired.
- **FR-011**: Credential verification MUST accept only the signing method the clinic system uses to issue credentials. A credential signed with any other method MUST be refused as unauthorized.

#### Doctor write scope

- **FR-012**: A doctor MUST be allowed to request an upload permission, confirm an upload, attach a radiology record, or create a diagnostic chart for a patient only when that doctor shares at least one non-cancelled appointment with that patient. An administrator MUST remain allowed to perform those writes for any existing patient.
- **FR-013**: A receptionist MUST keep the existing upload and confirm rule: allowed only when the patient has at least one non-cancelled appointment at a clinic that receptionist is assigned to.
- **FR-014**: A doctor who is outside that treating relationship MUST receive the same not-found style refusal already used when a caller is outside storage scope. The refusal MUST NOT reveal whether the patient exists, and MUST NOT create a permission, confirmation, radiology record, or chart.
- **FR-015**: After FR-012 is in force, a doctor MUST NOT be able to author a radiology record or diagnostic chart for an untreated patient and then read it back through an author-only read path.
- **FR-016**: Patient callers MUST remain unable to request uploads, confirm uploads, attach radiology, or create diagnostic charts.

#### Upload integrity

- **FR-017**: Upload confirmation MUST inspect the stored file's leading bytes and MUST succeed only when those bytes match the declared type of JPEG, PNG, or PDF, in addition to the existing type and size checks.
- **FR-018**: Radiology attachment MUST repeat that leading-byte check. A mismatch MUST use the existing localized upload-mismatch result and MUST NOT store a radiology record.
- **FR-019**: The clinic system MUST inspect only a short leading portion of the stored file and MUST NOT load the complete file in order to confirm or attach it.
- **FR-020**: JPEG, PNG, and PDF MUST each be recognised by that type's well-known leading signature. Any other leading bytes MUST be treated as a mismatch for the declared allowed type.

#### Production defaults and runtime

- **FR-021**: Startup MUST refuse to run when the access secret and the renewal secret are identical, in every environment.
- **FR-022**: When the clinic system is started for production, startup MUST refuse to run if either session secret is still the publicly documented example value.
- **FR-023**: Production MUST continue to refuse to run with the file store's publicly documented default credentials, as already specified.
- **FR-024**: In production, the interactive API catalog MUST be off unless the operator explicitly turns it on. Local development MAY keep the catalog on by default. When the catalog is off, requests for it MUST receive the existing localized not-found result, and every other operation MUST continue to behave as specified.
- **FR-025**: Every response MUST include standard browser security headers.
- **FR-026**: The production package MUST run the clinic process without host-administrator privileges. Schema application MUST remain an explicit operator command and MUST NOT run merely because the package started.
- **FR-027**: In the production package, the short-lived memory store MUST NOT be published outside the package and MUST require a password supplied from the environment.

#### Request identity, logs, and health

- **FR-028**: Every request MUST receive a request identifier. A valid identifier supplied by the caller MUST be reused. A missing or invalid identifier MUST be replaced with a newly generated unique identifier. The identifier used MUST be returned to the caller.
- **FR-029**: Every operational log line for a request MUST carry that request's identifier. Logs MUST be structured and written where a shared collector can gather every running copy. A copy MUST NOT rely on a local log file as the operational record.
- **FR-030**: A request-completion log MUST record time, severity, service identity, copy identity, environment, request identifier, method, route, outcome status, and duration, plus account, session, and credential identifiers when known. Authentication, request-limit, dependency, and background-job outcomes MUST use the same structured shape and MUST name the kind of event.
- **FR-031**: Operational logs MUST NOT contain passwords, raw access credentials, raw renewal credentials, clinical notes, diagnoses, prescription text, or file bytes.
- **FR-032**: The clinic system MUST expose a live probe that reports whether the process is up and MUST NOT check dependencies. It MUST expose a ready probe that reports ready only when the relational store is reachable and the short-lived memory store is reachable. The existing combined health report MUST remain available.
- **FR-033**: The production package MUST use the ready probe, not the live probe, to decide whether a copy may receive traffic.
- **FR-034**: Live, ready, and combined health probes MUST remain public and MUST NOT be refused for exceeding a request limit.

#### Clinical-access audit listing and retention

- **FR-035**: An administrator MUST be able to list clinical-access audit entries, paged, and filtered by patient, requester, resource, outcome, and time range. The listing MUST include granted and refused entries and MUST NOT include clinical note text, diagnoses, prescription text, or file bytes.
- **FR-035a**: Listing the clinical-access audit trail MUST NOT write a clinical-access audit entry, whether the listing succeeds or is refused.
- **FR-036**: A doctor, receptionist, or patient MUST NOT be able to list clinical-access audit entries. Such a request MUST be refused as forbidden.
- **FR-037**: A background retention job MUST delete clinical-access audit entries older than the configured retention period. The default MUST remain the seven years already specified. Newer entries MUST be kept.

#### Multi-copy background jobs

- **FR-038**: The follow-up reminder scan and the clinical-access retention job MUST each take a shared lock so that only one running copy performs the job at a time.
- **FR-039**: If the lock is already held, the copy MUST skip the run and MUST record a structured skip event.
- **FR-040**: If the shared lock cannot be taken because the short-lived memory store is unavailable, the copy MUST skip the job, MUST record that the lock was unavailable, and MUST NOT run the job unlocked.
- **FR-041**: The existing uniqueness rule for a due follow-up reminder MUST remain in force as the last defence if two scans still overlap.

#### Measurements and traces

- **FR-042**: When an external collector address is configured, the clinic system MUST export request traces and request measurements to that collector. Traces MUST cover incoming requests and calls to the relational store, short-lived memory store, and private file store, and MUST carry the same request identifier used in logs.
- **FR-043**: When no external collector address is configured, clinic requests MUST still succeed, and request identifiers plus structured logs MUST still work.
- **FR-044**: This feature MUST NOT ship a dashboard, log store, or trace store inside the clinic repository.

#### Cross-cutting

- **FR-045**: All new or changed user-facing refusals introduced by this feature MUST use the standard error shape and MUST be available in both English and Arabic, resolved per the requester's language preference.
- **FR-046**: This feature MUST NOT add lab-test attach, list, or download; MUST NOT add administrator tools to create doctor, receptionist, or administrator accounts; MUST NOT rewrite stale roadmap, package, or README copy as its purpose; MUST NOT change diagnostic-chart storage shape; and MUST NOT change earlier business behaviour except where this specification explicitly tightens session ending, live-account checks, doctor write scope, upload confirmation, production defaults, health probes, audit listing, retention, and multi-copy jobs.

### Key Entities *(include if feature involves data)*

- **Session Lineage**: The chain of access and renewal credentials descending from one sign-in. Sign-out ends the whole lineage. Other lineages of the same account stay independent.
- **Live Account Record**: The current account identity, role, and status. Status remains active or suspended. Protected requests and renewal trust this record over the credential's stored claims. Suspension ends every session of that account; reactivation does not revive credentials issued before the account became active again.
- **Treating Relationship**: A non-cancelled appointment pairing a doctor with a patient. It is the write-scope rule for that doctor's uploads, confirmations, radiology attachments, and diagnostic charts.
- **Stored File**: A private JPEG, PNG, or PDF whose declared type, declared size, and leading bytes must agree before confirmation or radiology attachment.
- **Request Identifier**: The value that joins one caller's request to its response, log lines, and optional trace across every running copy.
- **Clinical Access Audit Entry**: The existing record of a granted or refused clinical access, naming requester, patient, resource, outcome, and time. Administrators may list these entries. Entries expire after the retention period.
- **Health Probe**: A public check. Liveness reports process life. Readiness reports whether the copy may receive traffic. The combined report remains for compatibility.
- **Background Job Lock**: Short-lived shared state that lets only one running copy perform the reminder scan or the audit-retention job at a time.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: After sign-out, 0% of sampled attempts to reuse that session's access credential or renew with that session's renewal credential succeed, including on a second running copy and after a restart, for as long as those credentials would have remained unexpired.
- **SC-002**: After sign-out of one session, 100% of sampled requests on a second independent session of the same account still succeed when they would otherwise be allowed.
- **SC-003**: After an account is suspended, 100% of sampled protected requests that present a still-unexpired access credential from that account are refused, and 100% of sampled renewal attempts for that account are refused. After that account is made active again, 100% of sampled credentials issued before reactivation are still refused.
- **SC-004**: 100% of sampled credentials signed with a method other than the clinic system's issuing method are refused.
- **SC-005**: A treating doctor can complete upload, confirm, radiology attach, and chart create for their patient in 100% of sampled allowed attempts. A doctor with no non-cancelled appointment for that patient succeeds at 0% of those four writes, and 0 new clinical objects are created by those refused attempts.
- **SC-006**: An administrator still completes those writes for an existing patient in 100% of sampled allowed attempts. A receptionist with the existing clinic-appointment relationship still completes upload and confirm in 100% of sampled allowed attempts.
- **SC-007**: 100% of sampled files whose leading bytes do not match the declared JPEG, PNG, or PDF type fail confirmation and, when attachment is attempted, fail attachment, with the localized mismatch result. 100% of sampled files whose declared type, size, and leading bytes match can be confirmed.
- **SC-008**: 100% of production starts that use identical session secrets, publicly documented example session secrets, or publicly documented default file-store credentials fail to run. 100% of production starts with valid secrets and no explicit catalog setting leave the catalog unavailable.
- **SC-009**: 100% of sampled responses return a request identifier. When the caller supplied a valid identifier, 100% of those responses return that same value. An operator can find every sampled log line for one request identifier across two running copies.
- **SC-010**: 100% of sampled operational log lines inspected for this feature contain no password, raw credential, clinical note, diagnosis, prescription text, or file bytes.
- **SC-011**: The live probe reports the process up in 100% of sampled calls while the process is running, including when a dependency is down. The ready probe reports not ready in 100% of sampled calls while the relational store or the memory store is unreachable, and reports ready in 100% of sampled calls while both are reachable.
- **SC-012**: An administrator can list and filter clinical-access audit entries and complete a first-page review in under 1 minute. 100% of sampled non-administrator listing attempts are refused. 0% of sampled listing results contain clinical note text.
- **SC-013**: After two overlapping reminder scans, exactly one due-reminder record exists for that follow-up in 100% of sampled runs. When the shared lock cannot be taken, 100% of sampled copies skip the job rather than running it unlocked.
- **SC-014**: Retention deletes 100% of sampled audit entries older than the configured period and keeps 100% of sampled newer entries.
- **SC-015**: When an external collector is configured, 100% of sampled handled requests produce a trace that carries the same request identifier returned to the caller. When no collector is configured, 100% of sampled clinic requests used in the check still succeed.
- **SC-016**: 100% of user-facing messages introduced or changed by this feature are available in both English and Arabic.
- **SC-017**: An operator investigating a refused or failed request can take the returned request identifier and locate that request's outcome in shared logs in under 2 minutes.

## Assumptions

- Authentication, the four roles, account status of active or suspended, clinics, scheduling, visits, clinical records, prescriptions, follow-ups, file upload and download, radiology, diagnostic diagrams, dashboards, the interactive catalog, request limits, and the production package from earlier phases are already in place.
- This feature changes three earlier rules on purpose: sign-out now ends the renewal lineage, not only the presented access credential; a doctor may no longer upload, confirm, attach radiology, or create a chart for any existing patient; and production no longer publishes the interactive catalog by default.
- A treating relationship reuses the existing clinic meaning: at least one non-cancelled appointment pairing that doctor with that patient. Completed appointments still count. Cancelled appointments do not.
- Account suspension itself is an existing account state. This feature does not add an administrator screen or operation to suspend accounts, and it does not add tools to create staff accounts. Suspension nevertheless ends every session of that account: credentials issued before a later reactivation stay unusable, and the person must sign in again. How the clinic system remembers that a suspension happened is a planning decision; the observable rule is that old credentials do not revive.
- The live account record is read on every protected request. A later short-lived cache is allowed only as an optimisation and is not required now.
- Access and renewal lifetimes remain the existing defaults of about 15 minutes and about 7 days unless a deployment configures otherwise.
- Renewal after sign-out, suspension, or any other invalid renewal continues to use the existing generic invalid-renewal message, so a caller cannot tell those cases apart.
- Out-of-scope doctor writes reuse the existing not-found style refusal already used when a caller is outside storage scope.
- Allowed upload types remain JPEG, PNG, and PDF. Leading-byte recognition uses the well-known signatures for those three types: JPEG starts with `FF D8 FF`, PNG starts with `89 50 4E 47 0D 0A 1A 0A`, and PDF starts with `%PDF`. The clinic system still never holds the complete file.
- Publicly documented example session secrets are the placeholder values published with the clinic system's example settings. Production must replace them. Identical access and renewal secrets are refused in every environment.
- Local development may keep the interactive catalog on. Production catalog default off replaces the earlier assumption that the catalog was published in every environment by default.
- Standard browser security headers are the usual protections against content-type sniffing, framing, and similar browser-side attacks. Exact header names are a planning detail.
- A valid caller-supplied request identifier is a non-empty value of at most 128 characters using only letters, digits, hyphen, and underscore. The identifier is carried on the request and response as `X-Request-Id`.
- Structured logs are written to the process output stream so a collector outside this repository can gather every copy. Each copy has a stable identity that appears on its log lines.
- Readiness depends on the relational store and the short-lived memory store. File-store unreadiness remains visible on upload and download, matching the earlier production-package rule that storage unreadiness is observed when those operations are attempted.
- The existing combined health report stays at `/health`. The new probes are `/health/live` and `/health/ready`.
- Clinical-access audit listing is the administrator read path already promised when the audit trail was introduced. Listing that trail does not write a clinical-access audit entry; ordinary operational logs may still record the administrator request. Default retention remains 7 years and stays configurable. The retention job runs on a periodic schedule; the exact interval is a planning detail.
- Reminder and retention jobs use the clinic system's existing shared lock facility. Reminder lock lifetime is long enough to cover one scan and shorter than the five-minute reminder interval. Retention lock lifetime is long enough to cover one retention pass.
- Measurements and traces are exported only when an external collector address is configured. Shipping a dashboard, log store, trace store, or any other collector product inside this repository is out of scope.
- The production package continues to keep schema application as an explicit operator command. The clinic process in that package runs as the existing unprivileged runtime user.
- Production keeps the short-lived memory store unpublished. A password from the environment is required in production so the store is not usable without authentication if it is ever reached.
- Lab-test attach, list, and download remain out of scope. Manual walkthroughs of earlier specs, and updates whose only purpose is stale documentation copy, remain out of scope.
- Cluster orchestration charts remain out of scope. Multi-copy operation assumes every copy shares the same relational store, memory store, file store, and session secrets, and that clients use the externally reachable file-store address.
