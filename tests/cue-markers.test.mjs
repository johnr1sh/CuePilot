import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatCueTimestamp,
  normalizeCueEntries,
  parseCueLines,
} from '../src/lib/cue-markers.mjs';

test('parses YouTube-style chapter lines and sorts them chronologically', () => {
  assert.deepEqual(parseCueLines('2:53 - Chorus\n1:30 - Verse 2'), [
    { seconds: 90, title: 'Verse 2' },
    { seconds: 173, title: 'Chorus' },
  ]);
});

test('accepts hour timestamps and alternate dash characters', () => {
  assert.deepEqual(parseCueLines('1:02:03 — Bridge\n0:45 – Intro'), [
    { seconds: 45, title: 'Intro' },
    { seconds: 3723, title: 'Bridge' },
  ]);
});

test('ignores malformed timestamps, empty titles, and cues at/after track end', () => {
  assert.deepEqual(parseCueLines('1:75 - Invalid\n3:00 - Too late\n0:30 - Intro\n2:00 - ', 180), [
    { seconds: 30, title: 'Intro' },
  ]);
});

test('de-duplicates timestamps and titles without dropping distinct chapters at the same time', () => {
  assert.deepEqual(normalizeCueEntries([
    { seconds: 60, title: 'Chorus' },
    { seconds: 60, title: ' chorus ' },
    { seconds: 60, title: 'Dance break' },
  ]), [
    { seconds: 60, title: 'Chorus' },
    { seconds: 60, title: 'Dance break' },
  ]);
});

test('formats cue times in minute and hour notation', () => {
  assert.equal(formatCueTimestamp(90), '1:30');
  assert.equal(formatCueTimestamp(3723), '1:02:03');
  assert.equal(formatCueTimestamp(-10), '0:00');
});
