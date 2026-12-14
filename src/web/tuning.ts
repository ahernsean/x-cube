/**
 * Settings being tuned by eye, for the Debug panel. Code declares a setting where it uses
 * it, with its default and range, and reads `value`; the panel lists every setting declared
 * and changes them live. A setting's object has a `value` field, so it can stand as a
 * three.js uniform itself. Values are never kept: each page load starts from the defaults,
 * which is where a value settled on belongs once tuning is done.
 */
export interface Tunable {
  readonly key: string;
  readonly label: string;
  /** Settings of one group are listed together, under its name. */
  readonly group: string;
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  value: number;
}

export interface TunableSpec {
  label: string;
  group: string;
  default: number;
  min: number;
  max: number;
  step?: number;
  /** Called with the new value whenever it changes. */
  onChange?: (value: number) => void;
}

const settings = new Map<string, Tunable & { onChange?: (value: number) => void }>();
const listeners = new Set<() => void>();

/** Declares a setting, or gives the one already declared under that key. */
export function tunable(key: string, spec: TunableSpec): Tunable {
  const known = settings.get(key);
  if (known) return known;
  if (!(spec.min <= spec.default && spec.default <= spec.max)) throw new Error(`tunable ${key}: default ${spec.default} is outside ${spec.min}..${spec.max}`);
  const setting = { key, label: spec.label, group: spec.group, default: spec.default, min: spec.min, max: spec.max, step: spec.step ?? (spec.max - spec.min) / 100, value: spec.default, onChange: spec.onChange };
  settings.set(key, setting);
  for (const listen of listeners) listen();
  return setting;
}

/** Every setting declared, in the order declared. */
export function tunables(): Tunable[] {
  return [...settings.values()];
}

/** Sets a setting's value, held to its range; false for a key never declared. */
export function setTunable(key: string, value: number): boolean {
  const setting = settings.get(key);
  if (!setting || !Number.isFinite(value)) return false;
  const held = Math.min(setting.max, Math.max(setting.min, value));
  if (held === setting.value) return true;
  setting.value = held;
  setting.onChange?.(held);
  for (const listen of listeners) listen();
  return true;
}

/** Puts every setting back to its default. */
export function resetTunables() {
  for (const setting of settings.values()) setTunable(setting.key, setting.default);
}

/** The settings that differ from their defaults, by key. */
export function changedTunables(): Record<string, number> {
  const changed: Record<string, number> = {};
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
