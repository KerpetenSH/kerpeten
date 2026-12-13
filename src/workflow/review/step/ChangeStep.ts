import { Inject, Service } from "@asenajs/ioc";
import { type StepContext, Use } from "@kerpetensh/harness-kit";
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

@Service()
export class ChangeStep {
  private static readonly LISTED_FILES = 10;

  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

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

  public async execute(state: ReviewInput, context: StepContext) {
    const { config, log } = state;
    const { git } = this;
    const start = this.now();
    const head = this.head.sha;
    const { targetSha, baseSha, mergeRequest } = state.target;

    let known: DiscussedFinding[] = [];

    if (state.contextFile !== undefined) {
      const readPack = this.contextPacks.read(state.contextFile);

      if (!readPack.ok) throw new ReviewInputError(readPack.error);

      known = readPack.pack.known.map((item) => ({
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
    const arm = this.env.KERPETEN_ASTRA_REVIEW;

    const basis: ReportBasis = {
      baseSha,
      headSha: head,
      changedFiles,
      skippedFiles: changes.skipped,
      promptVersion: arm === "i" ? "v17" : arm === "h" ? "v16" : arm === "g" ? "v15" : prompts.reviewer,
      ...(mergeRequest === undefined ? {} : { mergeRequest }),
    };

    if (changes.patch.trim() === "") {
      log.info("nothing to review", { base: baseSha, head, skipped_files: changes.skipped.length });

      return context.end(emptyReport(basis));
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
