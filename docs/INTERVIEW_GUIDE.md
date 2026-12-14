# Interview guide: how Job Maxxxing works, module by module

For each module: **the problem it solves → files → how data flows → how to test it by hand → questions you may be asked (with short answers).**

---

## 1. Authentication and the API skeleton

**Problem:** every request must know who the user is, reject bad input, and never leak internals.

**Files:** `app.js`, `server.js`, `middleware/{auth,validate,errorHandler,rateLimit,requestId}.js`, `services/auth/authService.js`, `validators/*`.

**Flow:** `POST /api/auth/login` → `validate(loginBody)` → `authController.login` → `authService.login`, which finds the user, runs `bcrypt.compare` and signs a JWT `{sub, tv}` → the response. On later requests, `requireAuth` verifies the JWT, loads the user and checks `tokenVersion`, which is how "log out everywhere" works.

**Test by hand:** register, then call `GET /api/profile` without a token (401) and with one (200).

**Questions**
- *Why does `tv` (tokenVersion) live inside the JWT?* JWTs can't be revoked individually. Incrementing `tokenVersion` makes every older token invalid.
- *Why the same error for "unknown email" and "wrong password"?* To stop account enumeration. A dummy bcrypt compare keeps the timing the same too.
- *What does `validate()` add over Mongoose validation?* It rejects bad input before any database work, strips unknown keys (mass-assignment protection) and returns typed values (for example, `"91"` becomes `"+91"`).
- *Bug I found and fixed:* zod `.optional().transform(v => v || null)` turned a key that was **not sent** into `null`, so a partial profile update silently cleared the email. Every transform now keeps `undefined` as it is, and a regression test covers it.

---

## 2. Central professional profile

**Problem:** one source of truth that every form can draw from, without confusing similar values.

**Files:** `models/ProfessionalProfile.js`, `services/profile/profileService.js`, `validators/profile.js`, `frontend/src/pages/Profile.jsx`.

**Design decisions:** lists are embedded (small, always read together). Dates are `YYYY-MM-DD` strings. Booleans can be `null` ("not answered"). Fixed pay, variable pay, current CTC and expected CTC are separate fields that are never derived from each other. The Aadhaar name is used only when `aadhaarNameConfirmed` is true.

**Questions**
- *Embed or reference?* Embed when the data is bounded and always loaded with the parent. Reference when it grows without limit or is queried on its own (this is why `ApplicationField` is a separate collection).
- *Why store dates as strings?* `new Date('1992-03-14')` is midnight UTC, which displays as 13 March in some time zones. A date of birth is a calendar date, not a moment in time.

---

## 3. Documents

**Problem:** accept resumes safely and upload the right one to portals.

**Flow:** `multer.memoryStorage()` → `documentService.storeDocument`: extension allow-list → **magic-byte sniffing** (`%PDF-`, `PK` for DOCX) → random stored name → SHA-256 hash → text extraction (pdf-parse or mammoth) → `Resume` record. Downloads are checked for ownership and sent as attachments.

**Questions**
- *Why check magic bytes?* The browser's MIME type and the file extension are chosen by the client. The first bytes show what the file really is.
- *Why a random stored name?* Users can't guess other users' paths, and there are no path-traversal names.
- *How does the portal see the original file name?* `formFiller` uploads `{ name: originalName, buffer }` rather than the file stored on disk.

---

## 4. Browser foundation and isolated sessions

**Problem:** drive a real browser safely, one isolated session per application.

**Files:** `services/browser/browserManager.js`, `sessionManager.js`, `utils/urlGuard.js`.

**Key points:** one Chrome process, one `BrowserContext` per application (separate cookies and storage). The real user agent is used, with no stealth plugins. Navigations to private IPs are blocked (SSRF). Alert dialogs are dismissed unless the workflow expects one. A new tab opened by the portal is followed. Secrets such as the portal password live only in `session.secrets` in memory. Idle sessions are closed by the reaper. A crash marks sessions LOST, and **Retry** recovers them.

**Questions**
- *What is SSRF and how is it prevented?* The server fetching an attacker-chosen URL, for example `http://169.254.169.254`. Defence: http(s) only, DNS lookup with private ranges rejected, plus a route filter on top-level navigations.
- *Why not store Playwright objects in MongoDB?* They are live handles to a process and can't be serialised. The database keeps a `BrowserSession` mirror and the workflow is designed to be resumed.

---

## 5. Account detection, creation, verification and login

**Files:** `services/account/*`, `services/browser/passwordRules.js`, workflow handlers `checkAccountStatus`, `creationRequired`, `fillAccountDetails`, `submitAccount`, `loginRequired`.

**Flow:** `classifyPage()` combines signals (number of password fields, a "Retype Email" field, Sign Out links, Create Account buttons, an "already exists" message) into REGISTRATION_FORM, SIGN_IN_FORM, APPLICATION_FORM, JOB_PAGE or LOGGED_IN. Together with the `CompanyAccount` record this gives ACCOUNT_EXISTS, ACCOUNT_REQUIRED or ACCOUNT_STATUS_UNKNOWN. When the status is unknown, the user is asked.

**Registration has two halves around approval:** `prepare()` fills the plain fields, **un-ticks the pre-ticked "Hear more" box**, reads the password rules from the page and lists the choices. `submit()` runs only after the user approves: it enters the password twice, applies the user's choices, accepts the terms dialog **only because the user ticked "I accept"**, and presses Create Account. The outcome is judged from the page: created, OTP, email verification, pending approval, duplicate, validation error, challenge or unknown.

**Questions**
- *How do you avoid duplicate accounts?* A unique `CompanyAccount(user, host, email)` index is checked before submitting, its status is set to `REGISTRATION_SUBMITTED` before the click, and a "duplicate account" response switches to sign-in and never retries registration.
- *Where is the password kept?* In memory for the session. It is stored (AES-256-GCM, with the user and host as associated data) only if the user ticks "save credentials".

---

## 6. Universal form detection and mapping (the core)

**Files:** `pageInspector.js`, `formDetector.js`, `fieldDictionary.js`, `profileResolvers.js`, `optionMatcher.js`, `fieldMapper.js`, `adapters/*`.

**Flow:** inspect → normalise labels (`"Country/Region Code:*"` becomes `"country code"`) → score against the dictionary, with **section context** → resolve the profile value → format it for the control → decide FILL, CONFIRM, DECIDE or NONE, and record the reason.

**Rules that matter:**
- Confidence below 0.75, or two candidates within 0.05 of each other → `AMBIGUOUS_MAPPING`, not filled.
- An unknown required field → `NEEDS_USER_INPUT`. An unknown optional field → `OPTIONAL_NOT_FILLED`. Unknown whether required → flagged with "the form does not say".
- A dropdown with no clearly matching option → not filled, never "the closest" option.
- A date in an unknown format → confirmation needed (the format comes from the placeholder, or the adapter's fallback).
- `"No Selection"` placeholders are dropped, so "No" can never match "No Selection" (a bug the mock portal caught).

**Test by hand:** `npm run test:unit` (fieldMapper tests), or watch the live page during a run on the mock portal.

**Questions**
- *Why not one script per company?* It doesn't scale and breaks with every redesign. The generic engine handles about 95% of fields; an adapter holds the few overrides for a company.
- *Why not use CSS selectors?* They are brittle. Locators are tried in order (session marker → id → name → accessible label → placeholder → CSS path), and a locator must match exactly one element.
- *How are repeatable sections handled?* The engine counts the profile's records, clicks that section's **own** "Add" button until there is one block per record, and maps each block by its instance number. Non-applicable "Only applicable for pilots" blocks are removed, as the form instructs.

---

## 7. Blank fields and manual completion

**Files:** `formValidator.js`, `applicationActionsService.{setFieldValue,confirmField,skipField,setRelatives,recheck,focusField}`, `frontend/src/components/FieldsPanel.jsx`.

**Flow:** the user types a value in the panel → `PATCH /fields/:id` → filled into the live page → read back → FILLED (`userProvided`). Or they fill it in the live browser and click "re-check" → `rescanFields` reads every field again. "Show in browser" scrolls to the field in the live page and highlights it. Continue is refused while `readinessProblems()` is not empty.

**Questions**
- *How do you prove a field was really filled?* Every fill is read back from the DOM, and validation runs again right before submission.
- *Relatives "NA": why not write it automatically?* The form says "NA if no relatives". Writing it before the user confirms would mean the bot answering a conflict-of-interest question for them.

---

## 8. CAPTCHA detection and human handoff

**Files:** `challengeDetector.js`, `humanHandoffService.js`, `ws/handoffSocket.js`, `HandoffViewer.jsx`.

**Detection:** structural signals (reCAPTCHA anchor and bframe iframes, hCaptcha, Turnstile, the Cloudflare challenge form, captcha images) plus text signals. A text-only match on a page full of fields is ignored, an invisible reCAPTCHA v3 badge is not a challenge, and an unrelated iframe is not a CAPTCHA. Challenges inside a form are marked `embedded`, because they stay on screen after being solved; for those, the portal's response decides.

**Handoff:** pause → `HumanAction(COMPLETE_CHALLENGE, expiresAt)` → the UI opens the live view (WebSocket with a single-use ticket, CDP screencast, click and type relayed) → the user clicks Done → the workflow **re-checks** the page. If the challenge is still there, it pauses again with "still showing" (attempts are counted, and after 5 the application is blocked). If time runs out: `VERIFICATION_EXPIRED`, and Retry starts the check again.

**Questions**
- *Why never solve CAPTCHAs?* That would bypass a security control and violate the portal's terms. The product promise is assistance, not evasion.
- *Why tickets instead of the JWT in the WebSocket URL?* URLs end up in logs. A ticket is single-use, expires after 60 s and is bound to one user and one application.

---

## 9. Review, consent and submission

**Files:** `validateApplication`, `finalCheckBeforeSubmit`, `submitApplication`, `submissionService.js`.

**Flow:** validation passes → `APPROVE_SUBMISSION` holds the full review → approve → re-validate (if anything changed, back to manual input) → **set `submitAttemptedAt` before clicking** → click → classify: CONFIRMED (confirmation text plus reference), VALIDATION_ERROR (the form came back with errors, so it was not accepted and a corrected resubmission after a new approval is safe), DUPLICATE, CHALLENGE or UNKNOWN (→ `APPLICATION_OUTCOME_UNKNOWN`, never resubmitted).

**Questions**
- *What is idempotency here?* Pressing Submit must happen at most once. The marker is persisted before the side effect, so a crash after the click can never lead to a second click.
- *Why does a new review cancel old approvals?* So an approval of version 1 of a form can't authorise a changed version 2.

---

## 10. Gmail confirmation tracking

**Files:** `services/email/*`, `jobs/index.js`.

**Questions**
- *Which scope, and why?* `gmail.readonly`. Searching with `q` needs it (`gmail.metadata` does not allow `q`). Only metadata and the snippet are read.
- *How do you avoid false matches?* An application-confirmation phrase is required (OTP, verification and "registered" emails are rejected), the email must arrive after submission, and it must come from the company domain or name. The job title or portal reference raises confidence. Two possible applications → "uncertain".

---

## 11. Autopilot and the bot's memory

**Problem:** the user wants to do as little as possible: pass the CAPTCHA, answer genuinely new questions once, nothing else.

**Files:** `services/autopilot/autopilotService.js`, `services/memory/learnedAnswerService.js`, `services/email/verificationMailService.js`, the workflow (`verifyFromGmail`, `recordAutoApproval`, `canAutoSignIn` / `canAutoRegister`), `models/LearnedAnswer.js`.

**Flow:** sign-in page, account unknown → try the portal email + password once → fails → register (password checked against the page's rules, or a compliant one generated and saved encrypted) → the portal sends a passcode → poll Gmail for mail received after the click, pick the most likely message (company / domain / keywords), extract the code, type it → form filled from the profile **plus memory** → new questions pause the run once → answers saved → validation passes → submit under the stored authorisation.

**How memory matching works:** labels are normalised and reduced to content words ("Do you *hold* a valid Indian passport?" and "Do you *have* a valid Indian passport?" both become `indian passport valid`). Same key or same profile key = match; otherwise Jaccard overlap ≥ 0.75 with at least two shared words, so "Indian passport?" does not pick up the answer to "Passport expiry date". A remembered option must exist among the field's options, or the question is asked again. Questions naming the company are scoped to it, so "Why IndiGo?" is never reused for Air India.

**Questions**
- *Isn't auto-submitting risky?* It is opt-in, dated and reversible, and every delegated approval is stored like a manual one, so the history shows exactly what was approved and on whose authority. The bot still never guesses: anything new stops the run until the user answers, and "already applied" stops it instead of applying twice.
- *Why read Gmail instead of asking for the code?* The user already granted read-only access for confirmation tracking. The code is used once, in memory, never logged. If no mail arrives within the timeout, or the code is rejected 3 times, the user is asked as before.
- *How do you know the answer the user typed in the live browser?* `rescanFields` reads the page back; a field that was blank and now has a value becomes `userProvided`, and `learnFromFields` stores it.
- *Why ask about optional fields?* The user asked for it: optional answers can matter (passport, relocation). Asking once and remembering costs one click, including "Leave blank", which is also remembered.

**Live tab questions**
- *How do two views stay in sync?* There is one source of truth, the automated page. One screencast per session is fanned out to every viewer (`liveStream.js`), and every viewer's input goes to that same page. Nothing is synced between the viewers themselves.
- *Why can't the user pick from a dropdown in the screencast?* Chrome draws native `<select>` popups outside the page, so they never appear in the frames. The server intercepts the press, returns the options, and applies the choice with `selectOption`, which fires real `input`/`change` events.
- *Why open a blank tab first?* Pop-up blockers allow `window.open` only during a click. The application id is known only after an `await`, so the tab is reserved during the click and navigated afterwards.

---

## 12. Testing strategy

- **Unit (pure functions):** the mapper, rules and detectors, run with Node's built-in `node:test`.
- **API:** supertest against a real MongoDB, including ownership isolation.
- **End-to-end:** real Chrome against `mock-portal/`, a local copy of the IndiGo / SuccessFactors flows taken from the screenshots. It is never run against a real company site.
- **A bug the UI walkthrough found:** `redact()` turned ObjectIds into `{}` in live events, so the page never recognised its own updates. Fixed by serialising values through `toJSON` before redacting.

**Question:** *Why build a mock portal?* Tests must be repeatable and legal. Real portals change, rate-limit and forbid bots, and you can't create test accounts on them freely.
