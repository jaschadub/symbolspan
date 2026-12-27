/**
 * Names of the environment variables.
 *
 * Users set `SYMBOLSPAN_*`. The code reads `SPANNERCG_*`, the names from before
 * the project was renamed, which keeps it close to upstream and keeps existing
 * setups working. This module translates once, when the process starts, so it
 * must be imported before any module that reads a setting.
 */

const PUBLIC_PREFIX = 'SYMBOLSPAN_';
const INTERNAL_PREFIX = 'SPANNERCG_';

/**
 * Move every `SYMBOLSPAN_X` in `env` to `SPANNERCG_X`. If both are set, the new
 * name wins.
 *
 * The new name is removed, not copied: child processes run this again on the
 * environment they inherit, and a copy left behind would undo a value that the
 * parent changed for them.
 */
export function adoptEnvNames(env: NodeJS.ProcessEnv = process.env): void {
  for (const key of Object.keys(env)) {
    if (!key.startsWith(PUBLIC_PREFIX) || key === PUBLIC_PREFIX) continue;
    env[INTERNAL_PREFIX + key.slice(PUBLIC_PREFIX.length)] = env[key];
    delete env[key];
  }
}

/** The name to show users for a variable that the code reads as `SPANNERCG_X`. */
export function publicEnvName(name: string): string {
  return name.startsWith(INTERNAL_PREFIX) ? PUBLIC_PREFIX + name.slice(INTERNAL_PREFIX.length) : name;
}

adoptEnvNames();
