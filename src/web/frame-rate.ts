/**
 * The 3D view's frame rate, for the Debug panel's FPS switch: how many frames the view drew
 * in the last second, and the longest wait between two frames drawn one after the other.
 * The Lab draws only when something may have changed, so at rest it draws nothing: the
 * reading is then "Idle", and a wait that spans a rest isn't counted as a slow frame.
 */
const WINDOW_MS = 1000;

export interface FrameRateReading {
  /** Frames drawn in the last second. */
  fps: number;
  /** The longest wait between two frames drawn on animation frames one after the other, or null if there were none. */
  longestMs: number | null;
}

export class FrameRate {
  private draws: number[] = [];
  private gaps: { at: number; ms: number }[] = [];
  private lastDraw: number | null = null;
  private lastDrew = false;

  /** One animation frame at `now` (ms), which drew the view or didn't. */
  tick(now: number, drew: boolean) {
    if (drew) {
      if (this.lastDrew && this.lastDraw !== null) this.gaps.push({ at: now, ms: now - this.lastDraw });
      this.draws.push(now);
      this.lastDraw = now;
    }
    this.lastDrew = drew;
    this.trim(now);
  }

  reading(now: number): FrameRateReading {
    this.trim(now);
    return { fps: this.draws.length, longestMs: this.gaps.length ? Math.max(...this.gaps.map((g) => g.ms)) : null };
  }

  private trim(now: number) {
    const since = now - WINDOW_MS;
    while (this.draws.length && this.draws[0] <= since) this.draws.shift();
    while (this.gaps.length && this.gaps[0].at <= since) this.gaps.shift();
  }
}

/** The reading in words, on two lines to keep it narrow: "58 FPS" and "max 24 ms", or "Idle" when nothing was drawn. */
export function frameRateText({ fps, longestMs }: FrameRateReading): string {
  if (!fps) return "Idle";
  return longestMs === null ? `${fps} FPS` : `${fps} FPS\nmax ${Math.round(longestMs)} ms`;
}
