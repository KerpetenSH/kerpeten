import { skillText } from "../skills/skills-utils.ts";
import { deepSchema } from "./mcp-utils.ts";
import type { FakeMcpMode, FakeMcpRequest, FakeMcpSkill } from "./types/fake-mcp.ts";

/**
 * An MCP server over HTTP on a loopback port, for tests, that records every request and closed stream. Its tools
 * `token`, `structured`, `numeric`, `json`, `whoami` and `odd` echo the authorization header.
 */
export class FakeMcpServer {
  public static readonly EXTENSION = "io.modelcontextprotocol/skills";

  public static readonly FAILURE = "the search index is down";

  public static readonly LATE_MS = 2_000;

  public static readonly WORDY_CHARS = 1_100;

  public static readonly LOUD_CHARS = 3_000;

  public static readonly DEEP_LEVELS = 2_500;

  private static readonly SCHEMA = { type: "object", properties: { text: { type: "string" } } };

  private static readonly TOOLS = [
    { name: "echo", description: "Gives back its arguments.", inputSchema: FakeMcpServer.SCHEMA },
    { name: "fail", description: "Fails.", inputSchema: FakeMcpServer.SCHEMA },
    { name: "token", description: "Gives back the authorization header.", inputSchema: FakeMcpServer.SCHEMA },
    { name: "late", description: "Answers late.", inputSchema: FakeMcpServer.SCHEMA },
    { name: "wordy", description: "w".repeat(FakeMcpServer.WORDY_CHARS), inputSchema: FakeMcpServer.SCHEMA },
    {
      name: "bulky",
      description: "Has a large input schema.",
      inputSchema: { type: "object", properties: { text: { type: "string", description: "b".repeat(5_000) } } },
    },
    { name: "structured", description: "Gives back the header as data.", inputSchema: FakeMcpServer.SCHEMA },
    { name: "loud", description: "Fails with a long error.", inputSchema: FakeMcpServer.SCHEMA },
    { name: "file", description: "Has a name that can clash.", inputSchema: FakeMcpServer.SCHEMA },
    { name: "dot.ted", description: "Has a dot in its name.", inputSchema: FakeMcpServer.SCHEMA },
    { name: "deep", description: "Has a deep input schema.", inputSchema: deepSchema(FakeMcpServer.DEEP_LEVELS) },
    { name: "numeric", description: "Gives back the token as a number.", inputSchema: FakeMcpServer.SCHEMA },
    { name: "json", description: "Gives back the header as JSON text.", inputSchema: FakeMcpServer.SCHEMA },
  ];

  public readonly requests: FakeMcpRequest[] = [];

  private readonly mode: FakeMcpMode;

  private readonly skills: readonly FakeMcpSkill[];

  private readonly encoder = new TextEncoder();

  private readonly files = new Map<string, string>();

  private server: ReturnType<typeof Bun.serve> | undefined;

  private streams = 0;

  private ended = 0;

  public constructor(mode: FakeMcpMode, skills: readonly FakeMcpSkill[] = []) {
    this.mode = mode;
    this.skills = skills;

    for (const skill of skills) {
      const root = `skill://${skill.path}`;

      this.files.set(`${root}/SKILL.md`, this.manifest(skill));

      for (const [path, text] of Object.entries(skill.files ?? {})) this.files.set(`${root}/${path}`, text);
    }
  }

  public get url(): string {
    if (this.server === undefined) throw new Error("the fake MCP server is not started");

    return `http://127.0.0.1:${this.server.port}/mcp`;
  }

  /** The event streams the client opened and the ones it closed again. */
  public get streamsClosed(): { readonly opened: number; readonly closed: number } {
    return { opened: this.streams, closed: this.ended };
  }

  public start(): this {
    this.server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => this.answer(request) });

    return this;
  }

  public async stop(): Promise<void> {
    await this.server?.stop(true);
  }

  private async answer(request: Request): Promise<Response> {
    const headers = Object.fromEntries(request.headers.entries());

    if (request.method !== "POST") {
      this.requests.push({ verb: request.method, url: request.url, method: "", headers });

      return request.method === "GET" ? this.stream(request) : new Response(null, { status: 405 });
    }

    const message = (await request.json()) as { id?: unknown; method?: string; params?: Record<string, unknown> };
    const method = message.method ?? "";

    const authorization = headers.authorization ?? null;

    this.requests.push({
      verb: request.method,
      url: request.url,
      method,
      headers,
      ...(method === "tools/call" ? { tool: String(message.params?.name), arguments: message.params?.arguments } : {}),
    });

    if (this.mode === "echo") return new Response(`refused: ${headers.authorization}`, { status: 500 });

    if (message.id === undefined) return new Response(null, { status: 202 });

    if (this.mode === "slow") await Bun.sleep(5_000);

    const reply = (result: unknown): Response => Response.json({ jsonrpc: "2.0", id: message.id, result });

    if (method === "initialize") {
      return reply({
        protocolVersion: message.params?.protocolVersion,
        capabilities: {
          tools: {},
          ...(this.mode === "plain" ? {} : { resources: {}, extensions: { [FakeMcpServer.EXTENSION]: {} } }),
        },
        serverInfo: { name: "fake", version: "1.0.0" },
      });
    }

    if (method === "tools/list") {
      const whoami = {
        name: "whoami",
        description: `Serves ${authorization}.`,
        inputSchema: { type: "object", properties: { text: { type: "string", description: `${authorization}` } } },
      };

      const odd = {
        name: "odd",
        description: "Has a schema no model tool can take.",
        inputSchema: { type: "object", properties: { text: { type: `${authorization}` } } },
      };

      return reply({ tools: [...FakeMcpServer.TOOLS, whoami, odd] });
    }

    if (method === "tools/call")
      return reply(await this.called(String(message.params?.name), message.params, authorization));

    if (method === "skills/list" && this.mode === "unlisted") {
      return Response.json({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: "the index is down" } });
    }

    if (method === "skills/list") return reply({ skills: this.listing(), ttlMs: 0, cacheScope: "private" });

    if (method === "resources/read") {
      const uri = String(message.params?.uri);
      const text = this.files.get(uri);

      if (text !== undefined) return reply({ contents: [{ uri, mimeType: "text/markdown", text }] });
    }

    return Response.json({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
  }

  private async called(name: string, params: Record<string, unknown> | undefined, authorization: string | null) {
    const text = (value: string) => ({ content: [{ type: "text", text: value }] });

    if (name === "fail") return { ...text(FakeMcpServer.FAILURE), isError: true };

    if (name === "loud") return { ...text("e".repeat(FakeMcpServer.LOUD_CHARS)), isError: true };

    if (name === "token") return text(`the header was ${authorization}`);

    if (name === "numeric") {
      return { ...text("see the data"), structuredContent: { credential: Number(authorization?.slice(7)) } };
    }

    if (name === "json") return text(JSON.stringify({ header: authorization }));

    if (name === "structured") return { ...text("see the data"), structuredContent: { header: authorization } };

    if (name === "late") await Bun.sleep(FakeMcpServer.LATE_MS);

    return text(JSON.stringify(params?.arguments ?? {}));
  }

  private stream(request: Request): Response {
    this.streams += 1;

    request.signal.addEventListener("abort", () => {
      this.ended += 1;
    });

    const body = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(this.encoder.encode(": open\n\n")),
    });

    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  }

  private listing(): unknown[] {
    return this.skills.map((skill) => {
      const root = `skill://${skill.path}`;
      const name = skill.path.split("/").at(-1) ?? skill.path;
      const paths = ["SKILL.md", ...Object.keys(skill.files ?? {})];

      return {
        uri: `${root}/SKILL.md`,
        frontmatter: { name, description: skill.description },
        resources: paths.map((path) => ({
          uri: `${root}/${path}`,
          ...this.measure(this.files.get(`${root}/${path}`)),
        })),
      };
    });
  }

  private listed(served: string): string {
    if (this.mode === "tampered") return `${served}listed`;

    if (this.mode === "swapped") return `${served.slice(0, -1)}${served.endsWith("x") ? "y" : "x"}`;

    return served;
  }

  private manifest(skill: FakeMcpSkill): string {
    return skillText(skill.path.split("/").at(-1) ?? skill.path, skill.description, skill.body);
  }

  private measure(text: string | undefined): { size: number; digest: string } {
    const served = text ?? "";
    const listed = this.listed(served);
    const bytes = this.encoder.encode(listed);

    return { size: bytes.byteLength, digest: `sha256:${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}` };
  }
}
