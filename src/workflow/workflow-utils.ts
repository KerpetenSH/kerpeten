import { ChatGptError } from "@kerpetensh/harness-kit/ai-sdk";
import { ChatGptAuthError } from "../capability/chatgpt/ChatGptAuthError.ts";
import { ChatGptPlan } from "../capability/chatgpt/ChatGptPlan.ts";
import { errorMessage } from "../text/text-utils.ts";

/** What to tell the user when ChatGPT plan usage stopped a run, including what to do next. */
export function planFailureMessage(error: unknown): string {
  if (error instanceof ChatGptAuthError) return error.message;

  if (!(error instanceof ChatGptError)) return errorMessage(error);

  const cause = error.code ?? (error.status === undefined ? error.kind : `HTTP ${error.status}`);

  switch (error.kind) {
    case "usage_limit":
      return `the ChatGPT plan usage limit is reached (${cause}); review your plan or this app's limit in ChatGPT settings: ${ChatGptPlan.USAGE_SETTINGS_URL}`;

    case "usage_unavailable":
      return `ChatGPT plan usage could not be checked (${cause}); try again later`;

    case "unauthorized":
      return `ChatGPT did not accept the sign-in (${cause}); run \`kerpeten auth login\``;

    default:
      return `ChatGPT plan usage refused the request (${cause}): ${error.message}`;
  }
}
