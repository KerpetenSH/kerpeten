import type { Class } from "@asenajs/ioc";
import { ChatGptAuthFile } from "../capability/chatgpt/ChatGptAuthFile.ts";
import { ChatGptOAuth } from "../capability/chatgpt/ChatGptOAuth.ts";
import { ChatGptPlan } from "../capability/chatgpt/ChatGptPlan.ts";
import { ChatGptSignIn } from "../capability/chatgpt/ChatGptSignIn.ts";
import { ChatGptTokens } from "../capability/chatgpt/ChatGptTokens.ts";
import { CiMergeRequest } from "../capability/ci/CiMergeRequest.ts";
import { ConfigFileWriter } from "../capability/config/ConfigFileWriter.ts";
import { ConfigLoader } from "../capability/config/ConfigLoader.ts";
import { ContextPackFile } from "../capability/context-pack/ContextPackFile.ts";
import { ExtraContextFile } from "../capability/extra-context/ExtraContextFile.ts";
import { Git } from "../capability/git/Git.ts";
import { GitDiff } from "../capability/git/GitDiff.ts";
import { GitRoot } from "../capability/git/GitRoot.ts";
import { HeadCommit } from "../capability/git/HeadCommit.ts";
import { GitHubCommentWriter } from "../capability/platform/GitHubCommentWriter.ts";
import { GitHubPlatform } from "../capability/platform/GitHubPlatform.ts";
import { GitLabCommentWriter } from "../capability/platform/GitLabCommentWriter.ts";
import { GitLabPlatform } from "../capability/platform/GitLabPlatform.ts";
import { OriginProject } from "../capability/platform/OriginProject.ts";
import { PlatformChoice } from "../capability/platform/PlatformChoice.ts";
import { RepoJail } from "../capability/repo/RepoJail.ts";
import { RipgrepSearch } from "../capability/repo/RipgrepSearch.ts";
import { SearchTimer } from "../capability/repo/SearchTimer.ts";
import { RepoSkillSource } from "../capability/skills/RepoSkillSource.ts";
import { Skills } from "../capability/skills/Skills.ts";
import { AnswerReader } from "../capability/stdin/AnswerReader.ts";
import { Cli } from "../cli/Cli.ts";
import { ContextWindows } from "../harnesses/ContextWindows.ts";
import { Harnesses } from "../harnesses/Harnesses.ts";
import { JudgePool } from "../harnesses/judge/JudgePool.ts";
import { Prompts } from "../harnesses/Prompts.ts";
import { CandidateFilter } from "../harnesses/review/CandidateFilter.ts";
import { DuplicateFindings } from "../harnesses/review/DuplicateFindings.ts";
import { FindingConsolidator } from "../harnesses/review/FindingConsolidator.ts";
import { ReviewerPool } from "../harnesses/review/ReviewerPool.ts";
import { RuleFiles } from "../harnesses/review/RuleFiles.ts";
import { ChangeFilter } from "../layer/change/ChangeFilter.ts";
import { ChangeGrouper } from "../layer/change/ChangeGrouper.ts";
import { CommentPlanner } from "../layer/comment/CommentPlanner.ts";
import { Scorer } from "../layer/scoring/Scorer.ts";
import { Logger } from "../log/Logger.ts";
import { GlobTool } from "../tools/glob/GlobTool.ts";
import { GrepTool } from "../tools/grep/GrepTool.ts";
import { ListDirTool } from "../tools/list-dir/ListDirTool.ts";
import { ReadFileTool } from "../tools/read-file/ReadFileTool.ts";
import { ReadSkillTool } from "../tools/read-skill/ReadSkillTool.ts";
import { AuthCommand } from "../workflow/auth/AuthCommand.ts";
import { AuthStep } from "../workflow/auth/step/AuthStep.ts";
import { CapabilitiesCommand } from "../workflow/capabilities/CapabilitiesCommand.ts";
import { CapabilityListStep } from "../workflow/capabilities/step/CapabilityListStep.ts";
import { InitCommand } from "../workflow/init/InitCommand.ts";
import { InitQuestions } from "../workflow/init/InitQuestions.ts";
import { InitCheckStep } from "../workflow/init/step/InitCheckStep.ts";
import { InitQuestionStep } from "../workflow/init/step/InitQuestionStep.ts";
import { InitTargetStep } from "../workflow/init/step/InitTargetStep.ts";
import { InitWriteStep } from "../workflow/init/step/InitWriteStep.ts";
import { ReviewTargetWorkflow } from "../workflow/review/ReviewTargetWorkflow.ts";
import { ReviewWorkflow } from "../workflow/review/ReviewWorkflow.ts";
import { CandidateStep } from "../workflow/review/step/CandidateStep.ts";
import { ChangeStep } from "../workflow/review/step/ChangeStep.ts";
import { CommentPlanStep } from "../workflow/review/step/CommentPlanStep.ts";
import { CommentWriteStep } from "../workflow/review/step/CommentWriteStep.ts";
import { ConsolidateStep } from "../workflow/review/step/ConsolidateStep.ts";
import { JudgeStep } from "../workflow/review/step/JudgeStep.ts";
import { MergeRequestStep } from "../workflow/review/step/MergeRequestStep.ts";
import { ReviewerStep } from "../workflow/review/step/ReviewerStep.ts";
import { ReviewScopeStep } from "../workflow/review/step/ReviewScopeStep.ts";
import { ReviewTargetStep } from "../workflow/review/step/ReviewTargetStep.ts";
import { ScoreStep } from "../workflow/review/step/ScoreStep.ts";
import { SkillReportStep } from "../workflow/review/step/SkillReportStep.ts";
import { SkillStep } from "../workflow/review/step/SkillStep.ts";
import { WrittenCommentStep } from "../workflow/review/step/WrittenCommentStep.ts";
import { ModelKeys } from "../workflow/review-command/ModelKeys.ts";
import { ReviewCommand } from "../workflow/review-command/ReviewCommand.ts";
import { ReviewPrinter } from "../workflow/review-command/ReviewPrinter.ts";
import { ReviewSetup } from "../workflow/review-command/ReviewSetup.ts";
import { ReviewConfigStep } from "../workflow/review-command/step/ReviewConfigStep.ts";
import { ReviewFlagStep } from "../workflow/review-command/step/ReviewFlagStep.ts";
import { ReviewOutcomeStep } from "../workflow/review-command/step/ReviewOutcomeStep.ts";
import { ReviewPrintStep } from "../workflow/review-command/step/ReviewPrintStep.ts";
import { ReviewSetupStep } from "../workflow/review-command/step/ReviewSetupStep.ts";
import { SelfCheckCommand } from "../workflow/self-check/SelfCheckCommand.ts";
import { SelfCheckStep } from "../workflow/self-check/step/SelfCheckStep.ts";

export class KerpetenApp {
  public static readonly COMPONENTS: readonly Class[] = [
    Cli,
    InitCommand,
    InitTargetStep,
    InitQuestionStep,
    InitWriteStep,
    InitCheckStep,
    ReviewCommand,
    ReviewFlagStep,
    ReviewSetupStep,
    ReviewConfigStep,
    ReviewOutcomeStep,
    ReviewPrintStep,
    AuthCommand,
    AuthStep,
    SelfCheckCommand,
    SelfCheckStep,
    CapabilitiesCommand,
    CapabilityListStep,
    ReviewWorkflow,
    ReviewTargetWorkflow,
    MergeRequestStep,
    ReviewTargetStep,
    ChangeStep,
    WrittenCommentStep,
    ReviewScopeStep,
    SkillStep,
    ReviewerStep,
    CandidateStep,
    ConsolidateStep,
    JudgeStep,
    ScoreStep,
    CommentPlanStep,
    CommentWriteStep,
    SkillReportStep,
    Scorer,
    ChangeFilter,
    ChangeGrouper,
    CommentPlanner,
    Prompts,
    JudgePool,
    ReviewerPool,
    ContextWindows,
    DuplicateFindings,
    FindingConsolidator,
    ReviewSetup,
    ModelKeys,
    ReviewPrinter,
    ConfigLoader,
    ConfigFileWriter,
    ChatGptAuthFile,
    ChatGptOAuth,
    ChatGptTokens,
    ChatGptSignIn,
    ChatGptPlan,
    ...Harnesses.ALL,
    ReadFileTool,
    ListDirTool,
    GrepTool,
    GlobTool,
    ReadSkillTool,
    Logger,
    GitRoot,
    ContextPackFile,
    ExtraContextFile,
    CiMergeRequest,
    AnswerReader,
    Git,
    GitDiff,
    HeadCommit,
    GitHubPlatform,
    GitHubCommentWriter,
    GitLabPlatform,
    GitLabCommentWriter,
    OriginProject,
    PlatformChoice,
    RepoJail,
    RipgrepSearch,
    SearchTimer,
    RepoSkillSource,
    Skills,
    CandidateFilter,
    RuleFiles,
    InitQuestions,
  ];
}
