// Types of web/clock.js, for the unit tests (the pages load the .js as it is).
export function isZone(zone: unknown): boolean;
export function zoneOrDevice(zone: unknown): string | undefined;
export function clockIn(instant: Date | number, zone?: string): { date: string; time: string };
export function leaveByText(at: string, seconds: number, zone: string, date: string): string | undefined;
export function clockChangeText(change: { before: string; after: string; minutes: number }, of: "journey" | "departures"): string;
