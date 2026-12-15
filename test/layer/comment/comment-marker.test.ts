import { describe, expect, test } from "bun:test";
import { CommentMarker } from "../../../src/layer/comment/CommentMarker.ts";
import {
  findingCommentMarker,
  guideCommentMarker,
  readCommentMarker,
  summaryCommentMarker,
} from "../../../src/layer/comment/comment-utils.ts";
import { HEAD, OTHER_HEAD } from "./comment-utils.ts";

const PRINT = "d".repeat(64);

const FIRST = `<!-- kerpeten:finding v1 head=${HEAD} file=c3JjL2EudHM lines=2-4 -->`;

const PATHS = [
  "src/a.ts",
  "dir with spaces/a file.ts",
  `quotes "double" and 'single'.ts`,
  "ends the comment --> here.ts",
  "<!-- opens one.ts",
  "naïve/Kraków/日本語/😀.ts",
  "line\nbreak\r\nin name.ts",
  " lines=1-2 --> <!-- kerpeten:finding v1 head=x",
  "back`tick and \\ slash",
  "﻿starts with a byte order mark",
  "a",
];

describe("comment marker", () => {
  test("a finding marker is one HTML comment with the version, the commit, the path as base64url, the lines and the fingerprint", () => {
    expect(findingCommentMarker(HEAD, "src/a.ts", 2, 4, PRINT).line()).toBe(
      `<!-- kerpeten:finding v2 head=${HEAD} file=c3JjL2EudHM lines=2-4 fingerprint=${PRINT} -->`,
    );
  });

  test("a finding marker of version 1, written before the fingerprint, is still read, without a fingerprint", () => {
    const mark = { kind: "finding" as const, version: 1, headSha: HEAD, file: "src/a.ts", startLine: 2, endLine: 4 };

    expect(readCommentMarker(`Some text.\n\n${FIRST}`)?.mark).toEqual(mark);
    expect(readCommentMarker(FIRST)?.line()).toBe(FIRST);
    expect(readCommentMarker(FIRST.replace("lines=2-4", `lines=2-4 fingerprint=${PRINT}`))).toBeUndefined();
    expect(readCommentMarker(FIRST.replace("v1", "v3"))).toBeUndefined();
  });

  test("a summary marker is one HTML comment with the version and the commit", () => {
    expect(summaryCommentMarker(HEAD).line()).toBe(`<!-- kerpeten:summary v1 head=${HEAD} -->`);
  });

  test("a guide marker is one HTML comment of its own kind with the version and the commit, read back the same", () => {
    expect(guideCommentMarker(HEAD).line()).toBe(`<!-- kerpeten:guide v1 head=${HEAD} -->`);

    expect(readCommentMarker(`## Guide\n\n${guideCommentMarker(OTHER_HEAD).line()}\n`)?.mark).toEqual({
      kind: "guide",
      version: 1,
      headSha: OTHER_HEAD,
    });

    expect(readCommentMarker(`<!-- kerpeten:guide v1 head=${HEAD.slice(1)} -->`)).toBeUndefined();
    expect(() => guideCommentMarker("HEAD")).toThrow("a comment marker needs a commit of 40 hex characters");
  });

  test("what is written is read back the same, whatever the path holds", () => {
    for (const file of PATHS) {
      const line = findingCommentMarker(HEAD, file, 7, 123456, PRINT).line();

      expect(line).toMatch(
        /^<!-- kerpeten:finding v2 head=a{40} file=[A-Za-z0-9_-]+ lines=7-123456 fingerprint=d{64} -->$/,
      );

      expect(readCommentMarker(`Some text.\n\n${line}`)?.mark).toEqual({
        kind: "finding",
        version: 2,
        headSha: HEAD,
        file,
        startLine: 7,
        endLine: 123456,
        fingerprint: PRINT,
      });
    }

    expect(readCommentMarker(`## Review\n\n${summaryCommentMarker(OTHER_HEAD).line()}\n`)?.mark).toEqual({
      kind: "summary",
      version: 1,
      headSha: OTHER_HEAD,
    });
  });

  test("the marker is read only as the last line that is not empty", () => {
    const real = findingCommentMarker(HEAD, "src/a.ts", 2, 4, PRINT).line();
    const fake = findingCommentMarker(OTHER_HEAD, "src/fake.ts", 9, 9, PRINT).line();

    expect(readCommentMarker(real)?.mark.headSha).toBe(HEAD);
    expect(readCommentMarker(`text\n${real}\n\n  \n\t\n`)?.mark.headSha).toBe(HEAD);
    expect(readCommentMarker(`text\r\n${real}\r\n`)?.mark.headSha).toBe(HEAD);
    expect(readCommentMarker(`text\r${real}\r`)?.mark.headSha).toBe(HEAD);
    expect(readCommentMarker(`${fake}\ntext\n${real}`)?.mark).toEqual(readCommentMarker(real)?.mark);
    expect(readCommentMarker(`${real}\nlast words`)).toBeUndefined();
    expect(readCommentMarker(`${real}\n${fake}`)?.mark.headSha).toBe(OTHER_HEAD);
    expect(readCommentMarker("")).toBeUndefined();
    expect(readCommentMarker("\n\n")).toBeUndefined();
    expect(readCommentMarker("an ordinary comment")).toBeUndefined();
  });

  test("the last line must be the marker as a whole, written the one way the writer writes it", () => {
    const real = findingCommentMarker(HEAD, "src/a.ts", 2, 4, PRINT).line();
    const summary = summaryCommentMarker(HEAD).line();

    const refused = [
      `text ${real}`,
      `${real} text`,
      ` ${real}`,
      `${real} `,
      `> ${real}`,
      real.replace("<!--", "<!---"),
      real.replace(" -->", "-->"),
      real.replace("v2", "v1"),
      real.replace("v2", "v3"),
      real.replace("v2", "v02"),
      real.replace(` fingerprint=${PRINT}`, ""),
      real.replace(PRINT, PRINT.slice(1)),
      real.replace(PRINT, PRINT.toUpperCase()),
      real.replace(PRINT, `${PRINT}d`),
      real.replace(` fingerprint=${PRINT}`, ` fingerprint=${PRINT} fingerprint=${PRINT}`),
      real.replace("kerpeten:finding", "kerpeten:Finding"),
      real.replace(HEAD, HEAD.slice(1)),
      real.replace(HEAD, HEAD.toUpperCase()),
      real.replace(HEAD, `${HEAD}a`),
      real.replace("lines=2-4", "lines=4-2"),
      real.replace("lines=2-4", "lines=0-4"),
      real.replace("lines=2-4", "lines=02-4"),
      real.replace("lines=2-4", "lines=2"),
      real.replace("lines=2-4", "lines=2-4 extra=1"),
      real.replace("lines=2-4", "lines=2-1234567890"),
      real.replace("file=c3JjL2EudHM", "file="),
      real.replace("file=c3JjL2EudHM", "file=c3JjL2EudHM="),
      real.replace("file=c3JjL2EudHM", "file=src/a.ts"),
      real.replace("file=c3JjL2EudHM", "file=c3JjL2EudHN"),
      real.replace("file=c3JjL2EudHM", "file=_w"),
      real.replace("file=c3JjL2EudHM", "file=c3JjL2EudHM file=YQ"),
      summary.replace("v1", "v3"),
      summary.replace(" -->", " extra -->"),
      summary.replace(HEAD, "main"),
      `<!-- kerpeten:summary v1 head=${HEAD} lines=1-2 -->`,
    ];

    for (const line of refused) expect({ line, read: readCommentMarker(line) }).toEqual({ line, read: undefined });
  });

  test("the writer refuses what the reader could not give back", () => {
    expect(() => findingCommentMarker("main", "a.ts", 1, 1, PRINT)).toThrow("a commit of 40 hex characters");

    expect(() => findingCommentMarker(HEAD.toUpperCase(), "a.ts", 1, 1, PRINT)).toThrow(
      "a commit of 40 hex characters",
    );

    expect(() => summaryCommentMarker(`${HEAD}0`)).toThrow("a commit of 40 hex characters");
    expect(() => findingCommentMarker(HEAD, "", 1, 1, PRINT)).toThrow("cannot hold the path");
    expect(() => findingCommentMarker(HEAD, "half \ud83d pair", 1, 1, PRINT)).toThrow("cannot hold the path");
    expect(() => findingCommentMarker(HEAD, "a.ts", 0, 1, PRINT)).toThrow("cannot hold the lines 0-1");
    expect(() => findingCommentMarker(HEAD, "a.ts", 3, 2, PRINT)).toThrow("cannot hold the lines 3-2");
    expect(() => findingCommentMarker(HEAD, "a.ts", 1.5, 2, PRINT)).toThrow("cannot hold the lines");
    expect(() => findingCommentMarker(HEAD, "a.ts", 1, 1_000_000_000, PRINT)).toThrow("cannot hold the lines");

    expect(findingCommentMarker(HEAD, "a.ts", 1, CommentMarker.MAX_LINE, PRINT).line()).toContain(
      "lines=1-999999999 fingerprint=",
    );

    expect(() => findingCommentMarker(HEAD, "a.ts", 1, 1, "D".repeat(64))).toThrow(
      "a fingerprint of 64 hex characters",
    );

    expect(() => findingCommentMarker(HEAD, "a.ts", 1, 1, "")).toThrow("a fingerprint of 64 hex characters");

    expect(
      () =>
        new CommentMarker({
          kind: "finding",
          version: 1,
          headSha: HEAD,
          file: "a.ts",
          startLine: 1,
          endLine: 1,
          fingerprint: PRINT,
        }),
    ).toThrow("version 1 holds no fingerprint");
  });
});
