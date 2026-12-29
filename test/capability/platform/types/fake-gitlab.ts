import type { FakeEnding } from "./fake-github.ts";
import type { CliAnswer } from "./platform.ts";

export interface FakeDiffFile {
  readonly old_path: string;
  readonly new_path: string;
  readonly diff: string;
  readonly new_file: boolean;
  readonly renamed_file: boolean;
  readonly deleted_file: boolean;
  readonly collapsed: boolean;
  readonly too_large: boolean;
  readonly generated_file: boolean | null;
}

export type FakeDiffFields = Partial<FakeDiffFile> & { readonly diff: string };

export interface FakeDraftPosition {
  readonly base_sha: string;
  readonly start_sha: string;
  readonly head_sha: string;
  readonly position_type: string;
  readonly old_path: string;
  readonly new_path: string;
  readonly old_line?: number;
  readonly new_line?: number;
  readonly line_range?: unknown;
}

export interface FakeDraft {
  readonly id: number;
  readonly author_id: number;
  readonly merge_request_id: number;
  readonly note: string;
  readonly line_code: string | null;
  readonly position: FakeDraftPosition | null;
}

export interface FakeNote {
  readonly id: number;
  readonly type: "DiffNote" | null;
  body: string;
  readonly author: { readonly id: number; readonly username: string };
  readonly created_at: string;
  readonly system: boolean;
  readonly noteable_type: string;
  readonly resolvable: boolean;
  readonly resolved?: boolean;
  readonly position?: unknown;
}

export interface FakeAward {
  readonly id: number;
  readonly name: string;
  readonly created_at: string;
  readonly user: { readonly id: number; readonly username: string };
}

export interface FakeDiscussion {
  readonly id: string;
  readonly individual_note: boolean;
  readonly notes: FakeNote[];
}

export interface FakeGitLabRules {
  readonly unplacedLines?: readonly number[];
  readonly failedLines?: Readonly<Record<number, CliAnswer>>;
  readonly leftLines?: readonly number[];
  readonly lostLines?: readonly number[];
  readonly publish?: CliAnswer;
  readonly summary?: CliAnswer;
  readonly account?: CliAnswer;
  readonly diffs?: CliAnswer;
  readonly drafts?: CliAnswer;
  readonly remove?: CliAnswer;
  readonly readBack?: CliAnswer;
  readonly foreignNotes?: readonly number[];
  readonly movesTo?: string;
  readonly awards?: CliAnswer;
}

export interface FakeGitLabCall {
  readonly args: readonly string[];
  readonly input?: string;
}

export interface FakeGitLabState {
  mergeRequest: string;
  mergeRequestReads: number;
  nextId: number;
  publishes: number;
  diffs: readonly FakeDiffFile[];
  drafts: FakeDraft[];
  readonly discussions: FakeDiscussion[];
  readonly awards: Record<string, FakeAward[]>;
  rules: FakeGitLabRules;
  readonly ending?: FakeEnding;
  readonly calls: FakeGitLabCall[];
}

export interface FakeGitLabStart {
  readonly mergeRequest?: string;
  readonly diffs?: readonly FakeDiffFields[];
  readonly drafts?: readonly FakeDraft[];
  readonly discussions?: readonly FakeDiscussion[];
  readonly rules?: FakeGitLabRules;
}

export interface FakeGitLabRequest {
  readonly method: string;
  readonly path: string;
  readonly input: string | undefined;
  readonly ref: string;
}
