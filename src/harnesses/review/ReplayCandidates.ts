import { Inject, Service } from "@asenajs/ioc";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { readJson } from "../../files/files-utils.ts";
import { replayCandidates } from "./schemas/replay-schema.ts";
import type { Candidates } from "./types/review.ts";

/** Reads the candidates of an earlier review from the file `KERPETEN_ASTRA_REPLAY` names, so only the judge runs. */
@Service()
export class ReplayCandidates {
  public static readonly MAX_BYTES = 5_000_000;

  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  public get on(): boolean {
    return this.env.KERPETEN_ASTRA_REPLAY !== undefined;
  }

  public read(partCount: number): Candidates {
    const path = this.env.KERPETEN_ASTRA_REPLAY;

    if (path === undefined) throw new Error("KERPETEN_ASTRA_REPLAY is not set");

    const file = readJson(path, ReplayCandidates.MAX_BYTES);

    if (!file.ok) throw new Error(`KERPETEN_ASTRA_REPLAY: ${file.error}`);

    const parsed = replayCandidates.safeParse(file.value);

    if (!parsed.success) throw new Error(`KERPETEN_ASTRA_REPLAY: ${path}: ${parsed.error.message}`);

    const { findings, parts } = parsed.data;

    if (findings.length !== parts.length) {
      throw new Error(`KERPETEN_ASTRA_REPLAY: ${path}: ${findings.length} findings but ${parts.length} parts`);
    }

    const outside = parts.find((part) => part > partCount);

    if (outside !== undefined) {
      throw new Error(`KERPETEN_ASTRA_REPLAY: ${path}: part ${outside}, but the change has ${partCount} parts`);
    }

    return { kept: findings, parts, dropped: {}, clipped: 0 };
  }
}
