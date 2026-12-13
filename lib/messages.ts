import type { StreamInfo } from './export/stream';
import type {
  DriftCorrectPayload,
  SyncCandidate,
  SyncEventPayload,
  SyncPausePayload,
  SyncPlayPayload,
  SyncPositionResponse,
  SyncRatePayload,
  SyncSeekPayload,
  SyncStatusResponse,
} from './sync/types';

export type HareMessage =
  | { type: 'GET_PAGE_CONTEXT' }
  | { type: 'GET_STATUS'; poll?: boolean }
  | { type: 'SET_SPEED'; payload: number }
  | { type: 'GET_STREAM' }
  | { type: 'FIND_MANIFEST'; payload: { tabId: number; manifests: string[] } }
  | { type: 'SYNC_ACTIVATE' }
  | { type: 'SYNC_DEACTIVATE' }
  | { type: 'SYNC_EVENT'; payload: SyncEventPayload }
  | { type: 'SYNC_PAUSE'; payload: SyncPausePayload }
  | { type: 'SYNC_PLAY'; payload: SyncPlayPayload }
  | { type: 'SYNC_SEEK'; payload: SyncSeekPayload }
  | { type: 'SYNC_RATE'; payload: SyncRatePayload }
  | { type: 'SYNC_DRIFT_CORRECT'; payload: DriftCorrectPayload }
  | { type: 'SYNC_GET_POSITION' }
  | { type: 'GET_SYNC_CANDIDATES' }
  | { type: 'GET_MPV_CANDIDATE' }
  | { type: 'START_SYNC'; payload: { tabIdA: number; tabIdB: number } }
  | { type: 'STOP_SYNC' }
  | { type: 'NUDGE_OFFSET'; payload: number }
  | { type: 'SET_NUDGE_STEP'; payload: number }
  | { type: 'GET_SYNC_STATUS' };

type Ack = { success: boolean };
type Done = { success: true };
export type FailureReply = { success: false; error: string };

export interface Replies {
  GET_PAGE_CONTEXT: { hostname: string };
  GET_STATUS: { speeds: number[] };
  SET_SPEED: Ack | null;
  FIND_MANIFEST: { url: string | null };
  GET_STREAM: StreamInfo | null;
  SYNC_ACTIVATE: SyncPositionResponse & Done;
  SYNC_DEACTIVATE: Done;
  SYNC_EVENT: Done;
  SYNC_PAUSE: Ack;
  SYNC_PLAY: Ack;
  SYNC_SEEK: Ack;
  SYNC_RATE: Ack;
  SYNC_DRIFT_CORRECT: Ack;
  SYNC_GET_POSITION: SyncPositionResponse | null;
  GET_SYNC_CANDIDATES: SyncCandidate[];
  GET_MPV_CANDIDATE: SyncCandidate | null;
  START_SYNC: Done;
  STOP_SYNC: Done;
  NUDGE_OFFSET: Done;
  SET_NUDGE_STEP: Done;
  GET_SYNC_STATUS: SyncStatusResponse;
}

export type Reply<M extends HareMessage> = Replies[M['type']] | FailureReply;
