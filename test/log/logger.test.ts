import { describe, expect, test } from "bun:test";
import { IocApplication } from "@asenajs/ioc";
import { KitNames } from "@kerpetensh/harness-kit";
import { Names } from "../../src/app/Names.ts";
import { Logger } from "../../src/log/Logger.ts";
import { quietLogger } from "../test-utils.ts";

const at = new Date("2026-11-21T10:15:00.000Z");

async function levelOf(value: string | undefined): Promise<string | undefined> {
  const lines: string[] = [];

  const app = await IocApplication.create({
    components: [Logger],
    instances: {
      [Names.ENV]: value === undefined ? {} : { KERPETEN_LOG_LEVEL: value },
      [KitNames.IO]: { out: () => {}, err: (line: string) => lines.push(line) },
    },
    logger: quietLogger(),
  });

  await app.start();

  const log = await app.resolve(Logger);

  log.debug("d");
  log.info("i");
  log.warn("w");

  return lines[0]?.split(" ")[1]?.toLowerCase();
}

describe("log", () => {
  test("drops lines below the configured level", () => {
    const lines: string[] = [];
    const log = new Logger({ level: "warn", write: (line) => lines.push(line), now: () => at });

    log.debug("d");
    log.info("i");
    log.warn("w");
    log.error("e");
    expect(lines).toEqual(['2026-11-21T10:15:00.000Z WARN "w"', '2026-11-21T10:15:00.000Z ERROR "e"']);
  });

  test("quotes values that would break the key=value form and skips undefined", () => {
    const lines: string[] = [];

    new Logger({ level: "info", write: (written) => lines.push(written), now: () => at }).info("a\nb", {
      plain: "src/a.ts:12",
      spaced: "two words",
      newline: "x\ny",
      empty: "",
      count: 3,
      nan: Number.NaN,
      ok: true,
      missing: undefined,
      "bad key": "v",
    });

    const [line = ""] = lines;

    expect(lines).toHaveLength(1);

    expect(line).toBe(
      '2026-11-21T10:15:00.000Z INFO "a\\nb" plain=src/a.ts:12 spaced="two words" newline="x\\ny" empty="" count=3 nan="NaN" ok=true "bad key"=v',
    );

    expect(line.includes("\n")).toBe(false);
  });

  test("child loggers carry bound fields and call fields win", () => {
    const lines: string[] = [];

    const log = new Logger({ level: "debug", write: (line) => lines.push(line), now: () => at }).child({
      command: "review",
      step: "a",
    });

    log.info("m", { step: "b" });
    expect(lines).toEqual(['2026-11-21T10:15:00.000Z INFO "m" command=review step=b']);
  });

  test("a copy gets each line that is written with all its fields, and the written line stays the same", () => {
    const lines: string[] = [];
    const copies: unknown[] = [];
    const log = new Logger({ level: "info", write: (line) => lines.push(line), now: () => at });

    const copied = log
      .copiedTo((level, message, fields) => copies.push([level, message, fields]))
      .child({ command: "review" });

    copied.debug("hidden");
    copied.warn("m", { file: "a.ts", missing: undefined });
    log.info("not copied");

    expect(copies).toEqual([["warn", "m", { command: "review", file: "a.ts" }]]);

    expect(lines).toEqual([
      '2026-11-21T10:15:00.000Z WARN "m" command=review file=a.ts',
      '2026-11-21T10:15:00.000Z INFO "not copied"',
    ]);
  });

  test("the container's logger takes its level from KERPETEN_LOG_LEVEL and refuses any other name for info", async () => {
    expect(await levelOf(" WARN ")).toBe("warn");
    expect(await levelOf("debug")).toBe("debug");
    expect(await levelOf("verbose")).toBe("info");
    expect(await levelOf("")).toBe("info");
    expect(await levelOf(undefined)).toBe("info");
  });
});
