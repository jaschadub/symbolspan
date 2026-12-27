/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Lookups that could not be done: the database is down, the repo is unknown or
 * not indexed, or the server is busy.
 *
 * Agents get these as normal replies, because an `isError` teaches them to drop
 * the tools for the whole session. The mark in `_meta` lets programs tell such
 * a reply from an answer; the command line then exits with an error.
 *
 * Kept apart from tools.ts, which is slow to load for the daemon client.
 */

import type { ToolResult } from './tools';

const UNANSWERED = 'symbolspan/unanswered';

/** A reply that only says why there is no answer. */
export function unansweredResult(text: string): ToolResult {
  return { content: [{ type: 'text', text }], _meta: { [UNANSWERED]: true } };
}

/** True for an error and for a reply that only says why there is no answer. */
export function isUnanswered(result: Partial<ToolResult>): boolean {
  return result.isError === true || result._meta?.[UNANSWERED] === true;
}
