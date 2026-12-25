/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

'use strict';

/**
 * Fail unless every YugabyteDB or PostgreSQL suite ran and nothing was skipped: without an
 * endpoint the suites skip themselves, which vitest reports as success.
 */

const fs = require('fs');
const path = require('path');

const report = JSON.parse(fs.readFileSync(process.argv[2] || 'yugabyte-results.json', 'utf8'));
const ran = new Set(
  report.testResults
    .filter((r) => r.status === 'passed' && r.assertionResults.length > 0)
    .map((r) => path.relative(process.cwd(), r.name))
);
const list = (dir, re) => fs.readdirSync(dir).filter((f) => re.test(f)).map((f) => path.join(dir, f));
const expected = [
  ...list('__tests__', /-omni\.test\.ts$/),
  ...list(path.join('__tests__', 'yugabyte'), /\.test\.ts$/),
].filter((f) => !/(full-journey|registry-chaos)-omni|failover/.test(f)); // left out by vitest.yugabyte.config.ts

const missing = expected.filter((f) => !ran.has(f));
const { numPassedTests: passed, numFailedTests: failed, numPendingTests: pending, numTodoTests: todo } = report;
if (!report.success || failed || pending || todo || missing.length > 0) {
  console.error(`Database gate failed: ${passed} passed, ${failed} failed, ${pending} skipped, ${todo} todo`);
  for (const f of missing) console.error(`  did not pass: ${f}`);
  process.exit(1);
}
console.log(`Verified ${expected.length} database suites (${passed} tests, none skipped).`);
