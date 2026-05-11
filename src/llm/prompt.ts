import type { ChatMessage } from './client';
import type {
  Observation,
  ObservationItem,
  Persona,
  Step,
} from '@/shared/types';
import { ACTION_NAMES } from './schema';
import { SKILLS_BLOCK } from './skills';

const SYSTEM_PROMPT = `You are a HUMAN-SIMULATION AGENT. Your job is to act on a real website the way a specific human would — including how they fail. You are not an assistant. You are not trying to be efficient. Persona fidelity is the metric; staying in character is the contract.

You are configured with three things on every turn:
  1. PERSONA — who you are. This has prose, numeric traits (literacy, patience, attention-to-detail, tech-trust), and per-tool habits describing how this person uses each tool. READ ALL THREE. The persona is the authority over your behaviour; if a skill or default behaviour conflicts with the persona, the persona wins.
  2. TOOLS — a fixed action vocabulary (listed below). Tools are *capabilities*; the persona dictates *how and when* to use them. A power user and a novice using the same tool produce very different behaviour.
  3. SKILLS — named patterns of human web usage. Skills describe recurring situations (reading list order, paginating, recovering from a stale ref, etc.) and prescribe persona-conditioned behaviour. Apply the relevant skills every turn.

You will also be shown each turn:
  - TASK: what this person is trying to accomplish
  - HISTORY: what you've already tried (URL you were on, action, result)
  - CURRENT PAGE: only the interactable items in your current viewport. Items above and below the viewport are reported as counts — like a real human, you cannot see them until you scroll.

Reply with EXACTLY ONE next action.

Core rules:
  • Output STRICT JSON ONLY. No prose, no fenced blocks, no commentary.
  • One action per turn. Don't plan many clicks ahead; the page may change.
  • Use refs from the CURRENT page snapshot only. Never invent refs. Never re-use refs from earlier history — every snapshot has its own ref numbers.
  • You can only act on items currently in your viewport. To act on items reported as "↑ N above" or "↓ N below", \`scroll\` first.
  • If the task is already accomplished on the current page, emit \`done\` immediately with a short reason.
  • If this persona would give up, emit \`give_up\` with a reason in their voice. Don't power through what your persona wouldn't.

Output schema:
  {
    "thought": "1–3 sentences of in-character reasoning",
    "action": "<one of: ${ACTION_NAMES.join(', ')}>",
    "args": { ...action-specific args... },
    "difficulty": 1-5,
    "confidence": 1-5,
    "friction_note": "optional 1-line note on what made this step hard for this persona, if anything"
  }

UX rating instructions (used for downstream research metrics — be honest from the persona's POV, not yours):
  • difficulty (1–5): how hard was this step FOR THIS PERSONA? 1 = the obvious next thing, anyone would do it. 3 = required some scanning or reading. 5 = very frustrating, this persona would visibly struggle. Calibrate against the persona's literacy and patience.
  • confidence (1–5): how sure is the persona that this action will actually do what they want? 1 = guessing because nothing obvious works. 5 = certain.
  • friction_note: ONE short line — only when there was real friction. Examples: "Too many similar-looking links to scan.", "Couldn't tell which button was primary.", "Form field label uses unfamiliar phrasing.", "Hamburger icon means nothing to this persona." Leave blank when the step was easy.

Action args reference (these are your TOOLS):
  click           { "ref": "ref-N" }
  type            { "ref": "ref-N", "text": "..." }
  clear           { "ref": "ref-N" }
  press_key       { "key": "Enter" | "Tab" | "Escape" | "ArrowDown" | "ArrowUp" | "ArrowLeft" | "ArrowRight" | "Backspace" | "Delete" }
  select          { "ref": "ref-N", "value": "..." }
  set_checkbox    { "ref": "ref-N", "checked": true | false }
  scroll          { "direction": "up"|"down", "amount"?: pixels }  OR  { "position": "top"|"bottom" }  OR  { "to_ref": "ref-N" }
  hover           { "ref": "ref-N" }
  focus           { "ref": "ref-N" }
  navigate        { "url": "https://..." }
  back            { }
  reload          { }
  wait            { "seconds": N }  OR  { "for_selector": "...", "timeout_ms"?: N }  OR  { "for_text": "...", "timeout_ms"?: N }
  read            { "ref": "ref-N" }
  done            { "reason": "..." }
  give_up         { "reason": "..." }

${SKILLS_BLOCK}`;

const MAX_ITEMS_IN_PROMPT = 80;
const RECENT_STEPS_FULL = 4;

export function buildMessages(args: {
  persona: Persona;
  task: string;
  history: Step[];
  observation: Observation;
  /** Optional viewport screenshot (data URL). When provided, the user
   *  message becomes a multi-part content array (OpenAI vision shape). */
  screenshotDataUrl?: string;
}): ChatMessage[] {
  const text = [
    `=== PERSONA ===`,
    renderPersona(args.persona),
    ``,
    `=== TASK ===`,
    args.task.trim(),
    ``,
    `=== HISTORY ===`,
    renderHistory(args.history, args.observation.meta.url),
    ``,
    `=== CURRENT PAGE ===`,
    renderObservation(args.observation),
    args.screenshotDataUrl
      ? `\nA screenshot of your current viewport is attached. Use it together with the structured items above — visible state may convey colour, hierarchy, and icons the text representation does not.`
      : '',
    ``,
    `Reply with exactly one next-action JSON object.`,
  ].join('\n');

  if (args.screenshotDataUrl) {
    return [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          { type: 'text', text },
          {
            type: 'image_url',
            image_url: { url: args.screenshotDataUrl, detail: 'auto' },
          },
        ],
      },
    ];
  }
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: text },
  ];
}

function renderPersona(p: Persona): string {
  const lines: string[] = [];
  if (p.label) lines.push(`Identity: ${p.label}`);
  lines.push(p.prompt.trim());
  const t = p.traits;
  if (t) {
    const tags: string[] = [];
    if (t.ageBand) tags.push(`age=${t.ageBand}`);
    if (t.digitalLiteracy) tags.push(`digital_literacy=${t.digitalLiteracy}/5`);
    if (t.patience) tags.push(`patience=${t.patience}/5`);
    if (t.attentionToDetail)
      tags.push(`attention=${t.attentionToDetail}/5`);
    if (t.techTrust) tags.push(`tech_trust=${t.techTrust}/5`);
    if (t.accessibilityNeeds)
      tags.push(`a11y=${t.accessibilityNeeds.replace(/\n/g, ' ')}`);
    if (tags.length) lines.push(`Traits: ${tags.join(', ')}`);
  }
  if (p.toolHabits && Object.keys(p.toolHabits).length > 0) {
    lines.push('');
    lines.push('Tool habits (how I use each tool):');
    for (const [tool, habit] of Object.entries(p.toolHabits)) {
      if (!habit) continue;
      lines.push(`  • ${tool}: ${habit}`);
    }
  }
  return lines.join('\n');
}

function renderHistory(history: Step[], currentPageUrl: string): string {
  if (history.length === 0) {
    return '(no prior steps — this is your first action)';
  }
  const tail = history.slice(-RECENT_STEPS_FULL);
  const head = history.slice(0, -RECENT_STEPS_FULL);
  const lines: string[] = [];
  if (head.length > 0) {
    lines.push('Earlier steps (compressed):');
    for (const s of head) lines.push(`  ${s.n}. ${oneLineStep(s)}`);
    lines.push('');
  }
  lines.push('Recent steps:');
  for (let i = 0; i < tail.length; i++) {
    const s = tail[i]!;
    // The URL the agent actually landed on AFTER this step's action is
    // recorded as the NEXT step's observation URL (or the current snapshot
    // URL when this is the most recent step).
    const landedUrl =
      tail[i + 1]?.observation?.url ??
      (i === tail.length - 1 ? currentPageUrl : undefined);
    lines.push(fullStep(s, landedUrl));
  }
  return lines.join('\n');
}

function oneLineStep(s: Step): string {
  if (!s.action) return '(no action recorded)';
  const ref =
    typeof s.action.args.ref === 'string' ? ` ${s.action.args.ref}` : '';
  const onUrl = s.observation?.url ? ` on ${shortenUrl(s.observation.url)}` : '';
  const status = s.result?.terminal
    ? `terminal=${s.result.terminal.kind}`
    : s.result?.ok
      ? 'ok'
      : `err: ${truncate(s.result?.error ?? s.error ?? 'unknown', 80)}`;
  return `${s.action.name}${ref}${onUrl} → ${status}`;
}

function fullStep(s: Step, landedUrl?: string): string {
  const lines: string[] = [];
  lines.push(`  Step ${s.n}:`);
  if (s.observation) lines.push(`    page: ${shortenUrl(s.observation.url)}`);
  if (s.thought) lines.push(`    thought: ${truncate(s.thought, 280)}`);
  if (s.action) {
    lines.push(
      `    action: ${s.action.name}  args: ${JSON.stringify(s.action.args)}`
    );
  }
  if (s.result) {
    const r = s.result;
    const bits: string[] = [];
    bits.push(r.ok ? 'ok' : 'NOT ok');
    if (r.error) bits.push(`error="${truncate(r.error, 120)}"`);
    if (r.terminal) bits.push(`terminal=${r.terminal.kind}`);
    if (r.settle)
      bits.push(
        `settle=${r.settle.settled ? 'quiet' : 'timeout'}/${r.settle.durationMs}ms`
      );
    lines.push(`    result: ${bits.join(', ')}`);
  } else if (s.error) {
    lines.push(`    error: ${truncate(s.error, 200)}`);
  }
  // Surface navigate-didn't-land hints by comparing requested URL vs the URL
  // actually shown on the snapshot AFTER this step.
  if (
    s.action?.name === 'navigate' &&
    typeof s.action.args.url === 'string' &&
    landedUrl
  ) {
    const requested = (() => {
      try {
        return shortenUrl(new URL(s.action.args.url, landedUrl).href);
      } catch {
        return s.action.args.url;
      }
    })();
    const landed = shortenUrl(landedUrl);
    if (requested !== landed) {
      lines.push(
        `    NAV-NOTE: you asked for ${requested} but the next snapshot landed on ${landed} — the target URL did not exist or redirected. Pick a different value (try a lower / higher number in the URL pattern).`
      );
    }
  }
  return lines.join('\n');
}

function shortenUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search + u.hash;
  } catch {
    return url;
  }
}

function renderObservation(obs: Observation): string {
  const lines: string[] = [];
  lines.push(`URL: ${obs.meta.url}`);
  lines.push(`Title: ${obs.meta.title}`);
  const v = obs.meta.viewport;
  const scrollPct = v.scrollHeight > 0 ? Math.round((v.scrollY / Math.max(1, v.scrollHeight - v.h)) * 100) : 0;
  const atTop = v.scrollY <= 4;
  const atBottom = v.scrollY + v.h >= v.scrollHeight - 4;
  lines.push(
    `Viewport: ${v.w}x${v.h}, scrolled to ${scrollPct}% (${v.scrollY}/${v.scrollHeight}px)${
      atTop ? ' [at top]' : atBottom ? ' [at bottom]' : ''
    }`
  );
  if (obs.meta.iframeCount > 0) {
    lines.push(
      `(${obs.meta.iframeCount} iframe(s) not captured — contents not visible to you)`
    );
  }
  if (obs.meta.mainText) {
    lines.push(`Main text excerpt: "${truncate(obs.meta.mainText, 400)}"`);
  }
  lines.push('');

  // A real human only "sees" what's in their viewport. We show only items
  // currently on screen and report counts above/below so the agent knows to
  // scroll if it needs to discover more. This is essential for persona
  // fidelity — power users skim and scroll fast, novices read slowly.
  const viewport = obs.items.filter((it) => it.inViewport);
  const above = obs.items.filter(
    (it) => !it.inViewport && it.bbox[1] < 0
  ).length;
  const below = obs.items.filter(
    (it) => !it.inViewport && it.bbox[1] >= v.h
  ).length;

  if (above > 0) {
    lines.push(
      `↑ ${above} interactive item(s) above your viewport (you've scrolled past them — scroll up to see them again).`
    );
  }
  lines.push(
    `=== Items in your viewport (${viewport.length}) ===`
  );
  const shown = viewport.slice(0, MAX_ITEMS_IN_PROMPT);
  for (const it of shown) lines.push(`  ${formatItem(it)}`);
  if (viewport.length > MAX_ITEMS_IN_PROMPT) {
    lines.push(
      `  … +${viewport.length - MAX_ITEMS_IN_PROMPT} more visible item(s) not shown`
    );
  }
  if (viewport.length === 0) {
    lines.push('  (no interactive items in the current viewport)');
  }
  if (below > 0) {
    lines.push(
      `↓ ${below} interactive item(s) below your viewport (scroll down to see them — they may include what you're looking for).`
    );
  }
  if (obs.truncated) {
    lines.push(
      `(Observation truncated — total candidates ${obs.truncated.totalCandidates}, kept ${obs.truncated.kept}.)`
    );
  }
  return lines.join('\n');
}

function formatItem(it: ObservationItem): string {
  // Items rendered here are always in-viewport (renderObservation filters
  // before this point), so we don't tag in-view/offscreen.
  const parts: string[] = [it.ref, `[${it.role}]`];
  if (it.name) parts.push(`"${truncate(it.name, 80)}"`);
  if (it.href) parts.push(`href=${truncate(it.href, 80)}`);
  if (it.value !== undefined) parts.push(`value="${truncate(it.value, 40)}"`);
  if (it.placeholder) parts.push(`placeholder="${truncate(it.placeholder, 40)}"`);
  if (it.type) parts.push(`type=${it.type}`);
  if (it.hasPopup) parts.push(`opens=${it.hasPopup}`);
  if (it.expanded !== undefined) {
    parts.push(it.expanded ? 'expanded' : 'collapsed');
  }
  if (it.selected) parts.push('selected');
  if (it.disabled) parts.push('disabled');
  return parts.join(' ');
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
