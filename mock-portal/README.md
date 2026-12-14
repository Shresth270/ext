# Mock career portal (testing only)

A local copy of the IndiGo / InterGlobe (SAP SuccessFactors) registration and application flows, built from screenshots, with fictional data. Lets you develop and test the automation without touching a real company site.

```bash
npm install && npm start      # http://127.0.0.1:4010
```

- Job page: `/careers/job/R-1042` (add `?challenge=1` for a "verify you are human" page)
- Registration → Passcode (OTP) → application form → confirmation with a reference number
- `/__test/state` shows the in-memory state (passcodes, submitted applications); `POST /__test/reset` clears it

Never deploy this.
