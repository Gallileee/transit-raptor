// Types of web/trips.js, for the unit tests (the page loads the .js as it is).
export interface Trip {
  from: string;
  to: string;
  stepFree: boolean;
  pinned: boolean;
}
type Storage = () => { getItem(key: string): string | null; setItem(key: string, value: string): void };
export const MAX_RECENT: number;
export function readTrips(storage: Storage): Trip[];
export function writeTrips(storage: Storage, trips: Trip[]): void;
export function remember(trips: Trip[], trip: Omit<Trip, "pinned">): Trip[];
export function setPinned(trips: Trip[], trip: Trip, pinned: boolean): Trip[];
export function forget(trips: Trip[], trip: Trip): Trip[];
