import type {Point} from './scene.ts';

export const photoPlaceKinds = ['building','landmark','missing-building','new-landmark'] as const;

export interface PhotoPlaceRef {
  kind: typeof photoPlaceKinds[number];
  id: string;
  name: string;
}

export interface PendingPhotoPlace extends PhotoPlaceRef {
  kind: 'missing-building' | 'new-landmark';
  point: Point;
}

export function photoPlaceKey({kind,id}: Pick<PhotoPlaceRef,'kind'|'id'>) {
  return kind + ':' + id;
}
