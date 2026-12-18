import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getNextQueueTarget,
  getNextProgramQueueTarget,
  normalizeQueueOrder,
  reorderQueueForSelection,
} from '../src/lib/queue-logic.mjs';

test('restores saved order, removes stale and duplicate IDs, and appends new tracks', () => {
  assert.deepEqual(
    normalizeQueueOrder(['b', 'missing', 'b', 'a'], ['a', 'b', 'c', 'c']),
    ['b', 'a', 'c'],
  );
});

test('returns an interrupted cue immediately after the selected cue before 60 seconds', () => {
  assert.deepEqual(
    reorderQueueForSelection(['a', 'b', 'c', 'd'], 'b', 'd', 59.99),
    ['a', 'd', 'b', 'c'],
  );
});

test('treats exactly 60 seconds as consumed', () => {
  assert.deepEqual(
    reorderQueueForSelection(['a', 'b', 'c', 'd'], 'b', 'd', 60),
    ['a', 'b', 'd', 'c'],
  );
});

test('moves a previously completed cue to the playhead without losing queue order', () => {
  assert.deepEqual(
    reorderQueueForSelection(['a', 'b', 'c'], 'b', 'a', 20),
    ['a', 'b', 'c'],
  );
  assert.deepEqual(
    reorderQueueForSelection(['a', 'b', 'c'], 'b', 'a', 60),
    ['b', 'a', 'c'],
  );
});

test('starts with the selected cue when there is no valid current cue', () => {
  assert.deepEqual(
    reorderQueueForSelection(['a', 'b', 'c'], '', 'c', 0),
    ['c', 'a', 'b'],
  );
});

test('keeps queue IDs unique and includes a selected cue that was not queued', () => {
  const next = reorderQueueForSelection(['a', 'b', 'b'], 'a', 'c', 10);
  assert.deepEqual(next, ['c', 'a', 'b']);
  assert.equal(new Set(next).size, next.length);
});

test('resolves sequential playback and repeat-library wrapping', () => {
  assert.deepEqual(getNextQueueTarget(['a', 'b', 'c'], 'b', false), {
    trackId: 'c',
    wraps: false,
  });
  assert.deepEqual(getNextQueueTarget(['a', 'b', 'c'], 'c', true), {
    trackId: 'a',
    wraps: true,
  });
  assert.deepEqual(getNextQueueTarget(['a', 'b', 'c'], 'c', false), {
    trackId: null,
    wraps: false,
  });
  assert.deepEqual(getNextQueueTarget(['a', 'b', 'c'], 'unknown', false), {
    trackId: 'a',
    wraps: false,
  });
  assert.deepEqual(getNextQueueTarget([], '', true), {
    trackId: null,
    wraps: false,
  });
});

test('ignores malformed persisted queue data', () => {
  assert.deepEqual(normalizeQueueOrder({ not: 'an array' }, ['a', 'b']), ['a', 'b']);
});


test('skips the reusable bumper when advancing through program tracks', () => {
  assert.deepEqual(getNextProgramQueueTarget(['a', 'bumper', 'b', 'c'], 'a', 'bumper', false), {
    trackId: 'b',
    wraps: false,
  });
  assert.deepEqual(getNextProgramQueueTarget(['a', 'bumper', 'b', 'c'], 'b', 'bumper', false), {
    trackId: 'c',
    wraps: false,
  });
});

test('wraps program playback without treating the bumper as a program item', () => {
  assert.deepEqual(getNextProgramQueueTarget(['a', 'bumper', 'b'], 'b', 'bumper', true), {
    trackId: 'a',
    wraps: true,
  });
  assert.deepEqual(getNextProgramQueueTarget(['a', 'bumper'], 'a', 'bumper', true), {
    trackId: 'a',
    wraps: true,
  });
});

test('does not play a bumper as a program track when it is the only queue item', () => {
  assert.deepEqual(getNextProgramQueueTarget(['bumper'], '', 'bumper', false), {
    trackId: null,
    wraps: false,
  });
});
