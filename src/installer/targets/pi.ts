/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Pi target (https://pi.dev).
 *
 *   - MCP server entry to `~/.pi/agent/mcp.json` (global; the directory
 *     follows `PI_CODING_AGENT_DIR`) or `./.pi/mcp.json` (local, which Pi
 *     reads only after the user trusts the project).
 *   - `exposure: "direct"`, because Pi otherwise keeps MCP tools out of the
 *     model's tool list and reaches them only from scripts.
 *
 * Built-in MCP support is a recent addition to Pi. Older versions ignore the file.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  AgentTarget,
  DetectionResult,
  InstallOptions,
  Location,
  WriteResult,
} from './types';
import {
  MCP_SERVER_NAME,
  getMcpServerConfig,
  hasMcpServer,
  isMcpServerCurrent,
  readJsonFile,
  removeMcpServer,
  setMcpServer,
  writeJsonFile,
} from './shared';

function configDir(loc: Location): string {
  if (loc === 'local') return path.join(process.cwd(), '.pi');
  const override = process.env.PI_CODING_AGENT_DIR;
  if (!override) return path.join(os.homedir(), '.pi', 'agent');
  return override.replace(/^~(?=$|[\\/])/, () => os.homedir());
}

function mcpJsonPath(loc: Location): string {
  return path.join(configDir(loc), 'mcp.json');
}

function buildPiMcpConfig(): Record<string, unknown> {
  return { ...getMcpServerConfig(), exposure: 'direct' };
}

class PiTarget implements AgentTarget {
  readonly id = 'pi' as const;
  readonly displayName = 'Pi';
  readonly docsUrl = 'https://pi.dev/docs/latest/mcp';

  supportsLocation(_loc: Location): boolean {
    return true;
  }

  detect(loc: Location): DetectionResult {
    const file = mcpJsonPath(loc);
    return {
      installed: fs.existsSync(configDir(loc)),
      alreadyConfigured: hasMcpServer(readJsonFile(file).mcpServers),
      configPath: file,
    };
  }

  install(loc: Location, _opts: InstallOptions): WriteResult {
    return {
      files: [writeMcpEntry(loc)],
      notes: [
        'Run /reload in Pi, or restart it, for MCP changes to take effect.',
        ...(loc === 'local' ? ['Pi reads .pi/mcp.json only in projects that you have trusted.'] : []),
      ],
    };
  }

  uninstall(loc: Location): WriteResult {
    const file = mcpJsonPath(loc);
    const config = readJsonFile(file);
    if (!removeMcpServer(config.mcpServers)) {
      return { files: [{ path: file, action: 'not-found' }] };
    }
    if (Object.keys(config.mcpServers).length === 0) delete config.mcpServers;
    writeJsonFile(file, config);
    return { files: [{ path: file, action: 'removed' }] };
  }

  printConfig(loc: Location): string {
    const snippet = JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: buildPiMcpConfig() } }, null, 2);
    return `# Add to ${mcpJsonPath(loc)}\n\n${snippet}\n`;
  }

  describePaths(loc: Location): string[] {
    return [mcpJsonPath(loc)];
  }
}

function writeMcpEntry(loc: Location): WriteResult['files'][number] {
  const file = mcpJsonPath(loc);
  const existing = readJsonFile(file);
  const after = buildPiMcpConfig();

  if (isMcpServerCurrent(existing.mcpServers, after)) return { path: file, action: 'unchanged' };

  const action = fs.existsSync(file) ? 'updated' : 'created';
  if (!existing.mcpServers) existing.mcpServers = {};
  setMcpServer(existing.mcpServers, after);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJsonFile(file, existing);
  return { path: file, action };
}

export const piTarget: AgentTarget = new PiTarget();
