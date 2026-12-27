/**
 * Names of the files and folders Symbolspan keeps, and the names they had
 * before the project was renamed.
 *
 * One rule for all of them: new ones get the new name, and one that exists only
 * under its old name stays in use where it is. Nothing is moved, so an older
 * version on the same machine or in the same team keeps finding it.
 *
 * Import-light on purpose: low-level modules use this.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** `dir/name`, or `dir/oldName` if only that exists. */
function currentOrOld(dir: string, name: string, oldName: string): string {
  const current = path.join(dir, name);
  const old = path.join(dir, oldName);
  return !fs.existsSync(current) && fs.existsSync(old) ? old : current;
}

/** Per-project index folder, unless `SYMBOLSPAN_DIR` names another. */
export const DATA_DIR = '.symbolspan';
export const OLD_DATA_DIR = '.spannercg';

export function defaultDataDirName(projectRoot: string): string {
  return path.basename(currentOrOld(projectRoot, DATA_DIR, OLD_DATA_DIR));
}

/** The graph database inside an index folder. */
export function databaseFile(dataDir: string): string {
  return currentOrOld(dataDir, 'symbolspan.db', 'spannercg.db');
}

/** Its lock. Follows the database's name, so that an older version still sees it held. */
export function lockFile(dataDir: string): string {
  return databaseFile(dataDir).replace(/\.db$/, '.lock');
}

/** The committed config file in the root of a project. */
export const PROJECT_CONFIG_FILENAME = 'symbolspan.json';

export function projectConfigFile(projectRoot: string): string {
  return currentOrOld(projectRoot, PROJECT_CONFIG_FILENAME, 'spannercg.json');
}

/** Its name, for messages. */
export function projectConfigName(projectRoot: string): string {
  return path.basename(projectConfigFile(projectRoot));
}

/** Machine-level state (daemons, logs) in the home folder. */
export function homeStateDir(): string {
  return currentOrOld(os.homedir(), DATA_DIR, OLD_DATA_DIR);
}

/** The folder with this machine's connection settings, inside the user's config folder. */
export function machineConfigDir(base: string): string {
  const config = currentOrOld(base, path.join('symbolspan', 'config.json'), path.join('spannercg', 'config.json'));
  return path.dirname(config);
}
