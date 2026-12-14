/** An input schema of objects nested `levels` deep. */
export function deepSchema(levels: number): unknown {
  let schema: unknown = { type: "string" };

  for (let level = 0; level < levels; level += 1) {
    schema = { type: "object", properties: { inner: schema } };
  }

  return schema;
}
