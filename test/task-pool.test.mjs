import test from 'node:test';
import assert from 'node:assert/strict';
import {pageLimit, taskPool} from '../skills/melonbuild-figma-to-code/scripts/task-pool.mjs';

const tick = () => new Promise(done => setTimeout(done, 2));

test('page limit follows cores and memory', () => {
  const at = (cores, freeMB = 8000, platform = 'linux') => pageLimit({cores, freeMB, platform});
  assert.deepEqual([1, 2, 4, 8, 10, 64].map(c => at(c)), [1, 2, 2, 4, 5, 5]);
  assert.equal(at(8, 500), 1);
  assert.equal(at(8, 500, 'darwin'), 4);
});

test('a timeout while sharing the machine is retried once alone; a lone timeout is not', async () => {
  let active = 0;
  const calls = [];
  const pool = await taskPool(6, async i => { active++; calls.push([i, active]); await tick(); active--; return {timedOut: i === 3 && calls.filter(c => c[0] === 3).length === 1}; }, 2);
  assert.equal(pool.peak, 2); assert.equal(pool.recovered, 1);
  assert.deepEqual(calls.at(-1), [3, 1]); assert.equal(calls.length, 7);
  assert.equal(pool.shared.has(3), false);
  let alone = 0;
  await taskPool(3, async () => { alone++; return {timedOut: true}; }, 1);
  assert.equal(alone, 3);
});

test('retries stop after three in a row still time out', async () => {
  let runs = 0;
  const pool = await taskPool(8, async () => { runs++; await tick(); return {timedOut: true}; }, 2);
  assert.equal(runs, 11); assert.equal(pool.recovered, 0);
});
