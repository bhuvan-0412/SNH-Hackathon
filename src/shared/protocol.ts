import type { DispatchProblem } from './dispatch.ts';
import type { Role } from './domain.ts';
import type { LoggedOp, Op } from './ops.ts';

export interface DeviceInfo { id: string; label: string; online: boolean; lastHeard: number; clean: boolean }
export type Refusal = 'permission' | 'invalid' | 'truck-left' | DispatchProblem;
export interface Member { user: string; role: Role }

export type ToServer =
  | { t: 'hello'; token: string; deviceId: string; label: string; after: number }
  | { t: 'push'; ops: Op[] }
  /** Sent on a tidy close with an empty outbox: nothing is stranded on this device. */
  | { t: 'bye' }
  | { t: 'setRole'; user: string; role: Role };

export type ToClient =
  | { t: 'welcome'; user: string; role: Role; ops: LoggedOp[]; head: number; devices: DeviceInfo[]; members: Member[] }
  | { t: 'ops'; ops: LoggedOp[] }
  /** Already logged on an earlier attempt, so the client can forget it. */
  | { t: 'ack'; ids: string[] }
  | { t: 'reject'; id: string; reason: Refusal }
  | { t: 'members'; role: Role; members: Member[] }
  | { t: 'devices'; devices: DeviceInfo[] }
  | { t: 'denied' };
