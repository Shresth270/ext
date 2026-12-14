# Job Maxxxing — Chrome extension

Fills job application forms from your profile and the answers you have stored. It works in your everyday Chrome, on the page you are looking at. You don't need the website, the backend or MongoDB for it.

1. Fill in your profile once (the extension's own page).
2. Open an application form and press **Start automation**.
3. The bot fills everything it knows. Sensitive details are included: date of birth, gender, marital status, nationality, disability, name as per Aadhaar, salary and CTC.
4. What's left is marked on the page:
   - **red**: required and empty
   - **yellow**: optional and empty
   - **green**: filled by the bot, so you can check it
   - **blue**: filled or changed by you
5. Fill the red and yellow fields, then press **Store new field values to memory**. Next time, the same or a similar question is filled automatically.
6. Review the form and press the site's **Submit** button yourself. The extension never submits. It never ticks declarations, consent or terms boxes either; those stay red for you.

| On the form | Popup | React form (Greenhouse-style) | Profile page |
|---|---|---|---|
| ![](../docs/screenshots/ext-1-bar-on-form.png) | ![](../docs/screenshots/ext-2-popup.png) | ![](../docs/screenshots/ext-3-react-form.png) | ![](../docs/screenshots/ext-4-profile.png) |

## Install (Windows, macOS, Linux)

The extension is already built, in `extension/dist`. You don't need Node.js for it.

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension\dist` folder (for example `C:\Users\you\job-maxxxing\extension\dist`).
4. Pin it: click the puzzle icon next to the address bar, then the pin next to **Job Maxxxing**.
5. The profile page opens by itself. Fill in what you want filled, and add your resume under **Documents**.

After you replace the files with a newer version, click the reload arrow on the extension's card in `chrome://extensions`.

## Using it

- **Start automation**: the button in the popup, **Fill again** in the bar on the page, or **Alt+Shift+F**.
- **Store new field values to memory**: the popup, the bar, or **Alt+Shift+S**.
- **Next empty field** (in the bar) jumps to each red, then yellow, field and says why it's empty: a new question, missing from your profile, a declaration, or a choice the site doesn't offer.
- New fields are filled as soon as they appear: a follow-up question revealed by an answer, a collapsed section you open, or a block you add with **Add** (work experience, education, languages).
- Forms inside an iframe (common on career sites) are filled too, and the bar counts their fields.
- A new page (a full page load) needs **Start automation** again. Single-page forms (Workday-style steps) keep going.

**What gets remembered.** Only values you typed or changed after pressing Start automation. Your answer to a question that names the company ("Why do you want to join IndiGo?") is used only for that company. Passwords, one-time codes, CAPTCHAs, files, declarations and consent boxes are never stored. If you change a value that came from your profile, the bar tells you to update the profile instead. Edit or delete any remembered answer under **Memory** on the profile page.

**Similar questions.** The match uses the same words in any order, or a close rewording. Common screening questions count as the same question whatever the wording: how you heard about the job, work authorisation, sponsorship, 18 or older, shifts, travel, backlogs, education gap, preferred location, expected stipend, coding profiles.

**Settings** (profile page):
- **Fill sensitive details automatically**: on by default. Turn it off and those fields are left marked for you.
- **Outline fields the bot filled**: the thin green line.
- **Relatives working at the company**: "No / NA" by default, or leave those questions for you.

**Backup.** Export your profile and memory to a file, optionally with your resume, and import it on another computer. You can also import a plain profile JSON with `personal`, `contact`, etc.

## Privacy

Everything is stored in Chrome's extension storage on your computer (`chrome.storage.local`). Nothing is sent anywhere, and the extension makes no network requests. It reads a page only when you press a button on that tab. Chrome shows "read and change data on all websites" when you install it, because it has to fill forms on whatever site you apply on.

## Limits

- Chrome doesn't let extensions run on `chrome://` pages or the Chrome Web Store.
- Unusual custom controls can stay red if the bot can't fill them. Fill them yourself and press Store; most are filled from memory next time.
- Dates are filled only when the field shows its format (a placeholder like DD/MM/YYYY, or a date picker) or the site is known.
- It doesn't solve CAPTCHAs or fill one-time codes. Do those yourself.
- It doesn't hide that it's filling the form, and it doesn't pretend to be a person (no fake mouse movements or random delays). Sites can still have rules about automated tools; check them.

## For developers

```bash
cd extension
npm install
npm run build      # writes dist/ (and build/engine.cjs for the tests)
npm run watch      # rebuild on change
npm test           # engine tests + the real extension in Chrome against the mock portal
```

The form engine is not copied. `build.mjs` bundles it straight from `../backend/services/browser/*` and `../backend/services/memory/memoryMatch.js`, so the website and the extension read and answer forms the same way. The mapper's dictionary and resolvers are swapped for `src/engine/dictionary.js` and `src/engine/resolvers.js`, which add GitHub, address lines, education, skills and location.

```
extension/
├── src/
│   ├── manifest.json        Manifest V3: activeTab, scripting, storage; popup, options page, shortcuts
│   ├── background.js        Start / Store on a tab: injects the content script into every frame, saves memory
│   ├── content/index.js     In the page: read fields → map → fill → mark red / yellow → collect your answers
│   ├── content/dom.js       Filling with native setters + events (React-safe), custom dropdowns, files
│   ├── content/bar.js       The bar on the page (shadow DOM)
│   ├── content/marks.css    Red / yellow / green / blue outlines
│   ├── engine/              Extension additions to the shared engine
│   ├── shared/              Memory store, company detection, storage defaults
│   ├── popup/  options/     Toolbar popup; profile, documents, settings, memory, backup
│   └── icons/
├── tests/                   engine.test.cjs, extension.e2e.test.cjs, React fixture form
├── build.mjs
└── dist/                    Built extension (load this folder)
```

The tests start the local mock portal and a React test form, load `dist/` into Chrome and drive it through the service worker and the real popup. **Last run: 16 tests, 16 passed.** They cover:
- the IndiGo-style form, including sensitive fields, the resume upload, the NA relatives section, a collapsed section and Add blocks
- red, yellow and green marks
- the declaration left unticked, and nothing submitted
- Store, and reuse on the next application
- a React form (controlled inputs, search dropdown, file, popup buttons)
- custom and hidden dropdowns
- a cross-site iframe
- the sensitive-details setting off
- the profile and memory page
