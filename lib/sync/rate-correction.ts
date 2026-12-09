import { logger } from '../logger';

export class RateCorrection<R extends void | Promise<unknown>> {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private baseRate: number,
    private readonly applyRate: (rate: number) => R,
  ) {}

  get base(): number {
    return this.baseRate;
  }

  apply(rateFactor: number, durationMs: number): R {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      (async () => this.applyRate(this.baseRate))().catch(error =>
        logger.debug('Could not restore the rate after a drift correction:', error),
      );
    }, durationMs);
    return this.applyRate(this.baseRate + rateFactor);
  }

  restore(): R | undefined {
    if (this.timer === undefined) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    return this.applyRate(this.baseRate);
  }

  setBase(rate: number): void {
    this.cancel();
    this.baseRate = rate;
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
