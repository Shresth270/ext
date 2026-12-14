# Development progress

All 16 phases were built in a single pass, as requested, rather than one at a time with approval between phases. There was no existing codebase in the request, so the project was built from scratch on the MERN stack (with Playwright for the browser automation).

| # | Phase | Status | Main files |
|---|---|---|---|
| 1 | Inspect project / architecture | Done (new project) | `docs/ARCHITECTURE.md` |
| 2 | Central profile and secure profile APIs | Done | `models/ProfessionalProfile.js`, `services/profile`, `validators/profile.js`, `pages/Profile.jsx` |
| 3 | Resume and document management | Done | `models/Resume.js`, `services/documents`, `services/resume`, Resume Analyzer and Optimizer pages |
| 4 | Application creation and job URLs | Done | `applicationHistoryService.js`, `models/JobOpportunity.js`, `utils/urlGuard.js` |
| 5 | Browser foundation, isolated sessions | Done | `browserManager.js`, `sessionManager.js` |
| 6 | Account detection | Done | `accountDetectionService.js` |
| 7 | Account creation detection and mapping | Done | `accountCreationService.js`, `passwordRules.js` |
| 8 | Account verification, email verification, handoff | Done | `accountVerificationService.js`, `humanHandoffService.js`, `ws/handoffSocket.js` |
| 9 | Universal form detection and mapping | Done | `pageInspector.js`, `formDetector.js`, `fieldDictionary.js`, `fieldMapper.js`, `optionMatcher.js`, `profileResolvers.js`, `adapters/*` |
| 10 | Filling, uploads, repeatable sections | Done | `formFiller.js`, `documentUploader.js`, `expandRepeatableSections` |
| 11 | Missing-field dashboard and manual completion | Done | `formValidator.js`, `applicationActionsService.js`, `FieldsPanel.jsx` |
| 12 | CAPTCHA detection and human-in-the-loop | Done | `challengeDetector.js`, `HandoffViewer.jsx` |
| 13 | Review, consent, final submission | Done | workflow handlers, `ActionPanel.jsx` |
| 14 | Submission verification and history | Done | `submissionService.js`, `ApplicationHistory.jsx` |
| 15 | Gmail confirmation tracking | Done | `services/email/*`, `jobs/index.js`, Settings page |
| 16 | End-to-end testing, security review, docs | Done | `tests/**`, `mock-portal/`, `docs/*` |

## Test results (last run)

```
npm test   (backend)
# tests 126
# suites 20
# pass 126
# fail 0
# duration_ms 62700
```

- Unit: 115
- API and Gmail matching: 19
- End-to-end against the mock portal in real Chrome: 18 (manual mode 5, account paths 4, autopilot 4, live tab sync 5, account paths now 5, bot Chrome window 5)
- Total: 173 passed, 0 failed
- A separate UI walkthrough (Playwright driving the React app, the API and the mock portal) completed the whole journey and produced the screenshots in `docs/screenshots/`.

## Changes made from the IndiGo screenshots

- An OTP "Passcode" step follows Create Account. It is detected and handed to the user.
- Terms are accepted through a "Read and accept the data privacy statement" **dialog**, with no checkbox. The bot accepts it only after the user does.
- "Hear more about career opportunities" is **pre-ticked** on the portal. It is un-ticked unless the user opts in.
- Profile visibility uses **radio buttons** laid out in a table. Labels are read from the row's first cell.
- The relatives question is a **free-text box**. "NA" is entered only after the user answers No, and only because the section asks for it.
- Sections start as "There are no items in this section" + Add. The bot clicks that section's own Add button, once per profile record.
- Pilot and cadet blocks marked "Only applicable for…" are removed when they don't apply. Work experience is removed when the form says so and the profile has none.
- "Expand all sections" is clicked before reading the form. Dates use DD/MM/YYYY. "No Selection" placeholders are ignored.
- The password rules (8–18 characters, upper and lower case, a number or punctuation, no spaces or Unicode) are read from the page text.

## Autopilot update

- **Sensitive details** are filled from the profile without confirmation (Settings → Autopilot → "Fill sensitive details", on by default).
- **Bot memory:** any field the bot cannot fill (unknown, ambiguous, or missing from the profile, required *or optional*) is asked once; the answer, or "leave blank", is saved in `LearnedAnswer` and reused for the same or similar questions. Answers are editable under Settings → Bot memory.
- **One portal identity:** the email + password saved in Settings are used to sign in and, when sign-in fails, to register. A portal that rejects the password gets a compliant generated one, saved encrypted under Settings → Portal accounts.
- **Gmail verification:** one-time codes and verification links are read from Gmail and used automatically.
- **Consent:** one authorisation in Settings covers accepting terms, signing declarations and submitting without a final review. Without it the earlier approval steps remain.
- Found and fixed while testing: a field revealed by the user's own answer (passport → expiry date) was not noticed until the next application; validation now re-reads the form for new fields. The singular heading "1 field need your attention" was corrected, and the Settings email box no longer resets while you type.

## Live browser tab

- **Start automation** (and Retry) opens the live browser in its own tab, full-window, in sync both ways with the automated browser and with every other view.
- One shared screencast per session instead of one per viewer. Viewers can connect before the browser starts and stay connected across restarts.
- Full control from the tab: press, drag, release, hover, double- and right-click, ordered typing, paste, Ctrl+A / Z, and native dropdowns (shown as a list in the tab, opening upwards near the bottom edge).
- The step the bot needs from you is shown in the tab's top bar (Done, code box or Retry).

## Real Chrome tab per application

- With `BROWSER_HEADLESS=false`, each application opens as a new tab in the bot's own visible Chrome window (one window and profile per user). The website's live browser mirrors that tab both ways; checked on a real screen: a keypress in the Chrome tab showed up on the website, and a click on the website moved the Chrome tab on.
- Start no longer opens the website's picture tab in this mode; the application page shows the live panel automatically, with **Show Chrome tab** to bring the tab forward.

## Leave blank, remembered

- Every answer you give is kept in the bot's memory, not only answers to new questions: values typed on the website or in the browser, and **Leave blank**, on known fields too (Middle Name, Alternate Phone…). Declarations, passwords, per-portal account choices and files are never kept.
- A field you leave blank moves to **Left blank by you** (marked **remembered**, with **Fill instead**). On the next application, similar fields are left blank by themselves and listed there.
- Errors from a field's buttons now show next to that field.

## Always your installed Google Chrome

- With `BROWSER_EXECUTABLE_PATH` empty, the bot now opens your installed Google Chrome (Playwright's `chrome` channel), not Playwright's test browser or Edge. The startup log and Settings show which browser is in use, with a warning if it isn't Google Chrome.
- Chrome's sandbox stays on on Windows and macOS, so the "--no-sandbox" warning bar is gone.

## One-command setup

- From the top folder, `npm run setup` installs all three parts and creates `backend/.env` (new secrets, visible Chrome, mock portal allowed). `npm run dev` starts all three in one window, and Ctrl+C stops them. Checked on a fresh copy.

## The website matches the portal's controls; edits on the portal sync back

- **Real dropdowns:** custom dropdowns (choices appear only when opened) are detected, opened once to read their choices, then closed. Styled dropdowns with a real `<select>` hidden behind them use the hidden `<select>` and its options. The website shows the same list as the portal, and a **Load the choices** button opens a dropdown on demand.
- **Same controls:** radio buttons, checkboxes, text areas (with the length limit) and dates with the portal's placeholder. Choosing from a dropdown or radio applies straight away.
- **The portal's words:** the field's own hint and placeholder, plus the section's "enter NA…" instruction, with a one-click **NA** (or the portal's own "NA" choice).
- **Two-way sync:** typing or choosing directly on the portal page re-reads the form. The field updates and leaves the attention list, the answer goes to memory, and follow-up fields are added. Answers given on the website also re-read the form, so follow-ups appear at once. The bot's own fills are ignored, and a run never overlaps a re-read.
- **SuccessFactors links:** `career?_s.crb=…` links (which work only in your own browser) are refused when you add the application, with what to copy instead. Session tokens are removed from other links. The "requested operation is not available" page is recovered once by reopening the job.

## Chrome extension

`extension/` is a Manifest V3 extension that runs in your everyday Chrome and works without the website, backend or database.

- You keep your profile, resume and settings on the extension's own page. **Start automation** (popup, bar on the page or Alt+Shift+F) fills the form on the current tab, including sensitive details. Those are on by default and can be turned off.
- Marks on the page: red = required and empty, yellow = optional and empty, green = filled by the bot, blue = yours.
- **Store new field values to memory** (popup, bar or Alt+Shift+S) saves what you typed. The same or a similar question is filled next time.
- It never presses Submit and never ticks declarations, consent or terms boxes.
- The engine is shared, not copied. `build.mjs` bundles the backend's page inspector, field mapper, option matcher, adapters and memory matching. The extension adds GitHub, address, education, skills and location questions.
- New shared module `backend/services/memory/memoryMatch.js`: pure memory matching, now also used by the website. It knows that common screening questions are the same question in different words.
- Also new in the backend: `formDetector.finalizeFields()`, and read-only dropdown inputs are no longer treated as locked.
- Fills React / Angular / UI5 forms through native setters and events, plus custom and hidden dropdowns, file uploads, cross-site form iframes, collapsed sections and Add blocks. Ad, chat, payment and cookie-banner frames are skipped.
- Tests: 16 (engine; the real extension in Chrome against the mock portal, a React form, custom dropdowns and an iframe). Backend still 173/173.

## Known limitations and next steps

1. **Formal Education / Fresher sections:** the requested profile has no education category, so these sections are left empty, with a reason shown. Adding `education[]` to the profile would be the next improvement.
2. **Real portal markup:** the IndiGo adapter was built from screenshots and checked against a faithful local copy, not the live site. Expect small selector or label fixes after the first real run, in `adapters/indigoAdapter.js`.
3. **SuccessFactors upload dialogs:** the live "Upload a CV" tile may open a picker dialog (device, cloud...). If the file input is not reachable directly, the field shows as needing input and you attach the file through the live browser.
4. **Several instances:** the event bus, rate limiter and tickets are in memory, so use Redis to run more than one instance. Browser sessions need sticky routing or a worker queue.
5. **AI field mapping:** unknown fields are asked once and remembered. An optional LLM step could suggest an answer from the profile for the user to accept with one click.
6. **SMS codes:** only codes sent by email are read automatically. A code sent by SMS is still typed by the user.
7. **Sites that sign in only through Google:** Google refuses sign-in inside any automated browser, so careers sites that require a Google account (Google Careers itself) cannot be automated. The run stops with a clear reason; apply on those sites in your normal browser. Portals with their own email + password accounts (SuccessFactors, Workday, Greenhouse, Lever...) are unaffected.
8. **Several applications at once in visible mode:** Chrome only draws the tab in front, so the live picture of a background tab pauses until that tab is shown (the bot keeps working). Use **Show Chrome tab** on the application you are watching.
9. **Very long dropdowns** that only load choices as you scroll or type (some city/college lists) may show only the first part of the list here; use **Load the choices** again, or pick it in the live browser.
10. **Live tab limits:** dropdowns inside iframes, native file pickers and the browser's own dialogs are not shown in the live view. Copying text from the portal goes to the automated browser's clipboard, not yours.
