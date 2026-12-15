/**
 * The 3D view's frame rate, for the Debug panel's FPS switch, from the frames drawn in the
 * last second: the rate while drawing, and the longest wait between two frames. Only frames
 * drawn on animation frames one after the other count. The Lab draws only when something may
 * have changed, so a quarter turn is about 200 ms of drawing between rests, and a rest is
 * neither a slow frame nor part of the rate. With no two frames drawn back to back in the
 * last second, the reading is Idle.
 */
const WINDOW_MS = 1000;

/** Good, questionable, slow or bad, for the readout's colors (green, yellow, orange, red). */
export type Rating = "good" | "fair" | "slow" | "poor";
/**
 * At least `good` frames a second is smooth (a 60 Hz screen gives 60, with room for a
 * dropped frame or two); from `fair`, motion steps a little; from `slow`, it steps visibly but
 * is still usable (the owner found 25 usable on an iPad); under `slow`, it is bad.
 */
export const FPS_RATING = { good: 50, fair: 30, slow: 20 };
/**
 * A wait of at most `good` ms is about one frame of a 60 Hz screen (16.7 ms) and a little
 * more; `fair` and `slow` are the waits of 30 and 20 frames a second; past `slow`, about
 * three frames dropped at once, a turn visibly jerks.
 */
export const FRAME_MS_RATING = { good: 20, fair: 33, slow: 50 };

export interface FrameRateReading {
  /** Frames a second while drawing, or null if no two frames in the last second were drawn back to back. */
  fps: number | null;
  /** The longest of those waits, in ms, or null likewise. */
  maxMs: number | null;
}

export class FrameRate {
  private gaps: { at: number; ms: number }[] = [];
  private lastDraw: number | null = null;
  private lastDrew = false;

  /** One animation frame at `now` (ms), which drew the view or didn't. */
  tick(now: number, drew: boolean) {
    if (drew) {
      if (this.lastDrew && this.lastDraw !== null) this.gaps.push({ at: now, ms: now - this.lastDraw });
      this.lastDraw = now;
    }
    this.lastDrew = drew;
    this.trim(now);
  }

  reading(now: number): FrameRateReading {
    this.trim(now);
    if (!this.gaps.length) return { fps: null, maxMs: null };
    const total = this.gaps.reduce((sum, g) => sum + g.ms, 0);
    return { fps: (1000 * this.gaps.length) / total, maxMs: Math.max(...this.gaps.map((g) => g.ms)) };
  }

  private trim(now: number) {
    const since = now - WINDOW_MS;
    while (this.gaps.length && this.gaps[0].at <= since) this.gaps.shift();
  }
}

export const rateFps = (fps: number): Rating =>
  fps >= FPS_RATING.good ? "good" : fps >= FPS_RATING.fair ? "fair" : fps >= FPS_RATING.slow ? "slow" : "poor";
export const rateFrameMs = (ms: number): Rating =>
  ms <= FRAME_MS_RATING.good ? "good" : ms <= FRAME_MS_RATING.fair ? "fair" : ms <= FRAME_MS_RATING.slow ? "slow" : "poor";

/**
 * The reading as the readout shows it, a line each, so it stays narrow: "58 FPS" and
 * "max 24 ms", each with its rating; or "Idle", with none.
 */
export function frameRateLines({ fps, maxMs }: FrameRateReading): { text: string; rating?: Rating }[] {
  if (fps === null || maxMs === null) return [{ text: "Idle" }];
  return [
    { text: `${Math.round(fps)} FPS`, rating: rateFps(fps) },
    { text: `max ${Math.round(maxMs)} ms`, rating: rateFrameMs(maxMs) },
  ];
}
