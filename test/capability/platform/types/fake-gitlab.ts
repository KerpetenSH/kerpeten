import type { CliAnswer } from "./platform.ts";

/** One file of the diff of the merge request as the fake GitLab lists it. */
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

/** The fields of a file of the diff a test sets; the others are those of a changed file GitLab shows whole. */
export type FakeDiffFields = Partial<FakeDiffFile> & { readonly diff: string };

/** The place of a draft note as glab sends it to the fake GitLab. */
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

/** A draft note as the fake GitLab keeps it and lists it: `line_code` is null for one it has no place for. */
export interface FakeDraft {
  readonly id: number;
  readonly author_id: number;
  readonly merge_request_id: number;
  readonly note: string;
  readonly line_code: string | null;
  readonly position: FakeDraftPosition | null;
}

/** A note as the fake GitLab keeps it and lists it in a discussion: a `DiffNote` with a position, or a general note. */
export interface FakeNote {
  readonly id: number;
  readonly type: "DiffNote" | null;
  body: string;
  readonly author: { readonly id: number; readonly username: string };
  readonly created_at: string;
  readonly system: boolean;
  readonly noteable_type: string;
  readonly resolvable: boolean;
  readonly position?: unknown;
}

/** A discussion as the fake GitLab keeps it and lists it. */
export interface FakeDiscussion {
  readonly id: string;
  readonly individual_note: boolean;
  readonly notes: FakeNote[];
}

/**
 * How the fake GitLab answers, beside taking what it is sent:
 *
 * - `unplacedLines`: a draft whose last line is one of these is made without a place, with `line_code` null, as
 *   GitLab makes a draft whose place it cannot find.
 * - `failedLines`: the answer glab gives in place of its own for a draft whose last line is the key; no draft is made.
 * - `leftLines`: the drafts on these lines stay drafts when the drafts are published.
 * - `lostLines`: the drafts on these lines are gone after a publish, and no note stands for them.
 * - `publish`, `summary`, `account`, `diffs`, `drafts`, `remove`: the answer glab gives in place of its own for the
 *   publish of the drafts, for the summary note that is made or updated, for the account, for the files of the diff,
 *   for the list of the drafts and for a draft that is deleted. With `publish` nothing is published.
 * - `readBack`: the answer glab gives for the discussions once drafts were published.
 * - `foreignNotes`: the ids of the notes another account wrote: an update of one is refused with HTTP 403.
 * - `movesTo`: the commit the merge request is at from its second read on, as when a commit is pushed while a review
 *   runs.
 */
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
}

/** One call of the fake glab: its arguments, and what it read from its standard input when it was told to read it. */
export interface FakeGitLabCall {
  readonly args: readonly string[];
  readonly input?: string;
}

/**
 * What the fake GitLab holds, kept in a file between the calls of the fake glab: one merge request, the files of its
 * diff, the drafts of the account that are not published, and its discussions.
 */
export interface FakeGitLabState {
  mergeRequest: string;
  mergeRequestReads: number;
  nextId: number;
  publishes: number;
  diffs: readonly FakeDiffFile[];
  drafts: FakeDraft[];
  readonly discussions: FakeDiscussion[];
  rules: FakeGitLabRules;
  readonly calls: FakeGitLabCall[];
}

/**
 * What a test gives the fake GitLab at its start; the merge request is an open one of `acme/shop` when none is given,
 * and its diff is one file, `src/a.ts`, when no files are given.
 */
export interface FakeGitLabStart {
  readonly mergeRequest?: string;
  readonly diffs?: readonly FakeDiffFields[];
  readonly drafts?: readonly FakeDraft[];
  readonly discussions?: readonly FakeDiscussion[];
  readonly rules?: FakeGitLabRules;
}

/** What the fake glab was asked for: the method, the path under the project without its query, and its input. */
export interface FakeGitLabRequest {
  readonly method: string;
  readonly path: string;
  readonly input: string | undefined;
}
