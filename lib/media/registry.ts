import type { FrameContext } from '../messages';
import type { Settings } from '../settings/schema';
import { VideoController } from './controller';
import { createHitmapPublisher } from './cross-frame-pointer';
import { connectFrameActions } from './frame-actions';
import { ObserverPool } from './observer-pool';
import type { SiteHandler } from './site-handlers';

const POSITION_CHECK_INTERVAL_MS = 2000;
const SHADOW_RESCAN_MS = 15_000;

// Calls and screen shares: browsers ignore speed and seeking on them.
const playsMediaStream = (media: HTMLMediaElement): boolean => media.srcObject instanceof MediaStream;

export class MediaRegistry {
  private readonly entries = new Map<HTMLMediaElement, VideoController | AbortController>();
  private observer: ObserverPool;
  private lastScan = -Infinity;
  private checkInterval?: ReturnType<typeof setInterval>;
  private readonly scheduleHitmapRefresh =
    window.parent === window ? undefined : createHitmapPublisher(() => this.connectedControllers());
  private destroyed = false;
  readonly actions;

  constructor(
    private settings: Settings,
    private readonly siteHandler: SiteHandler,
    private readonly onSourceInvalidated: (media: HTMLMediaElement) => void,
    frame?: FrameContext,
  ) {
    this.actions = connectFrameActions(() => this.connectedControllers(), frame);
    this.observer = this.createObserver();
    void this.rescan();
  }

  connectedControllers(): VideoController[] {
    const connected: VideoController[] = [];
    for (const entry of this.entries.values()) {
      if (entry instanceof VideoController && entry.media.isConnected) connected.push(entry);
    }
    return connected;
  }

  rescan(poll = false): Promise<void> | undefined {
    if (this.destroyed) return;
    if (poll && performance.now() - this.lastScan < SHADOW_RESCAN_MS) {
      return this.observer.flushPending();
    }
    this.lastScan = performance.now();
    return this.observer.scan();
  }

  updateSettings(settings: Settings): void {
    if (this.destroyed) return;
    const audioChanged = this.settings.enableAudio !== settings.enableAudio;
    this.settings = settings;
    if (audioChanged) {
      this.observer.disconnect();
      for (const media of this.entries.keys()) {
        if (media instanceof HTMLAudioElement && !settings.enableAudio) this.remove(media);
      }
      this.actions.refresh();
      this.observer = this.createObserver();
      void this.rescan();
    }
    for (const entry of this.entries.values()) {
      if (entry instanceof VideoController) entry.updateSettings(settings);
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.actions.stop();
    this.observer.disconnect();
    for (const media of this.entries.keys()) this.remove(media);
  }

  private createObserver(): ObserverPool {
    return new ObserverPool(
      media => this.register(media),
      () => this.checkPlayers(false),
      this.settings.enableAudio,
      this.actions.queryChildren,
    );
  }

  private checkPlayers(repair: boolean): void {
    const size = this.entries.size;
    for (const [media, entry] of this.entries) {
      if (!media.isConnected) this.remove(media);
      else if (repair && entry instanceof VideoController) entry.verifyAndRepairPosition();
    }
    if (size !== this.entries.size) this.actions.refresh();
  }

  private onFullscreenChange = () => VideoController.mountAll(this.connectedControllers());

  private register(batch: HTMLMediaElement[]): void {
    const controllers: VideoController[] = [];
    for (const media of batch) {
      const controller = this.consider(media);
      if (controller) controllers.push(controller);
    }
    if (controllers.length) {
      VideoController.mountAll(controllers);
      this.actions.refresh();
    }
  }

  private consider(media: HTMLMediaElement): VideoController | undefined {
    const existing = this.entries.get(media);
    if (this.destroyed || !media.isConnected || existing instanceof VideoController) return;
    if (media instanceof HTMLAudioElement && !this.settings.enableAudio) return;
    if (this.checkInterval === undefined) {
      this.checkInterval = setInterval(() => this.checkPlayers(true), POSITION_CHECK_INTERVAL_MS);
      document.addEventListener('fullscreenchange', this.onFullscreenChange);
    }
    if (playsMediaStream(media) || (media instanceof HTMLVideoElement && this.siteHandler.shouldIgnoreVideo(media))) {
      if (!existing) {
        const listeners = new AbortController();
        this.entries.set(media, listeners);
        const reconsider = () => this.register([media]);
        for (const type of ['loadedmetadata', 'resize', 'play', 'canplay']) {
          media.addEventListener(type, reconsider, { signal: listeners.signal });
        }
      }
      return;
    }
    existing?.abort();
    const controller = new VideoController(
      media,
      this.settings,
      this.siteHandler,
      this.sourceChanged,
      this.scheduleHitmapRefresh,
    );
    media.addEventListener('loadedmetadata', this.actions.refresh);
    this.entries.set(media, controller);
    return controller;
  }

  private sourceChanged = (media: HTMLMediaElement): void => {
    if (media.isConnected && !playsMediaStream(media)) {
      this.onSourceInvalidated(media);
    } else {
      this.remove(media);
      this.register([media]);
    }
    this.actions.refresh();
  };

  private remove(media: HTMLMediaElement): void {
    const entry = this.entries.get(media);
    if (!entry) return;
    media.removeEventListener('loadedmetadata', this.actions.refresh);
    this.onSourceInvalidated(media);
    if (entry instanceof VideoController) entry.destroy();
    else entry.abort();
    this.entries.delete(media);
    if (!this.entries.size) {
      clearInterval(this.checkInterval);
      this.checkInterval = undefined;
      document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    }
  }
}
