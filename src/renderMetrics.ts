import type { Logger } from './log';

/** Budget for one editor render (visual layer §9). */
export const RENDER_BUDGET_MS = 8;
/** The ring buffer holds enough samples for a stable p95 without unbounded memory. */
export const SAMPLE_WINDOW = 100;

/**
 * Nearest-rank percentile over a small sample set. `p` is a fraction (0.95).
 * Returns 0 for an empty sample.
 */
export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) {
    return 0;
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length)));
  return sorted[rank - 1];
}

/**
 * Keeps a rolling window of render durations and logs the p95 when it exceeds
 * the editor budget. The summary is logged once per over-budget streak, not on
 * every render, so a slow machine does not flood the output channel.
 */
export class RenderMetrics {
  private readonly samples: number[] = [];
  private nextIndex = 0;
  private filled = false;
  private reported = false;
  private readonly budgetMs: number;
  private readonly windowSize: number;

  constructor(
    private readonly deps: { logger: Logger; budgetMs?: number; windowSize?: number },
  ) {
    this.budgetMs = deps.budgetMs ?? RENDER_BUDGET_MS;
    this.windowSize = Math.max(1, deps.windowSize ?? SAMPLE_WINDOW);
  }

  /** Adds one render sample and logs a summary once the window is full. */
  record(durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) {
      return;
    }
    this.samples[this.nextIndex] = durationMs;
    this.nextIndex = (this.nextIndex + 1) % this.windowSize;
    if (this.nextIndex === 0) {
      this.filled = true;
    }
    if (!this.filled) {
      return;
    }

    const p95 = this.p95;
    if (p95 > this.budgetMs) {
      if (!this.reported) {
        this.reported = true;
        this.deps.logger.warn(
          `decoration render p95 ${p95.toFixed(1)} ms over the last ${this.samples.length} renders ` +
            `(budget ${this.budgetMs} ms)`,
        );
      }
      return;
    }
    // A window back inside budget re-arms the report for the next regression.
    this.reported = false;
  }

  get p95(): number {
    return percentile(this.samples, 0.95);
  }

  get count(): number {
    return this.samples.length;
  }
}
