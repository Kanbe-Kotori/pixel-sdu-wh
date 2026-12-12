import type { Point } from './scene.ts';
import type { TravelMode } from './movement.ts';

export type Pose = 'standing' | 'sitting' | 'walking' | 'running' | 'waving';
export type Motion = { point: Point; yaw: number; pose: Pose; travel?: TravelMode; floor?:number };
export type CampusPeer = Motion & { id: string; name: string };
export type CampusMessage = { id: string; senderId: string; name: string; text: string; at: string };
export type CampusContact = {
  id: string;
  name: string;
  relationship: 'incoming' | 'outgoing' | 'friend' | 'blocked' | 'past';
  online: boolean;
  sharing: boolean;
  position?: Point;
};

export type RoomEvent =
  | { type: 'joined'; room: number; restored?: Motion }
  | { type: 'room'; count: number; peers: CampusPeer[] }
  | { type: 'reposition'; motion: Motion }
  | { type: 'speech'; senderId: string; text: string }
  | { type: 'probe'; sent: number };
