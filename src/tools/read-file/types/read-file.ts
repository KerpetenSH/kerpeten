import type { z } from "zod";
import type { readFileInput } from "../schemas/read-file-schema.ts";

export type ReadFileInput = z.infer<typeof readFileInput>;

/** `cutLines` are the numbers of the lines cut at the line limit. */
export interface PageTail {
  readonly first: number;
  readonly lines: string[];
  readonly cutLines: number[];
}

/** `cut_lines` are the numbers of the lines cut at the line limit. */
export interface PageAnswer {
  readonly start_line: number;
  readonly end_line: number;
  readonly total_lines: number;
  readonly truncated: boolean;
  readonly notice?: string;
  readonly content: string;
  readonly cut_lines?: number[];
}
