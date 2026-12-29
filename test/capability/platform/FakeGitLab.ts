import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  FakeDiscussion,
  FakeDraft,
  FakeDraftPosition,
  FakeGitLabRequest,
  FakeGitLabState,
  FakeNote,
} from "./types/fake-gitlab.ts";
import type { CliAnswer } from "./types/platform.ts";

export class FakeGitLab {
  public static readonly STATE_FILE = "gitlab.json";

  public static readonly USER = "the-user";

  public static readonly NOW = "2026-11-28T10:00:00.000Z";

  public static readonly LINE_CODE_FILE = "f".repeat(40);

  public static readonly BARE_500: CliAnswer = { stdout: "500", stderr: "glab: 500\n", exitCode: 1 };

  private static readonly UNKNOWN_EXIT = 97;

  private static readonly HANG_MS = 30_000;

  private static readonly VALUED = ["--method", "--hostname", "--input", "--output"];

  private readonly state: FakeGitLabState;

  private constructor(state: FakeGitLabState) {
    this.state = state;
  }

  public static read(dir: string): FakeGitLabState {
    return JSON.parse(readFileSync(join(dir, FakeGitLab.STATE_FILE), "utf8"));
  }

  public static async main(dir: string, argv: readonly string[]): Promise<number> {
    const gitlab = new FakeGitLab(FakeGitLab.read(dir));
    const input = argv.includes("--input") ? await Bun.stdin.text() : undefined;

    gitlab.state.calls.push({ args: argv, ...(input === undefined ? {} : { input }) });

    const answer = gitlab.answer(FakeGitLab.request(argv, input));

    writeFileSync(join(dir, FakeGitLab.STATE_FILE), JSON.stringify(gitlab.state));
    process.stdout.write(answer.stdout ?? "");
    process.stderr.write(answer.stderr ?? "");

    if (answer.hangs === true) await Bun.sleep(FakeGitLab.HANG_MS);

    return answer.exitCode ?? 0;
  }

  public static refusal(status: number, message: string): CliAnswer {
    return {
      stdout: JSON.stringify({ message: `${status} ${message}` }),
      stderr: `glab: ${status} ${message} (HTTP ${status})\n`,
      exitCode: 1,
    };
  }

  private static request(argv: readonly string[], input: string | undefined): FakeGitLabRequest {
    const words: string[] = [];
    let method = "GET";

    for (let at = 1; at < argv.length; at++) {
      const word = argv[at] ?? "";

      if (word === "--method") method = argv[at + 1] ?? "";

      if (FakeGitLab.VALUED.includes(word)) at++;
      else if (!word.startsWith("--")) words.push(word);
    }

    const ref = /\?ref=(.*)$/.exec(words[0] ?? "")?.[1] ?? "";

    return { method, path: (words[0] ?? "").replace(/^projects\/[^/]+\//, "").replace(/\?.*$/, ""), input, ref };
  }

  private static lines(items: readonly unknown[]): CliAnswer {
    return { stdout: items.map((item) => `${JSON.stringify(item)}\n`).join("") };
  }

  private answer(request: FakeGitLabRequest): CliAnswer {
    const { state } = this;
    const { rules } = state;
    const route = `${request.method} ${request.path.replace(/[0-9]+/g, "N")}`;
    const id = Number(/([0-9]+)$/.exec(request.path)?.[1]);
    const body = request.input === undefined ? undefined : JSON.parse(request.input);

    if (request.path.startsWith("repository/files/")) {
      return this.file(request.ref, decodeURIComponent(request.path.slice("repository/files/".length)));
    }

    switch (route) {
      case "GET projects/acme%NFshop":
        return { stdout: `${JSON.stringify({ id: 4242, web_url: "https://gitlab.com/acme/shop" })}\n` };
      case "GET user":
        return rules.account ?? { stdout: `${JSON.stringify({ id: 1, username: FakeGitLab.USER })}\n` };
      case "GET merge_requests/N":
        return { stdout: this.mergeRequest() };
      case "GET merge_requests/N/discussions":
        return state.publishes > 0 && rules.readBack !== undefined
          ? rules.readBack
          : FakeGitLab.lines(state.discussions);
      case "GET merge_requests/N/diffs":
        return rules.diffs ?? FakeGitLab.lines(state.diffs);
      case "GET merge_requests/N/notes/N/award_emoji":
        return rules.awards ?? FakeGitLab.lines(state.awards[/notes\/([0-9]+)\//.exec(request.path)?.[1] ?? ""] ?? []);
      case "GET merge_requests/N/draft_notes":
        return rules.drafts ?? FakeGitLab.lines(state.drafts);
      case "POST merge_requests/N/draft_notes":
        return this.draft(body.note, body.position ?? null);
      case "DELETE merge_requests/N/draft_notes/N":
        return rules.remove ?? this.remove(id);
      case "POST merge_requests/N/draft_notes/bulk_publish":
        return rules.publish ?? this.publish();
      case "POST merge_requests/N/notes":
        return rules.summary ?? this.note(body.body);
      case "PUT merge_requests/N/notes/N":
        return rules.summary ?? this.update(id, body.body);
      default:
        return { stderr: `the fake glab has no answer for: ${route}\n`, exitCode: FakeGitLab.UNKNOWN_EXIT };
    }
  }

  private file(sha: string, path: string): CliAnswer {
    const files = this.state.ending?.files ?? {};
    const text = files[`${sha}:${path}`];

    if (text !== undefined) return { stdout: `${JSON.stringify({ content: Buffer.from(text).toString("base64") })}\n` };

    const known = Object.keys(files).some((key) => key.startsWith(`${sha}:`));

    return FakeGitLab.refusal(404, known ? "File Not Found" : "Commit Not Found");
  }

  private mergeRequest(): string {
    const { state } = this;
    const moved = state.mergeRequestReads++ > 0 ? state.rules.movesTo : undefined;

    if (moved === undefined) return state.mergeRequest;

    const mergeRequest = JSON.parse(state.mergeRequest);
    const refs = mergeRequest.diff_refs === null ? null : { ...mergeRequest.diff_refs, head_sha: moved };

    return `${JSON.stringify({ ...mergeRequest, sha: moved, diff_refs: refs })}\n`;
  }

  private draft(note: string, position: FakeDraftPosition | null): CliAnswer {
    const { state } = this;
    const { rules } = state;
    const line = position?.new_line ?? 0;
    const failed = rules.failedLines?.[line];

    if (failed !== undefined) return failed;

    if (position !== null && position.head_sha !== JSON.parse(state.mergeRequest).diff_refs?.head_sha) {
      return FakeGitLab.BARE_500;
    }

    const placed = position !== null && rules.unplacedLines?.includes(line) !== true;

    const draft: FakeDraft = {
      id: state.nextId++,
      author_id: 1,
      merge_request_id: 576428090,
      note,
      line_code: placed ? `${FakeGitLab.LINE_CODE_FILE}_${position.old_line ?? 0}_${line}` : null,
      position,
    };

    state.drafts.push(draft);

    return { stdout: `${JSON.stringify(draft)}\n` };
  }

  private remove(id: number): CliAnswer {
    const { state } = this;

    if (!state.drafts.some((draft) => draft.id === id)) return FakeGitLab.refusal(404, "Not found");

    state.drafts = state.drafts.filter((draft) => draft.id !== id);

    return {};
  }

  private publish(): CliAnswer {
    const { state } = this;
    const { rules } = state;
    const left: FakeDraft[] = [];

    for (const draft of state.drafts) {
      const line = draft.position?.new_line ?? 0;

      if (draft.line_code === null || rules.leftLines?.includes(line) === true) left.push(draft);
      else if (rules.lostLines?.includes(line) !== true) state.discussions.push(this.published(draft));
    }

    state.drafts = left;
    state.publishes++;

    return {};
  }

  private published(draft: FakeDraft): FakeDiscussion {
    const position = { old_line: null, new_line: null, line_range: null, ...draft.position };

    return this.discussion({ type: "DiffNote", body: draft.note, resolvable: true, position });
  }

  private discussion(fields: Pick<FakeNote, "type" | "body" | "resolvable" | "position">): FakeDiscussion {
    const note: FakeNote = {
      id: this.state.nextId++,
      author: { id: 1, username: FakeGitLab.USER },
      created_at: FakeGitLab.NOW,
      system: false,
      noteable_type: "MergeRequest",
      ...fields,
    };

    return { id: note.id.toString(16).padStart(40, "0"), individual_note: fields.type === null, notes: [note] };
  }

  private note(body: string): CliAnswer {
    const discussion = this.discussion({ type: null, body, resolvable: false });

    this.state.discussions.push(discussion);

    return { stdout: `${JSON.stringify(discussion.notes[0])}\n` };
  }

  private update(id: number, body: string): CliAnswer {
    const note = this.state.discussions.flatMap((discussion) => discussion.notes).find((found) => found.id === id);

    if (note === undefined) return FakeGitLab.refusal(404, "Not found");

    if (this.state.rules.foreignNotes?.includes(id) === true) return FakeGitLab.refusal(403, "Forbidden");

    note.body = body;

    return { stdout: `${JSON.stringify(note)}\n` };
  }
}
