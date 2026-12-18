export type TrackCueMarker = { seconds: number; title: string };

export function parseCueLines(input: string, durationSeconds?: number): TrackCueMarker[];
export function normalizeCueEntries(entries: unknown, durationSeconds?: number): TrackCueMarker[];
export function formatCueTimestamp(seconds: number): string;
