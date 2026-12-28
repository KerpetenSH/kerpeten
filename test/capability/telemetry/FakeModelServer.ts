import type { Server } from "bun";

export class FakeModelServer {
  public static readonly REVIEWER = "fake-reviewer";

  public static readonly JUDGE = "fake-judge";

  private readonly findings: readonly object[];
  private readonly refuse: string | undefined;
  private server: Server<undefined> | undefined;
  private ids = 0;

  public constructor(findings: readonly object[], refuse?: string) {
    this.findings = findings;
    this.refuse = refuse;
  }

  public start(): this {
    this.server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) => {
        const text = await request.text();

        if (!new URL(request.url).pathname.endsWith("/chat/completions")) return new Response("{}", { status: 404 });

        const body = JSON.parse(text) as { readonly model: string };

        if (body.model === this.refuse) {
          return Response.json({ error: { message: "MARKERERROR no such key", type: "auth" } }, { status: 401 });
        }

        await Bun.sleep(15);

        return Response.json(this.answer(body.model, text));
      },
    });

    return this;
  }

  public get url(): string {
    if (this.server === undefined) throw new Error("the model server has not started");

    return `http://127.0.0.1:${this.server.port}/v1`;
  }

  public async stop(): Promise<void> {
    await this.server?.stop(true);
  }

  private answer(model: string, text: string): object {
    if (text.includes('"response_format"'))
      return this.reply(model, text.includes("hold") ? '{"hold":[]}' : '{"groups":[]}');

    const worked = text.includes('"role":"tool"');

    if (model === FakeModelServer.REVIEWER) {
      if (worked) return this.reply(model, "done");

      return this.call(model, [
        ["grep", { pattern: "MARKERTOOLARG" }],
        ...this.findings
          .filter((finding) => text.includes(`+++ b/${(finding as { readonly file: string }).file}`))
          .map((finding, index): [string, unknown] => ["write_note", { key: `note-${index}`, value: finding }]),
      ]);
    }

    return this.call(model, [
      [
        "write_note",
        {
          key: "finding-1",
          value: {
            impact: "broken_core",
            trigger: "normal",
            fix_effort: "easy",
            verdict: "verified",
            origin: "introduced",
            rationale: "nothing checks it",
            evidence: [{ location: "src/a.ts:2" }],
          },
        },
      ],
    ]);
  }

  private call(model: string, calls: readonly (readonly [string, unknown])[]): object {
    return this.completion(model, "tool_calls", {
      content: null,
      tool_calls: calls.map(([name, input]) => ({
        id: `call_${++this.ids}`,
        type: "function",
        function: { name, arguments: JSON.stringify(input) },
      })),
    });
  }

  private reply(model: string, content: string): object {
    return this.completion(model, "stop", { content });
  }

  private completion(model: string, reason: string, message: object): object {
    return {
      id: `chatcmpl-${++this.ids}`,
      object: "chat.completion",
      created: 1,
      model,
      choices: [{ index: 0, finish_reason: reason, message: { role: "assistant", ...message } }],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 10,
        total_tokens: 110,
        prompt_tokens_details: { cached_tokens: 40 },
      },
    };
  }
}
