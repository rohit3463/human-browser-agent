import { useMemo } from 'react';
import type {
  Persona,
  PersonaToolHabits,
  PersonaTraits,
} from '@/shared/types';
import {
  PREDEFINED_PERSONAS,
  personaProfileById,
  type PersonaProfile,
} from '@/llm/personas';
import { ACTION_NAMES } from '@/llm/schema';

interface Props {
  value: Persona;
  onChange: (v: Persona) => void;
  disabled?: boolean;
}

const CUSTOM_ID = 'custom';

/** Tools where persona-level habits are most meaningful (drives the editable
 *  habit list in the custom form). */
const HABIT_TOOLS = [
  'click',
  'type',
  'scroll',
  'navigate',
  'press_key',
  'wait',
  'read',
  'give_up',
] as const satisfies readonly (typeof ACTION_NAMES)[number][];

export function PersonaForm({ value, onChange, disabled }: Props) {
  const selectedId = value.profileId ?? CUSTOM_ID;

  const onSelectProfile = (id: string) => {
    if (id === CUSTOM_ID) {
      onChange({
        profileId: CUSTOM_ID,
        label: value.label && value.profileId === CUSTOM_ID ? value.label : 'Custom persona',
        prompt: value.profileId === CUSTOM_ID ? value.prompt : '',
        traits:
          value.profileId === CUSTOM_ID && value.traits
            ? value.traits
            : { digitalLiteracy: 3, patience: 3 },
        toolHabits: value.profileId === CUSTOM_ID ? value.toolHabits : {},
      });
      return;
    }
    const profile = personaProfileById(id);
    if (!profile) return;
    onChange({
      profileId: profile.profileId,
      label: profile.label,
      prompt: profile.prompt,
      traits: profile.traits,
      toolHabits: profile.toolHabits,
    });
  };

  return (
    <div className="space-y-3">
      <div>
        <label className="label" htmlFor="persona-profile">
          Persona
        </label>
        <select
          id="persona-profile"
          className="input"
          value={selectedId}
          onChange={(e) => onSelectProfile(e.target.value)}
          disabled={disabled}
        >
          {PREDEFINED_PERSONAS.map((p) => (
            <option key={p.profileId} value={p.profileId}>
              {p.label}
            </option>
          ))}
          <option value={CUSTOM_ID}>Custom persona…</option>
        </select>
        {selectedId !== CUSTOM_ID && (
          <PredefinedPreview profile={personaProfileById(selectedId)!} />
        )}
      </div>

      {selectedId === CUSTOM_ID && (
        <CustomPersonaEditor
          value={value}
          onChange={onChange}
          disabled={disabled}
        />
      )}
    </div>
  );
}

function PredefinedPreview({ profile }: { profile: PersonaProfile }) {
  return (
    <details className="mt-2 rounded-md border border-neutral-200 bg-white p-2">
      <summary className="cursor-pointer text-xs font-medium text-neutral-700">
        {profile.summary}
      </summary>
      <div className="mt-2 space-y-2 text-[11px] text-neutral-700">
        <p className="whitespace-pre-wrap">{profile.prompt}</p>
        {profile.traits && (
          <p className="font-mono text-neutral-600">
            {Object.entries(profile.traits)
              .filter(([, v]) => v !== undefined && v !== '')
              .map(([k, v]) => `${k}=${v}`)
              .join(' · ')}
          </p>
        )}
        {profile.toolHabits && Object.keys(profile.toolHabits).length > 0 && (
          <div>
            <p className="font-medium text-neutral-700">Tool habits:</p>
            <ul className="mt-1 space-y-0.5">
              {Object.entries(profile.toolHabits).map(([tool, habit]) => (
                <li key={tool}>
                  <code className="font-mono text-neutral-500">{tool}</code>:{' '}
                  {habit}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

function CustomPersonaEditor({
  value,
  onChange,
  disabled,
}: {
  value: Persona;
  onChange: (v: Persona) => void;
  disabled?: boolean;
}) {
  const traits: PersonaTraits = useMemo(
    () => value.traits ?? { digitalLiteracy: 3, patience: 3 },
    [value.traits]
  );
  const habits = value.toolHabits ?? {};

  const updateTraits = (patch: Partial<PersonaTraits>) =>
    onChange({ ...value, traits: { ...traits, ...patch } });
  const updateHabits = (patch: PersonaToolHabits) =>
    onChange({ ...value, toolHabits: { ...habits, ...patch } });

  return (
    <div className="space-y-3 rounded-md border border-neutral-200 bg-white p-3">
      <div>
        <label className="label" htmlFor="persona-label">
          Label
        </label>
        <input
          id="persona-label"
          className="input"
          placeholder="Persona name"
          value={value.label ?? ''}
          onChange={(e) => onChange({ ...value, label: e.target.value })}
          disabled={disabled}
        />
      </div>

      <div>
        <label className="label" htmlFor="persona-prompt">
          Description (first-person prose)
        </label>
        <textarea
          id="persona-prompt"
          className="input min-h-[6rem]"
          placeholder="I am a … I tend to … I get frustrated when …"
          value={value.prompt}
          onChange={(e) => onChange({ ...value, prompt: e.target.value })}
          disabled={disabled}
        />
        <p className="mt-1 text-[11px] text-neutral-500">
          Keep under ~150 words. This is read verbatim every turn.
        </p>
      </div>

      <details open className="rounded-md border border-neutral-200 p-2">
        <summary className="cursor-pointer text-xs font-medium text-neutral-700">
          Traits (numeric 1–5)
        </summary>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <TextInput
            label="Age band"
            value={traits.ageBand ?? ''}
            onChange={(v) => updateTraits({ ageBand: v || undefined })}
            placeholder="e.g. 25–35"
            disabled={disabled}
            colSpan={2}
          />
          <ScaleSelect
            label="Digital literacy"
            value={traits.digitalLiteracy}
            onChange={(v) => updateTraits({ digitalLiteracy: v })}
            lo="novice"
            hi="power user"
            disabled={disabled}
          />
          <ScaleSelect
            label="Patience"
            value={traits.patience}
            onChange={(v) => updateTraits({ patience: v })}
            lo="gives up fast"
            hi="persistent"
            disabled={disabled}
          />
          <ScaleSelect
            label="Attention to detail"
            value={traits.attentionToDetail}
            onChange={(v) => updateTraits({ attentionToDetail: v })}
            lo="skims"
            hi="reads everything"
            disabled={disabled}
          />
          <ScaleSelect
            label="Tech trust"
            value={traits.techTrust}
            onChange={(v) => updateTraits({ techTrust: v })}
            lo="wary"
            hi="clicks anything"
            disabled={disabled}
          />
          <TextInput
            label="Accessibility needs"
            value={traits.accessibilityNeeds ?? ''}
            onChange={(v) =>
              updateTraits({ accessibilityNeeds: v || undefined })
            }
            placeholder="e.g. screen reader, low vision"
            disabled={disabled}
            colSpan={2}
          />
        </div>
      </details>

      <details className="rounded-md border border-neutral-200 p-2">
        <summary className="cursor-pointer text-xs font-medium text-neutral-700">
          Tool habits (optional — overrides generic skill behaviour)
        </summary>
        <p className="mt-2 text-[11px] text-neutral-500">
          For each tool, describe how this persona specifically uses it. Leave
          blank to use the generic skill default.
        </p>
        <div className="mt-2 space-y-2">
          {HABIT_TOOLS.map((tool) => (
            <TextArea
              key={tool}
              label={tool}
              value={habits[tool] ?? ''}
              onChange={(v) => updateHabits({ [tool]: v || undefined })}
              placeholder={`How does this persona use \`${tool}\`?`}
              disabled={disabled}
            />
          ))}
        </div>
      </details>
    </div>
  );
}

function TextInput({
  label,
  value,
  onChange,
  placeholder,
  disabled,
  colSpan,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
  colSpan?: 1 | 2;
}) {
  return (
    <div className={colSpan === 2 ? 'col-span-2' : undefined}>
      <label className="label">{label}</label>
      <input
        className="input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
      />
    </div>
  );
}

function TextArea({
  label,
  value,
  onChange,
  placeholder,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <div>
      <label className="label font-mono">{label}</label>
      <textarea
        className="input min-h-[3rem]"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
      />
    </div>
  );
}

function ScaleSelect<T extends number | undefined>({
  label,
  value,
  onChange,
  lo,
  hi,
  disabled,
}: {
  label: string;
  value: T;
  onChange: (v: 1 | 2 | 3 | 4 | 5 | undefined) => void;
  lo: string;
  hi: string;
  disabled?: boolean;
}) {
  return (
    <div>
      <label className="label">{label}</label>
      <select
        className="input"
        value={value ?? ''}
        onChange={(e) =>
          onChange(
            e.target.value
              ? (Number(e.target.value) as 1 | 2 | 3 | 4 | 5)
              : undefined
          )
        }
        disabled={disabled}
      >
        <option value="">—</option>
        <option value="1">1 ({lo})</option>
        <option value="2">2</option>
        <option value="3">3</option>
        <option value="4">4</option>
        <option value="5">5 ({hi})</option>
      </select>
    </div>
  );
}
