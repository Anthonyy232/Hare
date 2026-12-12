import { type Browser, browser } from 'wxt/browser';
import { logger } from '../logger';
import { primaryMedia } from '../media/detector';
import type { FailureReply, HareMessage, Replies, Reply } from '../messages';
import { sendToBackground } from '../messaging';
import { SyncAgent, type SyncedController } from './agent';
import { isSyncCommand, runSyncCommand } from './commands';
import { KEEPALIVE_PORT } from './types';

// Reopen the port before Chrome's five-minute cap closes it, and ping before the worker goes idle.
const KEEPALIVE_RECONNECT_MS = 240_000;
const KEEPALIVE_PING_MS = 20_000;

function notifyBackground(message: Extract<HareMessage, { type: 'STOP_SYNC' | 'SYNC_EVENT' }>): void {
  sendToBackground(message).catch(error => logger.debug('Sync notification failed:', error));
}

export class SyncEndpoint {
  private agent: SyncAgent | null = null;
  private port: Browser.runtime.Port | null = null;
  private timers: ReturnType<typeof setInterval>[] = [];

  isFor(media: HTMLMediaElement): boolean {
    return this.agent?.media === media;
  }

  handle(message: HareMessage, findControllers: () => SyncedController[]): Promise<Reply<HareMessage>> | undefined {
    switch (message.type) {
      case 'SYNC_ACTIVATE':
        return Promise.resolve(this.activate(findControllers()));
      case 'SYNC_DEACTIVATE':
        this.deactivate(false);
        return Promise.resolve({ success: true });
      case 'SYNC_GET_POSITION':
        return Promise.resolve(this.agent?.getPosition() ?? null);
      default:
        if (!isSyncCommand(message)) return undefined;
        return this.agent ? runSyncCommand(this.agent, message) : Promise.resolve({ success: false });
    }
  }

  deactivate(notifyCoordinator: boolean): void {
    if (!this.agent) return;
    this.agent.destroy();
    this.agent = null;
    this.stopKeepAlive();
    if (notifyCoordinator) notifyBackground({ type: 'STOP_SYNC' });
  }

  private activate(controllers: SyncedController[]): Replies['SYNC_ACTIVATE'] | FailureReply {
    this.deactivate(false);
    const controller = primaryMedia(
      controllers.filter(({ media }) => media.isConnected && media.readyState >= HTMLMediaElement.HAVE_METADATA),
    );
    if (!controller) return { success: false, error: 'This tab has no media.' };
    this.agent = new SyncAgent(controller, event => {
      notifyBackground({ type: 'SYNC_EVENT', payload: event });
    });
    this.startKeepAlive();
    return { success: true, ...this.agent.getPosition(), playbackRate: controller.intendedSpeed };
  }

  private startKeepAlive(): void {
    this.openPort();
    this.timers = [
      setInterval(() => this.openPort(), KEEPALIVE_RECONNECT_MS),
      setInterval(() => {
        try {
          this.port?.postMessage({ type: 'PING' });
        } catch {
          this.port = null;
        }
      }, KEEPALIVE_PING_MS),
    ];
  }

  private openPort(): void {
    this.port?.disconnect();
    try {
      const port = browser.runtime.connect({ name: KEEPALIVE_PORT });
      port.onDisconnect.addListener(() => {
        if (this.port === port) this.port = null;
      });
      this.port = port;
    } catch {
      // Throws once an update invalidates this context.
      this.port = null;
    }
  }

  private stopKeepAlive(): void {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    this.port?.disconnect();
    this.port = null;
  }
}
