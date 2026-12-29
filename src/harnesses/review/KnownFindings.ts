import { DataFence, defineTool, type HarnessEvents, type ToolClass, ToolError } from "@kerpetensh/harness-kit";
import { discussedBlock, knownByFile, normalizeFindingPath } from "./review-utils.ts";
import { readKnownInput } from "./schemas/read-known-schema.ts";
import type { DiscussedFinding } from "./types/review.ts";

/**
 * The known findings of one reviewer session by file, and the files whose list the model has. A list counts as read
 * from the model step after the one that gave it: calls of the same step were made without it.
 */
export class KnownFindings {
  public static readonly TOOL = "read_known_findings";

  public readonly events: HarnessEvents = {
    name: "known-findings",
    onStep: () => {
      this.endedSteps++;
    },
  };

  private readonly files: ReadonlyMap<string, readonly DiscussedFinding[]>;
  private readonly fence: DataFence;
  private readonly given = new Map<string, number>();
  private readonly leftOut = new Map<string, number>();
  private endedSteps = 0;

  public constructor(known: readonly DiscussedFinding[], nonce: string) {
    this.files = knownByFile(known);
    this.fence = new DataFence(nonce);
  }

  /** The number of files with known findings. */
  public get size(): number {
    return this.files.size;
  }

  /** The number of files whose list the model was given at least once. */
  public get filesGiven(): number {
    return this.leftOut.size;
  }

  /** The number of known findings that had no room in the lists the model was given. */
  public get omitted(): number {
    return [...this.leftOut.values()].reduce((sum, count) => sum + count, 0);
  }

  /** The model steps that have ended. */
  public get step(): number {
    return this.endedSteps;
  }

  /** The tools of the session for its known findings: none when there are none. */
  public get tools(): readonly ToolClass[] {
    if (this.size === 0) return [];

    return [
      defineTool({
        name: KnownFindings.TOOL,
        description:
          "Read the known findings on one file: those the team marked as not wanted, with the reason when there is one. file is a path from the list of known findings. Read it before you write a finding on that file.",
        input: readKnownInput,
        execute: ({ file }) => this.read(file),
      }),
    ];
  }

  public unread(file: string): boolean {
    const path = this.path(file);

    if (!this.files.has(path)) return false;

    const step = this.given.get(path);

    return step === undefined || step >= this.endedSteps;
  }

  public read(file: string): string {
    const path = this.path(file);
    const known = this.files.get(path);

    if (known === undefined) throw new ToolError(`there are no known findings on ${file}`);

    if (!this.given.has(path)) this.given.set(path, this.endedSteps);

    const block = discussedBlock(known);

    this.leftOut.set(path, block.omitted);

    const shown = known.length - block.omitted;

    return this.fence.render([
      block.omitted === 0
        ? `Known findings on ${path}:`
        : `Known findings on ${path} (the first ${shown} of ${known.length}):`,
      this.fence.block("known", block.text),
    ]);
  }

  /** What the model is told when it writes a finding on `file` too early; it holds the list of the file. */
  public refusal(file: string): string {
    const path = this.path(file);

    const rule =
      "Compare them with your finding. If it is one of them, leave it out, also when the words or the lines differ. If it is another defect, write the note again in your next step.";

    if (this.given.get(path) === this.endedSteps) {
      return `not saved: you have not read the known findings on ${path} yet; this step gives you their list. ${rule}`;
    }

    return `not saved: you have not read the known findings on ${path} yet. Here they are. ${rule}\n${this.read(path)}`;
  }

  /** The session was compacted, which may have taken the lists out of it: every file counts as unread again. */
  public forget(): void {
    this.given.clear();
  }

  private path(file: string): string {
    return normalizeFindingPath(file) ?? file;
  }
}
