# Job Maxxxing

An AI-assisted job application platform for experienced professionals. You keep **one professional profile**; Job Maxxxing uses it to sign in to (or create) your account on company career portals, fill their application forms and submit them, in an isolated browser.

**Autopilot.** Save one portal email + password, connect Gmail and give a one-time authorisation in **Settings → Autopilot**. From then on the bot signs in or registers by itself, reads the one-time code / verification link from Gmail, fills every field it knows (sensitive details included), signs the declaration, submits and tracks the confirmation email. **You are only needed for CAPTCHAs and for questions it has never seen — and those only once:** your answer goes into the bot's memory and similar questions (required or optional) are filled automatically next time.

**A real Chrome tab per application.** With `BROWSER_HEADLESS=false` (the default in `.env.example`), the bot has its own Chrome window on your screen. Each application opens there as a **new tab**, and you can use that tab like any Chrome tab. The live browser on the application page mirrors it both ways: what you do in the Chrome tab shows up on the website, and what you do on the website happens in the Chrome tab. The bot's window uses its own Chrome profile (`backend/.chrome-profile`), never your everyday one. Chrome doesn't allow programs to control your everyday profile, and keeping them apart keeps your personal accounts away from the bot. Portal sign-ins stay in that profile between applications.

**Live browser tab.** With Chrome hidden (`BROWSER_HEADLESS=true`), pressing **Start automation** opens a second tab with the automated browser in it, full-window. It stays in sync both ways: the bot's actions show up there as they happen, and anything you do in it (click, type, paste, drag, scroll, pick from dropdowns) happens in the automated browser. That applies to every open view: the tab, the panel on the application page, and the real Chrome window if it isn't headless. When the bot needs you, the step appears at the top of the tab with its own **Done** or code box.

**Chrome extension.** The same engine also comes as a Chrome extension that works on its own, in your everyday Chrome, with no server or database: keep your profile in the extension, open any application form, press **Start automation**, fill what it marks red (required) or yellow (optional), press **Store new field values to memory**, and press the site's Submit button yourself. See [`extension/README.md`](extension/README.md).

It is still a careful assistant, not an uncontrolled bot:

- It fills a field only when it is confident what the field means. A new question is asked once and remembered; it never guesses.
- It never solves CAPTCHAs and never hides that it is automated. Human checks are shown to you in a live browser view so you can complete them yourself.
- Accepting terms, signing declarations and submitting without review happen only after you tick the authorisation in Settings (recorded with its date, and every delegated approval is kept in the history). Without it — or with "fill sensitive details" switched off — each of those steps waits for you.
- It records success only when the portal shows evidence (a confirmation page, a reference number, a matching confirmation email). A click, a page change or a form disappearing does not count.
- Duplicates are prevented: it never registers an email twice, and once Submit has been pressed it never presses it again on its own.

| Live tab (opens on Start) | Dropdowns picked from the tab | |
|---|---|---|
| ![](docs/screenshots/15-live-tab.png) | ![](docs/screenshots/16-live-tab-dropdown.png) | |

| Autopilot settings | A new question, asked once | Next application: zero manual actions |
|---|---|---|
| ![](docs/screenshots/12-autopilot-settings.png) | ![](docs/screenshots/13-new-questions.png) | ![](docs/screenshots/14-zero-touch-application.png) |

| Live progress and human handoff | Fields requiring your attention (manual mode) | Review before submit (manual mode) |
|---|---|---|
| ![](docs/screenshots/03-captcha-handoff.png) | ![](docs/screenshots/07-manual-fields.png) | ![](docs/screenshots/09-review.png) |

---

## What's in the repository

```
job-maxxxing/
├── backend/        Express + MongoDB API, Playwright automation engine, tests
├── frontend/       React (Vite) app: dashboard, profile, automation UI, live browser view
├── mock-portal/    Local test career portal copying the IndiGo / SuccessFactors forms
├── extension/      Chrome extension (Manifest V3) using the same form engine; dist/ is ready to load
└── docs/           Architecture, interview guide, security notes, screenshots
```

**Main pages:** Dashboard · Professional Profile · Resume Analyzer · Resume Optimizer · Job Opportunities · Application Automation · Application History · Settings

---

## Quick start (Windows, macOS or Linux)

You need **Node.js 20+**, **MongoDB** running on `mongodb://127.0.0.1:27017`, and **Google Chrome** installed normally.

In the project's top folder (the one with `backend`, `frontend` and `mock-portal` in it):

```
npm run setup
npm run dev
```

- `npm run setup` (once): installs the three parts and creates `backend/.env` with new secrets. Chrome is visible, with one tab per application, and the local mock portal is allowed. If `backend/.env` already exists, it's kept as it is.
- `npm run dev`: starts the backend (:5000), the website (:5173) and the mock portal (:4010) in one window. Open **http://localhost:5173**. Ctrl+C stops everything.
- The backend's first lines include `Bot browser: Google Chrome (installed), …`. If they don't, the code in the folder isn't the current version.

<details><summary>Manual setup instead (three terminals)</summary>

1. `cd backend && npm install && copy .env.example .env` (macOS/Linux: `cp`). Set `JWT_SECRET` (48 random bytes, base64) and `CREDENTIAL_ENCRYPTION_KEY` (32 random bytes, base64), plus `ALLOW_INSECURE_PORTALS=true` and `ALLOW_PRIVATE_NETWORK_PORTALS=true` for the mock portal.
2. `cd frontend && npm install`, then `cd mock-portal && npm install`.
3. Run `npm run dev` in `backend`, `npm run dev` in `frontend` and `npm start` in `mock-portal`.
</details>

### Try a full application (autopilot)

1. Open http://localhost:5173, create an account, and fill in your profile. Upload a resume under **Profile → Documents**.
2. In **Settings → Autopilot**, save a portal email and password and tick the authorisation box. (Connect Gmail too if you set up the Google credentials below; locally the mock portal does not send real email.)
3. Go to **Application Automation** and paste `http://127.0.0.1:4010/careers/job/R-1042?challenge=1`.
4. On the live application page:
   - A second tab opens with the live browser (allow pop-ups for `localhost:5173` if your browser asks). Tick "I am human" there and press **Done** in the bar at the top.
   - The bot tries to sign in, finds no account, and registers one with your portal email and password.
   - Passcode: with Gmail connected it is read and entered automatically. Without Gmail, copy it from `http://127.0.0.1:4010/__test/state` into the code box.
   - Answer the new questions (why IndiGo, passport, passport expiry, relatives). The bot submits on its own.
5. Start a second application with `http://127.0.0.1:4010/careers/job/R-1077`. It signs in, fills the remembered answers and submits with **no manual steps**.

Untick the authorisation (and "fill sensitive details") in Settings to go back to the careful mode, where you approve the registration, confirm sensitive values, sign the declaration and approve the final review yourself.

### Optional features

- **Gmail confirmation tracking:** create an OAuth client (type: Web application) in Google Cloud with the redirect URI `http://localhost:5000/api/email/oauth/callback`. Put the client ID and secret in `.env`, then connect Gmail under **Settings**. It uses the read-only scope only.
- **AI resume feedback:** set `LLM_PROVIDER=gemini` (or `openai`) and `LLM_API_KEY`. Without a key, the resume tools use the built-in rule-based checks.

---

## Tests

```bash
cd backend
npm test            # everything (needs MongoDB running and Chrome available)
npm run test:unit   # fast, no browser or database
npm run test:api    # HTTP API + Gmail matching, needs MongoDB
npm run test:e2e    # full journeys in real Chrome against the mock portal
```

**Last run: 173 tests, 173 passed, 0 failed (about 2 min)**

| Suite | Tests | Covers |
|---|---|---|
| Unit | 115 | Bot memory matching (reworded questions, company-scoped answers, "leave blank"); autopilot mapping rules; reading codes and verification links from email; field mapping for every IndiGo label; compensation, experience, calling-code and legal-name separation; blank-field rules; sensitive-field and declaration rules; relatives/NA rules; repeatable sections; password rules (every Part 14 case); option matching; CAPTCHA, OTP and account-page detection; outcome classification; AES-GCM vault; log redaction; SSRF guard; stream tickets; confirmation-email scoring |
| API + Gmail | 21 | Every answer kept in memory ("Leave blank" on a known field like Middle Name is reused; declarations and passwords never kept; changing your mind replaces it); autopilot settings (portal password write-only), bot memory and portal accounts (owner-only); auth, validation, partial profile updates, file-signature checks, ownership isolation, ticket-based streams, error hygiene; Gmail matching that ignores OTP and account emails and reports an ambiguous email as "uncertain" |
| End-to-end | 29 | **Portal controls:** a custom dropdown's choices are read by opening it and a choice is applied; a styled dropdown uses the real hidden `<select>`; placeholder, section note ("enter NA") and length limit are kept; typing on the portal page updates the website by itself; the bot's own fills are not mistaken for yours. SuccessFactors expired page recovered once, then handed to you. **Bot Chrome window:** one user's applications are tabs in one window, another user gets their own; sign-ins shared between tabs, not between users; a tab opened by an application stays with it; closing an application closes only its tabs. **Live tab sync:** a viewer opened before the browser starts attaches when it does; two viewers share one picture and input from one shows in the other; typing order, paste, Ctrl+A, native dropdowns; the tab stays connected when the browser closes. **Autopilot:** 1st application needs only the human check and the new questions (sign-in attempt → account created → passcode read from a fake Gmail → sensitive values and declaration filled → submitted); 2nd application signs in and submits with zero human steps; the same job twice is stopped. **Manual mode:** bot check solved through the live handoff WebSocket → account question → registration review (rules read from the page, pre-ticked marketing box un-ticked, terms only on approval) → passcode (a wrong code is rejected) → form detection with Add/Remove of sections → mapping and filling → confirmations, relatives NA, declaration, unknown field → review → a single submission confirmed by the portal. Plus: duplicate account → sign-in, lost session → Retry keeps your answers, encrypted saved credentials, "already applied" warning |

Chrome extension: `npm run test:extension` from the top folder (16 tests: the engine, plus the unpacked extension in Chrome on the mock portal, a React form, custom dropdowns and a cross-site iframe).

End-to-end tests run only against the local mock portal. Never point automated tests at a real company site.

---

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): layers, data model, the 31-stage workflow, route → controller → service map, live updates, handoff and Gmail flows
- [`docs/INTERVIEW_GUIDE.md`](docs/INTERVIEW_GUIDE.md): each module explained (the problem it solves, its data flow and how to test it by hand), with likely interview questions and answers
- [`docs/SECURITY.md`](docs/SECURITY.md): threat model and every security control
- [`DEVELOPMENT_PROGRESS.md`](DEVELOPMENT_PROGRESS.md): what was built for each of the 16 phases, test results and known limitations

## Responsible use

Use the automation only on portals whose terms allow it and only for your own applications. It stops at verification challenges and at any page that blocks automated access. That is by design.
