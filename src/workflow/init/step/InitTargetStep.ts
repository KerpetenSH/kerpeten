import { Inject, Service } from "@asenajs/ioc";
import { ExitCode, type KitInstances, KitNames, type StepContext, Use } from "@kerpetensh/harness-kit";
import { ConfigFileWriter } from "../../../capability/config/ConfigFileWriter.ts";
import { ConfigLoader } from "../../../capability/config/ConfigLoader.ts";
import { GitRoot } from "../../../capability/git/GitRoot.ts";
import { GitTimeoutError } from "../../../capability/git/GitTimeoutError.ts";
import { errorMessage } from "../../../text/text-utils.ts";

@Service()
export class InitTargetStep {
  @Inject(KitNames.IO)
  private readonly io!: KitInstances[KitNames.IO];

  @Inject(GitRoot)
  private readonly gitRoot!: GitRoot;

  @Use(ConfigFileWriter)
  private readonly writer!: ConfigFileWriter;

  public async execute(_state: object, context: StepContext) {
    let repo: string;

    try {
      repo = await this.gitRoot.root();
    } catch (error) {
      if (error instanceof GitTimeoutError) throw error;

      return context.end(
        context.command.fail(
          ExitCode.USAGE,
          `${errorMessage(error)}; run \`kerpeten init\` inside the repository you want to review`,
        ),
      );
    }

    if (this.writer.taken(repo)) {
      return context.end(context.command.fail(ExitCode.USAGE, this.writer.existsMessage(this.writer.path(repo))));
    }

    this.io.out(`kerpeten init writes ${ConfigLoader.CONFIG_FILE} to ${repo}. Answer each question on its own line.`);

    return { repo };
  }
}
