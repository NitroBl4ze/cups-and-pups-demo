/**
 * Minimal native test harness — no dependencies.
 * test(name, fn) registers; run() executes sequentially and returns results.
 */
const tests = [];
let currentSuite = 'General';

export function suite(name) { currentSuite = name; }
export function test(name, fn) { tests.push({ suite: currentSuite, name, fn }); }

export class AssertionError extends Error {
  constructor(message) { super(message); this.name = 'AssertionError'; }
}

export function assert(cond, message = 'Assertion failed') {
  if (!cond) throw new AssertionError(message);
}

export function assertEqual(actual, expected, message = '') {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a !== e) throw new AssertionError(`${message ? `${message}: ` : ''}expected ${e}, got ${a}`);
}

export async function assertRejects(promiseOrFn, code = null, message = '') {
  let threw = false;
  try {
    await (typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn);
  } catch (err) {
    threw = true;
    if (code && err.code !== code) throw new AssertionError(`${message ? `${message}: ` : ''}expected error code "${code}", got "${err.code}" (${err.message})`);
    return err;
  }
  if (!threw) throw new AssertionError(`${message ? `${message}: ` : ''}expected rejection${code ? ` with code "${code}"` : ''}`);
  return null;
}

export async function run({ onResult = () => {}, beforeEachSuite = null } = {}) {
  const results = [];
  let lastSuite = null;
  for (const t of tests) {
    if (t.suite !== lastSuite && beforeEachSuite) { await beforeEachSuite(t.suite); lastSuite = t.suite; }
    const started = performance.now();
    let status = 'pass'; let error = null;
    try {
      await t.fn();
    } catch (err) {
      status = 'fail';
      error = `${err.name}: ${err.message}`;
    }
    const r = { suite: t.suite, name: t.name, status, error, ms: Math.round(performance.now() - started) };
    results.push(r);
    onResult(r);
  }
  return results;
}
