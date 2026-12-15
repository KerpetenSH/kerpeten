import { Harness } from "@kerpetensh/harness-kit";
import { GuideHarness } from "../../../src/harnesses/guide/GuideHarness.ts";
import { FakeReadFileTool } from "../FakeReadFileTool.ts";

@Harness({ name: "guide-test", tools: [FakeReadFileTool], permissions: [] })
export class FakeToolsGuide extends GuideHarness {}
