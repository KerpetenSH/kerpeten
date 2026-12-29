/** What `kerpeten --help --detailed` says of a command under its one line, by the name of the command. */
export class HelpDetails {
  public static readonly OPTION = "--detailed";

  public static readonly MORE = `more about each command: kerpeten --help ${HelpDetails.OPTION}`;

  public static readonly ALL: Readonly<Record<string, readonly string[]>> = {
    init: [
      "Asks for the provider and model of the reviewer and of the judge and the language of the review comments, then checks the setup.",
      "An existing .kerpeten.yml is never changed.",
    ],
    review: [
      "What happens: the reviewer model finds defects, the judge model checks each one, and the scorer gives it a score, a priority and a place.",
      "Both models read the repository and call the tools of the MCP servers .kerpeten.yml names under tools, which do whatever their server lets them do.",
      "--mr <n>: reviews pull request n on GitHub (read with gh) or merge request n on GitLab (read with glab) of the origin remote. HEAD must be its last commit.",
      "--full: reviews the whole change. Without it a second review covers only the commits after the last reviewed one, or the whole change again when it cannot tell which came after; it says so.",
      "--base <rev>: reviews HEAD against this branch or commit instead of a pull request or merge request.",
      "--dry-run: writes nothing and shows the comments. Without it the review writes one comment on the lines of each finding that earns one, and one summary comment, from the account gh or glab is signed in with.",
      "--context-file <path>: findings the reviewer already knows of. --extra-context <path or ->: more text for the models, from a file or stdin.",
      "--json: prints the result as JSON.",
      "In CI: without --mr and --base a pull_request or pull_request_target job of GitHub Actions or a merge request pipeline of GitLab reviews its own change. Any other review without --mr needs --dry-run.",
      "guide: { enabled: true } in .kerpeten.yml: a review of the whole change, done in one part, also writes a comment with the order in which to read the files.",
      "extra_reviews in .kerpeten.yml: each one reviews the change once more with your prompt, has no score and costs about as much as another review.",
      "On GitLab all draft comments of the account are published together, so a draft of your own stops the review before it starts.",
    ],
    collect: [
      "Sends which code changed, which findings the team turned down with a 👎 and why. Those turned down on a merged one are not written again on the next.",
      "--pending: takes every one that was reviewed since its last record, so run it on a schedule. --mr <n>: takes one.",
      "An open one is skipped. One that cannot be read whole is not sent and is tried again the next time; the command then ends with 1.",
    ],
    "send-run": [
      "The file is the one the review kept in runs/ under the config directory. It is never changed.",
      "A record the backend already has is not stored twice.",
    ],
    replay: [
      "Use it when a project moved to another platform, or when the comments of a review were lost.",
      "HEAD must be the last commit of the merge request, and it must contain the commit the run reviewed.",
      "A finding that already has a comment there is not written again.",
      "The replay is sent to the backend as a run of its own, so collect works for its comments.",
      "--dry-run: writes nothing and shows the comments.",
    ],
    auth: [
      "login: opens the sign-in in your browser, so that models with provider chatgpt use your ChatGPT plan.",
      "status: shows the sign-in; --models also lists the models of your plan. logout: signs out on this machine.",
    ],
    "self-check": [
      "Prints the versions of the prompts in this build and runs one scripted round trip with a model that is not real.",
    ],
    capabilities: [
      "Capabilities are the parts that reach git, the file system and other processes. Each is listed with what it does and the permission it needs.",
      "Then come the permission groups a review can be given and the permissions each harness lists.",
    ],
  };
}
