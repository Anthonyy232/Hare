export const MPV_TAB_ID = -1;

export const IN_SYNC_SECONDS = 0.05;

export const DEFAULT_NUDGE_STEP = 0.1;
export const NUDGE_STEPS: readonly number[] = [0.01, 0.05, DEFAULT_NUDGE_STEP, 0.5];

export const KEEPALIVE_PORT = 'sync-keepalive';

export interface SyncedVideo {
  tabId: number;
  frameId: number;
  title: string;
}

export interface SyncSession {
  videoA: SyncedVideo;
  videoB: SyncedVideo;
  bAheadOfASeconds: number;
  nudgeStep: number;
  generation: number;
  bufferingSide: 'A' | 'B' | 'both' | null;
}

export interface SyncCandidate {
  tabId: number;
  title: string;
  domain: string;
  favIconUrl?: string;
  videoCount: number;
}

export interface SyncEventPayload {
  action: 'pause' | 'play' | 'seek' | 'buffering_start' | 'buffering_end' | 'ratechange';
  position: number;
  timestamp: number;
  rate: number;
}

interface PlaybackPoint {
  position: number;
  rate: number;
  timestamp: number;
}

export interface SyncPausePayload {
  position?: number;
  buffering?: boolean;
}
export interface SyncPlayPayload {
  from?: PlaybackPoint;
}
export interface SyncSeekPayload {
  position: number;
}
export interface SyncRatePayload {
  rate: number;
}

export type DriftCorrectPayload =
  | { method: 'seek'; position: number }
  | { method: 'rate'; rateFactor: number; durationMs: number };

export interface SyncPositionResponse {
  currentTime: number;
  paused: boolean;
  buffering: boolean;
  playbackRate: number;
  timestamp: number;
}

export type SyncStatusResponse =
  | { active: false }
  | {
      active: true;
      videoA: { title: string };
      videoB: { title: string };
      bAheadOfASeconds: number;
      nudgeStep: number;
    };

export function positionAt(position: number, rate: number, timestamp: number, now = Date.now()): number {
  return position + (rate * (now - timestamp)) / 1000;
}
