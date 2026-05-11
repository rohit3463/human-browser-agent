interface Props {
  value: string;
  onChange: (v: string) => void;
  maxSteps: number;
  onMaxStepsChange: (v: number) => void;
  disabled?: boolean;
}

export function TaskForm({
  value,
  onChange,
  maxSteps,
  onMaxStepsChange,
  disabled,
}: Props) {
  return (
    <div className="space-y-3">
      <div>
        <label className="label" htmlFor="task">
          Task
        </label>
        <textarea
          id="task"
          className="input min-h-[4rem]"
          placeholder="Find the Best Sellers in Books page and tell me the top item."
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        />
        <p className="mt-1 text-[11px] text-neutral-500">
          What this persona is trying to accomplish on the current site.
        </p>
      </div>
      <div>
        <label className="label" htmlFor="maxsteps">
          Max steps
        </label>
        <input
          id="maxsteps"
          type="number"
          min={1}
          max={200}
          className="input w-24"
          value={maxSteps}
          onChange={(e) =>
            onMaxStepsChange(Math.max(1, Math.min(200, Number(e.target.value) || 30)))
          }
          disabled={disabled}
        />
        <p className="mt-1 text-[11px] text-neutral-500">
          Guardrail stop. Default 30 — enough for most multi-page flows.
        </p>
      </div>
    </div>
  );
}
