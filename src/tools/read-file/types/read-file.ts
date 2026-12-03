import type { z } from "zod";
import type { readFileInput } from "../schemas/read-file-schema.ts";

export type ReadFileInput = z.infer<typeof readFileInput>;

/** The last lines of a file, from line `first` on; `cutLines` are the numbers of those cut at the line limit. */
export interface PageTail {
  readonly first: number;
  readonly lines: string[];
  readonly cutLines: number[];
}

/**
 * What a tool answers with for one page of a text file, beside the name of the file: the numbered lines as `content`,
 * the range they cover, the count of lines of the file, whether more of the asked range remains, the `notice` that
 * says how to go on, and as `cut_lines` the numbers of the lines cut at the line limit.
 */
export interface PageAnswer {
  readonly start_line: number;
  readonly end_line: number;
  readonly total_lines: number;
  readonly truncated: boolean;
  readonly notice?: string;
  readonly content: string;
  readonly cut_lines?: number[];
}
