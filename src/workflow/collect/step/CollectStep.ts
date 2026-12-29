import { Inject, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import type { ClosingRecord } from "../../../api/types/api.generated.ts";
import { Backend } from "../../../capability/backend/Backend.ts";
import type { PendingMergeRequest } from "../../../capability/backend/types/backend.ts";
import { PlatformChoice } from "../../../capability/platform/PlatformChoice.ts";
import { ClosingReader } from "../ClosingReader.ts";
import type { ClosingRequest, CollectedMergeRequest, CollectResult, CollectRunInput } from "../types/collect.ts";

/** One merge request that cannot be collected leaves the others alone: it is asked for again the next time. */
@Service()
export class CollectStep {
  @Inject(Backend)
  private readonly backend!: Backend;

  @Use(PlatformChoice)
  private readonly platforms!: PlatformChoice;

  @Use(ClosingReader)
  private readonly reader!: ClosingReader;

  public async execute(state: CollectRunInput): Promise<CollectResult> {
    const requests = await this.requests(state);
    const collected: CollectedMergeRequest[] = [];

    state.log.info("merge requests to collect", { count: requests.length });

    for (const request of requests) collected.push(await this.collect(state, request));

    return { collected };
  }

  private async requests({ access, mr, log }: CollectRunInput): Promise<readonly ClosingRequest[]> {
    const project = await (await this.platforms.closing()).project();
    const pending = await this.backend.pending(access, project);

    if (!pending.ok) throw new Error(`the backend did not say which merge requests need a record: ${pending.reason}`);

    if (mr === undefined) return pending.items;

    const waiting: PendingMergeRequest | undefined = pending.items.find((item) => item.mr === mr);

    if (waiting === undefined) {
      log.warn("the backend does not wait for this merge request, so only its line comments are read", { mr });
    }

    return [waiting ?? { mr, posted: [] }];
  }

  private async collect(state: CollectRunInput, request: ClosingRequest): Promise<CollectedMergeRequest> {
    const { mr } = request;
    const read = await this.reader.read(request);

    if (read.kind === "open") return { mr, outcome: "open", text: "still open, nothing to collect yet" };
    if (read.kind === "incomplete") return { mr, outcome: "failed", text: read.reason };

    if (read.unmarked > 0) {
      state.log.warn("comments of an old Kerpeten without a fingerprint are left out", { mr, comments: read.unmarked });
    }

    const sent = await this.backend.sendClosing(state.access, JSON.stringify(read.record));

    return sent.ok
      ? { mr, outcome: "sent", text: this.summary(read.record) }
      : { mr, outcome: "failed", text: `the backend did not take the record: ${sent.reason}` };
  }

  private summary({ merged, threads, known }: ClosingRecord): string {
    const count = (outcome: string) => threads.filter((thread) => thread.outcome === outcome).length;
    const how = merged ? "merged" : "closed without a merge";

    return `${how}, findings: ${count("fixed")} fixed, ${known.length} turned down, ${count("unanswered")} without an answer`;
  }
}
