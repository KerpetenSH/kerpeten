import { z } from "zod";
import openapi from "../../../openapi.json" with { type: "json" };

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
  RunRecord,
  ProjectIdentity: _identity,
  Project,
  ...others
} = strict(openapi.components.schemas) as Record<string, Record<string, unknown>>;

const project = { ...Project, properties: { id: { type: "string", minLength: 1 }, path: { type: "string" } } };

const schema = z.fromJSONSchema({ ...RunRecord, $defs: { ...others, Project: project } } as Parameters<
  typeof z.fromJSONSchema
>[0]);

/** What the contract in openapi.json says against `record`; a field it does not name is a problem too. */
export function contractProblems(record: unknown): string[] {
  const parsed = schema.safeParse(record);

  return parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`);
}
