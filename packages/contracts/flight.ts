export const flightCourses = {
  easy: {id:'campus-lakes-v2', name:'练习赛道 · 双湖巡游'},
  challenge: {id:'campus-ridge-s1', name:'第一赛季 · 环校园'},
} as const;
export type FlightDifficulty = keyof typeof flightCourses;
export type FlightCourseId = typeof flightCourses[FlightDifficulty]['id'];
export const flightRankingLimit = 10;

export interface FlightResult { seconds: number; speed: number }
export interface FlightScore extends FlightResult { pilot: string }
export interface FlightRanking { scores: FlightScore[]; place: number | null }
