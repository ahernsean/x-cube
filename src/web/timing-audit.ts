/**
 * The Debug panel's timing audit: statistics over the times it measures, and the summary
 * it shows. main.ts drives the Lab and measures (it holds the renderer and the scene); this
 * module has no three.js, so the arithmetic is tested on its own.
 *
 * For each puzzle, from the same position at the same zoom on every device:
 * - `parts`: one frame drawn piece by piece, the GPU waited for after each part, so each
 *   part's time is its own (the CPU work on the shading volume and the reflections, the
 *   glow light's depth pass, the full drawing, the flat view);
 * - `frames`: whole frames, drawn a few at a time back to back and waited for, with each
 *   Display effect switched off in turn, the reflections in part, and at lower drawing
 *   resolutions, so each one's share shows as the time it saves;
 * - `motion`: quarter turns, and the view rocking back and forth, played on screen as
 *   usual, timed by the gaps between the frames drawn, as the FPS readout counts them.
 */

export interface Spread {
  /** Median, in ms. */
  ms: number;
  /** Slowest of the middle nine tenths, in ms. */
  p90: number;
}

export interface FrameGaps {
  frames: number;
  /** Frames a second while drawing: gaps counted, over their total. */
  fps: number | null;
  medianMs: number | null;
  p90Ms: number | null;
  maxMs: number | null;
}

/** Gaps longer than this are a rest, not a slow frame. */
export const REST_GAP_MS = 250;

function sorted(xs: readonly number[]) {
  return [...xs].sort((a, b) => a - b);
}

/** The value a fraction `q` of the way through the sorted values (0 the least, 1 the most). */
export function quantile(xs: readonly number[], q: number): number {
  if (!xs.length) return NaN;
  const s = sorted(xs);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
}

const round = (v: number) => Math.round(v * 10) / 10;

export function spread(xs: readonly number[]): Spread {
  return { ms: round(quantile(xs, 0.5)), p90: round(quantile(xs, 0.9)) };
}

/**
 * Statistics of the gaps between frames drawn back to back, from the times they were drawn.
 * A gap longer than `restMs` is a rest, not a frame; the audit plays its motion back to back
 * with no rest, so it counts every gap (on a slow device a frame can take longer than a rest).
 */
export function frameGaps(times: readonly number[], restMs = REST_GAP_MS): FrameGaps {
  const gaps: number[] = [];
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1];
    if (gap > 0 && gap <= restMs) gaps.push(gap);
  }
  if (!gaps.length) return { frames: times.length, fps: null, medianMs: null, p90Ms: null, maxMs: null };
  const total = gaps.reduce((a, b) => a + b, 0);
  return {
    frames: times.length,
    fps: round((1000 * gaps.length) / total),
    medianMs: round(quantile(gaps, 0.5)),
    p90Ms: round(quantile(gaps, 0.9)),
    maxMs: round(Math.max(...gaps)),
  };
}

export type Motion = "turns" | "rocking";

export interface PuzzleAudit {
  puzzle: string;
  /** The position timed: its state code. */
  position: string;
  /** What the 3D view drew at: its size in CSS pixels, the resolution and the zoom. */
  view: { width: number; height: number; ratio: number; zoom: number };
  flatShown: boolean;
  /** How many pieces the reflections' shader checks for a pixel, on average (puzzle-reflections.ts). */
  reflectionLists?: { plastic: number; plasticFace: number; plasticEdge: number; stickerNear: number; stickerAll: number };
  parts: Record<string, Spread>;
  frames: { label: string; frame: Spread }[];
  motion: { label: string; motion: Motion; gaps: FrameGaps }[];
}

export interface TimingAudit {
  lab: "x-cube timing 3";
  at: string;
  device: { agent: string; touch: number; width: number; height: number; ratio: number; gpu: string | null };
  /** The Display switches as the person had them; each is timed off in turn from there. */
  effects: Record<string, boolean>;
  fasterMotion: boolean;
  /** The Debug panel's Reflections on rounded plastic, as the person had it. */
  roundedPlasticReflections: boolean;
  msPerTurn: number;
  puzzles: PuzzleAudit[];
  /** How long the audit took, in seconds. */
  seconds: number;
}

/** Lines for the Debug panel, a few for each puzzle: the whole frames, then the motion. */
export function auditLines(audit: TimingAudit): string[] {
  const lines: string[] = [];
  for (const p of audit.puzzles) {
    lines.push(`${p.puzzle}`);
    for (const { label, frame } of p.frames) lines.push(`  ${label}: ${frame.ms} ms a frame`);
    for (const { label, motion, gaps } of p.motion) {
      lines.push(gaps.fps === null ? `  ${motion}, ${label}: no frames` : `  ${motion}, ${label}: ${gaps.fps} FPS, max ${gaps.maxMs} ms`);
    }
  }
  return lines;
}
