import { logger } from '../logger';
import { primaryMedia } from '../media/detector';
import type { FailureReply, HareMessage, Replies, Reply } from '../messages';
import { sendToBackground } from '../messaging';
import { SyncAgent, type SyncedController } from './agent';
import { isSyncCommand, runSyncCommand } from './commands';

function notifyBackground(
  message: Extract<HareMessage, { type: 'STOP_SYNC' | 'SYNC_EVENT' | 'GET_SYNC_STATUS' }>,
): void {
  sendToBackground(message).catch(error => logger.debug('Sync notification failed:', error));
}

export class SyncEndpoint {
  private activationRevision = 0;
  private agent: SyncAgent | null = null;
  private keepAlive?: ReturnType<typeof setInterval>;

  invalidateSource = (media: HTMLMediaElement): void => {
    if (this.agent?.media === media) this.deactivate(true);
  };

  handle(message: HareMessage): Promise<Reply<HareMessage>> | undefined {
    switch (message.type) {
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
    this.activationRevision++;
    if (!this.agent) return;
    clearInterval(this.keepAlive);
    this.agent.destroy();
    this.agent = null;
    if (notifyCoordinator) notifyBackground({ type: 'STOP_SYNC' });
  }

  async activate(findControllers: () => Promise<SyncedController[]>): Promise<Replies['SYNC_ACTIVATE'] | FailureReply> {
    this.deactivate(false);
    const revision = this.activationRevision;
    const controllers = await findControllers();
    if (revision !== this.activationRevision) return { success: false, error: 'Sync startup cancelled.' };
    const controller = primaryMedia(
      controllers.filter(({ media }) => media.isConnected && media.readyState >= HTMLMediaElement.HAVE_METADATA),
    );
    if (!controller) return { success: false, error: 'This tab has no media.' };
    this.agent = new SyncAgent(controller, event => {
      notifyBackground({ type: 'SYNC_EVENT', payload: event });
    });
    // Firefox suspends the background page after 30 seconds even while it polls the players.
    if (import.meta.env.BROWSER === 'firefox') {
      this.keepAlive = setInterval(() => notifyBackground({ type: 'GET_SYNC_STATUS' }), 20_000);
    }
    return { success: true, ...this.agent.getPosition(), playbackRate: controller.intendedSpeed };
  }
}
