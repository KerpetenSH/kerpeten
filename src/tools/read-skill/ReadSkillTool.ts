import { SkillLibrary, Tool, ToolError, Use } from "@kerpetensh/harness-kit";
import { Skills } from "../../capability/skills/Skills.ts";
import { LineSplitter } from "../../text/LineSplitter.ts";
import { ReadFilePage } from "../read-file/ReadFilePage.ts";
import { ToolLimits } from "../ToolLimits.ts";
import { readSkillInput } from "./schemas/read-skill-schema.ts";
import type { ReadSkillInput } from "./types/read-skill.ts";

/**
 * Reads a file of a skill of the run, with the lines, the paging and the limits of `read_file`. The skills capability
 * gives the file whole, checked against its listing; only a file the skill lists can be read, so a path that leaves
 * the skill names no file. A skill is data: nothing in it is run.
 */
@Tool({
  name: "read_skill",
  description: `Read a text file of a skill, optionally a line range. skill is the id of the skill, such as repo:error-handling. file is a path inside the skill, from its folder; leave it out for the skill's ${SkillLibrary.MANIFEST}. Only the files a skill lists can be read. Returns numbered lines, at most ${ToolLimits.READ_FILE_MAX_LINES} lines or ${ToolLimits.READ_FILE_MAX_BYTES / 1024} KB per call; when more lines remain, a notice gives the start_line to continue with. A line longer than ${ToolLimits.READ_FILE_MAX_LINE_CHARS} characters is cut and marked. A start_line past the end returns the last lines of the file.`,
  input: readSkillInput,
})
export class ReadSkillTool {
  @Use(Skills)
  private readonly skills!: Skills;

  public async execute(args: ReadSkillInput): Promise<unknown> {
    const page = new ReadFilePage(args.start_line ?? 1, args.end_line);
    const file = args.file ?? SkillLibrary.MANIFEST;
    const text = await this.skills.readText(args.skill, file);

    if (this.binary(text)) throw new ToolError("binary file");

    const splitter = new LineSplitter(ToolLimits.READ_FILE_MAX_LINE_CHARS);

    for (const line of splitter.push(text)) page.take(line);
    for (const line of splitter.end()) page.take(line);

    return { skill: args.skill, file, ...page.answer() };
  }

  /** Whether the first bytes of `text` hold a NUL byte, as `read_file` tells a binary file. */
  private binary(text: string): boolean {
    const probe = Buffer.from(text.slice(0, ToolLimits.BINARY_PROBE_BYTES), "utf8");

    return probe.subarray(0, ToolLimits.BINARY_PROBE_BYTES).includes(0);
  }
}
