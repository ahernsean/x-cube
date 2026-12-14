/**
 * Settings being tuned by eye, for the Debug panel. Code declares a setting where it uses
 * it, with its default, and reads `value`; the panel lists every setting declared and
 * changes them live. A setting is one of three kinds, told apart by its declaration: a
 * number with a range (a slider), a boolean default (a switch), or a list of options (a
 * menu). A setting's object has a `value` field, so it can stand as a three.js uniform
 * itself. Values are never kept: each page load starts from the defaults, which is where a
 * value settled on belongs once tuning is done.
 *
 * To add one, declare it once, where the code that uses it runs, under a key of its group
 * and its name. One of each kind (in main.ts, the Lighting group's sliders and the FPS
 * switch are real ones):
 *
 *   // A slider: a number with a range. step defaults to a hundredth of the range.
 *   const exposure = tunable("light.exposure", {
 *     label: "Exposure", group: "Lighting", default: 1.33, min: 0.5, max: 2, step: 0.01,
 *     help: "How bright the whole 3D view is.",
 *     onChange: (v) => { renderer.toneMappingExposure = v; },
 *   });
 *
 *   // A switch: a boolean default. The panel shows it as a checkbox, on or off.
 *   const shadows = tunable("light.shadows", {
 *     label: "Shadows", group: "Lighting", default: true,
 *     help: "Whether the key light casts shadows.",
 *   });
 *
 *   // A menu: a list of options, each a value, or a value and the words to show where they
 *   // differ. The default must be one of the values.
 *   const tone = tunable("light.tone", {
 *     label: "Tone mapping", group: "Lighting", default: "neutral",
 *     options: ["neutral", { value: "aces", label: "ACES filmic" }],
 *     help: "How the brightest parts of the 3D view are softened rather than clipped.",
 *   });
 *
 * Every setting says what it does (`help`, a sentence or two in the Lab's words, WORDING.md):
 * the ⓘ beside its name in the panel unfolds it, for someone who has forgotten.
 *
 * Then read `exposure.value` each time it is used, or hand `exposure` itself to three.js as
 * a uniform, or give `onChange` for whatever must be redone when the value changes (a value
 * read only once, when something is built, needs onChange). The `tuning:` browser tests
 * declare a switch and a menu the same way, through the probe's `declareTunable`. Once a
 * value is settled, take the setting out and make that value the code's own.
 */
export type TunableValue = number | boolean | string;

interface Common<T extends TunableValue> {
  readonly key: string;
  readonly label: string;
  /** Settings of one group are listed together, under its name. */
  readonly group: string;
  /** What it does, which the ⓘ beside its name in the panel unfolds. */
  readonly help: string;
  readonly default: T;
  value: T;
}
export interface SliderTunable extends Common<number> {
  readonly kind: "slider";
  readonly min: number;
  readonly max: number;
  readonly step: number;
}
export interface SwitchTunable extends Common<boolean> {
  readonly kind: "switch";
}
export interface ChoiceTunable<T extends string = string> extends Common<T> {
  readonly kind: "choice";
  /** The options in the order the menu lists them, each with the words it shows. */
  readonly options: readonly { readonly value: T; readonly label: string }[];
}
export type Tunable = SliderTunable | SwitchTunable | ChoiceTunable;

interface SpecCommon<T> {
  label: string;
  group: string;
  /** What it does, in a sentence or two, for the ⓘ beside its name. Required, so no setting goes unexplained. */
  help: string;
  default: T;
  /** Called with the new value whenever it changes. */
  onChange?: (value: T) => void;
}
export interface SliderSpec extends SpecCommon<number> {
  min: number;
  max: number;
  step?: number;
}
export type SwitchSpec = SpecCommon<boolean>;
export interface ChoiceSpec<T extends string> extends SpecCommon<T> {
  /** An option's words default to its value. */
  options: readonly (T | { value: T; label: string })[];
}

type Stored = Tunable & { onChange?: (value: any) => void };
const settings = new Map<string, Stored>();
const listeners = new Set<() => void>();

/** Declares a setting, or gives the one already declared under that key. */
export function tunable(key: string, spec: SliderSpec): SliderTunable;
export function tunable(key: string, spec: SwitchSpec): SwitchTunable;
export function tunable<T extends string>(key: string, spec: ChoiceSpec<T>): ChoiceTunable<T>;
export function tunable(key: string, spec: SliderSpec | SwitchSpec | ChoiceSpec<string>): Tunable {
  const known = settings.get(key);
  if (known) return known;
  if (!spec.help?.trim()) throw new Error(`tunable ${key}: say what it does in help`);
  const common = { key, label: spec.label, group: spec.group, help: spec.help, onChange: spec.onChange as Stored["onChange"] };
  let setting: Stored;
  if ("options" in spec) {
    const options = spec.options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
    if (!options.some((o) => o.value === spec.default)) throw new Error(`tunable ${key}: default ${spec.default} is not one of its options`);
    setting = { ...common, kind: "choice", default: spec.default, value: spec.default, options };
  } else if (typeof spec.default === "boolean") {
    setting = { ...common, kind: "switch", default: spec.default, value: spec.default };
  } else {
    const s = spec as SliderSpec;
    if (!(s.min <= s.default && s.default <= s.max)) throw new Error(`tunable ${key}: default ${s.default} is outside ${s.min}..${s.max}`);
    setting = { ...common, kind: "slider", default: s.default, value: s.default, min: s.min, max: s.max, step: s.step ?? (s.max - s.min) / 100 };
  }
  settings.set(key, setting);
  for (const listen of listeners) listen();
  return setting;
}

/** Every setting declared, in the order declared. */
export function tunables(): Tunable[] {
  return [...settings.values()];
}

/**
 * Sets a setting's value: a slider's held to its range, a switch's a boolean, a menu's one
 * of its options. False for a key never declared or a value its kind can't take.
 */
export function setTunable(key: string, value: TunableValue): boolean {
  const setting = settings.get(key);
  if (!setting) return false;
  let next: TunableValue;
  if (setting.kind === "slider") {
    if (typeof value !== "number" || !Number.isFinite(value)) return false;
    next = Math.min(setting.max, Math.max(setting.min, value));
  } else if (setting.kind === "switch") {
    if (typeof value !== "boolean") return false;
    next = value;
  } else {
    if (!setting.options.some((o) => o.value === value)) return false;
    next = value;
  }
  if (next === setting.value) return true;
  setting.value = next as never;
  setting.onChange?.(next);
  for (const listen of listeners) listen();
  return true;
}

/** Puts every setting back to its default. */
export function resetTunables() {
  for (const setting of settings.values()) setTunable(setting.key, setting.default);
}

/** The settings that differ from their defaults, by key. */
export function changedTunables(): Record<string, TunableValue> {
  const changed: Record<string, TunableValue> = {};
  for (const setting of settings.values()) if (setting.value !== setting.default) changed[setting.key] = setting.value;
  return changed;
}

/** Calls back whenever a setting is declared or its value changes; returns a function that stops it. */
export function onTunables(listen: () => void): () => void {
  listeners.add(listen);
  return () => listeners.delete(listen);
}

/** The number of decimals a step needs, so a value shows as the slider moves it. */
export function stepDigits(step: number): number {
  for (let digits = 0; digits < 6; digits++) if (Math.abs(Math.round(step * 10 ** digits) - step * 10 ** digits) < 1e-9) return digits;
  return 6;
}

/** A value as the panel shows it: a slider's to its step's decimals, a switch's on or off, a menu's option in words. */
export function tunableText(t: Tunable, value: TunableValue = t.value): string {
  if (t.kind === "slider") return (value as number).toFixed(stepDigits(t.step));
  if (t.kind === "switch") return value ? "on" : "off";
  return t.options.find((o) => o.value === value)?.label ?? String(value);
}
