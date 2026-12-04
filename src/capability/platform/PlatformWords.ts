import type { PlatformKind } from "./types/platform.ts";

export class PlatformWords {
  public static readonly ALL: Readonly<Record<PlatformKind, PlatformWords>> = {
    github: new PlatformWords("pull request", "gh pr checkout"),
    gitlab: new PlatformWords("merge request", "glab mr checkout"),
  };

  public readonly noun: string;

  private readonly checkout: string;

  private constructor(noun: string, checkout: string) {
    this.noun = noun;
    this.checkout = checkout;
  }

  public checkoutCommand(number: number): string {
    return `${this.checkout} ${number}`;
  }
}
