# Task Brief — Human Browser Agent (Chrome Extension)

> A persona-driven, LLM-in-the-loop Chrome extension that performs real tasks on complex websites the way a *specific kind of human* would — one action at a time — until the task succeeds or the agent honestly reports it couldn't.

---

## 1. Context — why this exists

QA and UX research teams routinely need to answer: *"Can a [novice / impatient / accessibility-impaired / power] user actually complete [task X] on our site?"* Today, the only way to find out is to recruit real participants, write brittle Selenium/Playwright scripts that don't behave like humans, or run synthetic monitors that only check the happy path. None of these scale, and none of them surface the *kind* of friction that comes from a particular user's mental model.

Meanwhile, generic LLM "web agents" (Operator-style products) are optimized to *complete* tasks efficiently — they are not optimized to *fail like a real user fails*. That gap is the opportunity.

The product is a Chrome extension that lets a researcher type two prompts — a **persona** ("a 68-year-old retiree who is suspicious of pop-ups and reads every word") and a **task** ("renew my passport on gov.uk") — and watch the agent attempt the task on the live site, taking one human-plausible action at a time, narrating what it sees and decides, and producing a transcript of where it got stuck.

## 2. Target user & job-to-be-done

**Primary:** QA and UX researchers at product teams that ship complex web flows (gov portals, banking, multi-tenant enterprise SaaS, healthcare, travel booking).

**JTBD:** *"When I'm validating a redesign or hunting funnel-drop causes, I want to replay realistic personas against the live flow so I can find friction without scheduling user studies."*

**Secondary, parked for later:** end-user productivity agents; persona-parameterized regression scripts.

## 3. What "complex website" means here (the core difficulty)

The extension is not interesting on a static marketing page. It is interesting precisely where today's automation is brittle. Concretely, "complex" means a site exhibiting several of:

- **Heavy SPA behaviour** — React/Angular/Vue, virtualised lists, route changes without page loads, late-mounting DOM.
- **Stateful multi-step flows** — wizards, carts, KYC, multi-page forms, where step N depends on data entered at step N-3.
- **Dynamic UI noise** — cookie banners, A/B variants, interstitials, intercom widgets, "are you still there?" modals, surprise reauthentication.
- **Auth & session boundaries** — login walls, SSO redirects, OTP/2FA, captcha, idle timeout.
- **Non-determinism** — variant copy, lazy-loaded content, shifting selectors, accessibility tree drift between renders.
- **Iframes, shadow DOM, custom elements, canvas widgets** — selectors that work in DevTools don't work from a content script.
- **Soft-failure paths** — silently disabled buttons, inline error toasts, validation hints that only appear on blur.

A real human handles these by *looking*, *reading*, *reconsidering*, and sometimes *giving up gracefully*. That is the behaviour we are trying to reproduce — not a deterministic script that pretends complexity doesn't exist.

## 4. Product vision in one paragraph

A researcher installs the extension, opens its side panel on any tab, fills in their LLM API key once, writes a persona and a task, and presses **Run**. The extension snapshots the page, asks the LLM "given this persona and this task, looking at this page, what is the single next thing this person would do?", executes that one action, waits for the page to settle, snapshots again, and loops. It stops when the LLM declares success, declares give-up with a reason, or hits a guardrail (max steps, repeated loop, dangerous action). The output is a replayable, shareable transcript.

## 5. Core user flow

1. **Configure once** — open extension options, paste LLM API key (OpenAI / Anthropic / Gemini supported; key stored in `chrome.storage.local`, never leaves the device except to the chosen LLM provider).
2. **Open side panel on the target tab** — researcher is already navigated to the starting URL (or pastes one in).
3. **Fill persona + task** — two text areas, with optional structured fields (age band, digital literacy 1–5, patience 1–5, accessibility needs) that get composed into the prompt. Free-form text always wins.
4. **Press Run** — side panel shows a live trace: *step N → observation → reasoning → chosen action → result*.
5. **Watch / intervene** — pause, step, abort. On pause the researcher can edit the persona mid-run ("now make her more impatient") and resume.
6. **Read the report** — when the loop terminates, a structured summary appears: outcome (success | gave-up | guardrail-stopped), the give-up reason in the persona's own words, list of friction points, screenshots at each step, final action transcript exportable as JSON / Markdown.

## 6. Persona model

Persona is a **free-form prompt** that the system enriches into a structured block sent to the LLM each turn. The structure covers:

- **Identity context** — age, role, environment ("on phone on a train"), language fluency.
- **Digital literacy** — explicit 1–5 scale plus prose ("doesn't know what a hamburger menu is").
- **Behavioural traits** — patience, risk tolerance, attention, trust in UI ("clicks anything that looks like a button" vs. "reads every dialog carefully").
- **Goal interpretation** — how literally they read the task ("only does exactly what's asked" vs. "improvises").

This structure exists so reasoning is consistent across steps — the LLM sees the same persona block every turn, not just on step 1.

## 7. System architecture (extension-only, no backend)

All logic runs inside the extension. The user's machine talks to *exactly one* external service: the LLM provider they configured.

- **Side Panel UI (React + Tailwind, in extension)** — persona/task input, live trace, controls (run/pause/step/abort), report viewer.
- **Service Worker (background, MV3)** — owns the agent loop state machine, holds the LLM client, persists run history in `chrome.storage.local` / IndexedDB.
- **Content Script (per tab)** — injected on the target tab, responsible for (a) capturing observations and (b) executing actions.
- **Observation builder** — produces a compact, LLM-friendly snapshot of the page: visible text, interactable elements with stable refs, ARIA roles, current URL, recent console errors, a downscaled screenshot (for vision-capable models). Critical: we do **not** dump raw DOM — that blows context. We dump a *labelled accessibility-tree-ish view* with element handles.
- **Action executor** — translates the LLM's chosen action into real DOM/event calls. Optionally uses `chrome.debugger` (CDP) for richer input (real keypresses, scrolling, hover) where DOM events fall short. CDP attach is opt-in per run because the "Extension started debugging this browser" banner is intrusive.
- **Guardrail layer** — pre-flight checks every action: max steps, action repetition detection, domain allowlist, blocked-actions list (no `window.confirm` auto-accept on payment pages by default, no submission of forms containing real card numbers unless the user toggles "live mode").

## 8. The perceive → decide → act loop (the heart of the product)

```
loop:
  observation = ContentScript.snapshot()        # what the page looks like NOW
  prompt      = compose(persona, task, history, observation)
  decision    = LLM.next_action(prompt)         # {thought, action, args, done?, give_up?}
  if decision.done:    finish(SUCCESS, decision.reason); break
  if decision.give_up: finish(GAVE_UP, decision.reason); break
  if Guardrails.blocks(decision.action): finish(BLOCKED, …); break
  result      = ContentScript.execute(decision.action, decision.args)
  history.append({observation, decision, result})
  wait_for_settle()                              # network idle + DOM quiet
```

Key properties:

- **One action per LLM call.** No multi-step plans the LLM commits to; the world might change. This is the whole point — humans don't plan 12 clicks ahead on a complex site.
- **Structured output.** The LLM is forced (via JSON schema / tool-use) to return `{thought, action, args, done, give_up, give_up_reason}`. No free-form parsing.
- **Bounded history.** We keep the last K observations + a running rolling summary so context stays under the model's window even on 50-step runs.
- **Settle detection.** After each action, wait for `MutationObserver` quiet + `fetch`/`XHR` idle (subject to a hard timeout) before snapshotting. This is what makes SPAs work.

## 9. Action vocabulary (v1)

Small, expressive, every action is a function the content script can perform deterministically:

- `click(ref)`, `hover(ref)`, `focus(ref)`
- `type(ref, text)`, `clear(ref)`, `press_key(key)`
- `select(ref, value)`, `set_checkbox(ref, bool)`
- `scroll(direction | to_ref)`
- `navigate(url)`, `back()`, `reload()`
- `wait(seconds | for_selector | for_text)`
- `read(ref)` — explicit "the persona pauses to read this" — emits to transcript without changing DOM
- `give_up(reason)`, `done(reason)`

`ref` is a stable handle issued by the observation builder, not a CSS selector — the content script maps it back to the live element. This prevents the entire class of "the LLM hallucinated a selector" failures.

## 10. Stopping conditions

The loop terminates in exactly one of:

- **Success** — LLM emits `done` with a reason that the task is complete.
- **Give-up (in persona)** — LLM emits `give_up` with a human-readable reason ("she couldn't find where to confirm her email address and stopped trying"). This is the most valuable signal for QA — it tells you *why* a real user would have bounced.
- **Guardrail stop** — max steps, repeated-action loop, blocked domain, dangerous action attempted.
- **User abort** — researcher hit Stop.

Every termination produces the same report shape.

## 11. Output / artifacts

- **Run transcript** — JSON of every step (observation summary, thought, action, args, result, screenshot ref).
- **Markdown report** — human-readable summary, intended for pasting into Jira/Confluence/Slack.
- **Friction list** — derived from `read` durations, retries, and the give-up reason; highlights where the persona struggled.
- **Replay file** *(stretch)* — same actions, executable headlessly without an LLM call, for regression.

## 12. Non-goals (v1)

- No backend, no server-side eval, no telemetry pipeline.
- No multi-tab orchestration. One tab per run.
- No automatic captcha / 2FA solving. The agent recognises them and either pauses for human or gives up.
- No persistent identity / saved logins managed by the extension. The agent uses whatever session the user's browser already has.
- No fine-tuning, no custom models. BYO API key, BYO model choice.

## 13. Risks & open questions

- **Selector stability on heavy SPAs** — mitigated by ref-based action vocabulary, but late-mounting elements may not be in the snapshot when the LLM decides. *Open: how aggressively do we re-snapshot mid-step?*
- **Context window growth on long runs** — rolling summary helps but is lossy. *Open: do we cap step count by default at 30?*
- **Cost** — vision-capable calls every step on a 40-step run get expensive. *Open: text-only mode by default, vision opt-in?*
- **Iframe / shadow DOM coverage** — content scripts have limits; CDP gets us further but trips the debugger banner.
- **Persona authenticity** — LLMs tend to be *too competent* and resist "giving up". Prompt engineering must explicitly authorise frustration. This is a known failure mode and the single biggest evaluation risk.
- **Safety** — agent should never submit financial transactions unless the user has explicitly enabled live mode for the run.

## 14. Success metrics (post-v1)

- **Persona fidelity** — blind-rate panel: can a human reviewer tell which transcript is the agent and which is a real recruited participant of the same persona? Target: ≥40% indistinguishable.
- **Friction recall** — % of friction points found by recruited real-user studies that the agent also surfaces. Target: ≥60% on the design-partner site.
- **Useful give-up rate** — % of give-up reasons rated "actionable" by a PM reviewer. Target: ≥70%.
- **Cost per run** — median LLM spend per completed run. Target: under $0.50 on text-only, under $2 on vision.

## 15. Phased delivery

- **v0.1 — Skeleton.** Side panel, options page for API key, one provider, fixed prompt template, action vocabulary subset (click/type/scroll/wait/done/give_up), no vision, no guardrails beyond max-steps. Works on a single hand-picked complex site.
- **v0.2 — Robustness.** Full action vocabulary, settle detection, ref-based handles, rolling history summary, three LLM providers, persona structured fields.
- **v0.3 — Researcher UX.** Live trace, pause/step, mid-run persona edit, exportable Markdown report, friction list.
- **v0.4 — Coverage.** Vision mode, CDP-backed input, iframe/shadow-DOM observation, replay file.
- **v1.0 — Eval & polish.** Persona fidelity panel, design-partner studies, cost dashboards.

## 16. Critical paths (where the product lives or dies)

1. **Observation builder.** If the LLM can't *see* the page the way a human does, nothing else matters. This is the hardest engineering problem and the highest-leverage one.
2. **Persona prompt that actually produces frustration.** The brief is wasted if every persona behaves like a competent power user.
3. **Action settle detection.** The difference between "feels like a human" and "races ahead and clicks the wrong thing" is here.

## 17. Verification plan

This brief is a planning artifact; no code is being written in this turn. When implementation begins, end-to-end verification will be:

- Manual smoke run on at least 3 reference complex sites (one gov portal, one e-commerce checkout, one SPA enterprise dashboard) for each of 3 reference personas (novice senior, impatient power user, accessibility-impaired).
- Cost & step-count distribution per run captured in extension's own run history.
- Reviewer rubric: does the transcript "read like" the named persona? Scored 1–5 by two QA reviewers blind to which persona was input.
