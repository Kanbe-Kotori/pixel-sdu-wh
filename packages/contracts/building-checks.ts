import type {Point} from './scene.ts';

export const checkVerdicts = ['keep','demolished','under_construction','footprint_off','unsure','duplicate'] as const;

export interface BuildingCheck {
  id: string;
  verdict: string;
  note: string;
  membership?: boolean;
  duplicate?: string;
  at: string;
}

export interface MissingBuilding {
  id: string;
  longitude: number;
  latitude: number;
  note: string;
  at: string;
}

export interface NewLandmark extends MissingBuilding {
  name: string;
}

export function missingBuildingName(item: MissingBuilding) {
  return item.note.trim().split('\n')[0].slice(0,40) || '未命名建筑';
}

export interface LandmarkCheck {
  id: string;
  name?: string;
  point?: Point;
  note: string;
  at: string;
}

export interface BuildingChecks {
  revision: number;
  reviews: BuildingCheck[];
  missing: MissingBuilding[];
  landmarks?: LandmarkCheck[];
  newLandmarks?: NewLandmark[];
}

