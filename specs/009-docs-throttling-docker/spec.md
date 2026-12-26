# Feature Specification: API Catalog, Request Limits & Production Deployment

**Feature Branch**: `009-docs-throttling-docker`

**Created**: 2026-12-26

**Status**: Draft

**Input**: Phase 6 / SPEC-060 from PLAN.md: "Publish an interactive catalog of the clinic API so an integrator can read every operation and try a protected call with a session credential; cap how often one client may call the API, with a stricter cap on registration, sign-in, and session renewal; and give an operator a packaged production deployment that starts the clinic system together with its relational store, short-lived memory store, and private file storage."

## Clarifications

### Session 2026-12-26

- Q: When a client's one-minute request allowance is counted, what does "one minute" mean? → A: Rolling: a client must not exceed the limit in any 60-second span. After a refusal, they may try again once enough earlier requests have aged out of that span.
- Q: When an integrator opens and browses the interactive catalog, do those catalog requests count toward the client's 100-request allowance? → A: No. The catalog has its own separate allowance of 300 catalog requests per rolling 60 seconds. Trial calls from the catalog still count toward the clinic allowance.
- Q: When the clinic system refuses a request because a client exceeded a request limit, must that refusal be recorded as a security event? → A: Yes. Each too-many-requests refusal writes a structured security log entry naming the client address, the kind of limit, and the time. No dedicated audit store.
- Q: When a request is refused because a client exceeded a limit, must the refusal tell the caller how long to wait before trying again? → A: Yes. The refusal tells the caller how many seconds to wait until they may try that kind of request again.
- Q: In the production package, should the private file store's administration console be reachable from outside the package? → A: No. The production package does not publish the file-store administration console. Only the file upload and download address used by clients is reachable from outside.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Reading and trying the clinic API (Priority: P1)

An integrator opening the clinic system for the first time needs one place that lists every operation the running system exposes: what it is for, who may call it, what to send, what comes back, and how failures look. They open the interactive catalog, browse by area, read the standard error shape, and see that messages follow the caller's language preference. For a protected operation they attach a session credential and try the call. The catalog itself never grants access: a protected operation still refuses a missing, expired, or insufficient credential, and a public operation still works without one.

**Why this priority**: Earlier phases delivered the clinic capabilities. Without a complete, current catalog, every later consumer has to reverse-engineer the live system. The catalog stands alone: an integrator can learn and try the API even before request limits or packaged deployment exist.

**Independent Test**: Can be fully tested by opening the catalog on a running system, confirming every live operation is listed with its access rule and shapes, trying one public operation and one protected operation with and without a valid session credential, and confirming the catalog never bypasses those access rules.

**Acceptance Scenarios**:

1. **Given** a running clinic system, **When** an integrator opens the interactive catalog, **Then** they can browse every live operation, grouped by the area it belongs to, including the health probe and every business operation delivered in earlier phases.
2. **Given** any listed operation, **When** the integrator reads it, **Then** the catalog shows what the operation does, whether a session credential is required, which roles may call it when it is restricted, the fields the caller must or may send, the success result, and the standard error shape.
3. **Given** a protected operation, **When** the integrator tries it from the catalog with no session credential, **Then** the live system refuses the call with the same localized unauthorized result a normal caller would receive.
4. **Given** a protected operation and a valid session credential for a role that may call it, **When** the integrator attaches that credential in the catalog and tries the call, **Then** the live system accepts it on the same terms as any other caller with that credential.
5. **Given** a protected operation and a valid session credential for a role that may not call it, **When** the integrator tries the call from the catalog, **Then** the live system refuses it with the same localized forbidden result a normal caller would receive.
6. **Given** a public operation such as registration, sign-in, or the health probe, **When** the integrator tries it from the catalog with no credential, **Then** the live system handles it as a normal public call.
7. **Given** an operation that can fail validation, **When** the integrator reads its failure cases, **Then** the catalog shows the standard error shape — status, localized message, error category, time, and path — and states that the message follows the caller's language preference, English by default and Arabic when requested.
8. **Given** the catalog is open, **When** the integrator looks for secrets, **Then** the catalog does not contain session secrets, storage credentials, or any other deployment secret.
9. **Given** a deployment that has turned the catalog off, **When** anyone requests the catalog, **Then** it is not available, and every other operation continues to behave as specified.
10. **Given** a later change that adds, removes, or alters a live operation, **When** the catalog is opened on that running system, **Then** the catalog matches the operations the system actually exposes.
11. **Given** a client that has made fewer than 300 catalog requests in the preceding 60 seconds, **When** they open and browse the catalog, **Then** those catalog requests succeed and do not consume the 100 clinic-operation allowance.
12. **Given** a client that has already made 300 catalog requests in the preceding 60 seconds, **When** they request the catalog again, **Then** the request is refused with a localized too-many-requests message that states how many seconds to wait, a structured security log entry records the client address, that the catalog limit was exceeded, and the time, and a clinic operation from that same client is still handled if the clinic allowance is not exhausted.
13. **Given** a client that has exhausted the 100 clinic-operation allowance, **When** they open or browse the catalog, **Then** catalog browsing still succeeds if the separate catalog allowance is not exhausted.

---

### User Story 2 - Stopping a client that calls too often (Priority: P1)

The clinic system must stay usable when one client floods it, and credential checks must not be guessable at high speed. Each client may make a limited number of requests in any rolling 60-second span. Registration, sign-in, and session renewal are limited more tightly, because those are the operations an attacker repeats. When a client exceeds the applicable limit, further requests of that kind are refused with a localized "too many requests" message that states how many seconds to wait, until enough earlier requests have aged out of that 60-second span. The health probe is never refused for this reason, so a monitor can still see whether the system is up. Ordinary clinic work under the limit continues unchanged.

**Why this priority**: Sign-in rate limiting was deferred from the authentication phase to this one. A production clinic API that accepts unlimited credential attempts is not ready to run. The limit is useful on its own as soon as the API accepts traffic.

**Independent Test**: Can be fully tested by sending requests from one client up to each limit, confirming the next request is refused with a localized too-many-requests message, confirming a second client is unaffected, confirming the health probe still answers, confirming a burst across a clock-minute boundary still cannot exceed the limit, and confirming requests succeed again once enough earlier requests have aged out of the rolling 60-second span.

**Acceptance Scenarios**:

1. **Given** a client that has made fewer than 100 requests in the preceding 60 seconds, **When** it calls an ordinary operation, **Then** the call is handled normally.
2. **Given** a client that has already made 100 clinic-operation requests in the preceding 60 seconds, **When** it makes another clinic-operation request other than the health probe, **Then** the request is refused with a localized too-many-requests message that states how many seconds to wait, the operation is not performed, and a structured security log entry records the client address, that the clinic-operation limit was exceeded, and the time. Catalog browsing is not a clinic-operation request.
3. **Given** a client that has already made 5 registration, sign-in, or renewal attempts in the preceding 60 seconds, counting those three kinds together, **When** it submits another registration, sign-in, or renewal, **Then** the attempt is refused with a localized too-many-requests message that states how many seconds to wait, no session is created or renewed, the refusal does not reveal whether an account exists or whether a credential was valid, and a structured security log entry records the client address, that the credential limit was exceeded, and the time.
4. **Given** a client that has used its 5 credential attempts, **When** it calls an ordinary operation and is still under the 100-request limit, **Then** that ordinary call is handled normally.
5. **Given** a client that has reached the 100-request limit, **When** it submits a registration, sign-in, or renewal, **Then** that attempt is refused as too many requests even if fewer than 5 credential attempts have been made, and the refusal states how many seconds to wait.
6. **Given** two different clients, **When** one of them exceeds a limit, **Then** the other client's requests continue to be handled normally.
7. **Given** a client that was refused for exceeding a limit, **When** they wait the number of seconds stated in the refusal, **Then** a further request of that kind is handled normally if it is again within the limit.
8. **Given** a refused request, **When** the caller reads the refusal, **Then** the stated wait is a whole number of seconds of at least 1, and it is the time until enough earlier requests of that kind will have aged out of the rolling 60-second span.
9. **Given** a client that uses its full ordinary allowance in the last second of a clock minute, **When** it immediately sends another ordinary request in the first second of the next clock minute, **Then** that request is refused, because the preceding 60 seconds still hold the earlier requests.
10. **Given** any number of health-probe requests from one client, **When** those probes are made, **Then** none of them is refused for exceeding a request limit, and they do not consume the client's request allowance.
11. **Given** a caller whose language preference is Arabic, **When** a request is refused for exceeding a limit, **Then** the too-many-requests message is in Arabic; English is the default otherwise. The refusal uses the standard error shape and still states the wait in seconds.
12. **Given** a deployment that has configured different limits, **When** a client calls the system, **Then** the configured limits apply in place of the defaults of 100 requests and 5 credential attempts in any 60-second span.
13. **Given** several running copies of the clinic system behind one entry point, **When** one client spreads requests across those copies, **Then** the copies share one allowance for that client, so the client cannot multiply the limit by changing copies.
14. **Given** the means of counting requests is unavailable, **When** a client submits registration, sign-in, or renewal, **Then** the attempt is refused with a localized unavailable message and no session is created or renewed. **When** the same client calls an ordinary operation or the health probe, **Then** that call is still handled.

---

### User Story 3 - Starting the clinic system as one production package (Priority: P2)

An operator preparing a production environment needs to start the clinic system and the stores it depends on as one package: the clinic API, the relational store, the short-lived memory store, and private file storage. Secrets and addresses come from the environment, not from values baked into the package. Stored clinic data and stored files survive a restart. The API does not accept traffic until those stores are ready. Schema changes remain an explicit operator step and never run merely because the package started. In production the system still refuses to run with the file store's publicly documented default credentials. After the package is up, an authorized staff member can complete a file upload and download round trip against the packaged file store.

**Why this priority**: The clinic can be demonstrated without this package. It is what makes the finished system operable as a production deployment, and it depends on the catalog and the request limits being part of the running API.

**Independent Test**: Can be fully tested by starting the production package with valid production settings, confirming the API becomes ready only after its stores are ready, confirming a restart keeps clinic data and files, confirming production refuses default file-store credentials, and completing one authorized upload-and-download round trip.

**Acceptance Scenarios**:

1. **Given** valid production settings, **When** an operator starts the production package, **Then** the clinic API, the relational store, the short-lived memory store, and private file storage all start, and the API begins accepting traffic only after those stores report ready.
2. **Given** the package is running, **When** an unauthenticated health probe is made, **Then** it reports the same health states already defined for the clinic system.
3. **Given** clinic records and a stored file, **When** the package is stopped and started again without deleting its persistent stores, **Then** those records and that file are still present.
4. **Given** production settings that still use the file store's publicly documented default credentials, **When** the package is started, **Then** the clinic API refuses to run.
5. **Given** production settings, **When** the operator inspects the package, **Then** database secrets, session secrets, and file-store credentials are supplied from the environment and are not fixed inside the package.
6. **Given** a newly started package whose schema has not yet been applied, **When** the API starts, **Then** it does not create or alter the schema by itself. **When** the operator applies the schema with the existing explicit command and starts or restarts the API, **Then** the system can serve requests.
7. **Given** the package is running with production settings and an authorized staff member, **When** that staff member requests an upload permission, sends the allowed file directly to private file storage, confirms the file, and then retrieves it with a download permission, **Then** the retrieved file matches the file that was sent.
8. **Given** the packaged file store, **When** a client uploads or downloads, **Then** the client uses the externally reachable file-store address, while the clinic API uses the internal address of the same store. Files remain private: they are not publicly listable.
9. **Given** the production package is running, **When** someone outside the package tries to open the file-store administration console, **Then** that console is not reachable. Only the client upload and download address is published.
10. **Given** the production package, **When** it is running, **Then** the interactive catalog and the request limits from this feature are part of the running API.
11. **Given** a local development setup that already starts only the stores, **When** a developer continues to use that setup, **Then** it remains usable. The production package is the way to run the API together with its stores. The local setup may still expose the file-store console for development.

---

### Edge Cases

- What happens when a client is exactly at a limit? The request that reaches the limit is handled. The next request of the kind that limit covers is refused while those requests remain inside the rolling 60-second span.
- What happens when a client spends the full allowance at the end of a clock minute and immediately sends more at the start of the next? Those later requests are refused. The allowance does not reset on the clock minute; it follows a rolling 60-second span.
- What happens when registration, sign-in, and renewal are mixed? They share one credential allowance of 5 attempts in any 60-second span. A mix of 2 registrations, 2 sign-ins, and 1 renewal uses the allowance; the next of any of those three is refused while those five remain inside the span.
- What happens when a refused credential attempt is counted? Every registration, sign-in, and renewal request counts toward the credential allowance, including requests that fail validation or present wrong credentials. A refused too-many-requests attempt does not need to reveal whether the submitted credential would have been valid.
- What happens when many people in one clinic share one public network address? They share one client allowance, because a client is identified by the network address the clinic system sees. Deployments that need a higher allowance raise the configured limits.
- What happens when the clinic system sits behind a trusted entry point that reports the original client address? The allowance follows that original client address. An address supplied by an untrusted caller is ignored.
- What happens when the catalog is used to try calls? Those trial calls are ordinary clinic-operation requests from that client and count toward the clinic allowance, including the credential allowance when the trial is registration, sign-in, or renewal. They do not count toward the catalog-browsing allowance.
- What happens when a client opens and browses the catalog? Those catalog requests count only toward a separate catalog allowance of 300 requests in any rolling 60-second span. Exhausting the catalog allowance does not exhaust the clinic allowance, and exhausting the clinic allowance does not exhaust the catalog allowance.
- What happens when catalog counting is unavailable? Catalog browsing is still served, matching ordinary clinic operations. Credential operations remain fail-closed.
- What happens when a request is refused for exceeding a limit? The refusal uses the standard error shape, states how many whole seconds the caller must wait before trying that kind of request again, does not expose remaining-count internals, and does not perform the requested operation. A structured security log entry records the client address, the kind of limit exceeded (clinic-operation, credential, or catalog), and the time. No dedicated audit store is created.
- What happens when a credential attempt is blocked by both the credential limit and the clinic-operation limit? The stated wait is the longer of the two waits, so the caller is not invited to retry while either applicable limit still blocks that request.
- What happens when the request-count store recovers after an outage? Credential operations work again under the configured limits. Ordinary operations continue without interruption.
- What happens when the catalog is requested in Arabic or English? Operation descriptions in the catalog may stay in the language the catalog is published in. Live error messages from tried calls still follow the caller's language preference.
- What happens when a live operation is missing from the catalog, or the catalog lists an operation the system does not expose? That is a defect. The catalog must match the running system.
- What happens when file storage is not ready at package start? The clinic API does not begin accepting traffic. A later health probe still follows the existing health rules; storage unreadiness is also visible when an upload or download is attempted, as already specified.
- What happens when persistent stores are deleted? Clinic records and files are gone. A normal restart that keeps the stores does not delete them.
- What happens when production settings omit a required secret? Startup fails with the existing configuration report naming every missing or invalid setting.
- What happens when an operator expects the package to create the first administrator? Production seeding remains the existing explicit seed step and is not performed merely because the package started. Test accounts are not created in production.
- What happens when someone asks for cluster orchestration charts? That is outside this feature. The production package is a single-host start of the API and its stores.
- What happens when an operator wants the file-store administration console in production? The production package does not publish that console. Only the client upload and download address is reachable from outside. Local development may still expose the console.

## Requirements *(mandatory)*

### Functional Requirements

#### Interactive catalog

- **FR-001**: The clinic system MUST publish an interactive catalog of every operation it currently exposes, including the unversioned health probe and every business operation under the versioned clinic API.
- **FR-002**: For each listed operation the catalog MUST state what the operation does, whether a session credential is required, which roles may call it when access is restricted, the fields the caller must or may send, the success result, and the standard error shape.
- **FR-003**: The catalog MUST show that error messages follow the caller's language preference, defaulting to English and using Arabic when requested, and MUST show the standard error shape already used by the clinic system.
- **FR-004**: The catalog MUST let a reader attach a session credential and try a live call. Trying a call MUST use the same access rules as any other caller. The catalog MUST NOT grant access, skip role checks, or treat an expired or revoked credential as valid.
- **FR-005**: The catalog MUST NOT contain session secrets, storage credentials, or other deployment secrets.
- **FR-006**: The catalog MUST be available by default. A deployment MUST be able to turn the catalog off. When it is off, requests for the catalog MUST NOT receive the catalog, and every other operation MUST continue to behave as specified.
- **FR-007**: The catalog MUST match the operations the running system actually exposes. An operation the system does not expose MUST NOT appear as callable.
- **FR-007a**: Opening and browsing the catalog MUST use a separate, configurable catalog allowance, defaulting to 300 catalog requests in any rolling 60-second span. Catalog browsing MUST NOT consume the clinic-operation allowance. Exhausting the clinic-operation allowance MUST NOT by itself block catalog browsing. A catalog request that would exceed the catalog allowance MUST be refused with a localized too-many-requests message that states how many seconds to wait, as required by FR-010. Trial calls made from the catalog MUST count as clinic operations, not as catalog browsing. If catalog counting is unavailable, catalog browsing MUST still be served.

#### Request limits

- **FR-008**: Each client MUST be limited to a configurable number of clinic-operation requests in any rolling 60-second span, defaulting to 100. Catalog browsing MUST NOT count toward this allowance. The allowance MUST NOT reset on a clock-minute boundary. A client MUST be identified by the network address the clinic system sees. When the system is behind a trusted entry point that reports the original client address, that original address MUST be used. An address supplied by an untrusted caller MUST be ignored.
- **FR-009**: Registration, sign-in, and session renewal MUST share a separate, stricter, configurable allowance, defaulting to 5 attempts in any rolling 60-second span. Every such attempt MUST count, including attempts that fail validation or present wrong credentials. Sign-out and reading the current session MUST use the ordinary request allowance, not the credential allowance.
- **FR-010**: A request that would exceed the applicable allowance MUST be refused with a localized too-many-requests message in the standard error shape, and MUST NOT perform the requested operation. The refusal MUST state how many whole seconds, at least 1, the caller must wait before trying that kind of request again. That wait MUST be the time until enough earlier requests will have aged out of the rolling 60-second span for the request to be within every limit that applies to it. The refusal MUST NOT expose remaining-count internals. A refused credential attempt MUST NOT reveal whether an account exists or whether a credential was valid. Each too-many-requests refusal, including a catalog refusal, MUST write a structured security log entry naming the client address, the kind of limit exceeded, and the time. This feature MUST NOT create a dedicated audit store for those entries.
- **FR-011**: Credential attempts MUST also count toward the ordinary request allowance. Exhausting the credential allowance MUST NOT by itself block ordinary operations that are still within the ordinary allowance. Exhausting the ordinary allowance MUST block credential attempts as well.
- **FR-012**: The health probe MUST NOT be refused for exceeding a request limit and MUST NOT consume a client's clinic-operation allowance or catalog allowance.
- **FR-013**: One client's exhausted allowance MUST NOT reduce another client's allowance. After enough earlier requests have aged out of the rolling 60-second span, a client MUST be able to call again within the configured limits.
- **FR-014**: When several copies of the clinic system serve the same deployment, they MUST share one clinic-operation allowance per client and one catalog allowance per client.
- **FR-015**: If the request allowance cannot be counted, registration, sign-in, and renewal MUST be refused with a localized unavailable message and MUST NOT create or renew a session. Ordinary clinic operations, catalog browsing, and the health probe MUST still be handled.
- **FR-016**: Request-limit refusals and the credential-unavailable refusal MUST use the standard error shape and MUST be available in both English and Arabic.

#### Production package

- **FR-017**: An operator MUST be able to start a production package that runs the clinic API together with the relational store, the short-lived memory store, and private file storage.
- **FR-018**: The clinic API in that package MUST begin accepting traffic only after those stores report ready.
- **FR-019**: Relational data, memory-store data that the clinic system is required to keep across a restart, and stored files MUST survive a stop and start of the package that does not delete the persistent stores.
- **FR-020**: Database secrets, session secrets, and file-store credentials MUST be supplied from the environment. They MUST NOT be fixed inside the package. Production file-store credentials MUST NOT be the store's publicly documented default credentials; if they are, the clinic API MUST refuse to run, as already required.
- **FR-021**: Starting the package MUST NOT create or alter the database schema, MUST NOT seed accounts, and MUST NOT create test accounts. Schema application and seeding MUST remain the existing explicit operator commands.
- **FR-022**: In the production package, clients MUST reach private file storage at an externally reachable address, and the clinic API MUST reach the same store at an internal address. Stored files MUST remain private and MUST NOT be publicly listable. The production package MUST NOT publish the file-store administration console. Only the client upload and download address MUST be reachable from outside the package.
- **FR-023**: After the production package is running with valid production settings, an authorized staff member MUST be able to complete an upload-and-download round trip: obtain an upload permission, send the allowed file directly to private storage, confirm the file, and retrieve the same bytes with a download permission.
- **FR-024**: The production package MUST run the clinic API with the interactive catalog and the request limits defined in this feature.
- **FR-025**: The existing local development setup that starts the stores without packaging the API MUST remain usable. That local setup MAY continue to expose the file-store administration console.

#### Cross-cutting

- **FR-026**: This feature MUST NOT change the business behaviour, access rules, or stored records of earlier phases, except to publish those operations in the catalog, to refuse requests that exceed the limits in this feature, and to run the same system as a production package.
- **FR-027**: All too-many-requests, unavailable, and catalog-unavailable messages introduced by this feature MUST be keyed and available in both English and Arabic, resolved per the requester's language preference.
- **FR-028**: Cluster orchestration charts, a second hosting layout, and automatic schema changes at startup are outside this feature.

### Key Entities *(include if feature involves data)*

- **API Catalog**: The published, interactive description of every live operation — purpose, credential requirement, allowed roles, inputs, success result, and standard error shape. It describes the running system. It is not a clinical record and it holds no secrets.
- **Client Request Allowance**: The remaining number of clinic-operation requests and credential attempts a client may make in any rolling 60-second span. Held only as short-lived operational state, shared across copies of the same deployment, and never treated as a clinical or account record.
- **Catalog Request Allowance**: The remaining number of catalog open-and-browse requests a client may make in any rolling 60-second span, separate from the clinic-operation allowance. Default 300. Trial calls from the catalog are clinic operations, not catalog browsing.
- **Production Package**: The operator-facing bundle that starts the clinic API with its relational store, short-lived memory store, and private file storage, using environment-supplied settings and persistent stores.
- **Session Credential**: The existing short-lived access credential a catalog reader may attach in order to try a protected operation. This feature does not change how credentials are issued, renewed, or revoked.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An integrator can open the catalog, find a named clinic operation, and read who may call it and what it returns in under 2 minutes.
- **SC-002**: 100% of operations the running system exposes appear in the catalog, and 0% of catalogued operations are missing from the running system.
- **SC-003**: 100% of catalog trial calls to a protected operation without a valid, sufficient credential are refused, and 0% of those trials succeed because they were made from the catalog.
- **SC-004**: A client that stays within 100 clinic-operation requests and 5 credential attempts in any 60-second span completes those calls in 100% of cases, ignoring ordinary validation or access failures. A client that stays within 300 catalog requests in any 60-second span can open and browse the catalog in 100% of cases, and those catalog requests do not consume the clinic-operation allowance.
- **SC-005**: 100% of requests that exceed the applicable limit are refused without performing the operation, and 100% of those refusals carry a localized too-many-requests message that states a whole-second wait of at least 1. A full allowance used at the end of a clock minute still blocks a further request at the start of the next clock minute. 100% of too-many-requests refusals produce a structured security log entry naming the client address, the kind of limit, and the time. After waiting the stated number of seconds, a further request of that kind succeeds in 100% of cases where it is again within the limit.
- **SC-006**: After a client exceeds a limit, a second client can still complete an ordinary request in 100% of cases. After the first client waits the number of seconds stated in the refusal, they can complete a request within the limit in 100% of cases.
- **SC-007**: 100% of health-probe requests succeed or fail only for health reasons, even when the same client has exceeded a request limit.
- **SC-008**: An operator can start the production package with valid production settings and receive a healthy API response in under 3 minutes on a prepared host.
- **SC-009**: After a restart that keeps the persistent stores, 100% of previously stored clinic records and previously stored files used in the check are still present.
- **SC-010**: 100% of production starts that still use the file store's publicly documented default credentials fail to run the clinic API.
- **SC-011**: An authorized staff member can complete the packaged upload-and-download round trip, and the retrieved file matches the sent file in 100% of successful checks. 0% of production-package starts publish the file-store administration console to an outside caller.
- **SC-012**: 100% of user-facing messages introduced by this feature are available in both English and Arabic.
- **SC-013**: When request counting is unavailable, 100% of registration, sign-in, and renewal attempts are refused, and 100% of ordinary clinic operations and catalog browsing used in the check are still handled.

## Assumptions

- Authentication, the four roles, clinics, scheduling, visits, clinical records, prescriptions, follow-ups, file upload and download, radiology, diagnostic diagrams, the doctor's day, and clinic analytics from earlier phases are already in place and reused unchanged.
- The interactive catalog is published at a stable path outside the versioned business namespace, defaulting to `/api/docs`, so it can be found without knowing the current API version. Business operations remain under `/api/v1`. The health probe remains at `/health`.
- The catalog is available in every environment by default, including production, because it describes operations and does not grant access. A deployment that does not want the catalog published can turn it off. Catalog text may be published in one language; live errors from tried calls remain bilingual.
- A session credential is attached in the catalog the same way callers already present one. The catalog does not introduce a second sign-in method.
- Default request limits are 100 clinic-operation requests per client in any rolling 60-second span and 5 registration, sign-in, or renewal attempts per client in any rolling 60-second span. Catalog browsing has a separate default of 300 catalog requests per client in any rolling 60-second span. All three numbers are configurable per deployment. The roadmap's example figures are adopted as the clinic-operation defaults. The allowances do not reset on a clock-minute boundary.
- A client is the network address the clinic system sees. People who share one public address share one allowance. Raising the configured limits is the remedy for a busy shared address.
- Sign-out and reading the current session are ordinary operations. They are not credential-guessing operations.
- The health probe is exempt so monitoring cannot lock itself out and cannot consume a clinic client's allowance.
- Shared counting across copies of the clinic system is required so a production deployment cannot be bypassed by spreading traffic. How that sharing is stored is a planning decision; the short-lived memory store already used by the clinic system is the expected place.
- If counting is unavailable, credential operations fail closed and ordinary clinic work continues. That split keeps password guessing from becoming unlimited during an outage, without taking the clinic offline.
- The production package is a single-host start of the API and its three stores. Cluster orchestration charts are out of scope.
- Local development may continue to start only the stores and run the API on the host. The production package is additional; it does not remove that development path.
- Schema application, production seeding of the administrator, and the rule that the API never changes schema at startup remain exactly as specified in the foundation phase.
- Private file storage in the production package uses a pinned stable store release, persistent file data, and environment-supplied credentials. The clinic API still creates its private storage area on startup, as already specified. Publicly documented default file-store credentials remain legal only outside production. The production package publishes only the client upload and download address; the file-store administration console stays unpublished. Local development may still expose that console.
- The production smoke check is one authorized upload-and-download round trip against the packaged file store. It does not replace the radiology attachment rules from the earlier file-storage phase.
- This feature does not add password reset, email verification, account lockout beyond the request limits, a web application firewall, or protection against distributed floods from many addresses.
- Too-many-requests refusals are recorded as structured security log entries, consistent with earlier authentication and access-denial recording. There is no dedicated audit store and no administrator query screen for these entries in this feature.
- Demo and diagnostic operations that the running system still exposes are included in the catalog for as long as they remain live.
