# Job Maxxxing frontend

React 18 + Vite + React Router. `npm run dev` serves on :5173 and proxies `/api` (HTTP + SSE) and `/ws` (live browser WebSocket) to the API on :5000, so everything is same-origin.

- `src/api/` — fetch wrapper (JWT), `useLiveEvents` (SSE with single-use tickets)
- `src/pages/` — Dashboard, Profile, Resume Analyzer/Optimizer, Job Opportunities, Application Automation, ApplicationRun (live page), History, Settings
- `src/components/` — ActionPanel (approvals, OTP, review), FieldsPanel (fields needing attention), HandoffViewer (live browser), StageTimeline
