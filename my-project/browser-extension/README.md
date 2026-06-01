# Document Editor — Paste Source (browser extension)

Records the page URL whenever you **copy** text on the web (ChatGPT, Google, news sites, etc.). When you **paste** into Document Editor, the app asks this extension for that URL and saves it on `document_flagged_events.source_page_url` for the AI report.

## Why an extension?

Web pages cannot read “which tab did this paste come from?” Browsers only sometimes embed a URL inside clipboard HTML. This extension records the tab URL at copy time — the reliable approach.

## Install (development)

1. Open Chrome → **Extensions** → enable **Developer mode**.
2. **Load unpacked** → select this folder: `my-project/browser-extension`.
3. After code changes: **Reload** the extension on `chrome://extensions` (required).
4. Run the app (`npm run dev` in `my-project`).
5. Open a document (`/document/:id`) and an external site in another tab.
6. On the external site: select text → **Cmd+C** (automatic — no popup button).
7. In the editor: **Paste** — console should show `extension:hit` or `resolve:session`, then telemetry flush with a URL.

The extension **auto-injects** copy listeners when you switch tabs or navigate, so you usually do not need to refresh source tabs after reloading the extension.

### Extension popup

Click the toolbar icon to see **recent copies** and the last automatic copy trigger (`copy`, `keyup`, `copy-main`, etc.).

“Record this tab now” is only a fallback if Cmd+C did not register on a restricted page.

### Troubleshooting

| Symptom | Fix |
|---------|-----|
| Popup empty after Cmd+C | Reload extension on `chrome://extensions`, then Cmd+C again on the source tab |
| `extension:no-url` but bridge works | No copy in buffer yet — Cmd+C on external site, not inside `/document/...` |
| `bridgeInstalled: false` | Extension disabled, wrong folder, or editor tab opened before install — refresh editor tab |

## How it connects to the app

```text
[Other site]  Cmd+C  →  content-copy.js  →  background (ring buffer)
[Editor]      paste  →  pasteCapture.ts  →  postMessage  →  content-bridge.js
                       →  GET_LATEST_COPY  →  source_page_url in Supabase
```

When a copy is recorded, the editor tab’s bridge also updates **sessionStorage** so paste can resolve the URL immediately.

## Privacy

- Copy events are stored in **chrome.storage.local** on your machine (last 40 entries).
- Nothing is sent to a server by the extension itself.
- Only your logged-in editor session writes flagged events to Supabase.

## Files

| File | Role |
|------|------|
| `content-copy-main.js` | Page-world copy/Cmd+C listener (shadow DOM) |
| `content-copy.js` | Isolated copy listener → `RECORD_COPY` |
| `content-bridge.js` | Editor page: answers paste-source queries |
| `background.js` | Buffer, auto-inject scripts on tab focus |
