import { describe, expect, test } from "bun:test";
import type { ModelConfig } from "../../src/capability/config/types/config.ts";
import { ContextWindows } from "../../src/harnesses/ContextWindows.ts";
import type { ProviderLlm } from "../../src/harnesses/types/harnesses.ts";
import { capturingLogger } from "./harnesses-utils.ts";

const model: ModelConfig = { provider: "anthropic", model: "some-model" };

function llm(contextWindow?: ProviderLlm["contextWindow"]): ProviderLlm {
  return {
    provider: "anthropic",
    model: "some-model",
    start: () => {
      throw new Error("no session starts to read a context window");
    },
    ...(contextWindow === undefined ? {} : { contextWindow }),
  };
}

describe("context windows", () => {
  test("the context_window of the config counts, and the provider is not asked", async () => {
    const captured = capturingLogger();
    let asked = 0;

    const tokens = await new ContextWindows().of(
      "reviewer",
      { ...model, context_window: 64_000 },
      llm(async () => {
        asked++;

        return 1_000_000;
      }),
      captured.log,
    );

    expect(tokens).toBe(64_000);
    expect(asked).toBe(0);

    expect(captured.lines.map((line) => [line.level, line.message, line.fields])).toEqual([
      ["info", "context window", { role: "reviewer", model: "some-model", tokens: 64_000, from: "config" }],
    ]);
  });

  test("without one in the config, the size the provider gives counts", async () => {
    const captured = capturingLogger();

    const tokens = await new ContextWindows().of(
      "judge",
      model,
      llm(async () => 1_000_000),
      captured.log,
    );

    expect(tokens).toBe(1_000_000);

    expect(captured.lines.map((line) => line.fields)).toEqual([
      { role: "judge", model: "some-model", tokens: 1_000_000, from: "provider" },
    ]);
  });

  test("a provider that gives no size, or a model client that cannot ask, leaves the default and a hint in the log", async () => {
    for (const client of [llm(async () => undefined), llm()]) {
      const captured = capturingLogger();

      expect(await new ContextWindows().of("reviewer", model, client, captured.log)).toBe(200_000);

      expect(captured.lines.map((line) => [line.level, line.fields])).toEqual([
        [
          "info",
          {
            role: "reviewer",
            model: "some-model",
            tokens: 200_000,
            from: "default",
            hint: "the provider gave no size; set context_window for the model when its window differs",
          },
        ],
      ]);
    }
  });

  test("a provider request that fails is a warning with its error, and the default counts", async () => {
    const captured = capturingLogger();

    const tokens = await new ContextWindows().of(
      "reviewer",
      model,
      llm(async () => {
        throw new Error("the model facts request was refused with status 401");
      }),
      captured.log,
    );

    expect(tokens).toBe(ContextWindows.DEFAULT_TOKENS);

    expect(captured.lines.map((line) => [line.level, line.message, line.fields.error ?? line.fields.from])).toEqual([
      ["warn", "context window not read from the provider", "the model facts request was refused with status 401"],
      ["info", "context window", "default"],
    ]);
  });

  test("ofAll looks up distinct models concurrently, deduplicates matching models, and keeps 1M provider sizes", async () => {
    const captured = capturingLogger();
    const shared = { lookups: 0 };
    const gate = Promise.withResolvers<void>();
    const active = { count: 0, max: 0 };

    const sameClient = llm(async () => {
      shared.lookups++;
      active.count++;
      active.max = Math.max(active.max, active.count);
      await gate.promise;
      active.count--;

      return 1_000_000;
    });

    const otherClient = llm(async () => {
      active.count++;
      active.max = Math.max(active.max, active.count);
      await gate.promise;
      active.count--;

      return 128_000;
    });

    const pending = new ContextWindows().ofAll(
      [
        { role: "reviewer", model: { provider: "anthropic", model: "claude-a" }, llm: sameClient },
        { role: "judge", model: { provider: "anthropic", model: "claude-a" }, llm: sameClient },
        { role: "judge", model: { provider: "anthropic", model: "claude-b" }, llm: otherClient },
      ],
      captured.log,
    );

    await Bun.sleep(10);
    gate.resolve();

    expect(await pending).toEqual([1_000_000, 1_000_000, 128_000]);
    expect(shared.lookups).toBe(1);
    expect(active.max).toBe(2);
  });
});
