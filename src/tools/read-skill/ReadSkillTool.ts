import { SkillLibrary, Tool, ToolError, Use } from "@kerpetensh/harness-kit";
import { McpServers } from "../../capability/mcp/McpServers.ts";
import { Permission } from "../../capability/Permission.ts";
import { BackendSkillSource } from "../../capability/skills/BackendSkillSource.ts";
import { RepoSkillSource } from "../../capability/skills/RepoSkillSource.ts";
import { Skills } from "../../capability/skills/Skills.ts";
import { LineSplitter } from "../../text/LineSplitter.ts";
import { ReadFilePage } from "../read-file/ReadFilePage.ts";
import { ToolLimits } from "../ToolLimits.ts";
import { readSkillInput } from "./schemas/read-skill-schema.ts";
import type { ReadSkillInput } from "./types/read-skill.ts";

@Tool({
  name: "read_skill",
  description: `Read a text file of a skill, optionally a line range. skill is the id of the skill, such as repo:error-handling, or a skill of an MCP server, such as acme:review/errors. file is a path inside the skill, from its folder; leave it out for the skill's ${SkillLibrary.MANIFEST}. Only the files a skill lists can be read. Returns numbered lines, at most ${ToolLimits.READ_FILE_MAX_LINES} lines or ${ToolLimits.READ_FILE_MAX_BYTES / 1024} KB per call; when more lines remain, a notice gives the start_line to continue with. A line longer than ${ToolLimits.READ_FILE_MAX_LINE_CHARS} characters is cut and marked. A start_line past the end returns the last lines of the file.`,
  input: readSkillInput,
})
export class ReadSkillTool {
  private static readonly OWN: readonly string[] = [RepoSkillSource.ORIGIN, BackendSkillSource.ORIGIN];

  @Use(Skills)
  private readonly skills!: Skills;

  @Use(McpServers, { optional: true })
  private readonly servers: McpServers | undefined;

  public async execute(args: ReadSkillInput): Promise<unknown> {
    const origin = this.skills.origin(args.skill);

    if (origin !== undefined && !ReadSkillTool.OWN.includes(origin) && this.servers === undefined) {
      throw new ToolError(`reading a skill of an MCP server needs the permission ${Permission.MCP_SERVERS_READ}`);
    }

    const page = new ReadFilePage(args.start_line ?? 1, args.end_line);
    const file = args.file ?? SkillLibrary.MANIFEST;
    const text = await this.skills.readText(args.skill, file);

    if (this.binary(text)) throw new ToolError("binary file");

    const splitter = new LineSplitter(ToolLimits.READ_FILE_MAX_LINE_CHARS);

    for (const line of splitter.push(text)) page.take(line);
    for (const line of splitter.end()) page.take(line);

    return { skill: args.skill, file, ...page.answer() };
  }

  private binary(text: string): boolean {
    const probe = Buffer.from(text.slice(0, ToolLimits.BINARY_PROBE_BYTES), "utf8");

    return probe.subarray(0, ToolLimits.BINARY_PROBE_BYTES).includes(0);
  }
}
