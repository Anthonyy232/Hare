import { browser } from 'wxt/browser';
import { logger } from '../logger';
import type { Replies, Reply } from '../messages';
import type { PlayerMessage } from './commands';
import type { SyncTransport } from './transport';
import {
  DEFAULT_NUDGE_STEP,
  IN_SYNC_SECONDS,
  MPV_TAB_ID,
  NUDGE_STEPS,
  positionAt,
  type SyncEventPayload,
  type SyncedVideo,
  type SyncPositionResponse,
  type SyncSession,
  type SyncStatusResponse,
} from './types';

// Session storage survives worker restarts but is cleared on browser exit and extension reload/update,
// so it only ever holds this build's session shape.
const STORAGE_KEY = 'syncSession';
const DRIFT_CHECK_INTERVAL_MS = 2000;
const RATE_ADJUST_THRESHOLD_SECONDS = 0.15;
const RATE_ADJUST_FACTOR = 0.02;
const RATE_ADJUST_DURATION_MS = 3000;
const BUFFERING_STABLE_MS = 50;
const MAX_SEND_FAILURES = 5;

type Side = 'A' | 'B';
const opposite = (side: Side): Side => (side === 'A' ? 'B' : 'A');

function isVideoId(id: number): boolean {
  return id === MPV_TAB_ID || (Number.isInteger(id) && id >= 0);
}

function extrapolate(position: SyncPositionResponse, now: number): number {
  return position.paused || position.buffering
    ? position.currentTime
    : positionAt(position.currentTime, position.playbackRate, position.timestamp, now);
}

function isValidReply<M extends PlayerMessage>(message: M, result: Reply<M>): result is Replies[M['type']] {
  if (result == null || typeof result !== 'object') return false;
  const reply = result as Record<string, unknown>;
  if (message.type !== 'SYNC_GET_POSITION') return reply.success === true;
  const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
  return (
    isFiniteNumber(reply.currentTime) &&
    reply.currentTime >= 0 &&
    typeof reply.paused === 'boolean' &&
    typeof reply.buffering === 'boolean' &&
    isFiniteNumber(reply.playbackRate) &&
    reply.playbackRate > 0 &&
    isFiniteNumber(reply.timestamp) &&
    reply.timestamp >= 0
  );
}

export class SyncCoordinator {
  readonly ready: Promise<void>;
  private session: SyncSession | null = null;
  private revision = 0;
  private playbackRevision = 0;
  private readonly activating = new Map<number, number>();
  private starting: Promise<void> | null = null;
  private teardownDone: Promise<void> = Promise.resolve();
  private driftCheckRunning = false;
  private driftInterval?: ReturnType<typeof setInterval>;
  private bufferStableTimers = new Map<Side, ReturnType<typeof setTimeout>>();
  private sendFailures = new Map<Side, number>();
  private storageWrites: Promise<void> = Promise.resolve();

  constructor(private readonly transport: SyncTransport) {
    this.ready = this.restore();
  }

  async start(tabIdA: number, tabIdB: number): Promise<void> {
    if (this.starting) throw new Error('Sync is already starting.');
    if (![tabIdA, tabIdB].every(isVideoId) || tabIdA === tabIdB) {
      throw new Error('Select two different tabs.');
    }
    this.starting = this.activatePair(tabIdA, tabIdB);
    try {
      await this.starting;
    } finally {
      this.activating.clear();
      this.starting = null;
    }
  }

  async stop(reason: string): Promise<void> {
    const starting = this.starting;
    await this.teardown(reason);
    await starting?.catch(() => {});
  }

  nudgeOffset(delta: number): void {
    if (!this.session) throw new Error('The sync session has ended.');
    if (!Number.isFinite(delta)) throw new Error('Choose a valid offset.');
    this.session.bAheadOfASeconds += delta;
    this.alignmentChanged();
    logger.debug('Offset nudged', { newOffset: this.session.bAheadOfASeconds });
    void this.realignB();
  }

  async setNudgeStep(step: number): Promise<void> {
    if (!this.session) throw new Error('The sync session has ended.');
    if (!NUDGE_STEPS.includes(step)) throw new Error('Choose a valid nudge step.');
    this.session.nudgeStep = step;
    await this.persistSession();
  }

  getStatus(): SyncStatusResponse {
    if (!this.session) return { active: false };
    const { videoA, videoB, bAheadOfASeconds, nudgeStep } = this.session;
    return {
      active: true,
      videoA: { title: videoA.title },
      videoB: { title: videoB.title },
      bAheadOfASeconds,
      nudgeStep,
    };
  }

  hasVideo(tabId: number, frameId?: number): boolean {
    const pending = this.activating.get(tabId);
    return (pending !== undefined && (frameId == null || pending === frameId)) || this.sideOf(tabId, frameId) !== null;
  }

  handleTabRemoved(tabId: number): void {
    if (this.hasVideo(tabId)) {
      void this.stop(`tab ${tabId} was closed`);
    }
  }

  async handleSyncEvent(fromTabId: number, event: SyncEventPayload, fromFrameId?: number): Promise<void> {
    await this.ready;
    const session = this.session;
    if (!session) {
      if (this.hasVideo(fromTabId, fromFrameId)) this.revision++;
      return;
    }
    if (!event || ![event.position, event.timestamp, event.rate].every(Number.isFinite) || event.rate <= 0) return;
    const side = this.sideOf(fromTabId, fromFrameId);
    if (!side) return;
    const target = opposite(side);
    const position = Math.max(0, this.positionFor(target, event.position));

    switch (event.action) {
      case 'pause':
        this.playbackRevision++;
        if (session.bufferingSide !== null) {
          session.bufferingSide = null;
          this.clearBufferTimers();
          void this.persistSession();
        }
        await this.sendTo(target, { type: 'SYNC_PAUSE', payload: { position } });
        break;
      case 'play':
        this.playbackRevision++;
        await this.sendTo(target, {
          type: 'SYNC_PLAY',
          payload: { from: { position, rate: event.rate, timestamp: event.timestamp } },
        });
        break;
      case 'seek':
        this.playbackRevision++;
        await this.sendTo(target, { type: 'SYNC_SEEK', payload: { position } });
        break;
      case 'ratechange':
        this.playbackRevision++;
        await this.sendTo(target, { type: 'SYNC_RATE', payload: { rate: event.rate } });
        break;
      case 'buffering_start':
        await this.handleBufferingStart(side, event.position);
        break;
      case 'buffering_end':
        this.handleBufferingEnd(side);
        break;
    }
  }

  private async restore(): Promise<void> {
    const revision = this.revision;
    try {
      const stored = await browser.storage.session.get(STORAGE_KEY);
      const session = stored[STORAGE_KEY] as SyncSession | undefined;
      if (!session || revision !== this.revision) return;
      this.session = session;
      this.startDriftCorrection();
      logger.debug('Sync session restored after the worker restarted', { bAheadOfASeconds: session.bAheadOfASeconds });
    } catch (error) {
      logger.error('Failed to restore sync session:', error);
    }
  }

  private async activatePair(tabIdA: number, tabIdB: number): Promise<void> {
    const requested = this.revision;
    await this.ready;
    if (requested !== this.revision) throw new Error('Sync startup cancelled.');
    const stopped = this.teardown('replacing session');
    const revision = this.revision;
    const ensureCurrent = () => {
      if (revision !== this.revision) throw new Error('Sync startup cancelled.');
    };
    try {
      await stopped;
      ensureCurrent();
      const activate = async (tabId: number) => {
        for (const frameId of await this.transport.frames(tabId)) {
          ensureCurrent();
          try {
            this.activating.set(tabId, frameId);
            const result = await this.transport.send(tabId, { type: 'SYNC_ACTIVATE' }, frameId);
            if (result.success) return { ...result, frameId };
          } catch {
            await this.transport.send(tabId, { type: 'SYNC_DEACTIVATE' }, frameId).catch(() => {});
          }
          this.activating.delete(tabId);
        }
        throw new Error('A selected tab has no available media. Reload it and refresh the tab list.');
      };
      const [first, second] = await Promise.allSettled([activate(tabIdA), activate(tabIdB)]);
      if (first.status === 'rejected') throw first.reason;
      if (second.status === 'rejected') throw second.reason;
      const a = first.value;
      const b = second.value;
      ensureCurrent();
      if (!Number.isFinite(a.currentTime) || !Number.isFinite(b.currentTime)) {
        throw new Error('A selected player has no valid position. Reload it and try again.');
      }

      const rateReply = await this.transport.send(
        tabIdB,
        { type: 'SYNC_RATE', payload: { rate: a.playbackRate } },
        b.frameId,
      );
      ensureCurrent();
      if (!rateReply.success) throw new Error('The second player could not match the playback speed.');
      if (a.paused !== b.paused) {
        const stateReply = await this.transport.send(
          tabIdB,
          a.paused ? { type: 'SYNC_PAUSE', payload: {} } : { type: 'SYNC_PLAY', payload: {} },
          b.frameId,
        );
        if (!stateReply.success) throw new Error('Press play in both tabs, then try starting sync again.');
      }
      ensureCurrent();
      const [titleA, titleB] = await Promise.all([this.transport.title(tabIdA), this.transport.title(tabIdB)]);
      ensureCurrent();
      this.begin(
        { tabId: tabIdA, frameId: a.frameId, title: titleA },
        a,
        { tabId: tabIdB, frameId: b.frameId, title: titleB },
        b,
      );
    } catch (error) {
      await Promise.allSettled(
        Array.from(this.activating, ([tabId, frameId]) =>
          this.transport.send(tabId, { type: 'SYNC_DEACTIVATE' }, frameId),
        ),
      );
      throw error;
    }
  }

  private begin(videoA: SyncedVideo, a: SyncPositionResponse, videoB: SyncedVideo, b: SyncPositionResponse): void {
    const refTime = Math.max(a.timestamp, b.timestamp);
    const positionA = extrapolate(a, refTime);
    const positionB = extrapolate(b, refTime);
    this.session = {
      videoA,
      videoB,
      bAheadOfASeconds: positionB - positionA,
      nudgeStep: DEFAULT_NUDGE_STEP,
      bufferingSide: null,
    };
    this.startDriftCorrection();
    void this.persistSession();
    if (a.buffering) void this.handleBufferingStart('A', positionA);
    if (b.buffering) void this.handleBufferingStart('B', positionB);
    logger.debug('Sync session started', {
      tabA: videoA.tabId,
      tabB: videoB.tabId,
      bAheadOfASeconds: this.session.bAheadOfASeconds,
    });
  }

  private teardown(reason: string): Promise<void> {
    this.revision++;
    clearInterval(this.driftInterval);
    this.clearBufferTimers();
    const session = this.session;
    this.session = null;
    this.sendFailures.clear();

    const pending: Promise<unknown>[] = [this.teardownDone, this.persistSession()];
    if (session) {
      for (const { tabId, frameId } of [session.videoA, session.videoB]) {
        pending.push(this.transport.send(tabId, { type: 'SYNC_DEACTIVATE' }, frameId));
      }
      logger.debug(`Sync session stopped. Reason: ${reason}`);
    }
    this.teardownDone = Promise.allSettled(pending).then(() => {});
    return this.teardownDone;
  }

  private alignmentChanged(): void {
    this.playbackRevision++;
    void this.persistSession();
  }

  private async realignB(): Promise<void> {
    const session = this.session!;
    const revision = this.playbackRevision;
    const positionA = await this.requestPosition('A');
    if (!positionA || this.session !== session || this.playbackRevision !== revision) return;
    await this.sendTo('B', {
      type: 'SYNC_DRIFT_CORRECT',
      payload: { method: 'seek', position: Math.max(0, extrapolate(positionA, Date.now()) + session.bAheadOfASeconds) },
    });
  }

  private positionFor(side: Side, position: number): number {
    const { bAheadOfASeconds } = this.session!;
    return position + (side === 'B' ? bAheadOfASeconds : -bAheadOfASeconds);
  }

  private sideOf(tabId: number, frameId?: number): Side | null {
    if (!this.session) return null;
    const matches = (video: SyncedVideo) => video.tabId === tabId && (frameId == null || video.frameId === frameId);
    if (matches(this.session.videoA)) return 'A';
    if (matches(this.session.videoB)) return 'B';
    return null;
  }

  private isBuffering(side: Side): boolean {
    const { bufferingSide } = this.session!;
    return bufferingSide === side || bufferingSide === 'both';
  }

  private clearBufferTimers(): void {
    for (const timer of this.bufferStableTimers.values()) clearTimeout(timer);
    this.bufferStableTimers.clear();
  }

  private async handleBufferingStart(side: Side, position: number): Promise<void> {
    const session = this.session!;
    clearTimeout(this.bufferStableTimers.get(side));
    this.bufferStableTimers.delete(side);
    if (this.isBuffering(side)) return;

    const target = opposite(side);
    const targetPosition = this.positionFor(target, position);
    session.bufferingSide = session.bufferingSide === null ? side : 'both';
    this.alignmentChanged();
    await this.sendTo(target, {
      type: 'SYNC_PAUSE',
      payload: { buffering: true, position: targetPosition < 0 ? undefined : targetPosition },
    });
  }

  private handleBufferingEnd(side: Side): void {
    if (!this.isBuffering(side) || this.bufferStableTimers.has(side)) return;
    const session = this.session!;
    this.bufferStableTimers.set(
      side,
      setTimeout(() => {
        this.bufferStableTimers.delete(side);
        if (this.session !== session || !this.isBuffering(side)) return;
        session.bufferingSide = session.bufferingSide === 'both' ? opposite(side) : null;
        this.alignmentChanged();
        if (session.bufferingSide !== null) return;
        void this.sendTo('A', { type: 'SYNC_PLAY', payload: {} });
        void this.sendTo('B', { type: 'SYNC_PLAY', payload: {} });
      }, BUFFERING_STABLE_MS),
    );
  }

  private startDriftCorrection(): void {
    this.driftInterval = setInterval(() => void this.checkDrift(), DRIFT_CHECK_INTERVAL_MS);
  }

  private async checkDrift(): Promise<void> {
    const session = this.session;
    if (!session || this.driftCheckRunning) return;
    this.driftCheckRunning = true;
    const revision = this.playbackRevision;

    try {
      const [positionA, positionB] = await Promise.all([this.requestPosition('A'), this.requestPosition('B')]);
      if (!positionA || !positionB) return;
      if (this.session !== session || this.playbackRevision !== revision) return;
      // Keep checking during buffering: recovery events can be lost during worker restart.
      for (const [side, position] of [
        ['A', positionA],
        ['B', positionB],
      ] as const) {
        if (position.buffering) void this.handleBufferingStart(side, position.currentTime);
        else this.handleBufferingEnd(side);
      }
      if (session.bufferingSide !== null || positionA.buffering || positionB.buffering) return;
      if (positionA.paused || positionB.paused) return;

      const now = Date.now();
      const correctedA = extrapolate(positionA, now);
      const correctedB = extrapolate(positionB, now);
      const expectedB = correctedA + session.bAheadOfASeconds;
      const expectedA = correctedB - session.bAheadOfASeconds;
      if (expectedB < 0 || expectedA < 0) return;

      const drift = correctedB - expectedB;
      if (Math.abs(drift) < IN_SYNC_SECONDS) return;
      const behind: Side = drift < 0 ? 'B' : 'A';
      const byRate = Math.abs(drift) < RATE_ADJUST_THRESHOLD_SECONDS;
      await this.sendTo(behind, {
        type: 'SYNC_DRIFT_CORRECT',
        payload: byRate
          ? { method: 'rate', rateFactor: RATE_ADJUST_FACTOR, durationMs: RATE_ADJUST_DURATION_MS }
          : { method: 'seek', position: behind === 'B' ? expectedB : expectedA },
      });
      logger.debug('Drift correction applied', {
        driftMs: Math.round(drift * 1000),
        method: byRate ? 'rate' : 'seek',
        side: behind,
      });
    } finally {
      this.driftCheckRunning = false;
    }
  }

  private requestPosition(side: Side): Promise<SyncPositionResponse | null> {
    return this.sendTo(side, { type: 'SYNC_GET_POSITION' });
  }

  private async sendTo<M extends PlayerMessage>(side: Side, message: M): Promise<Replies[M['type']] | null> {
    const session = this.session;
    if (!session) return null;
    const { tabId, frameId } = side === 'A' ? session.videoA : session.videoB;
    try {
      const result = await this.transport.send(tabId, message, frameId);
      if (session !== this.session) return null;
      if (!isValidReply(message, result)) {
        this.recordSendFailure(side, result);
        return null;
      }
      this.sendFailures.delete(side);
      return result;
    } catch (error) {
      if (session === this.session) this.recordSendFailure(side, error);
      return null;
    }
  }

  private recordSendFailure(side: Side, reason: unknown): void {
    const failures = (this.sendFailures.get(side) ?? 0) + 1;
    this.sendFailures.set(side, failures);
    logger.warn(`Send to side ${side} failed (${failures}/${MAX_SEND_FAILURES}):`, reason);
    if (failures >= MAX_SEND_FAILURES) void this.stop(`side ${side} stopped responding`);
  }

  private persistSession(): Promise<void> {
    const snapshot = structuredClone(this.session);
    this.storageWrites = this.storageWrites
      .then(() =>
        snapshot
          ? browser.storage.session.set({ [STORAGE_KEY]: snapshot })
          : browser.storage.session.remove(STORAGE_KEY),
      )
      .catch(error => logger.error('Failed to persist sync session:', error));
    return this.storageWrites;
  }
}
