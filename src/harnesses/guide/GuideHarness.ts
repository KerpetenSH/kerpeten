import { Inject } from "@asenajs/ioc";
import { Harness, HarnessBase, Notebook } from "@kerpetensh/harness-kit";
import { Permission } from "../../capability/Permission.ts";
import { GlobTool } from "../../tools/glob/GlobTool.ts";
import { GrepTool } from "../../tools/grep/GrepTool.ts";
import { ListDirTool } from "../../tools/list-dir/ListDirTool.ts";
import { ReadFileTool } from "../../tools/read-file/ReadFileTool.ts";
import { usageEntry } from "../harnesses-utils.ts";
import { Prompts } from "../Prompts.ts";
import type { RoleHarnessOptions } from "../types/harnesses.ts";
import { GuideContext } from "./GuideContext.ts";
import { GuideFiles } from "./GuideFiles.ts";
import type { GuideOutput, GuideRequest, GuideRun } from "./types/guide.ts";

/** Writes the reading guide of a change: one note that holds every changed file in exactly one stop. */
@Harness({
  name: "guide",
  tools: [ListDirTool, ReadFileTool, GrepTool, GlobTool],
  permissions: [Permission.REPO_READ, Permission.REPO_SEARCH],
})
export class GuideHarness extends HarnessBase<GuideRequest, never, RoleHarnessOptions> {
  @Inject(Prompts)
  private readonly prompts!: Prompts;

  protected instructions(request: GuideRequest): string {
    return this.prompts.render("guide", request.promptVersion, { comment_language: request.commentLanguage });
  }

  protected context(request: GuideRequest, options: RoleHarnessOptions): string {
    const context = new GuideContext(request, options.nonce ?? crypto.randomUUID());

    for (const note of context.notes) options.log.warn("guide input shortened", { note });

    return context.text;
  }

  public async guide(request: GuideRequest, options: RoleHarnessOptions): Promise<GuideRun> {
    this.prompts.template("guide", request.promptVersion);

    const files = new GuideFiles(request.change.changedFiles);

    const notes = new Notebook<GuideOutput>({
      entry: files.entry,
      holds: "the guide of the change, with the fields the instructions describe",
      capacity: 1,
    });

    const result = await this.runWithNotes(request, options, notes);

    if (result.totals.unknownCounts > 0) {
      options.log.warn("model usage without token counts", { calls: result.totals.unknownCounts });
    }

    const [output] = notes.values();

    return {
      output,
      partialReason: result.partialReason,
      error: result.error,
      refusal: output === undefined ? files.faults : undefined,
      usage: usageEntry("guide", options.llm.provider, options.llm.model, result.totals),
      toolCalls: result.toolCalls,
    };
  }
}
