import type { mockClient } from "../../test-utils.ts";

type Script = Parameters<typeof mockClient>[0];

export interface ExtraRunOptions {
  readonly argv?: readonly string[];
  readonly bin?: string;
  readonly now?: () => number;
  readonly reviewer?: Script;
  readonly judge?: Script;
  readonly extraReviewer?: Script;
  readonly extraJudge?: Script;
}
