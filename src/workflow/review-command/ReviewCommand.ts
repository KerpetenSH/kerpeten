import { Inject } from "@asenajs/ioc";
import {
  type CommandArgs,
  ExitCode,
  type FlowState,
  FlowWorkflowBase,
  PermissionGroupSet,
  UsageError,
  Workflow,
} from "@kerpetensh/harness-kit";
import { GitTimeoutError } from "../../capability/git/GitTimeoutError.ts";
import { assertRevision } from "../../capability/git/git-utils.ts";
import { PermissionGroups } from "../../capability/PermissionGroups.ts";
import { Telemetry } from "../../capability/telemetry/Telemetry.ts";
import { errorType } from "../../capability/telemetry/telemetry-utils.ts";
import { ReviewInputError } from "../../harnesses/review/ReviewInputError.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { planStopMessage, reviewCommandFlow } from "./review-command-utils.ts";
import type { ReviewFlags } from "./types/review-command.ts";

/**
 * Ends with 2 for a wrong input and with 1 for any other failure; a review that wrote its comments ends with 1 after
 * printing when one of them could not be written.
 */
@Workflow({
  name: "review-command",
  description: "Review a pull request, a merge request or a local change, and write or print the findings.",
  flow: reviewCommandFlow(),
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
export class ReviewCommand extends FlowWorkflowBase<ReturnType<typeof reviewCommandFlow>> {
  private static readonly MR_NUMBER = /^[1-9][0-9]*$/;

  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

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

  /** The trace of the review begins here, before the merge request and the configuration are read. */
  public override async run(input: ReviewFlags): Promise<number> {
    try {
      await this.telemetry.open();
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;

      return this.command.fail(ExitCode.USAGE, error.message);
    }

    return this.telemetry.review(() => super.run(input));
  }

  protected override group(input: ReviewFlags): string {
    return input.group;
  }

  protected override rescue(
    error: unknown,
    state: ReviewFlags & Partial<FlowState<ReturnType<typeof reviewCommandFlow>>>,
  ): number {
    this.telemetry.describe({ "error.type": errorType(error) });

    if (error instanceof GitTimeoutError) return this.command.fail(ExitCode.FAILED, errorMessage(error));

    if (state.repo === undefined || state.findings !== undefined) throw error;

    const failure = state.plan?.adapter.failure;

    if (failure !== undefined) return this.command.fail(ExitCode.FAILED, planStopMessage(failure));

    return this.command.fail(error instanceof ReviewInputError ? ExitCode.USAGE : ExitCode.FAILED, errorMessage(error));
  }
}
