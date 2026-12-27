# Doczeno chatbot verification

Reviewed 26 December 2026. Scope covers the patient widget, booking handoff, public knowledge retrieval and read-only admin chatbot. No deployment, billing change, live database write or historical patient correction was performed.

## Google AI Studio claims

| Claim | Result of cross-check |
| --- | --- |
| [Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) | The configured ID resolves. Standard prices are $0.30 input and $2.50 output per million tokens. [Thinking settings](https://aistudio.google.com/docs/thinking) list minimal as the default. The old claim that all Lite models reject thinking settings was incorrect. |
| [Gemini Embedding 2](https://aistudio.google.com/docs/models/gemini-embedding-2) | The ID resolves, the input limit is 8,192 tokens and standard paid text input is $0.20 per million tokens. The [PDF limits](https://aistudio.google.com/docs/embeddings) allow up to six pages per file. Adding an embedding index would require a retrieval quality benchmark and reindexing. Appointment IDs and slot availability come from MongoDB. |
| [Helium](https://aistudio.google.com/docs/models/gemini-helium) and [Hydrogen](https://aistudio.google.com/docs/models/gemini-4-hydrogen) | Both appear in the catalog with a free tier and $1.50 input and $7.50 output per million tokens for standard requests. No model change was needed for booking. |
| [Gemini 3.8 Flash](https://aistudio.google.com/docs/models/gemini-3.8-flash) | The listed $0.75 and $3.75 rates run through 31 December 2026. The published rates from 1 January 2027 are $1.50 and $7.50. |
| [Gemini Carbon and Neon](https://aistudio.google.com/docs/pricing) | Both are paid only. Standard input and output prices per million tokens are $4 and $20 for Carbon, $3 and $15 for Neon. |
| [Deprecations](https://aistudio.google.com/docs/deprecations) | Named legacy endpoints have model-specific shutdown or automatic routing rules. Flash 2.5 and Pro 2.5 have different replacement targets. An automatic route can change cost. |
| [Rate limits](https://aistudio.google.com/docs/rate-limits) | Limits apply by project. Daily request quotas reset at midnight Pacific time. A fixed IST conversion misses daylight saving time. The claimed 15 RPM, 500 RPD, 5 RPM and 14,400 RPD are unverified for this project. The authoritative view is [the project dashboard](https://aistudio.google.com/rate-limit). |
| [Data use and restrictions](https://aistudio.google.com/docs/terms) | Google restricts clinical use and medical advice, and prohibits submitting sensitive or personal information to unpaid services. Billing alone does not establish suitability for a medical workflow. The project billing tier was not checked. |

## Implementation decisions

- The patient flow collects six fields locally, uses India time, asks for missing information and shows the scheduled interval for review. A correction requires fresh consent. A full day, unavailable slot, moved doctor or changed slot cannot silently select an alternative.
- Confirmation uses a conditional MongoDB update and the server-issued draft key as the chatbot appointment's unique internal ID. This follows MongoDB's [conditional write](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/) and [unique document ID](https://www.mongodb.com/docs/manual/core/document/) guarantees. The visitor-facing appointment number is random (see below). An appointment can be recovered after its insert succeeds and the conversation write fails. The slot counter, appointment and conversation remain separate writes. An interruption after the seat claim and before insertion can still require reconciliation.
- A newly submitted booking starts pending clinic confirmation. The receipt and token come from the booking result. A legacy appointment lacking a token is never assigned a fabricated one.
- Queries about fees, hours, dates, address, doctors and booking use local handlers. For supported facility questions the model receives an allowed topic and matching public lines. An answer must equal an entire source line. [Structured output](https://ai.google.dev/gemini-api/docs/structured-output) alone cannot establish correctness. Source data can still be incomplete or out of date.
- The hospital directory uses current active, approved doctors linked by organization ID. Doctor pages use the selected doctor and, for an affiliated doctor, their parent hospital. The public chatbot excludes indexed doctor lists from its fallback. It checks the doctor again before creating an appointment. This follows [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).
- [HL7 PractitionerRole](https://hl7.org/fhir/R4/practitionerrole.html) distinguishes organization, specialty and services. The local [routing vocabulary](src/services/chatbot-specialty.ts) maps a limited set of phrases to departments. It is a booking aid, has no clinical validation and cannot diagnose or establish suitability. A department name alone cannot confirm a booking. Every recognized complaint in a message must fit the doctor. If only some fit, the visit is booked for those and the reply says where the others belong. A complaint outside the vocabulary is classified by the model into the fixed department list, or accepted with the note that the clinic will confirm it.
- A named procedure is booked only when that doctor has it as an active `Service` row or in AI content that a person published. Content published automatically at setup does not count. Otherwise the patient is offered a consultation about the procedure. The same check runs again just before the appointment is saved. On 26 December 2026 the live database had no `Service` rows, so procedures lead to a consultation until clinics add their services.
- Two chats cannot book the same patient, doctor, date and slot twice: a unique index (`appointment_visit_unique`) on a hash of those values covers pending chatbot bookings. MongoDB creates the index when the backend starts. Older rows have no value there and are not affected.
- The admin assistant renders appointment rows locally and uses summary counts for the model snapshot. Browser storage retains the session identifier. The widget reloads transcript data from scoped history instead of writing new transcripts to browser storage.
- Emergency redirects are a conservative keyword safeguard. They cannot assess urgency reliably. Public guidance on [chest pain](https://www.nhs.uk/symptoms/chest-pain/) and [severe breathing difficulty](https://www.nhs.uk/symptoms/shortness-of-breath/) informed the no-wait message. It uses local emergency services without assuming a UK phone number.

## Appointment IDs and patient access

- New IDs look like `DZ-7K4M-9QXT`: eight characters from a cryptographic random source, with a unique database index and a retry. They contain no date, count, phone or name. Older sequential IDs stay valid.
- On the website status form, the ID or the full mobile number is enough to read a status. A search by number shows visits from today on. Both searches show the full name, age, reason, ID and doctor. Anyone who knows the number can therefore read these and, with the ID shown, cancel the visit. The owner chose this for convenience; an OTP would close it. Such searches are limited to 30 per address in 15 minutes. Older, guessable IDs still need the number.
- In the chatbot an ID alone opens nothing. Both use the same [access service](src/services/appointment-access.service.ts). Viewing in the chatbot needs the last four digits of the booking mobile number, cancelling or rescheduling needs the full number, also in the chat that made the booking. That chat may still show its own ID and status.
- A cancellation needs a clear yes to the cancel question. A new booking request never counts as one. During a reschedule the summary names the visit that will be replaced. If the patient changes, the first visit stays. If the old visit cannot be released, the reply still gives the new ID and offers a retry.
- Five wrong attempts lock that appointment, and twenty lock that address, for 15 minutes. The counters live in MongoDB with hashed keys. A wrong ID and a wrong number give the same answer.
- In the chatbot the public view shows a masked name and no age, reason or notes.
- Public chat is limited per session and per address, because a visitor can invent session IDs.

## Use of the model

- Booking, dates, fees, hours, status and confirmation never use the model.
- [Complaint routing](src/services/chatbot-triage.service.ts) copies only words from a [fixed list](src/services/chatbot-safe-words.ts) of everyday and health words out of an unknown complaint. Names, places, numbers and contact details are not on the list, so they are not sent. A name that is also an ordinary word could still pass, without the rest of the name. The answer can only pick departments from a fixed list and is validated in code.

## Current verification

- `npm run test:conversations`: 75 patient conversations with 442 messages, and ten more. On 27 December 2026 all of them passed on the development computer. One day earlier 22 of the 75 failed; see "Repaired defects".
- `npm run test:integration`: 133 tests in 17 files. Five check the test suite itself. They use the real Express routes and an isolated MongoDB. The clock is set to 08:30 India time so that same-day slots are open whenever the suite runs.
- [Safety tests](tests/chatbot-safety.test.ts) cover the defects found in the second review: wrong cancellation, reschedule for another person, double booking, failed release of the old visit, several complaints, unlisted procedures, automatic content, doctor gender, full days and unsigned desk bookings. 33 of the first 37 failed on the code before the fix.
- `npm run test:unit`: 9, 38 and 7 checks (54), including about 125 patient phrases and a list of common Indian names that must never reach the model.
- Browser check of a production build against a separate test database: chat booking, side question, status form, cancellation, ended slot, desktop and mobile width, light and dark mode.
- Admin panels in the browser with test logins: doctor, hospital and hospital doctor. After sign-in became required for desk bookings, a walk-in was booked from the doctor panel, and the other roles were checked through the API. Search by new ID, infant age, status update, tenant separation and the read-only copilot were checked.
- Live Gemini check with invented phrases. Answers usually took about one second. Slow calls are cut off after four seconds and the clinic-confirms path is used.

## Conversation tests

- The conversations are in [everyday.ts](tests/conversations/everyday.ts), [difficult.ts](tests/conversations/difficult.ts) and [extra.ts](tests/conversations/extra.ts). The expected results are written by hand from what the clinic should end up with. They are not recorded from the bot. When a test fails, fix the bot. Change an expectation only when it is wrong itself, and say why.
- After every message the [runner](tests/helpers/conversation.ts) compares name, age, mobile, reason, date, time, doctor, department, the visit being moved, every appointment row (hospital or not, doctor, token, status) and the seats taken. It also checks the appointment ID, the review key, what the bot is waiting for, that only missing details are asked, the language, and that no other clinic is named.
- A wrong detail is reported once and the chat continues from what was saved. If a visit itself is wrong or missing, the later messages of that chat are not checked. Today every one of the 442 messages is checked.
- Twelve faults were introduced one at a time, in memory only, such as cancelling without the number, keeping the old visit after a reschedule or not releasing a seat. The conversations caught 11. The twelfth, cancelling with four digits, was caught by the older access tests. X01 was added for one of the 11 that was missed at first. The check was repeated after the repairs with the same result.
- [offline.ts](tests/helpers/offline.ts) removes live keys, ignores `.env` and blocks every connection that leaves the computer. A blocked attempt fails the test file. [test-suite.test.ts](tests/test-suite.test.ts) proves this for Gemini, email, storage, DNS and a remote MongoDB, and fails if a test is skipped or a test file would never run.
- [CI](../.github/workflows/ci.yml) runs both type checks, the unit tests, the integration tests and the conversations as separate steps on every push and pull request to `main`. The first run on GitHub passed every step except the conversations, which failed on the defects repaired since. The frontend has a type check only and no tests.

### Repaired defects

Found by the conversations on 26 December 2026 and repaired in the bot on 27 December. No expected result was changed for this. X04 to X10 repeat several of them in other words. These are the known defects only; other wording can still be misunderstood.

| Conversations | What happened before |
| --- | --- |
| E23 | "reschedule my appointment" in the middle of a first booking: the next date is not accepted and the bot keeps asking for a mobile number. Caused by the change that made a reschedule ask for the number first. |
| D02, D20 | After a second booking was stopped, "haan cancel kar do" is refused as an outside topic. |
| E12 | Two different mobile numbers in one message: one is taken without asking. |
| E13 | A patient with the doctor's name who does not write "name" is asked for the name again and again, and cannot book. |
| E01, E11 | "Rahul ke liye" and then a full name: the full name is ignored without a word. |
| D34 | "khujli hai, number, Aman Verma, 29, kal": the name is not taken and is asked again. |
| E02 | "haan book karo" while a reschedule waits for the number starts a new booking instead. |
| E08, E15 | An unusual complaint is shortened: "dikkat pet", "chest me bhaari". |
| D41 | A heart checkup and a bone doctor in one message: the bone doctor is not mentioned. |
| D11, D17, D18 | "who treats knee pain?" opens a booking. The Hinglish question does not. |
| E12, E13, E14, E21, E22, D30, D44 | Some Hinglish messages are answered in English, for example "rehne do". |
| D02, D20, D44 | A mobile number sent without context is answered with a booking form that asks for the number. |
| E01, E03, E12 | "Contact the clinic" shows no number on a doctor's own site, although a WhatsApp number is stored. |
| E01, D02, D20, D22, X02, X03 | The repeated receipt is not saved in the chat history, so it is gone after a page refresh. |

## Earlier verification before the routing and ID changes

- The added [reliability tests](tests/chatbot-reliability.test.ts) exercise synthetic bookings against an isolated MongoDB instance using the Express routes. Cases include multilingual input, edits, stale reviews, duplicate confirmation, lost receipt write, calendar boundaries, full or changed slots, hospital reassignment, admin isolation, knowledge permissions, model failures and an attempted false success.
- All 52 backend tests across 13 files passed in a single run, including 20 added chatbot tests. Both frontend and backend TypeScript checks passed. Some earlier runs hit the default 10-second MongoDB startup limit. The final run used a temporary 45-second database launch timeout and a 60-second test hook timeout. The override was removed after the run.
- In three local runs with 12 patients submitting a complete message and then confirming concurrently, all 12 received distinct appointment IDs and slot tokens per run. The median elapsed times for both requests together were 1,014 ms, 535 ms and 522 ms. The slowest sessions took 1,038 ms, 545 ms and 528 ms respectively. This includes local HTTP and database work. No Gemini request was needed.
- Google model metadata returned HTTP 200 for the three configured chat candidates and Embedding 2. One live SDK test used a fictional bicycle-parking question and verified the answer against the supplied sentence. It completed in 1,265 ms. It did not use a patient record or test the entire web application.
- An in-memory React DOM test with simulated HTTP and clipboard operations checked the tenant URL, review key, missing POST response recovery, token, ID copy, reload and absence of a false confirmation badge. No physical device or deployed browser was tested.
- Live data inspection was limited to read-only aggregates. The sample contained seven public conversations and one appointment marked AI_CHATBOT. Its appointment ID was present and its token was missing. This is too little data to estimate a failure rate or establish the cause of every past incident.

## Reproducing the automated checks

Run `npm run typecheck` at the workspace root. From `backend`, `npm test` runs the unit tests and then everything else. `npm run test:conversations -- -t E23` runs one conversation. The test setup uses MongoMemoryServer. On this workstation the installed MongoDB 8.0.9 executable was used via `MONGOMS_SYSTEM_BINARY`, with `MONGOMS_VERSION=8.0.9`. No production connection is required.

## Operational limits

- Deploy the frontend and backend together. The public history endpoint now requires the site slug and the affiliated doctor slug where applicable. Legacy drafts without a review key need another review. Use a new chat on shared devices.
- A chat session ID still grants access to that chat's own history. Treat it as private on shared devices.
- Desk bookings (`SLUG_ADMIN`, `WALK_IN`) skip the online-booking switch and the ended-slot rule, so `POST /appointments` accepts them only from a signed-in admin of that doctor. The public form needs no sign-in.
- Address limits use Cloudflare's `CF-Connecting-IP` only when `RENDER=true`, which Render sets itself. On 26 December 2026 the public Render address answered through Cloudflare and refused a forged value with HTTP 403. Elsewhere Express's trusted-proxy address is used. The new code has not run on Render yet.
- Free-text prompts and practice profile text may still contain personal information. Review the provider terms, account configuration and applicable data controls before production use. Automated keyword filtering cannot guarantee de-identification.
- No production load or clinical validation was performed. Local test timing depends on hardware and database startup. No provider uptime or zero-error guarantee is implied.
