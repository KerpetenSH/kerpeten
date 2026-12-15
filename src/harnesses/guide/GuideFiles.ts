import type { z } from "zod";
import { namedFiles } from "./guide-utils.ts";
import { guideOutput } from "./schemas/guide-output-schema.ts";
import type { GuideOutput } from "./types/guide.ts";

/**
 * The guide's schema for one change: a guide that misses a changed file, names one twice or names another is refused.
 * `faults` is what the last refused guide got wrong, whichever client checked it.
 */
export class GuideFiles {
  public readonly entry: z.ZodType<GuideOutput>;
  private readonly changedFiles: readonly string[];
  private lastFaults: string | undefined;

  public constructor(changedFiles: readonly string[]) {
    this.changedFiles = changedFiles;

    this.entry = guideOutput.superRefine((guide, context) => {
      const faults = this.check(guide);

      this.lastFaults = faults.length === 0 ? undefined : faults.join("; ");

      for (const message of faults) context.addIssue({ code: "custom", path: ["stops"], message });
    });
  }

  public get faults(): string | undefined {
    return this.lastFaults;
  }

  private check(guide: GuideOutput): string[] {
    const changed = new Set(this.changedFiles);
    const seen = new Set<string>();
    const twice = new Set<string>();
    const unknown = new Set<string>();

    for (const file of guide.stops.flatMap((stop) => stop.files)) {
      if (!changed.has(file)) unknown.add(file);
      else if (seen.has(file)) twice.add(file);

      seen.add(file);
    }

    const missing = this.changedFiles.filter((file) => !seen.has(file));

    const faults: [string, readonly string[]][] = [
      ["changed files in no stop", missing],
      ["files in more than one stop", [...twice]],
      ["files that are not changed files of the change", [...unknown]],
    ];

    return faults.filter(([, files]) => files.length > 0).map(([fault, files]) => `${fault}: ${namedFiles(files)}`);
  }
}
