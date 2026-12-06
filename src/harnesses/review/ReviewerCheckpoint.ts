import type { Compaction } from "@kerpetensh/harness-kit";

/**
 * What a reviewer session keeps when it is compacted. The diff and the task stay in the session, so the checkpoint
 * holds the work on them: the harness lists the findings and the files read, the model writes the rest.
 */
export class ReviewerCheckpoint implements Compaction {
  private static readonly RULED_OUT =
    "## Ruled out\nWhat you suspected and then found to be no defect: the place and the reason, one line each, so that you do not check it again.";

  private static readonly OPEN_LEADS =
    "## Open leads\nWhat you still want to check: the place, and the question to answer there. Put first what you were about to do next.";

  private static readonly ONE_SESSION: readonly string[] = [
    "## Reviewed in this part\nThe files and hunks of the part you are on that you are done with, and those you have still to look at.",
    ReviewerCheckpoint.RULED_OUT,
    ReviewerCheckpoint.OPEN_LEADS,
    "## Facts for later parts\nWhat you learned about the code that a later part may need: what a function does, who calls it, what a type holds, where a rule of the project applies.",
  ];

  private static readonly OWN_SESSION: readonly string[] = [
    "## Reviewed so far\nThe files and hunks of the diff that you are done with, and those you have still to look at.",
    ReviewerCheckpoint.RULED_OUT,
    ReviewerCheckpoint.OPEN_LEADS,
    "## Facts about the code\nWhat you learned about the code that the rest of the review needs: what a function does, who calls it, what a type holds, where a rule of the project applies.",
  ];

  private static readonly FINDINGS =
    "## Findings so far\nThese findings are in your notebook, each under its key. Do not write them again.";

  private static readonly FILES_READ =
    "## Files read\nYou read these lines with read_file. Their text is no longer in the session: read lines again only when you need their text.";

  public readonly instructions: string;
  public readonly headings: readonly string[];
  private readonly findings: () => string;
  private readonly filesRead: (() => string) | undefined;

  /** `oneSession` says that the session gets several parts; `findings` lists the notebook. */
  public constructor(oneSession: boolean, findings: () => string, filesRead: (() => string) | undefined) {
    const sections = oneSession ? ReviewerCheckpoint.ONE_SESSION : ReviewerCheckpoint.OWN_SESSION;

    this.instructions = sections.join("\n\n");
    this.headings = sections.map((section) => section.slice(0, section.indexOf("\n")));
    this.findings = findings;
    this.filesRead = filesRead;
  }

  public readonly facts = (): string => {
    const read = this.filesRead === undefined ? [] : [`${ReviewerCheckpoint.FILES_READ}\n${this.filesRead()}`];

    return [`${ReviewerCheckpoint.FINDINGS}\n${this.findings()}`, ...read].join("\n\n");
  };
}
