import type { z } from "zod";
import type { readFileInput } from "../schemas/read-file-schema.ts";

export type ReadFileInput = z.infer<typeof readFileInput>;

/** The last lines of a file, from line `first` on; `cutLines` are the numbers of those cut at the line limit. */
export interface PageTail {
  readonly first: number;
  readonly lines: string[];
  readonly cutLines: number[];
}
