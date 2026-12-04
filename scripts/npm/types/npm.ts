import type { Target } from "../../build/types/build.ts";

export interface Platform {
  readonly os: string;
  readonly cpu: string;
  readonly libc?: string;
}

/** The fields every published package takes from the `package.json` of the repository. */
export interface PackageMeta {
  readonly version: string;
  readonly description: string;
  readonly license: string;
  readonly author: string;
}

export type Manifest = Readonly<Record<string, unknown>>;

export type BinaryBuilder = (root: string, target: Target, outfile: string) => void;

export interface PackedFile {
  readonly filename: string;
}

export interface CommandResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}
