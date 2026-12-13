# Jocument — browser extension

Two features in one Manifest V3 package:

1. **Paste source** — records the page URL when you copy text, so pastes into Jocument can show source links on the AI report.
2. **Form copilot** — Grammarly-style **J** badge on essay-like fields and email inputs; opens a TipTap editor modal that can **Apply to form** and **cloud-save as a Jocument document**.

## Install (development)

1. Build the form-editor iframe bundle (required once, and after TipTap UI changes):

   ```bash
   cd my-project
   npm run build:form-editor
   ```

2. Open Chrome → **Extensions** → enable **Developer mode**.
3. **Load unpacked** → select this folder: `my-project/browser-extension` (or **Reload** after updates).
4. **Refresh** any form tab (required so the content script injects).
5. In the extension popup, set **App URL** to your running app (e.g. `http://localhost:5176`), then **Sign in**.
6. Run the app (`npm run dev` in `my-project`) and sign in once so the extension receives your session.

## Form copilot

1. Sign in to Jocument in a normal tab (extension popup should show **Signed in**).
2. Open a form → focus a text / email / multi-line field → click the **J** badge.
3. An **expanded panel** opens under the question (question stays visible) — not a full-screen modal.
4. As you type we mirror into the form field and save a draft. **Reload the form** and empty fields refill from that draft.
5. **Agent** opens a Cursor-style AI sidebar beside the panel. Edits use the same `suggest_change` tracked-change flow as Jocument (red strikethrough / green underline, Accept all / Reject all). **Done** closes the panel. **Open doc** opens the cloud document in Jocument.
6. As fields are filled, Padder keeps a compact applicant profile (name, email, and similar answers), including details already filled on Neopply. A **Use …** chip appears when the current question matches something saved earlier. **Profile** opens the saved list without taking over the editor.

## Auth (cloud save)

The app session lives in page storage; the extension cannot read it cross-origin.

1. With the extension installed, open any Jocument app page while signed in.
2. `AuthProvider` posts tokens to the content bridge → `chrome.storage.local` (`jocumentSession`).
3. Popup shows **Signed in as …**. **Clear extension session** removes tokens from the extension only (does not sign you out of the website).

If you are not signed in, the modal still works locally and **Apply to form** works; cloud save prompts sign-in.

## Paste source

```text
[Other site]  Cmd+C  →  content-copy.js  →  background (ring buffer)
[Editor]      paste  →  pasteCapture.ts  →  postMessage  →  content-bridge.js
                       →  GET_LATEST_COPY  →  source_page_url in Supabase
```

### Troubleshooting (paste)

| Symptom | Fix |
|---------|-----|
| Popup empty after Cmd+C | Reload extension on `chrome://extensions`, then Cmd+C again on the source tab |
| `extension:no-url` but bridge works | No copy in buffer yet — Cmd+C on external site, not inside `/document/...` |
| `bridgeInstalled: false` | Extension disabled, wrong folder, or editor tab opened before install — refresh editor tab |

### Privacy (paste)

- Copy events are stored in **chrome.storage.local** on your machine (last 40 entries).
- Nothing is sent to a server by the extension itself for paste-source.
- Only your logged-in editor session writes flagged events to Supabase.

## Files

| File | Role |
|------|------|
| `content-copy-main.js` | Page-world copy/Cmd+C listener (shadow DOM) |
| `content-copy.js` | Isolated copy listener → `RECORD_COPY` |
| `content-bridge.js` | Editor paste queries + auth session handoff |
| `content-form-copilot.js` | Field detection, **J** badge, modal iframe host |
| `form-editor.html` + `form-editor/` | Built TipTap modal (from `npm run build:form-editor`) |
| `background.js` | Paste buffer, session storage, create/sync form docs |
| `popup.html` / `popup.js` | Sign-in status + recent copies |
