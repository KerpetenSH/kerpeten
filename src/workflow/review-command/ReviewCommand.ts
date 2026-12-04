import {
  type After,
  type CommandArgs,
  ExitCode,
  PermissionGroupSet,
  UsageError,
  Workflow,
  WorkflowBase,
} from "@kerpetensh/harness-kit";
import { GitTimeoutError } from "../../capability/git/GitTimeoutError.ts";
import { assertRevision } from "../../capability/git/git-utils.ts";
import { PermissionGroups } from "../../capability/PermissionGroups.ts";
import { ReviewInputError } from "../../harnesses/review/ReviewInputError.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { ReviewTargetWorkflow } from "../review/ReviewTargetWorkflow.ts";
import { ReviewWorkflow } from "../review/ReviewWorkflow.ts";
import { planStopMessage } from "./review-command-utils.ts";
import { ReviewConfigStep } from "./step/ReviewConfigStep.ts";
import { ReviewFlagStep } from "./step/ReviewFlagStep.ts";
import { ReviewOutcomeStep } from "./step/ReviewOutcomeStep.ts";
import { ReviewPrintStep } from "./step/ReviewPrintStep.ts";
import { ReviewSetupStep } from "./step/ReviewSetupStep.ts";
import type { ReviewFlags } from "./types/review-command.ts";

/**
 * The `review` command: checks the flags, finds the repository, runs the target workflow, which finds the merge
 * request and the commit the change goes into, reads the configuration of that commit and builds the model clients,
 * runs the local review workflow, which it lists in its chain and which joins its run of the flag's permission group,
 * and prints the result. An error of the local review
 * ends the command with 2 when the input was wrong, which a pull request or merge request of `--mr` is that the user
 * can make readable, and with 1 otherwise, a failure of the platform among them, or with the ChatGPT plan's stop when
 * the plan stopped it. A review that wrote its comments ends with 1 when one of them could not be written, after the
 * findings are printed.
 */
@Workflow({
  name: "review-command",
  description:
    "Review the change between the base branch and HEAD and print the findings. The reviewer model finds them, the judge model checks each one and marks the facts it found (what goes wrong, under which conditions, how big the fix is and whether the change brought it), and the scorer derives a score, a priority and the action a posted review would take from those facts. Both models only read the repository. --mr <n> reviews pull request n on GitHub, read with gh, or merge request n on GitLab, read with glab, of the project the origin remote names, with its title and description; HEAD must be its last commit. The first review of a pull request or merge request covers its whole change; a later one covers only the commits after the last reviewed one, which the summary comment your own account wrote names, and says so when it has to cover the whole change again; --full always reviews the whole change. Without --dry-run the review writes its comments to the pull request or merge request, from the account gh or glab is signed in with: one comment on the lines of each finding that earns one, and one summary comment. On GitLab the comments on lines are published together, with every draft comment the account has on the merge request, so a draft of your own that is not published yet stops the review before it starts. With --dry-run it writes nothing and shows the comments it would write. Without --mr and --base, a job of GitHub Actions for a pull_request or pull_request_target event reviews that pull request, whose number it reads from the event file GITHUB_EVENT_PATH names, and a GitLab CI merge request pipeline reviews the merge request CI_MERGE_REQUEST_IID names. Any other review without --mr needs --dry-run.",
  steps: [
    ReviewFlagStep,
    ReviewSetupStep,
    ReviewTargetWorkflow,
    ReviewConfigStep,
    ReviewWorkflow,
    ReviewOutcomeStep,
    ReviewPrintStep,
  ],
  command: {
    name: "review",
    usage:
      "[--dry-run] [--full] [--base <rev>] [--mr <n>] [--context-file <path>] [--extra-context <path or ->] [--json]",
    options: {
      "dry-run": { type: "boolean" },
      full: { type: "boolean" },
      base: { type: "string" },
      mr: { type: "string" },
      "context-file": { type: "string" },
      "extra-context": { type: "string" },
      json: { type: "boolean" },
    },
    oneOf: {
      flags: PermissionGroups.SET.names,
      fallback: PermissionGroupSet.ALL,
      label: "permission group",
    },
  },
})
export class ReviewCommand extends WorkflowBase<ReviewFlags, After<typeof ReviewPrintStep>, number> {
  private static readonly MR_NUMBER = /^[1-9][0-9]*$/;

  private mergeRequestNumber(value: string): number {
    const number = Number(value);

    if (!ReviewCommand.MR_NUMBER.test(value) || !Number.isSafeInteger(number)) {
      throw new UsageError("--mr must be the number of a pull request or merge request, 1 or more");
    }

    return number;
  }

  public override commandInput(args: CommandArgs): ReviewFlags {
    const base = args.string("base");

    if (base !== undefined) {
      try {
        assertRevision(base);
      } catch {
        throw new UsageError("--base must be a commit or branch name");
      }
    }

    const mrFlag = args.string("mr");
    const mr = mrFlag === undefined ? undefined : this.mergeRequestNumber(mrFlag);

    if (mr !== undefined && base !== undefined) {
      throw new UsageError("--mr and --base do not go together: the pull request or merge request names its own base");
    }

    const contextFile = args.string("context-file");

    if (contextFile !== undefined && (contextFile === "" || contextFile.includes("\0"))) {
      throw new UsageError("--context-file needs a path");
    }

    const extraContext = args.string("extra-context");

    if (extraContext !== undefined && (extraContext === "" || extraContext.includes("\0"))) {
      throw new UsageError("--extra-context needs a path, or - for stdin");
    }

    return {
      dryRun: args.boolean("dry-run"),
      full: args.boolean("full"),
      json: args.boolean("json"),
      group: args.choice(),
      ...(base === undefined ? {} : { base }),
      ...(mr === undefined ? {} : { mrFlag: mr }),
      ...(contextFile === undefined ? {} : { contextFile }),
      ...(extraContext === undefined ? {} : { extraContext }),
    };
  }

  /** The flag's permission group; the local review's harnesses are checked against it when it joins the run. */
  protected override group(input: ReviewFlags): string {
    return input.group;
  }

  /**
   * Turns an error of the target workflow, of the configuration step or of the local review into the exit code, as the
   * command reports it. An error before the repository is found or after the result is no review error and is thrown. A git that did not finish in its time is reported
   * with exit code 1 wherever it happened, also while the repository is looked for.
   */
  protected override rescue(error: unknown, state: ReviewFlags & Partial<After<typeof ReviewPrintStep>>): number {
    if (error instanceof GitTimeoutError) return this.command.fail(ExitCode.FAILED, errorMessage(error));

    if (state.repo === undefined || state.findings !== undefined) throw error;

    const failure = state.plan?.adapter.failure;

    if (failure !== undefined) return this.command.fail(ExitCode.FAILED, planStopMessage(failure));

    return this.command.fail(error instanceof ReviewInputError ? ExitCode.USAGE : ExitCode.FAILED, errorMessage(error));
  }

  /** 0, or 1 when the review wrote its comments and at least one of them could not be written. */
  protected finish(state: After<typeof ReviewPrintStep>): number {
    return (state.unwritten?.length ?? 0) > 0 ? ExitCode.FAILED : ExitCode.OK;
  }
}
