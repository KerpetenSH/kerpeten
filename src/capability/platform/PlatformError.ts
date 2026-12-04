import type { PlatformFailure } from "./types/platform.ts";

/** It never holds a token. */
export class PlatformError extends Error {
  public readonly kind: PlatformFailure;

  public constructor(kind: PlatformFailure, message: string) {
    super(message);
    this.name = "PlatformError";
    this.kind = kind;
  }
}
