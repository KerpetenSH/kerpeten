import { platformSchema } from "./schemas/platform-schema.ts";
import type { ConfiguredPlatform, ExtraReview, KerpetenConfig } from "./types/config.ts";

export function configuredPlatform(data: object): ConfiguredPlatform | undefined {
  const platform = platformSchema.safeParse("platform" in data ? data.platform : undefined);

  return platform.success ? platform.data : undefined;
}

/** The extra reviews in the order of the configuration; empty without any. */
export function extraReviews(config: Pick<KerpetenConfig, "extra_reviews">): ExtraReview[] {
  return Object.entries(config.extra_reviews ?? {}).map(([name, { prompt }]) => ({ name, prompt }));
}

export function noControlCharacters(text: string): boolean {
  return ![...text].some((character) => character < " ");
}

export function skillFolderFault(text: string): string | undefined {
  return writtenFolderFault(text) ?? writtenFolderFault(text.normalize("NFKC"));
}

function writtenFolderFault(text: string): string | undefined {
  if (/\p{Cc}/u.test(text)) return "must not contain control characters";

  if (/[\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(text)) {
    return "must not contain invisible characters, line or paragraph separators or lone surrogates";
  }

  if (text.includes("\\")) return "must not contain a backslash";

  if (text.startsWith("~")) return "must not start with ~: it is a directory from the repository root";

  if (/^[A-Za-z]:/u.test(text)) return "must not start with a drive letter: it is a directory from the repository root";

  const parts = text.split("/");

  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    return "must be a directory from the repository root, without a leading or trailing /, an empty part or a . or .. part";
  }

  if (parts.some((part) => /^\s|[\s.]$/u.test(part))) {
    return "must not have a part that starts with a space or ends with a space or a dot";
  }

  if (parts.some((part) => part.toLowerCase() === ".git")) return "must not have a .git part";

  return undefined;
}
