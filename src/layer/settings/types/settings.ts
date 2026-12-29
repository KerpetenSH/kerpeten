/** Settings as plain data, before the schema of `.kerpeten.yml` checks them. */
export type SettingsData = Readonly<Record<string, unknown>>;

/** `locked` are paths such as `thresholds.inline` that the settings below may not change. */
export interface LockedSettings {
  readonly config: SettingsData;
  readonly locked: readonly string[];
}

/** `ignored` are the paths the repository sets and the organization has locked. */
export interface MergedSettings {
  readonly data: SettingsData;
  readonly ignored: readonly string[];
}
