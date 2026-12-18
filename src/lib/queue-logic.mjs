export const QUEUE_CONSUME_THRESHOLD_SECONDS = 60;

function uniqueStrings(values) {
  const seen = new Set();
  const result = [];
  const source = Array.isArray(values) ? values : [];

  for (const value of source) {
    if (typeof value !== 'string' || value.length === 0 || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }

  return result;
}

/**
 * Restores the saved order while dropping stale/duplicate IDs and appending new tracks.
 * The available-track order is authoritative for tracks not present in the saved order.
 */
export function normalizeQueueOrder(savedOrder, availableTrackIds) {
  const available = uniqueStrings(availableTrackIds);
  const availableSet = new Set(available);
  const preferred = uniqueStrings(savedOrder).filter((id) => availableSet.has(id));
  const preferredSet = new Set(preferred);

  return [...preferred, ...available.filter((id) => !preferredSet.has(id))];
}

/**
 * Moves a manually selected cue to the playhead while preserving every other cue.
 *
 * Before the consume threshold, the interrupted track is returned immediately after
 * the selected cue. At/after the threshold, it stays immediately before that cue.
 */
export function reorderQueueForSelection(
  queueOrder,
  currentTrackId,
  selectedTrackId,
  playedSeconds,
  consumeThresholdSeconds = QUEUE_CONSUME_THRESHOLD_SECONDS,
) {
  const order = uniqueStrings(queueOrder);
  if (typeof selectedTrackId !== 'string' || selectedTrackId.length === 0) return order;
  if (selectedTrackId === currentTrackId) return order;
  if (!order.includes(selectedTrackId)) order.push(selectedTrackId);

  const currentIndex = order.indexOf(currentTrackId);
  if (!currentTrackId || currentIndex < 0) {
    return [selectedTrackId, ...order.filter((id) => id !== selectedTrackId)];
  }

  const completed = order.slice(0, currentIndex).filter((id) => id !== selectedTrackId);
  const upcoming = order.slice(currentIndex + 1).filter((id) => id !== selectedTrackId);
  const interruptedTrackConsumed =
    Number.isFinite(playedSeconds) && playedSeconds >= consumeThresholdSeconds;

  return interruptedTrackConsumed
    ? [...completed, currentTrackId, selectedTrackId, ...upcoming]
    : [...completed, selectedTrackId, currentTrackId, ...upcoming];
}

/** Resolves the next queue target without mutating the queue. */
export function getNextQueueTarget(queueOrder, currentTrackId, repeatLibrary) {
  const order = uniqueStrings(queueOrder);
  if (order.length === 0) return { trackId: null, wraps: false };

  const currentIndex = order.indexOf(currentTrackId);
  const nextIndex = currentIndex >= 0 ? currentIndex + 1 : 0;
  if (nextIndex < order.length) {
    return { trackId: order[nextIndex], wraps: false };
  }

  if (currentIndex >= 0 && repeatLibrary) {
    return { trackId: order[0], wraps: true };
  }

  return { trackId: null, wraps: false };
}


/**
 * Resolves the next program track while treating the marked bumper as a reusable
 * insert rather than a consumable queue item.
 */
export function getNextProgramQueueTarget(queueOrder, currentTrackId, bumperTrackId, repeatLibrary) {
  const order = uniqueStrings(queueOrder).filter((id) => id !== bumperTrackId);
  if (order.length === 0) return { trackId: null, wraps: false };

  const currentIndex = order.indexOf(currentTrackId);
  const nextIndex = currentIndex >= 0 ? currentIndex + 1 : 0;
  if (nextIndex < order.length) {
    return { trackId: order[nextIndex], wraps: false };
  }

  if (currentIndex >= 0 && repeatLibrary) {
    return { trackId: order[0], wraps: true };
  }

  return { trackId: null, wraps: false };
}
