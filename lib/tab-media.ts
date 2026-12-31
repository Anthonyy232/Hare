import { askEveryFrame } from './messaging';
import { SPEED, sameSpeed } from './speed';

export interface MediaSummary {
  videoCount: number;
  currentSpeed: number;
  mixedSpeeds: boolean;
}

export async function getTabMedia(tabId: number, poll = false): Promise<MediaSummary | null> {
  const replies = await askEveryFrame(tabId, { type: 'GET_STATUS', poll });
  if (!replies.length) return null;
  const speeds = replies.flatMap(reply => ('error' in reply ? [] : reply.speeds));
  const currentSpeed = speeds[0] ?? SPEED.DEFAULT;
  return {
    videoCount: speeds.length,
    currentSpeed,
    mixedSpeeds: speeds.some(speed => !sameSpeed(speed, currentSpeed)),
  };
}

export async function setTabSpeed(tabId: number, speed: number): Promise<boolean> {
  const results = await askEveryFrame(tabId, { type: 'SET_SPEED', payload: speed });
  return results.length > 0 && results.every(reply => reply.success);
}
