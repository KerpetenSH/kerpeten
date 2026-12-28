import type { Server } from "bun";
import { decodedLogs, decodedPoints, decodedSpans } from "./telemetry-utils.ts";
import type { OtlpRequest, ReceivedLog, ReceivedPoint, ReceivedSpan, ReceiverMode } from "./types/otlp.ts";

export class OtlpReceiver {
  public readonly requests: OtlpRequest[] = [];
  private readonly mode: ReceiverMode;
  private server: Server<undefined> | undefined;

  public constructor(mode: ReceiverMode = "ok") {
    this.mode = mode;
  }

  public start(): this {
    this.server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      idleTimeout: 60,
      fetch: async (request) => {
        const bytes = new Uint8Array(await request.arrayBuffer());

        this.requests.push({
          path: new URL(request.url).pathname,
          headers: Object.fromEntries(request.headers),
          bytes,
        });

        if (this.mode === "silent") return new Promise<Response>(() => {});

        if (this.mode === "refuse") return new Response("the store is full", { status: 500 });

        return new Response(new Uint8Array(), { headers: { "content-type": "application/x-protobuf" } });
      },
    });

    return this;
  }

  public get url(): string {
    if (this.server === undefined) throw new Error("the receiver has not started");

    return `http://127.0.0.1:${this.server.port}`;
  }

  public get spans(): readonly ReceivedSpan[] {
    return this.of("/v1/traces").flatMap(decodedSpans);
  }

  public get points(): readonly ReceivedPoint[] {
    return this.of("/v1/metrics").flatMap(decodedPoints);
  }

  public get logs(): readonly ReceivedLog[] {
    return this.of("/v1/logs").flatMap(decodedLogs);
  }

  public get text(): string {
    return this.requests.map((request) => Buffer.from(request.bytes).toString("utf8")).join("\n");
  }

  public async stop(): Promise<void> {
    await this.server?.stop(true);
  }

  private of(path: string): Uint8Array[] {
    return this.requests.filter((request) => request.path === path).map((request) => request.bytes);
  }
}
