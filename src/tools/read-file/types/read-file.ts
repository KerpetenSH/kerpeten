import type { z } from "zod";
import type { readFileInput } from "../schemas/read-file-schema.ts";

export type ReadFileInput = z.infer<typeof readFileInput>;

export interface PageTail {
  readonly first: number;
  readonly lines: string[];
  readonly cutLines: number[];
}

export interface PageAnswer {
  readonly start_line: number;
  readonly end_line: number;
  readonly total_lines: number;
  readonly truncated: boolean;
  readonly notice?: string;
  readonly content: string;
  readonly cut_lines?: number[];
}
