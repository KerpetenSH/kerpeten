import { z } from "zod";
import openapi from "../../../openapi.json" with { type: "json" };
import type { RunRecord } from "../../../src/api/types/api.generated.ts";

function strict(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strict);

  if (typeof value !== "object" || value === null) return value;

  const { format: _format, ...rest } = value as Record<string, unknown>;
  const entries = Object.entries(rest).map(([key, item]) => [key, strict(item)]);
  const made = Object.fromEntries(entries);

  if (typeof made.$ref === "string") {
    return { $ref: made.$ref.replace("#/components/schemas/", "#/$defs/") };
  }

  return made.type === "object" ? { ...made, additionalProperties: false } : made;
}

const {
  RunRecord: runRecord,
  ProjectIdentity: _identity,
  Project,
  ...others
} = strict(openapi.components.schemas) as Record<string, Record<string, unknown>>;

const { pattern: idPattern, ...id } = openapi.components.schemas.Project.properties.id;

const PROJECT_ID = new RegExp(idPattern, "u");

const project = { ...Project, properties: { id, path: { type: "string" } } };

const schema = z.fromJSONSchema({ ...runRecord, $defs: { ...others, Project: project } } as Parameters<
  typeof z.fromJSONSchema
>[0]);

/**
 * What the contract in openapi.json says against `record`; a field it does not name is a problem too. The pattern of
 * the project id needs a Unicode expression, which the schema reader does not make, so it is checked here.
 */
export function contractProblems(record: unknown): string[] {
  const parsed = schema.safeParse(record);

  if (!parsed.success) return parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`);

  const { identity } = parsed.data as Pick<RunRecord, "identity">;

  return PROJECT_ID.test(identity.project.id) ? [] : ["identity/project/id: does not match the pattern"];
}
