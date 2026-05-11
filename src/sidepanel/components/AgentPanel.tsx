import { useEffect, useState } from 'react';
import {
  clearAgentState,
  getAgentState,
  onAgentStateChanged,
  updateAgentMeta,
} from '@/shared/storage';
import { MSG, sendToServiceWorker } from '@/shared/messages';
import type { AgentState, Persona } from '@/shared/types';
import { PREDEFINED_PERSONAS } from '@/llm/personas';
import { PersonaForm } from './PersonaForm';
import { TaskForm } from './TaskForm';
import { LiveTrace } from './LiveTrace';
import { MetricsSummary } from './MetricsSummary';
import { Report } from './Report';

function defaultPersona(): Persona {
  const first = PREDEFINED_PERSONAS[0];
  if (!first) return { prompt: '', traits: { digitalLiteracy: 3, patience: 3 } };
  return {
    profileId: first.profileId,
    label: first.label,
    prompt: first.prompt,
    traits: first.traits,
    toolHabits: first.toolHabits,
  };
}

const TERMINAL_STATUSES = new Set<AgentState['status']>([
  'done',
  'gave_up',
  'guardrail_stopped',
  'aborted',
  'failed',
]);
const RESUMABLE_TERMINAL = new Set<AgentState['status']>([
  'guardrail_stopped',
  'aborted',
  'failed',
]);

export function AgentPanel() {
  const [state, setState] = useState<AgentState | null>(null);
  const [persona, setPersona] = useState<Persona>(defaultPersona);
  const [task, setTask] = useState('');
  const [maxSteps, setMaxSteps] = useState(30);
  const [visionEnabled, setVisionEnabled] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    getAgentState().then(setState);
    const off = onAgentStateChanged(setState);
    return off;
  }, []);

  const isRunning = state?.status === 'running';
  const isTerminal = state ? TERMINAL_STATUSES.has(state.status) : false;

  const onStart = async () => {
    setStartError(null);
    if (!persona.prompt.trim()) {
      setStartError('Persona prompt is required.');
      return;
    }
    if (!task.trim()) {
      setStartError('Task is required.');
      return;
    }
    setStarting(true);
    const r = await sendToServiceWorker(MSG.AGENT_START, {
      persona,
      task,
      maxSteps,
      visionEnabled,
    });
    setStarting(false);
    if (!r.ok) {
      setStartError(r.error);
    }
  };

  const onAbort = async () => {
    await sendToServiceWorker(MSG.AGENT_ABORT);
  };

  const onNewRun = async () => {
    await clearAgentState();
  };

  return (
    <section className="space-y-3">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        Agent
      </h2>

      {!state || (state.status === 'idle' && !isRunning) ? (
        <div className="space-y-3">
          <PersonaForm
            value={persona}
            onChange={setPersona}
            disabled={starting}
          />
          <TaskForm
            value={task}
            onChange={setTask}
            maxSteps={maxSteps}
            onMaxStepsChange={setMaxSteps}
            disabled={starting}
          />
          <VisionToggle
            value={visionEnabled}
            onChange={setVisionEnabled}
            disabled={starting}
          />
          {startError && (
            <p className="text-xs text-red-700">{startError}</p>
          )}
          <button
            type="button"
            className="btn-primary"
            onClick={onStart}
            disabled={starting}
          >
            {starting ? 'Starting…' : 'Run agent on this tab'}
          </button>
          <p className="text-[11px] text-neutral-500">
            The agent runs on whatever tab is active when you press Run. Make
            sure the right tab is in front first.
          </p>
        </div>
      ) : (
        <RunningView
          state={state!}
          onAbort={onAbort}
          onNewRun={onNewRun}
          onChangePersona={(p) => setPersona(p)}
          onChangeTask={(t) => setTask(t)}
        />
      )}
    </section>
  );
}

function RunningView({
  state,
  onAbort,
  onNewRun,
  onChangePersona,
  onChangeTask,
}: {
  state: AgentState;
  onAbort: () => void;
  onNewRun: () => void;
  onChangePersona: (p: Persona) => void;
  onChangeTask: (t: string) => void;
}) {
  const isLive = state.status === 'running' || state.status === 'paused';
  const isPaused = state.status === 'paused';
  const isTerminal = TERMINAL_STATUSES.has(state.status);
  const durationMs =
    (state.endedAt ?? Date.now()) - state.startedAt;

  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      {isLive && !isPaused && <PauseButton />}
      {isPaused && (
        <>
          <ResumeButton mode="from-pause" />
          <StepButton />
        </>
      )}
      {isLive && (
        <button type="button" className="btn-secondary" onClick={onAbort}>
          Abort
        </button>
      )}
      {isTerminal && RESUMABLE_TERMINAL.has(state.status) && (
        <ResumeButton mode="from-terminal" />
      )}
      {isTerminal && (
        <button
          type="button"
          className="btn-primary"
          onClick={() => {
            onChangePersona(state.persona);
            onChangeTask(state.task);
            onNewRun();
          }}
        >
          New run
        </button>
      )}
      {/* Always-available escape hatch. Covers the case where state says
          paused/running but the service worker has no live run (e.g. SW
          restart) — without this the user has no working button. */}
      <button
        type="button"
        className="btn-secondary text-[11px]"
        onClick={() => {
          if (
            confirm(
              'Discard the current run and return to the setup form? The run will be saved to history first.'
            )
          ) {
            onChangePersona(state.persona);
            onChangeTask(state.task);
            onNewRun();
          }
        }}
        title="Discard this run and return to the setup form."
      >
        Discard / start over
      </button>
    </div>
  );

  return (
    <div className="space-y-3">
      <RunHeader state={state} durationMs={durationMs} />

      {/* Primary controls live RIGHT under the header so they don't get
          buried beneath the report + trace on long runs. */}
      {controls}

      {isPaused ? (
        <EditableMidRun state={state} />
      ) : (
        <ReadOnlyPersonaTask state={state} />
      )}

      {isTerminal && <Report state={state} />}

      <MetricsSummary state={state} />

      <LiveTrace state={state} />

      {/* Mirror the controls at the bottom for ergonomics on long traces —
          after scrolling through 30 steps, the user shouldn't have to scroll
          back up to start a new run. */}
      {state.trace.length > 5 && controls}
    </div>
  );
}

function ReadOnlyPersonaTask({ state }: { state: AgentState }) {
  return (
    <details className="rounded-md border border-neutral-200 bg-white p-2">
      <summary className="cursor-pointer text-xs font-medium text-neutral-700">
        Persona & task
      </summary>
      <div className="mt-2 space-y-2 text-xs">
        <div>
          <p className="text-[10px] uppercase tracking-wide text-neutral-500">
            Persona{state.persona.label ? ` — ${state.persona.label}` : ''}
          </p>
          <p className="whitespace-pre-wrap text-neutral-800">
            {state.persona.prompt}
          </p>
          {state.persona.traits && (
            <p className="mt-1 text-[11px] text-neutral-500 font-mono">
              {JSON.stringify(state.persona.traits)}
            </p>
          )}
        </div>
        <div>
          <p className="text-[10px] uppercase tracking-wide text-neutral-500">
            Task
          </p>
          <p className="whitespace-pre-wrap text-neutral-800">{state.task}</p>
        </div>
      </div>
    </details>
  );
}

function EditableMidRun({ state }: { state: AgentState }) {
  const [persona, setPersona] = useState<Persona>(state.persona);
  const [task, setTask] = useState(state.task);
  const [maxSteps, setMaxSteps] = useState(state.maxSteps);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // Re-sync local form state if the underlying agent state changes outside
  // this panel (e.g. a step completes while paused).
  useEffect(() => {
    setPersona(state.persona);
    setTask(state.task);
    setMaxSteps(state.maxSteps);
  }, [state.rev]);

  const save = async () => {
    const ok = await updateAgentMeta({ persona, task, maxSteps });
    if (ok) setSavedAt(Date.now());
  };

  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-amber-900">
          Paused — you can edit persona, task, or max-steps before resuming.
        </p>
        {savedAt && (
          <span className="text-[10px] text-amber-700">
            saved · applies on next step
          </span>
        )}
      </div>
      <details className="rounded border border-amber-200 bg-white p-2" open>
        <summary className="cursor-pointer text-xs font-medium text-neutral-700">
          Persona
        </summary>
        <div className="mt-2">
          <PersonaForm value={persona} onChange={setPersona} />
        </div>
      </details>
      <details className="rounded border border-amber-200 bg-white p-2">
        <summary className="cursor-pointer text-xs font-medium text-neutral-700">
          Task & max-steps
        </summary>
        <div className="mt-2">
          <TaskForm
            value={task}
            onChange={setTask}
            maxSteps={maxSteps}
            onMaxStepsChange={setMaxSteps}
          />
        </div>
      </details>
      <button type="button" className="btn-primary" onClick={save}>
        Save edits
      </button>
    </div>
  );
}

function ResumeButton({ mode }: { mode: 'from-pause' | 'from-terminal' }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onResume = async () => {
    setBusy(true);
    setError(null);
    const r = await sendToServiceWorker(MSG.AGENT_RESUME, {
      additionalSteps: 15,
    });
    setBusy(false);
    if (!r.ok) setError(r.error);
  };
  const label =
    mode === 'from-pause'
      ? busy
        ? 'Resuming…'
        : 'Resume'
      : busy
        ? 'Resuming…'
        : 'Continue anyway';
  const title =
    mode === 'from-pause'
      ? 'Resume the paused run with any edits you made.'
      : 'Override the guardrail and continue the run with the existing trace.';
  return (
    <>
      <button
        type="button"
        className={mode === 'from-pause' ? 'btn-primary' : 'btn-secondary'}
        onClick={onResume}
        disabled={busy}
        title={title}
      >
        {label}
      </button>
      {error && <span className="text-[11px] text-red-700">{error}</span>}
    </>
  );
}

function PauseButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onPause = async () => {
    setBusy(true);
    setError(null);
    const r = await sendToServiceWorker(MSG.AGENT_PAUSE);
    setBusy(false);
    if (!r.ok) setError(r.error);
  };
  return (
    <>
      <button
        type="button"
        className="btn-secondary"
        onClick={onPause}
        disabled={busy}
        title="Pause after the current step completes. You can then edit persona / task / max-steps."
      >
        {busy ? 'Pausing…' : 'Pause'}
      </button>
      {error && <span className="text-[11px] text-red-700">{error}</span>}
    </>
  );
}

function StepButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onStep = async () => {
    setBusy(true);
    setError(null);
    const r = await sendToServiceWorker(MSG.AGENT_STEP);
    setBusy(false);
    if (!r.ok) setError(r.error);
  };
  return (
    <>
      <button
        type="button"
        className="btn-secondary"
        onClick={onStep}
        disabled={busy}
        title="Advance one step then pause again."
      >
        {busy ? 'Stepping…' : 'Step once'}
      </button>
      {error && <span className="text-[11px] text-red-700">{error}</span>}
    </>
  );
}

function VisionToggle({
  value,
  onChange,
  disabled,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="rounded-md border border-neutral-200 bg-white p-2">
      <label className="flex items-start gap-2 text-xs text-neutral-700">
        <input
          type="checkbox"
          checked={value}
          onChange={(e) => onChange(e.target.checked)}
          disabled={disabled}
          className="mt-0.5"
        />
        <div>
          <p className="font-medium text-neutral-800">
            Vision mode (send screenshots to the model)
          </p>
          <p className="mt-0.5 text-[11px] text-neutral-500">
            Captures a downscaled JPEG of the viewport each turn alongside the
            text snapshot. Requires a vision-capable model (gpt-4o, gpt-4.1,
            claude-3.5/3.7-sonnet, gemini-2.0-flash, etc.). Roughly 2× the
            per-turn cost. Only captures when this tab is in front — if you
            switch tabs, that step uses text-only.
          </p>
        </div>
      </label>
    </div>
  );
}

function RunHeader({
  state,
  durationMs,
}: {
  state: AgentState;
  durationMs: number;
}) {
  const meta = statusMeta(state.status);
  return (
    <div className={`rounded-md border ${meta.border} ${meta.bg} p-3`}>
      <div className="flex items-center justify-between">
        <p className={`text-sm font-medium ${meta.text}`}>{meta.label}</p>
        <div className="flex items-center gap-2">
          {state.visionEnabled && (
            <span
              className="pill bg-violet-100 text-violet-900"
              title="Vision mode is on — viewport screenshots are sent each turn."
            >
              vision
            </span>
          )}
          <span className={`pill ${meta.pill}`}>
            {Math.round(durationMs / 100) / 10}s · {state.trace.length} step(s)
          </span>
        </div>
      </div>
      {state.outcome && (
        <p className={`mt-1 text-xs ${meta.text}`}>
          {state.outcome.reason || '(no reason given)'}
        </p>
      )}
    </div>
  );
}

function statusMeta(status: AgentState['status']) {
  switch (status) {
    case 'running':
      return {
        label: 'Running…',
        border: 'border-neutral-300',
        bg: 'bg-white',
        text: 'text-neutral-900',
        pill: 'bg-neutral-100 text-neutral-700',
      };
    case 'paused':
      return {
        label: 'Paused',
        border: 'border-amber-300',
        bg: 'bg-amber-50',
        text: 'text-amber-900',
        pill: 'bg-amber-100 text-amber-900',
      };
    case 'done':
      return {
        label: 'Task completed ✓',
        border: 'border-emerald-300',
        bg: 'bg-emerald-50',
        text: 'text-emerald-900',
        pill: 'bg-emerald-100 text-emerald-900',
      };
    case 'gave_up':
      return {
        label: 'Persona gave up',
        border: 'border-amber-300',
        bg: 'bg-amber-50',
        text: 'text-amber-900',
        pill: 'bg-amber-100 text-amber-900',
      };
    case 'guardrail_stopped':
      return {
        label: 'Guardrail stopped',
        border: 'border-amber-300',
        bg: 'bg-amber-50',
        text: 'text-amber-900',
        pill: 'bg-amber-100 text-amber-900',
      };
    case 'aborted':
      return {
        label: 'Aborted',
        border: 'border-neutral-300',
        bg: 'bg-neutral-100',
        text: 'text-neutral-700',
        pill: 'bg-neutral-200 text-neutral-700',
      };
    case 'failed':
      return {
        label: 'Run failed',
        border: 'border-red-300',
        bg: 'bg-red-50',
        text: 'text-red-900',
        pill: 'bg-red-100 text-red-900',
      };
    default:
      return {
        label: 'Idle',
        border: 'border-neutral-200',
        bg: 'bg-white',
        text: 'text-neutral-700',
        pill: 'bg-neutral-100 text-neutral-600',
      };
  }
}
