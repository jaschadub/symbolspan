/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import * as net from 'net';
import type { YugabyteHost } from './endpoint';

const PROBE_MS = 5_000;
/** Consecutive unanswered probes before the node counts as gone. */
const MISSES = 2;
/** The PostgreSQL SSLRequest message: answered with one byte before any login. */
const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]);

/** Whether a PostgreSQL server answers at `node`. */
export function answers(node: YugabyteHost, timeoutMs = PROBE_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ ...node });
    const done = (ok: boolean): void => {
      clearTimeout(timer);
      socket.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    socket.on('connect', () => socket.write(SSL_REQUEST));
    socket.on('data', () => done(true));
    socket.on('error', () => done(false));
    socket.on('close', () => done(false));
  });
}

/**
 * Watch the node behind a connection in use. A machine that loses power or its
 * network sends no reset, so without this a query already sent to it waits for
 * the full statement timeout. A slow query on a live node is left alone.
 * Returns a function that stops the watch.
 */
export function watchNode(node: YugabyteHost, onGone: () => void, intervalMs = PROBE_MS): () => void {
  let stopped = false;
  let misses = 0;
  let timer: NodeJS.Timeout;
  const schedule = (): void => {
    timer = setTimeout(() => {
      void answers(node, intervalMs).then((ok) => {
        if (stopped) return;
        misses = ok ? 0 : misses + 1;
        if (misses >= MISSES) onGone();
        else schedule();
      });
    }, intervalMs);
  };
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
