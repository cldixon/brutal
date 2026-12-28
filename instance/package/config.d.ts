/** The Cloudflare Access application `brutal setup` makes: its team domain and audience tag. */
export interface AccessSettings {
  team: string;
  aud: string;
}

/** An instance's settings, as brutal.config.json holds them. */
export interface BrutalFile {
  /** The Worker's name; also names the instance's database and KV namespace. */
  worker: string;
  /** A custom domain on a zone in the same account; without one, workers.dev serves it. */
  domain?: string | null;
  /** The instance's name on Cloudflare Access's sign-in page. */
  title?: string;
  access?: AccessSettings;
}

export const CONFIG_FILE: "brutal.config.json";

/**
 * The instance Worker's cf config, from the brutal.config.json in `dir` and BRUTAL_* variables.
 * The default export of cloudflare.config.ts:
 *
 *   export default defineBrutal({ dir: import.meta.dirname });
 */
export function defineBrutal(options: { dir: string }): unknown;

/** The settings: the file, then BRUTAL_* environment overrides. */
export function loadConfig(
  dir: string,
  options?: { allowDefaults?: boolean; env?: Record<string, string | undefined> },
): BrutalFile;
