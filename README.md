# Human Browser Agent

A persona-driven, LLM-in-the-loop Chrome extension that performs real tasks on complex websites the way a *specific kind of human* would — one action at a time — until the task succeeds or the agent honestly reports it couldn't.

Different personas behave differently on the same task. A novice senior gives up on the same page where a power user one-shots a URL pattern. The simulation captures *how a real user of this type would fail* — not just whether the task is technically completable. That's the product.

Built for QA / UX research teams who need to ask *"can a [novice / impatient / accessibility-impaired / non-native-English / color-blind] user actually complete [task X] on our site?"* without scheduling user studies.

---

## Why this exists

QA and UX teams currently answer that question by:

- Recruiting real participants (expensive, slow)
- Writing Selenium/Playwright scripts that don't behave like humans (cheap, but only verifies the happy path)
- Running synthetic monitors that only check whether the page rendered (useless for friction signal)

Meanwhile, generic LLM "web agents" (Operator-style products) are optimised to *complete* tasks efficiently — they are *not* optimised to *fail like a real user fails*. That gap is the opportunity.

This extension closes the gap. You type a persona, you type a task, the agent plays out a realistic attempt in your real browser on the real site, and you get a report.

---

## Sample run

**Persona:** *Novice senior (65–75)* — literacy 2, patience 4, attention 5, trust 1.
**Task:** *Set up two-factor authentication on this account page.*

```
#1  click "Account Settings" link            → ok        d2/5 c4/5
#2  scroll down 250px                         → ok        d2/5 c5/5
#3  scroll down 250px                         → ok        d3/5 c3/5
#4  read "Security recommendations" heading   → ok        d3/5 c3/5
#5  give_up: "I don't know what 'two-factor authentication' means
    and I don't want to press random things until I find out. I'm
    closing the tab."

Outcome: gave up
Experience: 3 / 10
Task ease: 28 / 100
Friction points (2):
  - The label "2FA" assumes prior knowledge of the acronym.
  - The Security section has no inline explanation of what each
    setting does.
```

Same task with the *Impatient power user* persona → 4 steps, done in 8 seconds.

That contrast is the signal. The first transcript becomes part of a UX report; the second confirms the task is technically completable for the right user. Both are useful.

---

## Features

- **8 predefined personas** for common QA / UX research scenarios (novice senior, impatient power user, distracted multitasker, screen-reader user, color-blind user, limited-English speaker, child-first-time-user, cautious first-time visitor) — plus a structured template for adding custom personas.
- **Skill library** decoupled from tools. Skills describe persona-conditioned reasoning patterns (sort-direction inference, pagination strategy, URL-pattern jumps, boundary detection, etc.). Personas + skills + tools are the three-layer agent architecture.
- **OpenAI-compatible passthrough** for any LLM provider — single integration covers OpenAI, OpenRouter (which fronts Claude / Gemini / Llama / Mistral / Groq), Anthropic's OpenAI-compat endpoint, Gemini's OpenAI-compat endpoint, local Ollama, Together, Groq, and any other OpenAI-Chat-Completions-compatible API. Swap models by editing one config field.
- **Vision mode** (optional per-run) — sends a downscaled viewport JPEG to the LLM each turn alongside the structured snapshot. For icon-only UI, canvas widgets, or visually encoded information.
- **Quality metrics + 1–10 experience rating** computed per run from observed signals (information load, error rate, revisits, backtracks) and persona self-reports (difficulty 1–5, confidence 1–5, friction notes).
- **Reports** in Markdown (for Jira / Confluence / Slack) and JSON. Optional LLM-generated UX improvement suggestions (priority-tagged, actionable).
- **Run history** — last 20 runs persisted, re-exportable any time.
- **Run controls** — pause, step-once, abort, continue-anyway after guardrails trip, mid-run persona / task / max-steps editing.
- **Replay files** — every run can be exported as a portable action sequence with locators; replay re-executes without any LLM calls. Useful for regression: "did our site change in a way that breaks this user journey?"
- **No backend.** Your machine talks to exactly one external service: the LLM endpoint you configured. The API key lives in `chrome.storage.local`.

---

## Quick start

### Install

Requires Chrome / Chromium / Edge (anything supporting MV3 + Side Panel).

```bash
git clone <this repo>
cd human_browser_agent
npm install
npm run build
```

In Chrome:

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top right).
3. **Load unpacked** → select the `dist/` folder.
4. Pin the **Human Browser Agent** extension.

### Configure your LLM

1. Right-click the extension icon → **Options**.
2. Pick a provider preset. The recommended setup is **OpenRouter** — one key gets you Claude, Gemini, GPT, Llama, Mistral, etc.
3. Paste your API key, choose a model, **Save**.
4. Click the extension icon → side panel opens → click **Test connection** to verify.

### Recommended models

The skills + persona prompt is dense. Tested against:

- **gpt-4.1** — best results; reliably applies multi-step strategy.
- **gpt-4o** / **gpt-4o-mini** — work, with mini occasionally failing complex paginating tasks.
- **claude-3.5-sonnet** / **claude-3.7-sonnet** — strong; vision-capable.
- **gemini-2.0-flash** — fast and vision-capable.
- **Ollama with llama3.2 / llama3.2-vision** — works locally for short tasks.

### First run

1. Navigate to a real complex site (try `https://www.amazon.com` or similar). Hard-refresh once so the MAIN-world network tracker attaches.
2. Open the side panel.
3. Pick a persona from the dropdown (try **Novice senior** for a clear give-up signal).
4. Type a task: *"Find the Best Sellers in Books page."*
5. Hit **Run agent on this tab**.
6. Watch the live trace stream the persona's reasoning, action, page change, settle time, difficulty rating, and friction notes.

When the run terminates, a report appears with the experience rating, metrics, friction points, and export buttons.

---

## The agent: persona × skills × tools

The system prompt every turn frames the agent as a three-layer construct:

- **Persona** is the *authority*. Prose + numeric traits + per-tool habits. *"How would THIS specific person handle this situation?"*
- **Tools** are *capabilities*. A fixed action vocabulary: `click`, `type`, `clear`, `press_key`, `select`, `set_checkbox`, `scroll`, `hover`, `focus`, `navigate`, `back`, `reload`, `wait`, `read`, `done`, `give_up`. Tools answer *"what can I do?"*.
- **Skills** are *patterns*. Reusable, persona-conditioned blocks describing recurring web-usage situations: reading list ordering, pagination strategy, URL-pattern jumps, viewport-limited vision, boundary stops, stale-ref recovery, loop detection, give-up calibration, etc. Skills answer *"when and how do I use a tool?"*.

Tool habits on a persona **override** generic skill guidance for that tool. So a novice senior's `click` habit ("does NOT click icon-only controls — including the hamburger menu") wins over the generic "Collapsed navigation" skill that says power users open hamburgers.

---

## Persona library

| Persona | Traits | Failure mode |
|---|---|---|
| **Novice senior (65–75)** | literacy 2 · patience 4 · attention 5 · trust 1 | Gives up on icon-only controls; refuses unfamiliar form fields. |
| **Impatient power user (25–35)** | literacy 5 · patience 2 · attention 2 · trust 5 | Closes modals without reading; quits when flows demand patience. |
| **Cautious first-time visitor** | literacy 3 · patience 4 · attention 4 · trust 3 | Falters at ambiguous secondary CTAs. |
| **Distracted multitasker** | literacy 3 · patience 3 · attention 1 · trust 4 | Misses inline error messages; repeats completed actions. |
| **Screen-reader user** | literacy 4 · patience 4 · attention 5 | Refuses controls with empty / generic accessible names. |
| **Child, brand-new to computers (8–10)** | literacy 1 · patience 2 · trust 5 | Bored by text-heavy pages; clicks anything colourful. |
| **Limited English proficiency** | literacy 3 · patience 4 · attention 4 | Stalls on idioms ("Get started"), legal copy, jargon-heavy CTAs. |
| **Color-blind user (red-green)** | literacy 4 · attention 5 | Misses validation feedback that's red-border-only. Catches WCAG 1.4.1 violations behaviourally. |

Each persona ships with prose, structured traits (1–5 scales), and per-tool habit descriptions, so the same persona behaves consistently across runs.

### Adding a custom persona

Either edit in-extension (Custom-persona form lets you author one with all fields) or contribute a new one by copying the `PERSONA_TEMPLATE` block at the bottom of `src/llm/personas.ts`:

```ts
const MY_NEW_PERSONA: PersonaProfile = {
  profileId: 'short-kebab-id',
  label: 'Human-readable name shown in the picker',
  summary: 'One sentence shown next to the label in the dropdown.',
  prompt: `First-person prose describing who this person is. Mention age,
  context, biases, what they like, what frustrates them. Under ~150 words.`,
  traits: {
    digitalLiteracy: 3,       // 1..5 — required
    patience: 3,              // 1..5 — required
    attentionToDetail: 3,     // 1..5 — optional
    techTrust: 3,             // 1..5 — optional
    accessibilityNeeds: '',   // optional, free-form
  },
  toolHabits: {
    // Only fill in tools where this persona behaves NOTABLY differently
    // from a baseline competent adult.
    click: '...',
    type: '...',
    scroll: '...',
    navigate: '...',
    give_up: '...',
  },
};
```

Then append to `PREDEFINED_PERSONAS`. That's the entire authoring surface.

---

## LLM providers

The extension only knows one API shape: **OpenAI Chat Completions**. One client implementation covers every supported provider via the configurable base URL.

| Preset | Base URL | Notes |
|---|---|---|
| **OpenAI** | `https://api.openai.com/v1` | Native. |
| **OpenRouter** | `https://openrouter.ai/api/v1` | Recommended. One key → dozens of models including Claude, Gemini, Llama, Mistral. |
| **Anthropic (OpenAI-compat)** | `https://api.anthropic.com/v1` | Anthropic's own compatibility endpoint. |
| **Google Gemini (OpenAI-compat)** | `https://generativelanguage.googleapis.com/v1beta/openai` | Google's compatibility endpoint. |
| **Groq** | `https://api.groq.com/openai/v1` | Fast inference, free tier. |
| **Together AI** | `https://api.together.xyz/v1` | Open-model hosting. |
| **Ollama (local)** | `http://localhost:11434/v1` | Local models. Key can be any non-empty string. |
| **Custom** | (your URL) | Any OpenAI-compatible endpoint. |

Switch models by editing the **Model** field in Options. No code change needed — the whole point of the passthrough is that the agent code is provider-agnostic.

---

## Metrics & report

When a run terminates, you get a report with three signal layers:

### Per step

- **Information load** (computable) — items in viewport, items above, items below, main-text character count.
- **Latencies** — LLM thinking time, page settle time, total step duration.
- **Behavioural flags** — revisit (URL seen before), backtrack (`back` used), error (with classification: `PAGE_CHANGED` / `STALE_REF` / `other`).
- **Persona self-report** (LLM emits inline) — `difficulty 1-5`, `confidence 1-5`, optional one-line `friction_note` like *"Couldn't tell which 'Submit' was the primary CTA."*

### Per run

- **Steps taken, OK / errored**
- **Wall time, LLM time, settle time**
- **Unique URLs visited, revisits, backtracks**
- **Cumulative token usage** (when the provider reports it)
- **Vision steps** (image attached to LLM call)
- **Avg difficulty, avg confidence** (from per-step self-reports)
- **Friction notes** (deduped list)
- **Composite task-ease score (0–100)** — transparent formula documented in `metrics.ts`
- **Experience rating (1–10)** — derived from task-ease, capped at 5 if the task didn't complete

### Improvement suggestions (optional)

Checkbox on the report — runs an extra LLM call that asks: *"Based on this persona's trace and friction points, what specific, actionable UX improvements would help users like this complete this task?"*

Output is a list of priority-tagged (HIGH / MED / LOW) recommendations with `category` / `observation` / `suggestion`. These appear inline in the report and embed into the Markdown / JSON export.

### Exports

- **Download Markdown** — formatted for pasting into Jira / Confluence / Slack. Includes the experience rating, metrics table, friction list, suggestions (if requested), and per-step trace.
- **Download JSON** — full structured payload for downstream tooling (regression dashboards, cross-persona comparisons).
- **Copy Markdown** — clipboard variant.
- **Download replay** — see Replay section below.

---

## Vision mode

Optional per-run toggle. When on:

1. After each page snapshot, the SW calls `chrome.tabs.captureVisibleTab` to grab a JPEG of the viewport.
2. The image is downscaled to ≤1280 px wide via `OffscreenCanvas` (quality ~70%, total ~80–200 KB).
3. The user message becomes a multi-part array — `[ {type:'text',...}, {type:'image_url', image_url:{url:'data:image/jpeg;base64,...'}} ]` — which is the OpenAI vision shape and is accepted by OpenRouter, Anthropic-compat, Gemini-compat, and Ollama-with-vision-models.

What it's for:
- **Icon-only buttons** where the text snapshot has no accessible name.
- **Canvas-rendered widgets** (charts, custom drawing).
- **Visual hierarchy / primary-CTA disambiguation** when colour signals it.

What it costs:
- Roughly **2× the per-turn token cost**. Vision tokens are billed per image — exact rate varies by provider.
- The metrics panel shows actual reported usage so you can measure the delta empirically.

Screenshots are also shown inline in the live trace and embedded as `![Step N viewport](data:image/jpeg;base64,...)` in Markdown reports. (Stripped from saved run history to keep `chrome.storage.local` under quota.)

---

## Replay

Every recorded run can be exported as a portable replay file. Each step in the file carries an **element locator** — `{role, name, type?, href?, nthMatch?}` — strong enough to re-find the target on a fresh page where the original `ref-N` IDs no longer exist.

```json
{
  "schema": "human-browser-agent.replay",
  "version": 1,
  "recordedAt": 1731234567000,
  "source": { "persona": { "label": "Impatient power user (25–35)" }, "task": "..." },
  "steps": [
    { "n": 1, "action": "click", "args": {}, "locator": { "role": "link", "name": "Bestsellers" } },
    { "n": 2, "action": "type", "args": { "text": "ssd" }, "locator": { "role": "searchbox", "name": "Search" } },
    { "n": 3, "action": "press_key", "args": { "key": "Enter" } }
  ]
}
```

**Replay execution** (no LLM):
1. Snapshot the active tab.
2. Resolve the locator against the snapshot — strict pass (exact role + name + type/href), then relaxed (fuzzy name match with same role).
3. Execute the action with the resolved ref.
4. Wait for settle.
5. Repeat.

If any step's locator can't be resolved, replay stops with a clear *"locator not found: [link] 'Bestsellers'"* error. **That's the regression signal**: the site changed in a way that broke this user journey.

Useful for:
- **Regression testing** — keep canonical-run replays in your repo and re-run them on a CI cadence.
- **Cross-persona contrast** — re-run a power-user transcript against a novice's persona to highlight where their behaviours diverge.
- **Cheap re-execution** — replays don't pay for LLM tokens.

---

## Architecture

```
src/
├── background/                  # MV3 service worker context
│   ├── service-worker.ts        # message router, tab pinning, content-script handshake
│   ├── agent-loop.ts            # perceive → decide → act state machine
│   ├── replay-loop.ts           # locator-driven replay engine (no LLM)
│   ├── metrics.ts               # per-step + run-level metric computation
│   ├── guardrails.ts            # max-steps, repeat-action, error-rate, scroll-pacing
│   └── screenshot.ts            # captureVisibleTab + OffscreenCanvas downscale
├── content/
│   ├── index.ts                 # message listener (ISOLATED world, document_idle)
│   ├── observation.ts           # viewport-only snapshot with overlay-coverage filter
│   ├── executor.ts              # 16-action vocabulary, React-friendly typing
│   ├── settle.ts                # MutationObserver + network-idle detection
│   ├── refs.ts                  # WeakRef-backed ref registry
│   └── page-network-tracker.ts  # MAIN-world: patches fetch + XHR, postMessage events
├── llm/
│   ├── client.ts                # OpenAI-compatible Chat Completions client
│   ├── prompt.ts                # message builder (text + optional vision)
│   ├── schema.ts                # Zod schema for the Decision output
│   ├── skills.ts                # persona-conditioned skill block
│   ├── personas.ts              # 8 predefined personas + template
│   ├── presets.ts               # provider presets for the Options page
│   └── improvements.ts          # post-run UX-improvements LLM call
├── shared/
│   ├── types.ts                 # type definitions
│   ├── messages.ts              # typed SW <-> panel <-> content message protocol
│   ├── storage.ts               # chrome.storage helpers (local + session)
│   └── replay.ts                # buildLocator, resolveLocator, file (de)serialisation
├── sidepanel/                   # React side panel
│   ├── App.tsx
│   ├── lib/report.ts            # Markdown + JSON formatter, experience-rating, blob downloader
│   └── components/              # PersonaForm, TaskForm, AgentPanel, LiveTrace,
│                                # MetricsSummary, Report, RunHistory, ReplayPanel,
│                                # SnapshotPanel, ManualActionPanel
└── options/                     # React options page (LLM config)
```

Built with **Vite + @crxjs/vite-plugin**, **React 18**, **Tailwind**, **TypeScript**, **Zod**. No backend; the only external network call goes from your machine to your configured LLM endpoint.

---

## Visibility principle

> **The agent must see what a real user sees, and NOTHING else.**

Every visibility decision in `src/content/observation.ts` is in service of that. The snapshot filter is a five-layer pipeline:

1. **Layout** — zero-dimension elements, ancestor `display:none`.
2. **A11y semantics** — `aria-hidden="true"` or `inert` anywhere up the ancestor chain.
3. **Visual properties** — `Element.checkVisibility()` covers `display`, `visibility`, `opacity`, `content-visibility` with inheritance.
4. **Geometric off-screen** — `bbox.right <= 0`, `bbox.left >= viewport.width`, or document-space top/bottom outside the document. Catches `transform: translateX(±100%)` slide drawers.
5. **Overlay coverage** — `document.elementFromPoint(center)` test. If the topmost painted element isn't the candidate or one of its descendants, an overlay (modal, sticky header, cookie banner) is in the way.

The LLM-facing prompt is further restricted to **viewport-only** items, with above/below counts as discovery hints. To act on what's offscreen, the agent must scroll first — exactly like a real user.

---

## Development

```bash
npm install        # install dependencies
npm run build      # production build → dist/
npm run typecheck  # tsc --noEmit
npm run dev        # Vite dev server (side panel + options HMR; content scripts don't HMR in MV3)
```

The build emits `dist/` ready to be loaded as an unpacked extension. Reload the extension in `chrome://extensions` after each build.

Content scripts:
- The **ISOLATED-world** script (`src/content/index.ts`) handles messaging, snapshot, executor — runs at `document_idle`.
- The **MAIN-world** script (`src/content/page-network-tracker.ts`) patches `window.fetch` and `XMLHttpRequest.prototype.send` to track in-flight network state — runs at `document_start`. Communicates with the ISOLATED script via `window.postMessage`.

---

## Limitations

Honest about the edges:

- **Single tab per run.** No multi-tab orchestration. Switching tabs mid-run is tolerated (the agent is pinned to the original `tabId`), but cross-tab flows (auth pop-ups that open a new tab, OAuth) aren't followed.
- **Iframes are not captured.** Same-origin and cross-origin iframes alike are skipped. The observation reports the iframe count so the LLM at least knows they exist.
- **Captcha / 2FA isn't solved.** The agent recognises these surfaces and typically gives up. By design.
- **Replay is best-effort.** Locators handle small DOM changes; structural redesigns break the locator. That's the intended regression signal, but it means replay is not a guarantee.
- **Screenshots don't persist across sessions.** Live runs show them; saved run history strips them to fit `chrome.storage.local`'s 10 MB quota. An IndexedDB-backed screenshot history is on the wishlist.
- **Weaker models (`gpt-4o-mini`, small Ollama models) sometimes ignore skill guidance.** The architecture works; the empirical floor is around `gpt-4o` / `claude-3.5-sonnet`.

---

## Roadmap

The 10-phase product brief is **all complete**. The original phasing (each phase independently runnable and testable):

1. Extension shell + LLM config — *done*
2. LLM client + connection test (OpenAI-compatible passthrough) — *done*
3. Page observation builder (viewport-only, modal-aware) — *done*
4. Action executor (16-tool vocabulary, React-friendly typing) — *done*
5. Settle detection (MutationObserver + network idle) — *done*
6. Agent loop (perceive → decide → act, persona-driven) — *done*
7. Run controls (pause / step / abort / mid-run persona edit / continue-anyway) — *done*
8. Report + Markdown/JSON export + improvement suggestions + run history — *done*
9. Vision mode (downscaled viewport screenshots) — *done*
10. Replay file (re-run action sequence, no LLM) — *done*

Possible follow-ups (not currently in flight):

- IndexedDB-backed screenshot history with per-bundle size cap.
- Multi-tab / multi-window orchestration.
- Headless CI mode for replay-based regression.
- Persona authoring as separate `.json` files importable via Options.
- Per-persona-type skill filtering (e.g. an accessibility persona could get a different skill subset).

---

## See also

`BRIEF.md` in this repo is the original product brief — the full longer-form rationale for everything in this README.

---

## License

MIT.
