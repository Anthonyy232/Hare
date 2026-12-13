import { askEveryFrame } from './messaging';
import { sameSpeed } from './speed';

export interface MediaSummary {
  videoCount: number;
  currentSpeed: number;
  mixedSpeeds: boolean;
}

export async function getTabMedia(tabId: number, poll = false): Promise<Array<{ frameId: number; speeds: number[] }>> {
  return (await askEveryFrame(tabId, { type: 'GET_STATUS', poll })).map(({ frameId, reply }) => ({
    frameId,
    speeds: 'error' in reply ? [] : reply.speeds,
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

export async function setTabSpeed(tabId: number, speed: number): Promise<boolean> {
  const frames = await askEveryFrame(tabId, { type: 'SET_SPEED', payload: speed });
  const results = frames.map(frame => frame.reply).filter(reply => reply !== null);
  return results.length > 0 && results.every(reply => reply.success);
}
