type WarmStep = () => void | Promise<void>;

const QUIET_MS = 300;

/** Run one step per quiet frame. An extension can make linking asynchronous, but submission
 * and first-use setup still have synchronous work. */
export class ShaderWarmup {
  private steps: Generator<WarmStep> | undefined;
  private quietUntil = 0;
  private scheduled = false;
  finishedMs: number | null = null;
  longestSliceMs = 0;
  slices = 0;

  private readonly plan: () => Generator<WarmStep>;
  private readonly ready: () => boolean;

  constructor(plan: () => Generator<WarmStep>, ready: () => boolean) {
    this.plan = plan;
    this.ready = ready;
    this.restart();
  }

  restart() {
    this.steps?.return(undefined);
    this.steps = this.plan();
    this.finishedMs = null;
  }

  defer() {
    this.quietUntil = performance.now() + QUIET_MS;
  }

  measure<T>(work: () => T): T {
    const start = performance.now();
    const result = work();
    this.longestSliceMs = Math.max(this.longestSliceMs, performance.now() - start);
    return result;
  }

  schedule() {
    if (!this.steps || this.scheduled || !this.canRun()) return;
    this.scheduled = true;
    const run = async (deadline?: IdleDeadline) => {
      try {
        if (!this.steps || !this.canRun() || (deadline && !deadline.didTimeout && deadline.timeRemaining() < 1)) return;
        const steps = this.steps;
        const pending = this.measure(() => {
          const step = steps.next();
          if (step.done) {
            this.steps = undefined;
            this.finishedMs = performance.now();
            return;
          }
          this.slices++;
          return step.value();
        });
        await pending;
      } finally {
        this.scheduled = false;
      }
    };
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: QUIET_MS });
    else window.setTimeout(run, 0);
  }

  private canRun() {
    return !document.hidden && performance.now() >= this.quietUntil && this.ready();
  }
}
