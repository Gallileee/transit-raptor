// Types of web/reach-field.js, for the unit tests (the page loads the .js as it is).
export interface Place { id: string; name: string; lat: number; lon: number; best: number; typical: number; worst: number | null; there?: number }
export interface Area { readonly places: Place[]; readonly walk: { minutes: number; metresPerMinute: number } }
export interface TileTimes { width: number; times: Float32Array; margin: Float32Array }
export const BANDS: { upTo: number; color: [number, number, number] }[];
export function nameKey(name: string): string;
export function bandOf(seconds: number): number;
export function prepare(answer: { stops: Place[]; walk: Area["walk"] }): Area;
export function timeAt(area: Area, lat: number, lon: number): { seconds: number; stop: Place; walk: number } | undefined;
export function tileTimes(area: Area, tile: { x: number; y: number; z: number }, step: number): TileTimes;
export function later(a: TileTimes, b: TileTimes): TileTimes;
export function paint(tile: TileTimes, step: number, within: number, pixels: Uint8ClampedArray, size: number): void;
export function meetingPlaces(a: Area, b: Area, most: number): { name: string; lat: number; lon: number; times: [number, number] }[];
