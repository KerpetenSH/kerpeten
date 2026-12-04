import { Tool, ToolError } from "@kerpetensh/harness-kit";
import { RepoLimits } from "../../capability/repo/RepoLimits.ts";
import { LineSplitter } from "../../text/LineSplitter.ts";
import { RepoTool } from "../RepoTool.ts";
import { ToolLimits } from "../ToolLimits.ts";
import { ReadFilePage } from "./ReadFilePage.ts";
import { readFileInput } from "./schemas/read-file-schema.ts";
import type { ReadFileInput } from "./types/read-file.ts";

@Tool({
  name: "read_file",
  description: `Read a text file of the repository, optionally a line range. Returns numbered lines, at most ${ToolLimits.READ_FILE_MAX_LINES} lines or ${ToolLimits.READ_FILE_MAX_BYTES / 1024} KB per call; when more lines remain, a notice gives the start_line to continue with. A line longer than ${ToolLimits.READ_FILE_MAX_LINE_CHARS} characters is cut and marked. A start_line past the end returns the last lines of the file.`,
  input: readFileInput,
})
export class ReadFileTool extends RepoTool {
  public async execute(args: ReadFileInput): Promise<unknown> {
    const resolved = this.file(args.path);
    const page = new ReadFilePage(args.start_line ?? 1, args.end_line);
    const splitter = new LineSplitter(ToolLimits.READ_FILE_MAX_LINE_CHARS);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let offset = 0;

    try {
      for await (const chunk of Bun.file(resolved.absolute).stream()) {
        if (
          offset < ToolLimits.BINARY_PROBE_BYTES &&
          chunk.subarray(0, ToolLimits.BINARY_PROBE_BYTES - offset).includes(0)
        ) {
          throw new ToolError("binary file");
        }

        offset += chunk.length;

        if (offset > RepoLimits.MAX_FILE_BYTES) throw new ToolError("file is too large to read");
        for (const line of splitter.push(decoder.decode(chunk, { stream: true }))) page.take(line);
      }

      for (const line of splitter.push(decoder.decode())) page.take(line);
    } catch (error) {
      if (error instanceof TypeError) throw new ToolError("not a UTF-8 text file");

      throw error;
    }

    for (const line of splitter.end()) page.take(line);

    return { path: resolved.relative, ...page.answer() };
  }
}
