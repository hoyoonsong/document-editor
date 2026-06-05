# Jocument

**Programmers have Cursor. Writers have Jocument.**

A cloud document editor with AI writing assistance and classroom-friendly transparency — built on a real `.docx` engine, not a plain text box.

| | |
|---|---|
| **Live app** | Deploy via [Vercel](#getting-started) (see `vercel.json`) |
| **Repo** | [github.com/hoyoonsong/document-editor](https://github.com/hoyoonsong/document-editor) |
| **Development period** | May 10 – June 4, 2026 (see [commit history](https://github.com/hoyoonsong/document-editor/commits)) |

---

## What it does

- **Full `.docx` editing** — open, edit, and save Word documents in the browser with formatting, tables, images, comments, and headers/footers.
- **AI writing agent** — a Cursor-style chat panel that can read the document, add margin comments, and suggest tracked changes (OpenAI `gpt-4o-mini` via Vercel AI SDK).
- **Inline autofill** — ghost-text continuation as you type, with per-document style samples and custom prompts (Groq `llama-3.3-70b-versatile`).
- **AI transparency report** — teachers and reviewers can see paste sources (including ChatGPT/Claude URLs), agent conversation history, and flagged events.
- **Chrome extension** — records the source page URL when you copy text on the web, so pastes into Jocument can be attributed (`my-project/browser-extension/`).
- **Cloud workspace** — Supabase auth, document sharing, realtime sync, version history, trash, and Stripe-backed subscription tiers with monthly AI quotas.

---

## Getting started

### Prerequisites

- Node.js 20+
- A [Supabase](https://supabase.com) project (auth, Postgres, Edge Functions, Storage)
- API keys: [OpenAI](https://platform.openai.com) (agent chat) and [Groq](https://console.groq.com) (autofill + title suggestions)

### Local development

```bash
git clone https://github.com/hoyoonsong/document-editor.git
cd document-editor
npm install          # installs my-project deps via postinstall
cd my-project
cp .env.example .env.local   # fill in Supabase + API keys
npm run dev          # Vite dev server (default http://localhost:5173)
```

Dev-only API routes are provided by Vite plugins in `my-project/vite.devPlugins.ts`:

| Route | Backend | Model |
|---|---|---|
| `/api/agent-chat` | `my-project/server/agentChat.ts` | OpenAI |
| `/api/autofill` | `my-project/server/autofill.ts` | Groq |
| `/api/suggest-title` | `my-project/server/suggestTitle.ts` | Groq |

### Production (Supabase Edge Functions)

```bash
cd my-project
npx supabase functions deploy autofill agent-chat suggest-title
npx supabase secrets set GROQ_API_KEY=... OPENAI_API_KEY=...
```

Deploy the frontend to Vercel (root `vercel.json` builds `my-project/`).

### Tests

```bash
cd my-project && npm test        # 33 Vitest unit tests
npm run eval:sync-payload        # sync payload compaction benchmark
```

### Browser extension (optional, for paste-source tracking)

See [`my-project/browser-extension/README.md`](my-project/browser-extension/README.md).

---

## Repository layout

```
document-editor-ai/
├── my-project/              # Jocument application (React + Vite + Supabase)
│   ├── src/                 # Editor UI, AI panels, auth, pages
│   ├── server/              # Dev-only API handlers (agent, autofill)
│   ├── supabase/            # Migrations + Edge Functions
│   └── browser-extension/   # Chrome MV3 paste-source extension
└── docx-editor-main/        # Vendored fork of eigenpal/docx-js-editor (MIT)
    └── packages/
        ├── react/           → @eigenpal/docx-js-editor
        └── agent-use/       → @eigenpal/docx-editor-agents
```

The app depends on the editor packages via local `file:` paths in `my-project/package.json`, not npm registry versions.

---

## Project narrative (rubric breakdown)

### Problem & Insight (3 pts)

**Problem.** Generative AI is already embedded in how students and writers work, but most tools either hide that process entirely or treat documents as disposable plain text. Teachers need visibility; writers need AI that understands real document structure — paragraphs, tracked changes, comments — not a chat box pasted into Word afterward.

**Motivation.** The product tagline — *"Programmers have Cursor. Writers have Jocument."* — reflects the insight that writing deserves the same kind of in-context AI assistance developers get from agentic coding tools, without sacrificing document fidelity or auditability.

**Approach.** Rather than building a document engine from scratch, we forked and extended [eigenpal/docx-js-editor](https://github.com/eigenpal/docx-js-editor) (a client-side OOXML editor) and layered:

1. A **general-purpose document agent** using EigenPal's agent bridge (`read_document`, `add_comment`, `suggest_change`).
2. **Inline autofill** with style-aware prompts stored per document.
3. An **AI transparency report** combining paste-source telemetry, agent session logs, and flagged edit events — aimed at classroom trust, not surveillance theater.

---

### Execution & Technical Work (5 pts)

**What was built.** A functional, deployable web application — not a prototype mockup:

| Area | Implementation |
|---|---|
| Editor core | Vendored `@eigenpal/docx-js-editor` + custom ProseMirror plugins (autofill, smart typing, list normalization) |
| AI agent | `GeneralPurposeAgentPanel.tsx` + Supabase `agent-chat` Edge Function + `@eigenpal/docx-editor-agents` tool bridge |
| Autofill | `docxAutofillPlugin.ts` + Groq completion API + per-doc style samples (`AutofillContextPanel.tsx`) |
| Backend | 40+ Supabase SQL migrations, RLS policies, realtime document sync, revision storage |
| Auth & billing | Supabase Auth, Stripe checkout/webhook, tiered monthly AI quotas |
| Transparency | `DocumentReportPage.tsx`, Chrome extension, `document_flagged_events` telemetry |
| Export | Paginated DOM → PDF via html2canvas + jsPDF |

**Iteration over time.** The [public commit history](https://github.com/hoyoonsong/document-editor/commits) shows steady progress from a barebones editor (May 10) through sharing, browser extension, AI agent, version history, autofill, and quota/billing (June 3–4) — roughly three weeks of active development.

---

### Evaluation & Evidence (3 pts)

**Automated tests.** Six Vitest test files (33 tests) covering:

- Document body sync compaction (`documentBodySync.test.ts`)
- Version history checkpoint policy (`historyCheckpointPolicy.test.ts`)
- Revision log semantics (`documentRevisionLog.test.ts`)
- Paste-source URL parsing and site labeling (`pasteSource.test.ts`)
- Comment utilities and version diff helpers

**Benchmarks.** `npm run eval:sync-payload` measures JSON body sync payload size before/after style compaction (target ≥40% reduction on a repeated-run fixture).

**Quota & cost modeling.** `my-project/src/lib/aiUsageLimits.ts` documents estimated per-user AI cost at monthly caps (Groq autofill ~$0.001/completion; OpenAI agent ~$0.004/unit). SQL functions in `20250603200000_monthly_ai_quotas.sql` enforce token-weighted agent limits server-side.

**Known limitations (honest scope boundaries).**

- Autofill quality depends on Groq model latency and the user's style sample; no offline mode.
- Paste-source tracking requires the Chrome extension (or clipboard HTML metadata when available) — not all browsers expose source URLs.
- Real-time collaboration is limited to cursor hints and shared editing via Supabase sync, not full OT/CRDT.
- The AI report shows process signals, not definitive authorship proof.
- Editor fidelity targets Word/ECMA-376 but inherits upstream rendering gaps from the EigenPal engine.

---

### Communication & Presentation (2 pts)

This README, the in-app landing page (`HomePage.tsx`), per-feature docs in `my-project/browser-extension/README.md`, and `.env.example` are intended to make the project reproducible for someone outside the team. The repo is public with a continuous commit history.

---

### Process, Integrity & Disclosure (2 pts)

#### AI tools used during development

AI assistance was used **throughout building this project**, primarily via **Cursor IDE** (agent mode with Claude/GPT-class models). Typical uses:

| Where | How AI was used |
|---|---|
| **Cursor IDE (entire repo)** | Scaffolding React components, Supabase migrations, Edge Functions, debugging TypeScript errors, writing Vitest tests, refactoring ProseMirror plugins, Vercel/Supabase deployment fixes |
| **Architecture decisions** | Exploring trade-offs (e.g., Groq for low-latency autofill vs. OpenAI for tool-calling agent; Chrome extension vs. clipboard-only paste detection) |
| **Documentation** | Drafting and structuring this README |

All AI-generated code was **reviewed, edited, and integrated by the author**. The commit history reflects human-directed iteration, not a single-shot generation.

#### AI models used in the product (runtime)

| Feature | Provider / model | Where in code |
|---|---|---|
| Document agent (chat, tools) | OpenAI `gpt-4o-mini` (configurable via `OPENAI_MODEL`) | `supabase/functions/agent-chat/`, `server/agentChat.ts` |
| Inline autofill | Groq `llama-3.3-70b-versatile` (configurable via `GROQ_AUTOFILL_MODEL`) | `supabase/functions/autofill/`, `server/autofill.ts`, `docxAutofillPlugin.ts` |
| Document title suggestion | Groq `llama-3.3-70b-versatile` | `supabase/functions/suggest-title/`, `server/suggestTitle.ts` |

API keys are **server-side only** (Vite dev plugins + Supabase Edge Function secrets). They are never exposed to the browser bundle.

#### Third-party libraries & credited work

##### Forked / vendored base (substantial upstream dependency)

| Project | License | What we used | Our changes |
|---|---|---|---|
| [**eigenpal/docx-js-editor**](https://github.com/eigenpal/docx-js-editor) | MIT (Copyright © 2024 EigenPal) | Vendored in `docx-editor-main/` as `@eigenpal/docx-js-editor` and `@eigenpal/docx-editor-agents` | Integrated as local packages; Jocument app code in `my-project/` adds cloud sync, AI features, auth, billing, reporting, and custom ProseMirror plugins on top — the editor rendering/OOXML pipeline remains EigenPal's work |

##### Application dependencies (`my-project/package.json`)

| Category | Libraries |
|---|---|
| **Framework** | [React](https://react.dev) 19, [React Router](https://reactrouter.com) 7, [Vite](https://vitejs.dev) 8, [TypeScript](https://www.typescriptlang.org) 6 |
| **Backend / cloud** | [Supabase JS client](https://supabase.com/docs/reference/javascript) — auth, Postgres, realtime, storage |
| **AI SDK** | [Vercel AI SDK](https://sdk.vercel.ai/docs) (`ai`, `@ai-sdk/react`, `@ai-sdk/openai`, `@ai-sdk/groq`) |
| **Editor / document** | [@eigenpal/docx-js-editor](packages/react), [@eigenpal/docx-editor-agents](packages/agent-use), [TipTap](https://tiptap.dev) 3, [ProseMirror](https://prosemirror.net) (model, state, view, tables, history, commands, transform, dropcursor), [docxtemplater](https://docxtemplater.com), [JSZip](https://stuartk.com/jszip/) / [Pizzip](https://github.com/open-xml-templating/pizzip), [xml-js](https://github.com/nashwaan/xml-js) |
| **UI** | [Radix UI Select](https://www.radix-ui.com), [clsx](https://github.com/lukeed/clsx), [Sonner](https://sonner.emilkowal.ski) (toasts) |
| **Export** | [html2canvas](https://html2canvas.hertzen.com), [jsPDF](https://github.com/parallax/jsPDF) |
| **Storage** | [idb-keyval](https://github.com/jakearchibald/idb-keyval) (IndexedDB) |
| **Analytics** | [Vercel Analytics](https://vercel.com/docs/analytics) |
| **Payments** | [Stripe](https://stripe.com) (checkout + webhook Edge Functions) |
| **Dev tooling** | [ESLint](https://eslint.org) 10, [Vitest](https://vitest.dev) 3 |

##### Standards & specifications

- [ECMA-376](https://www.ecma-international.org/publications-and-standards/standards/ecma-376/) (Office Open XML) — document format handled by the EigenPal engine

##### No human collaborators

This is an individual project. No team members contributed code; AI tools (above) and open-source libraries (above) are the external inputs.

---

## Major design decisions

1. **Fork EigenPal, don't reinvent OOXML.** Word fidelity is hard; the project focuses on AI + cloud + transparency layers.
2. **Split models by latency/cost.** Groq for sub-second autofill; OpenAI for multi-step agent tool loops.
3. **Server-side AI keys.** All LLM calls go through Supabase Edge Functions (prod) or Vite dev middleware — never client-side.
4. **Transparency by instrumentation.** Paste sources and agent turns are logged to Postgres for the report view, not inferred post-hoc.
5. **Monthly quotas in SQL.** Limits enforced in `check_agent_quota` / `check_autofill_quota` RPCs, not just UI guards.

---

## License

- **Jocument application code** (`my-project/`): see repository license (if none specified, all rights reserved by author).
- **Vendored editor** (`docx-editor-main/`): [MIT License](docx-editor-main/LICENSE) — Copyright © 2024 EigenPal.
- **Third-party npm packages**: each subject to its own license (see `node_modules/<package>/LICENSE`).

---

## Acknowledgments

- [EigenPal](https://github.com/eigenpal) for the open-source DOCX editor and agent bridge that made this project feasible.
- [Vercel AI SDK](https://sdk.vercel.ai) for streaming chat + tool calling.
- [Supabase](https://supabase.com) for auth, database, and Edge Functions.
- Course staff and peers for feedback on the classroom transparency use case.
