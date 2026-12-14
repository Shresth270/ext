# Security notes

| Threat | Control | Where |
|---|---|---|
| Stolen or guessed passwords | bcrypt (12 rounds); same error and timing for an unknown email or a wrong password; rate limiting on `/auth` | `authService.js`, `middleware/rateLimit.js` |
| Token theft or revocation | HS256 JWT with `tokenVersion` (log out everywhere); never sent in URLs | `authService.js` |
| Tokens in URLs (SSE, WebSocket) | Single-use, 60-second tickets bound to the user (and the application for handoff) | `streamTicketService.js` |
| Mass assignment / bad input | zod on every body, params and query; unknown keys stripped | `validators/*`, `middleware/validate.js` |
| Accessing another user's data | Every query is scoped by `user`; ownership checked before any action; 404 (not 403) to avoid revealing that something exists | services, `loadOwnedApplication` |
| Malicious uploads | Extension allow-list, magic-byte check, random stored names, size limit, `nosniff`, forced download | `documentService.js`, `documentController.js` |
| SSRF through job URLs | http(s) only, no embedded credentials, DNS lookup with private/loopback/link-local ranges rejected, route filter on navigations | `utils/urlGuard.js`, `browserManager.js` |
| Company-portal passwords | Never the Job Maxxxing password. The autopilot default password is AES-256-GCM encrypted with associated data `${userId}:portal-default`, write-only in the API (`select:false`, removed from `toJSON`). A per-portal password (registered in careful mode with "save", or generated because a portal rejected the default) is encrypted with `${userId}:${host}`; the owner can reveal it via a rate-limited POST with `Cache-Control: no-store` | `autopilotService.js`, `credentialVault.js`, `CompanyAccount.js` |
| The bot's Chrome profile (visible mode) | One profile per Job Maxxxing user in `BROWSER_PROFILE_DIR/<userId>` (folder created with mode 700), separate from your everyday Chrome profile. It holds portal cookies, so portal sign-ins persist between applications; Chrome's password manager is switched off there, so passwords typed by the bot are never saved. Excluded from git. For a shared server, use hidden mode (`isolated`: nothing persists) | `browserManager.js` |
| One-time codes and verification links from Gmail | Read only right after the bot registers or signs in, only from mail received after that moment; used once in memory; never stored, returned by the API or logged (the activity log says "Entered the one-time code", not the code); a verification link passes the same SSRF guard as job URLs | `verificationMailService.js`, workflow `verifyFromGmail` |
| Gmail tokens | OAuth code flow with a signed `state`; `gmail.readonly` only; refresh token encrypted; revoked on disconnect | `gmailOAuthService.js` |
| Bot memory | Answers are per user (every query scoped by `user`); company-specific answers are only reused for that company; the user can edit or delete each one | `learnedAnswerService.js` |
| Secrets in logs, events or errors | `redact()` on every log line and every live event; secret-looking keys and URL tokens removed; OTPs and passwords never stored in `HumanAction.response`; handoff keystrokes never logged | `utils/redact.js`, `eventBus.js`, `handoffSocket.js` |
| Exposing the browser | Playwright uses pipe transport (no debugging port); the handoff socket is owner-only, with allow-listed keys, bounded text, rate limits and in-viewport click bounds | `browserManager.js`, `handoffSocket.js` |
| Account-provider sign-in (Google, Microsoft, Apple, LinkedIn, Facebook, GitHub) | The bot never types into these pages (portal credentials are never sent there); the user signs in in the live browser. A provider that refuses automated browsers ("This browser or app may not be secure") stops the run with `AUTOMATED_SIGN_IN_BLOCKED`; it is not worked around | `identityProviders.js`, workflow `identityProviderStep` |
| Evading portal security | No CAPTCHA solvers, no token extraction, no fingerprint spoofing, no stealth plugins; challenges go to the user; access-denied pages stop the workflow | `challengeDetector.js`, workflow |
| Acting without consent | Terms, declarations, registration and submission without review happen only after the user ticks the authorisation in Settings (stored with `authorizedAt`; unticking it restores per-step approval). Each delegated approval is stored as a `HumanAction` marked `auto`. Sensitive values are filled directly only while "fill sensitive details" is on. Without these settings everything needs explicit approval, and a new review cancels older approvals | workflow, `autopilotService.js` |
| Duplicate side effects | `submitAttemptedAt` persisted before the click; `CompanyAccount` status set before registering; retry and cancel refuse once submitted | workflow |
| Response hardening | `helmet`, a CORS allow-list, `Cache-Control: no-store` on the API, generic 500 messages with a request id | `app.js`, `errorHandler.js` |

## Production checklist

- `ALLOW_INSECURE_PORTALS=false` and `ALLOW_PRIVATE_NETWORK_PORTALS=false`
- Long random `JWT_SECRET`; a 32-byte `CREDENTIAL_ENCRYPTION_KEY` kept in a secret manager (rotation is supported by the `v` field)
- HTTPS everywhere. Put SSE and WebSocket behind the same origin as the API.
- Move the rate limiter, ticket store and event bus to Redis when running more than one instance.
- Do not deploy `mock-portal/`.
