/**
 * Runs tests/index.html in headless Chrome and prints results.
 * Usage: start a static server at the project root, then
 *   node tests/tools/run-unit.mjs http://127.0.0.1:8765
 */
import { launch } from './cdp.mjs';

const base = process.argv[2] || 'http://127.0.0.1:8765';
const chrome = await launch({ port: 9334 });
let code = 1;
try {
  const page = await chrome.newPage();
  await page.goto(`${base}/tests/index.html`);
  await page.waitFor('document.body.dataset.done === "true"', 120000);
  const out = await page.eval('window.__TEST_RESULTS__');
  let suite = '';
  for (const r of out.results) {
    if (r.suite !== suite) { suite = r.suite; console.log(`\n${suite}`); }
    console.log(`  ${r.status === 'pass' ? 'PASS' : 'FAIL'}  ${r.name} (${r.ms}ms)${r.error ? `\n        ${r.error}` : ''}`);
  }
  console.log(`\n${out.total - out.failed}/${out.total} passed`);
  const errs = [...out.pageErrors, ...page.errors];
  console.log(errs.length ? `Console/page errors:\n  ${errs.join('\n  ')}` : 'No console errors.');
  code = out.failed === 0 && errs.length === 0 ? 0 : 1;
} catch (err) {
  console.error(err);
} finally {
  await chrome.close();
}
process.exit(code);
