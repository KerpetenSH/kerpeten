import type { ClosingKnownDto, ClosingThreadDto } from "../../../api/types/api.generated.ts";
import type { LineRange } from "../../comment/types/comment.ts";

export type ClosingOutcome = ClosingThreadDto["outcome"];

/** What became of one comment of Kerpeten. `known` is there when the comment has a 👎. */
export interface EndedFinding extends Pick<ClosingThreadDto, "fingerprint" | "comment_ref" | "signals"> {
  readonly known?: Omit<ClosingKnownDto, "fingerprint">;
}

/** The lines a finding was written on, in the text the file had then. */
export interface WrittenLines extends LineRange {
  readonly text: string;
}
