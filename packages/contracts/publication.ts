import type { Building, CampusScene, Point } from './scene.ts';
import type { BuildingCheck } from './building-checks.ts';

export type HeightEdit = { measure: 'height' | 'levels'; value: number };
export type BuildingEdit = {
  height?: HeightEdit;
  levels?: number;
  campus?: boolean;
  status?: 'existing' | NonNullable<Building['status']>;
  footprint?: Point[];
};
export type SceneChange = { buildingId: string; edits: BuildingEdit; newName?: string };
export type SceneVersion = { version: string; revision: number };
export type PublishedScene = SceneVersion & { scene: CampusScene };
export type DraftSummary = {
  id: string;
  baseVersion: string;
  baseRevision: number;
  buildingId: string;
  before: Building | null;
  after: Building;
  createdAt: string;
  archivedTravelPoints: string[];
  buildingCheck?: BuildingCheck;
  reason?: string;
};
