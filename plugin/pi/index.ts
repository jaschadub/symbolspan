/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Pi extension: registers the Symbolspan MCP server for the session. Pi has no
 * manifest field for MCP servers, so a package has to do it in code. The skills
 * are declared under the `pi` key in package.json.
 *
 * An npm install already contains the built CLI, so run that copy. A git
 * install has no build output, so fall back to the published package.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

interface PiApi {
  registerMcpServer(name: string, config: Record<string, unknown>): void;
}

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export default function symbolspan(pi: PiApi): void {
  const cli = path.join(packageRoot, 'dist', 'bin', 'codegraph.js');
  const { name, version } = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  const launch = fs.existsSync(cli)
    ? { command: 'node', args: [cli, 'serve', '--mcp'] }
    : { command: 'npx', args: ['-y', `${name}@${version}`, 'serve', '--mcp'] };

  // Same name as `spannercg install` writes to mcp.json: that entry then
  // replaces this one instead of starting a second server.
  pi.registerMcpServer('spannercg', {
    ...launch,
    description: 'Shared code graph: source, call paths and blast radius for onboarded repositories',
    // By default Pi hides MCP tools behind scripts; the model should see these two.
    exposure: 'direct',
  });
}
