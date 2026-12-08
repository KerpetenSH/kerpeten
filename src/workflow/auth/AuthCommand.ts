import { type CommandArgs, FlowWorkflowBase, UsageError, Workflow } from "@kerpetensh/harness-kit";
import { authFlow } from "./auth-utils.ts";
import type { AuthAction, AuthInput } from "./types/auth.ts";

@Workflow({
  name: "auth",
  description:
    "Sign in with ChatGPT so that models with provider chatgpt use your ChatGPT plan. login opens the sign-in in your browser, status shows the sign-in (--models also lists the models of your plan), logout signs out on this machine.",
  flow: authFlow(),
  command: {
    name: "auth",
    usage: "login | logout | status [--models]",
    options: { models: { type: "boolean" } },
    actions: ["login", "logout", "status"],
  },
})
export class AuthCommand extends FlowWorkflowBase<ReturnType<typeof authFlow>> {
  public override commandInput(args: CommandArgs): AuthInput {
    const action = args.action as AuthAction;
    const models = args.boolean("models");

    if (models && action !== "status") throw new UsageError("--models goes with status only");

    return { action, models };
  }
}
