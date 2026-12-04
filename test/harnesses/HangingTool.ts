import { Tool } from "@kerpetensh/harness-kit";
import { readInput } from "./schemas/harnesses-schema.ts";

@Tool({ name: "wait_forever", description: "never ends", input: readInput })
export class HangingTool {
  public execute(): Promise<never> {
    return new Promise<never>(() => {});
  }
}
