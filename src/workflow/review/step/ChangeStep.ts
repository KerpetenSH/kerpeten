import { Inject } from "@asenajs/ioc";
import { FlowStep, FlowStepBase, Use } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { ContextPackFile } from "../../../capability/context-pack/ContextPackFile.ts";
import { ExtraContextFile } from "../../../capability/extra-context/ExtraContextFile.ts";
import { Git } from "../../../capability/git/Git.ts";
import { GitDiff } from "../../../capability/git/GitDiff.ts";
import { changedPaths } from "../../../capability/git/git-utils.ts";
import { HeadCommit } from "../../../capability/git/HeadCommit.ts";
import { Prompts } from "../../../harnesses/Prompts.ts";
import { ReviewInputError } from "../../../harnesses/review/ReviewInputError.ts";
import type { DiscussedFinding } from "../../../harnesses/review/types/review.ts";
import { ChangeFilter } from "../../../layer/change/ChangeFilter.ts";
import { emptyReport } from "../review-utils.ts";
import type { ReportBasis, ReviewChange, ReviewInput } from "../types/review-workflow.ts";

/**
 * Reads the change between the merge base and the run's HEAD, the known findings of the context file and the extra
 * context. The change filter takes the mechanical files out of the diff: the review is of the files that are left, and
 * the result names the skipped ones. A change with no file left, an empty diff among them, ends the review.
 *
 * The two commits of the change come from the target workflow, which also checked that HEAD is the last commit of
 * the merge request of a review of one. The reviewer gets the title and the description of the merge request; the
 * commit messages stand in for an empty description.
 */
@FlowStep({
  name: "change",
  description:
    "Reads the change between the merge base and HEAD without its mechanical files, the known findings of the context file and the extra context; a change with no file left to review ends the review.",
})
export class ChangeStep extends FlowStepBase {
  private static readonly LISTED_FILES = 10;

  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(Prompts)
  private readonly prompts!: Prompts;

  @Inject(ContextPackFile)
  private readonly contextPacks!: ContextPackFile;

  @Inject(ExtraContextFile)
  private readonly extraContexts!: ExtraContextFile;

  @Inject(ChangeFilter)
  private readonly filter!: ChangeFilter;

  @Use(Git)
  private readonly git!: Git;

  @Use(GitDiff)
  private readonly diff!: GitDiff;

  @Use(HeadCommit)
  private readonly head!: HeadCommit;

  private uncommittedMessage(files: readonly string[]): string {
    const rest = files.length - ChangeStep.LISTED_FILES;
    const count = files.length === 1 ? "1 tracked file has" : `${files.length} tracked files have`;
    const listed = files.slice(0, ChangeStep.LISTED_FILES).join(", ");
    const more = rest > 0 ? ` and ${rest} more` : "";

    return `${count} uncommitted changes: ${listed}${more}; the tools read the files on disk but the review is of HEAD, so commit or stash the changes and run again`;
  }

  public async execute(state: ReviewInput) {
    const { config, log } = state;
    const { git } = this;
    const start = this.now();
    const head = this.head.sha;
    const { targetSha, baseSha, mergeRequest } = state.target;

    let known: DiscussedFinding[] = [];

    if (state.contextFile !== undefined) {
      const context = this.contextPacks.read(state.contextFile);

      if (!context.ok) throw new ReviewInputError(context.error);

      known = context.pack.known.map((item) => ({
        title: item.title,
        file: item.file,
        ...(item.reason === undefined ? {} : { reason: item.reason }),
      }));
    }

    const uncommitted = await git.changedTrackedFiles();

    if (uncommitted.length > 0) throw new ReviewInputError(this.uncommittedMessage(uncommitted));

    let extraContext: string | undefined;

    if (state.extraContext !== undefined) {
      const read = await this.extraContexts.read(state.extraContext);

      if (!read.ok) throw new ReviewInputError(`--extra-context ${read.error}`);

      extraContext = read.text;
    }

    const changes = this.filter.apply(await this.diff.between(baseSha, head), config);
    const changedFiles = changedPaths(changes.files);
    const prompts = this.prompts.current;

    const basis: ReportBasis = {
      baseSha,
      headSha: head,
      changedFiles,
      skippedFiles: changes.skipped,
      promptVersion: prompts.reviewer,
      ...(mergeRequest === undefined ? {} : { mergeRequest }),
    };

    if (changes.patch.trim() === "") {
      log.info("nothing to review", { base: baseSha, head, skipped_files: changes.skipped.length });

      return this.end(emptyReport(basis));
    }

    const described = mergeRequest !== undefined && mergeRequest.description.trim() !== "";

    const change: ReviewChange = {
      ...basis,
      targetSha,
      start,
      patch: changes.patch,
      files: changes.files,
      title: mergeRequest?.title ?? (await git.currentBranch()) ?? head,
      description: described ? mergeRequest.description : await git.commitMessages(baseSha, head),
      known,
      ...(extraContext === undefined ? {} : { extraContext }),
      judgePromptVersion: prompts.judge,
    };

    return { change, mergeRequest };
  }
}
