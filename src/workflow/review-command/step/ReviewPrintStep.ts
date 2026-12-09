import { Inject, Service } from "@asenajs/ioc";
import type { After } from "@kerpetensh/harness-kit";
import { ReviewPrinter } from "../ReviewPrinter.ts";
import type { ReviewOutcomeStep } from "./ReviewOutcomeStep.ts";

@Service()
export class ReviewPrintStep {
  @Inject(ReviewPrinter)
  private readonly printer!: ReviewPrinter;

  public execute(state: After<typeof ReviewOutcomeStep>) {
    this.printer.print(state, state.json, state.configSource, state.ciMergeRequest);

    return {};
  }
}
