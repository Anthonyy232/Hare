import { askEveryFrame, sendToTab } from '../messaging';
import { sameSpeed } from '../speed';

export interface MediaSummary {
  videoCount: number;
  currentSpeed: number;
  mixedSpeeds: boolean;
}

export async function getTabMedia(tabId: number): Promise<Array<{ frameId: number; speeds: number[] }>> {
  return (await askEveryFrame(tabId, { type: 'GET_STATUS' })).map(({ frameId, reply }) => ({
    frameId,
    speeds: 'speeds' in reply ? reply.speeds : [],
  }));
}

export function mediaSummary(frames: Array<{ speeds: number[] }>): MediaSummary {
  const speeds = frames.flatMap(frame => frame.speeds);
  const currentSpeed = speeds[0] ?? 1;
  return {
    videoCount: speeds.length,
    currentSpeed,
    mixedSpeeds: speeds.some(speed => !sameSpeed(speed, currentSpeed)),
  };
}

/** Sets the speed of all media in a tab. False when there is none, or some could not be set. */
export async function setTabSpeed(tabId: number, speed: number): Promise<boolean> {
  const frames = (await getTabMedia(tabId)).filter(frame => frame.speeds.length > 0);
  const results = await Promise.allSettled(
    frames.map(frame => sendToTab(tabId, { type: 'SET_SPEED', payload: speed }, frame.frameId)),
  );
  return results.length > 0 && results.every(result => result.status === 'fulfilled' && result.value.success);
}
