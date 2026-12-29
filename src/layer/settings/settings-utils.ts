import type { LockedSettings, MergedSettings, SettingsData } from "./types/settings.ts";

/**
 * The settings of the repository over those of the organization, as the backend merges its own levels: a mapping goes
 * key by key, a list or a value goes whole, and a locked path keeps what the organization says.
 */
export function mergedSettings(central: LockedSettings, own: SettingsData): MergedSettings {
  const ignored: string[] = [];

  return { data: merged(central.config, own, central.locked, "", ignored), ignored };
}

function merged(
  base: SettingsData,
  over: SettingsData,
  locked: readonly string[],
  prefix: string,
  ignored: string[],
): SettingsData {
  const result = new Map(Object.entries(base));

  for (const [key, value] of Object.entries(over)) {
    const path = `${prefix}${key}`;
    const held = result.get(key);

    if (locked.some((lock) => path === lock || path.startsWith(`${lock}.`))) {
      if (!Bun.deepEquals(held, value)) ignored.push(path);

      continue;
    }

    const lockedBelow = locked.some((lock) => lock.startsWith(`${path}.`));

    if (isMapping(value)) {
      const below = merged(isMapping(held) ? held : {}, value, locked, `${path}.`, ignored);

      if (isMapping(held) || Object.keys(below).length > 0 || !lockedBelow) result.set(key, below);
    } else if (lockedBelow) {
      ignored.push(path);
    } else {
      result.set(key, value);
    }
  }

  return Object.fromEntries(result);
}

function isMapping(value: unknown): value is SettingsData {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
