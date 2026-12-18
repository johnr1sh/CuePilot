export const QUEUE_CONSUME_THRESHOLD_SECONDS: number;

export type QueueTarget = {
  trackId: string | null;
  wraps: boolean;
};

export function normalizeQueueOrder(
  savedOrder: readonly string[] | undefined,
  availableTrackIds: readonly string[],
): string[];

export function reorderQueueForSelection(
  queueOrder: readonly string[],
  currentTrackId: string,
  selectedTrackId: string,
  playedSeconds: number,
  consumeThresholdSeconds?: number,
): string[];

export function getNextQueueTarget(
  queueOrder: readonly string[],
  currentTrackId: string,
  repeatLibrary: boolean,
): QueueTarget;


export function getNextProgramQueueTarget(
  queueOrder: readonly string[],
  currentTrackId: string,
  bumperTrackId: string | null,
  repeatLibrary: boolean,
): QueueTarget;
