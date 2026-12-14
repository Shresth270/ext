# Architecture

## 1. Layers

```
React (Vite)  ──HTTP/JSON──▶  routes/index.js ─▶ middleware (auth, validate, rate limit)
   │  ▲                                  │
   │  └── SSE (/api/stream) ◀── eventBus ◀───┐
   │                                          │
   └── WebSocket (/ws/handoff) ─▶ ws/handoffSocket.js ─▶ sessionManager (live Chrome page)
                                              │
              controllers/ ─▶ services/ ─▶ models/ (Mongoose) ─▶ MongoDB
                                │
                                └─▶ services/browser/* ─▶ Playwright ─▶ Chrome ─▶ company portal
```

- **Routes** (`routes/index.js`): every endpoint in one file, each with its zod validator and auth.
- **Controllers** (`controllers/*`): only translate HTTP to and from service calls. No business logic.
- **Services** (`services/*`): all the logic. They are grouped by domain:
  - `browser/`: the generic form engine. Page inspection, detection, mapping, filling, validation, challenge detection, submission and adapters.
  - `account/`: account detection, creation, login and verification.
  - `application/`: the workflow state machine, the user actions, status and history.
  - `email/`: Gmail OAuth, the Gmail client and confirmation matching.
  - `resume/` and `ai/`: the resume analyzer and optimizer, with an LLM client that falls back to rules.
  - `security/credentialVault.js`, `events/`, `notifications/`, `profile/`, `documents/`, `auth/`.
- **Models** (`models/*`): 13 Mongoose schemas. All vocabularies live in `models/enums.js`.
- **Jobs** (`jobs/index.js`): expire overdue verification steps, close idle browser sessions and poll Gmail.

## 2. Data model

| Model | Why it exists | Embedded or separate |
|---|---|---|
| `User` | Job Maxxxing login (bcrypt hash, `tokenVersion` for logging out everywhere), settings | separate |
| `ProfessionalProfile` | Single source of truth: personal, contact, address, disability, professional, employment[], compensation, notice, preferences, languages[], additional, certifications[], skills[], projects[], aviation | one doc per user; **lists embedded** because they are small and always read with the profile |
| `Resume` | Every uploaded document (resume, cover letter, additional), with a random stored name and SHA-256 hash | separate (many per user, queried by category) |
| `ResumeAnalysis` | Analyzer and optimizer results | separate |
| `CompanyAccount` | (user, portal host, email) → account status, so a user is never registered twice; holds the **encrypted** password only when the user opts in (`select:false`) | separate, unique index |
| `Application` | One job application plus all workflow state: stage, resumeStage, stageHistory, counts, submission and email status, `submitAttemptedAt`, a masked snapshot of what was submitted | separate |
| `ApplicationField` | One detected field: locators, mapping, status, reason, proposed and actual value, confirmations | **separate collection**. A form can have 100+ fields that are updated one by one and queried by status |
| `HumanAction` | Something the user must do or decide. Holds payload and response, **never secrets** | separate |
| `BrowserSession` | Database mirror of a live browser context (the Playwright objects themselves cannot be stored) | separate |
| `AutomationRun` | Audit trail of each workflow run: steps, durations, why it stopped | separate |
| `EmailConnection` | Gmail address, granted scopes and **encrypted** refresh token | one per user |
| `Notification` | In-app notifications | separate |
| `JobOpportunity` | Saved jobs (Job Opportunities page) | separate |

Dates in the profile are `"YYYY-MM-DD"` strings, so they never shift across time zones. Yes/No answers are `Boolean | null`. `null` means "not answered", and the engine treats it as "ask the user", never as "No".

## 3. The workflow (31 stages)

`services/application/applicationWorkflowService.js` is a resumable state machine. `run(id)` loads the application and calls the handler for its current stage. A handler does one of two things:

- It returns the **next stage**, and the loop continues.
- It **pauses**. It creates a `HumanAction`, moves to a waiting stage, stores `resumeStage` and stops.

When the user responds (`applicationActionsService.respond`), the stage is set to `resumeStage` and `run()` starts again in the background. Everything needed to continue is in MongoDB, so a pause can last days, and a server restart only loses the live browser. **Retry** reopens the portal and re-applies the user's earlier answers, matched by a stable `fieldId`.

```mermaid
stateDiagram-v2
  [*] --> APPLICATION_CREATED
  APPLICATION_CREATED --> OPENING_COMPANY_PORTAL
  OPENING_COMPANY_PORTAL --> CAPTCHA_REQUIRED: bot check
  OPENING_COMPANY_PORTAL --> CHECKING_ACCOUNT_STATUS
  CAPTCHA_REQUIRED --> CHECKING_ACCOUNT_STATUS: user solved it (re-checked)
  CHECKING_ACCOUNT_STATUS --> HUMAN_ACTION_REQUIRED: ACCOUNT_STATUS_UNKNOWN
  CHECKING_ACCOUNT_STATUS --> ACCOUNT_LOGIN_REQUIRED: ACCOUNT_EXISTS
  CHECKING_ACCOUNT_STATUS --> ACCOUNT_CREATION_REQUIRED: ACCOUNT_REQUIRED
  CHECKING_ACCOUNT_STATUS --> OPENING_JOB_APPLICATION: logged in
  CHECKING_ACCOUNT_STATUS --> DETECTING_FORM_FIELDS: already on the form
  ACCOUNT_CREATION_REQUIRED --> FILLING_ACCOUNT_DETAILS
  FILLING_ACCOUNT_DETAILS --> ACCOUNT_REVIEW_REQUIRED
  ACCOUNT_REVIEW_REQUIRED --> ACCOUNT_SUBMISSION_PENDING: user approved
  ACCOUNT_SUBMISSION_PENDING --> OTP_VERIFICATION_REQUIRED
  ACCOUNT_SUBMISSION_PENDING --> EMAIL_VERIFICATION_REQUIRED
  ACCOUNT_SUBMISSION_PENDING --> ACCOUNT_LOGIN_REQUIRED: duplicate account
  ACCOUNT_SUBMISSION_PENDING --> ACCOUNT_CREATED
  OTP_VERIFICATION_REQUIRED --> CHECKING_ACCOUNT_STATUS
  EMAIL_VERIFICATION_REQUIRED --> CHECKING_ACCOUNT_STATUS
  ACCOUNT_LOGIN_REQUIRED --> CHECKING_ACCOUNT_STATUS: user signed in
  ACCOUNT_CREATED --> ACCOUNT_VERIFIED
  ACCOUNT_VERIFIED --> OPENING_JOB_APPLICATION
  OPENING_JOB_APPLICATION --> DETECTING_FORM_FIELDS
  DETECTING_FORM_FIELDS --> MAPPING_PROFILE_DATA
  MAPPING_PROFILE_DATA --> DOCUMENT_UPLOAD_REQUIRED: no resume
  MAPPING_PROFILE_DATA --> FILLING_APPLICATION
  FILLING_APPLICATION --> MANUAL_INPUT_REQUIRED: blanks / confirmations
  FILLING_APPLICATION --> VALIDATING_APPLICATION
  MANUAL_INPUT_REQUIRED --> VALIDATING_APPLICATION: user continued
  VALIDATING_APPLICATION --> APPLICATION_REVIEW_REQUIRED
  APPLICATION_REVIEW_REQUIRED --> SUBMISSION_PENDING: user approved
  SUBMISSION_PENDING --> SUBMITTING_APPLICATION
  SUBMITTING_APPLICATION --> SUBMISSION_CONFIRMED: portal evidence
  SUBMITTING_APPLICATION --> MANUAL_INPUT_REQUIRED: portal validation errors
  SUBMITTING_APPLICATION --> APPLICATION_OUTCOME_UNKNOWN: no evidence / timeout
  SUBMISSION_CONFIRMED --> AWAITING_CONFIRMATION_EMAIL: Gmail connected
  AWAITING_CONFIRMATION_EMAIL --> CONFIRMATION_RECEIVED
```

`VERIFICATION_EXPIRED`, `APPLICATION_FAILED` and `APPLICATION_BLOCKED` can be reached from the stages that wait or work. The live page shows each stage separately, never as a generic "in progress".

### Safety rules enforced in code

| Rule | Where |
|---|---|
| No registration without approval | `submitAccount` requires `latestApproval('APPROVE_REGISTRATION')`. Under autopilot the approval is created by `recordAutoApproval` (marked `auto`, with the authorisation date) |
| No submission without approval; a new review cancels old approvals | `latestApproval` + `supersedeApprovals`; autopilot approves only after `readinessProblems` is empty |
| Never submit twice | `submitAttemptedAt` is saved **before** the click. `submitApplication` only evaluates the page afterwards; `retry` and `cancel` refuse once it is set |
| Never register twice | `CompanyAccount` (unique index) is checked first; a duplicate-account response switches to sign-in |
| Success only on evidence | `submissionService.classifySubmission`, `accountVerificationService.inspectRegistrationOutcome` |
| Unknown fields are never guessed | `fieldMapper.mapField`: no candidate, ambiguous or below threshold → a remembered answer, or the question is asked once (`learnable`) |
| Declarations and sensitive values | `declaration` / `confirm` flags in `fieldDictionary.js` → `NEEDS_USER_CONFIRMATION`, unless `autopilot.authorizeSubmission` / `autopilot.fillSensitive` |
| CAPTCHA goes to the human; codes go to Gmail first | `challengeDetector` → `pauseForChallenge` → `verifyFromGmail` (OTP / email link only) → otherwise live handoff |
| Never apply twice by itself | under autopilot, "already applied" stops the workflow (`APPLICATION_BLOCKED`) |

## 4. Route → controller → service map (main flow)

| Route | Controller | Service → model |
|---|---|---|
| `POST /api/applications` | `applicationController.create` | `applicationHistoryService.create` → URL/SSRF check → `Application.create` |
| `POST /api/applications/:id/start` | `start` | `applicationActionsService.start` → `workflow.run()` (background) |
| `GET /api/applications/:id` | `detail` | `history.detail` → `Application` + `ApplicationField` + `HumanAction` + `AutomationRun` |
| `POST /api/human-actions/:id/respond` | `humanActionController.respond` | `actions.respond` → validate per type → resolve `HumanAction` → `resumeAt(stage)` |
| `PATCH /api/applications/:id/fields/:fieldId` | `setFieldValue` | `actions.setFieldValue` → `formFiller.fillField` (live page) → read back → `ApplicationField` |
| `POST /api/applications/:id/fields/:fieldId/confirm` | `confirmField` | fill the stored `fillPlan` after explicit confirmation |
| `POST /api/applications/:id/relatives` | `setRelatives` | save decision → re-map relatives fields → fill (NA only if "No" and the form asks for NA) |
| `POST /api/applications/:id/handoff-ticket` | `handoffTicket` | `streamTicketService.issueTicket` (60 s, single use) |
| `WS /ws/handoff?ticket=` | `ws/handoffSocket.js` | redeem ticket → CDP screencast frames ↔ click/type/key/scroll |
| `GET /api/stream?ticket=` | `streamController.stream` | `eventBus.subscribeUser` → SSE |
| `PUT /api/profile` | `profileController.updateProfile` | `profileService.updateProfile` (partial, typed) |
| `POST /api/documents` | `documentController.upload` | `documentService.storeDocument` (magic-byte check, random name) |
| `GET /api/email/oauth/callback` | `emailController.callback` | `gmailOAuthService.handleCallback` (signed state) |

## 5. The form engine (generic, plus adapters)

1. **`pageInspector.js`** (runs inside the page). It walks the DOM in order and records, for every visible control: its label (aria-labelledby → `label[for]` → wrapping label → aria-label → a nearby label element → the first cell of the table row → placeholder), type, required flag (`required`, `aria-required`, `*`), options, current value, section heading, help text and errors. It also records buttons, section notes and challenge signals. Each element gets a stable `data-jm-field` marker that stays the same across re-inspections.
2. **`formDetector.js`** combines frames, cleans labels and assigns an `instance` number to each repeated block ("Company Name" #0, #1…). It builds a stable `fieldId` (`section|label|instance`) and a list of fallback locators: marker → id → name → accessible label → placeholder → CSS path.
3. **`fieldMapper.js` + `fieldDictionary.js` + `profileResolvers.js`** score each label against the dictionary, using section context (for example, "Designation" under Relatives Working is a relative's designation, not your own). Below 0.75 confidence, or a near tie between two candidates, means no fill. The mapper then resolves the profile value and formats it for the control: date format from the placeholder, options matched by `optionMatcher.js`. It never derives one value from another (CTC is never filled with fixed pay).
4. **`formFiller.js`** fills a field and reads the value back. It uploads files under their original name.
5. **`formValidator.js`** re-reads the page after manual input and right before submitting.
6. **Adapters** (`adapters/indigoAdapter.js`) hold only the differences for a company: label overrides, the "remove work experience section" instruction, the date-format fallback. The engine itself stays generic.

## 6. Live updates and human handoff

- **SSE:** services call `publishToUser(userId, type, data)`. Data goes through `redact()` before it is sent. The UI subscribes with a single-use ticket and refreshes on `application.updated` and `humanAction.*`. It also polls every 4 s while a run is active, as a safety net.
- **Chrome window modes** (`browserManager.js`): with `BROWSER_HEADLESS=false` the default is `tabs`. Each Job Maxxxing user gets one persistent Chrome window (`launchPersistentContext`, profile in `BROWSER_PROFILE_DIR/<userId>`, password saving off), and each application session is a new tab in it (`newSessionPage`). A session owns its first tab and any tab opened from it (matched by `page.opener()`); closing a session closes only its tabs. The page uses the real window size (no fixed viewport), so the live view reads the size from the page. The application's tab is brought to the front when it starts and whenever a step needs the user. `isolated` (default when headless) is the original model: a throw-away `BrowserContext` per application.
- **Live browser:** `services/browser/liveStream.js` keeps **one** Chrome DevTools Protocol screencast per session and sends its JPEG frames to every connected viewer (the panel on the application page, the separate live tab at `/live/:id`, another device). So the bot's actions and input from any viewer appear in all of them at once. A viewer can connect before the session exists; it gets `status: waiting` ("Starting the browser…") and is attached when the browser starts. It follows new pages and restarted sessions, and stays connected when the browser closes.
- **Input** (`ws/handoffSocket.js`, owner-only, single-use ticket): mouse down / move / up with button and click count (drag, double-click, right-click, hover), typing and paste (`insertText`), allow-listed keys with Shift / Ctrl, and only the Ctrl+A / C / X / V / Z / Y shortcuts. Coordinates are bounded, there is a rate limit, and messages are applied strictly in order through a per-connection queue. A native `<select>` popup is not part of the screencast, so a press on a dropdown returns its options to that viewer (`type: select`) and the choice comes back as `select-option`. Chrome is driven over a pipe, so no debugging port is opened.
- **Opening the tab:** browsers only allow new tabs from a click, so **Start automation** opens a placeholder tab synchronously, creates and starts the application, then points the tab at `/live/:id` (`frontend/src/liveTab.js`). The main tab is named `jm-main` so the live tab's links return to it. If pop-ups are blocked, the application page shows a link instead.

## 7. Gmail confirmation tracking

The app uses the OAuth authorization-code flow with a signed, 10-minute `state`, the `gmail.readonly` scope and an encrypted refresh token. The poller searches messages received after `submitAttemptedAt` and reads only metadata and the snippet. `confirmationEmailService.scoreEmail` rejects OTP, verification and "registered" emails, and requires an application-confirmation phrase plus the company domain or name. It adds points for the job title and the portal reference. If two applications to the same company could match the same email, the status becomes `STATUS_UNCERTAIN` and nothing is guessed.

## 8. Autopilot and the bot's memory

**Settings (`User.autopilot`, `User.portalPasswordEncrypted`).** `portalEmail`, an encrypted default portal password, `fillSensitive` (default on) and `authorizeSubmission` + `authorizedAt`. `workflowContext.loadContext` turns them into `ctx.autopilot` and also loads `ctx.memory`.

**Accounts.**
1. `checkAccountStatus` sees a sign-in page for an unknown account → `loginRequired` tries the portal email + default password once (`autoLoginTried`).
2. If sign-in fails and no account is known → `autoCreateTried`, registration.
3. `fillAccountDetails` fills the form with the portal email, checks the default password against the rules read from the page (or generates a compliant one, saves it encrypted on the `CompanyAccount` and notifies the user), picks the most private visibility, declines marketing, accepts the terms and records the approval as an `auto` `HumanAction`. A CAPTCHA embedded in the form is the only pause.
4. After Create Account / Sign in, `session.verificationSince` is set. When the portal asks for a code or an email link, `verificationMailService.waitForVerification` polls Gmail (`AUTOPILOT_EMAIL_WAIT_SECONDS`, `AUTOPILOT_EMAIL_POLL_SECONDS`), ranks messages by company / domain / keywords, extracts the code or the verification link, and enters / opens it. Used message ids are remembered for the session; at most 3 tries, then the user is asked.

**Bot memory (`LearnedAnswer`).**
- A field the dictionary does not know, an ambiguous one, or a known one with no profile value is looked up in memory (`learnedAnswerService.findMatch`: same profile key or label key → 1.0; otherwise word overlap ≥ 0.75 with at least 2 shared words; files never match text).
- Found → filled (`filledFromMemory`), or left blank if the user chose "leave blank" before (optional fields only).
- Not found → `NEEDS_USER_INPUT` with `learnable: true`, **for optional fields too**, and `readinessProblems` blocks on it.
- The user's answer — typed in our UI, entered in the live browser (picked up by `rescanFields`), or "leave blank" — is saved by `learnFromFields`. Answers whose question names the company ("Why IndiGo?") are scoped to that company. The relatives decision is stored per company (`kind: RELATIVES`).
- Fields revealed by an answer (passport → expiry date) are detected again at validation (`handleRevealedFields`).

| Route | Service |
|---|---|
| `GET/PUT /api/autopilot` | `autopilotService.getSettings / updateSettings` (password write-only) |
| `GET /api/memory`, `PATCH/DELETE /api/memory/:id` | `learnedAnswerService.list / update / remove` |
| `GET /api/portal-accounts`, `POST /api/portal-accounts/:id/reveal` | `CompanyAccount` list; owner-only password reveal (rate-limited) |

## 9. Scaling notes

- The event bus, rate limiter and ticket store are in memory. For more than one API instance, move them to Redis (the interfaces stay the same).
- Browser sessions are per process. Running more than one instance needs sticky routing by application id, or a separate automation worker pool fed by a queue (BullMQ).
- `MAX_CONCURRENT_SESSIONS` caps the number of Chrome contexts.
