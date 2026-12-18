import type { Point } from './scene.ts';
import type { TravelMode } from './movement.ts';

export type Pose = 'standing' | 'sitting' | 'walking' | 'running' | 'waving';
export type Motion = { point: Point; yaw: number; pose: Pose; travel?: TravelMode; floor?:number };
export type CampusPeer = Motion & { id: string; name: string };
export type SharedPlace = { view: string; meetAt?: string };

// Wall time in Asia/Shanghai, as entered in the campus meeting picker.
export function validMeetingTime(value:unknown):value is string {
  if (typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return false;
  const date=new Date(value+':00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,16)===value;
}

export type CampusMessage = { id: string; senderId: string; name: string; text: string; at: string; place?: SharedPlace | null };
export type CampusContact = {
  id: string;
  name: string;
  relationship: 'incoming' | 'outgoing' | 'friend' | 'blocked' | 'past';
  online: boolean;
  unreadPlace?: boolean;
  sharing: boolean;
  position?: Point;
};

export type RoomEvent =
  | { type: 'joined'; room: number; restored?: Motion }
  | { type: 'room'; count: number; peers: CampusPeer[] }
  | { type: 'reposition'; motion: Motion }
  | { type: 'speech'; senderId: string; text: string }
  | { type: 'probe'; sent: number };
