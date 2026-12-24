/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import type { YugabyteHost } from './endpoint';

/** How long a node that refused a connection is left alone. */
const DOWN_MS = 30_000;

/**
 * Chooses the node for each new connection: round robin from a random start,
 * so many short-lived processes spread out too, skipping nodes that recently
 * failed. When every node has failed, the one that failed longest ago is next.
 */
export class HostPicker {
  private next: number;
  private readonly downUntil = new Map<YugabyteHost, number>();

  constructor(
    private readonly hosts: readonly YugabyteHost[],
    private readonly now: () => number = Date.now,
    random: () => number = Math.random
  ) {
    this.next = Math.floor(random() * hosts.length);
  }

  get size(): number {
    return this.hosts.length;
  }

  pick(): YugabyteHost {
    const now = this.now();
    let oldest: YugabyteHost | undefined;
    for (let i = 0; i < this.hosts.length; i++) {
      const host = this.hosts[(this.next + i) % this.hosts.length]!;
      const until = this.downUntil.get(host) ?? 0;
      if (until <= now) {
        this.next = (this.next + i + 1) % this.hosts.length;
        return host;
      }
      if (!oldest || until < this.downUntil.get(oldest)!) oldest = host;
    }
    return oldest!;
  }

  failed(host: YugabyteHost): void {
    this.downUntil.set(host, this.now() + DOWN_MS);
  }

  connected(host: YugabyteHost): void {
    this.downUntil.delete(host);
  }
}
