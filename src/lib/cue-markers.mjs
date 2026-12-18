const MAX_CUE_TITLE_LENGTH = 120;

function parseTimestamp(value) {
  const parts = value.trim().split(':').map((part) => Number(part));
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => !Number.isInteger(part) || part < 0)) {
    return null;
  }

  let seconds;
  if (parts.length === 2) {
    const [minutes, remainder] = parts;
    if (remainder > 59) return null;
    seconds = minutes * 60 + remainder;
  } else {
    const [hours, minutes, remainder] = parts;
    if (minutes > 59 || remainder > 59) return null;
    seconds = hours * 3600 + minutes * 60 + remainder;
  }

  return Number.isSafeInteger(seconds) ? seconds : null;
}

/** Parse YouTube-style chapter lines such as "1:30 - Verse 2". */
export function parseCueLines(input, durationSeconds = Number.POSITIVE_INFINITY) {
  if (typeof input !== 'string') return [];
  const parsed = [];

  for (const line of input.split(/\r?\n/)) {
    const match = line.match(/^\s*((?:\d{1,6}:)?\d{1,6}:\d{2})\s*[-–—]\s*(.+?)\s*$/);
    if (!match) continue;
    const seconds = parseTimestamp(match[1]);
    const title = match[2].trim().slice(0, MAX_CUE_TITLE_LENGTH);
    if (seconds === null || !title || seconds >= durationSeconds) continue;
    parsed.push({ seconds, title });
  }

  return normalizeCueEntries(parsed, durationSeconds);
}

/** Validate, sort, and de-duplicate stored cue entries. */
export function normalizeCueEntries(entries, durationSeconds = Number.POSITIVE_INFINITY) {
  if (!Array.isArray(entries)) return [];
  const seen = new Set();
  const normalized = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const seconds = Number(entry.seconds);
    const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, MAX_CUE_TITLE_LENGTH) : '';
    if (!Number.isSafeInteger(seconds) || seconds < 0 || !title || seconds >= durationSeconds) continue;
    const key = `${seconds}: ${title.toLocaleLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push({ seconds, title });
  }

  return normalized.sort((a, b) => a.seconds - b.seconds || a.title.localeCompare(b.title));
}

/** Format a cue time as M:SS (or H:MM:SS for long recordings). */
export function formatCueTimestamp(seconds) {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = String(safeSeconds % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}`
    : `${minutes}:${remainder}`;
}
