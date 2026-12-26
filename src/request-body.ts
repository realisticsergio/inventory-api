import { z } from "zod";

/** The schema of a JSON object that may have only these fields. */
export function bodySchema<Shape extends z.ZodRawShape>(shape: Shape) {
  return z.strictObject(shape, {
    error: (issue) =>
      issue.code === "unrecognized_keys"
        ? `Unknown fields: ${issue.keys.join(", ")}.`
        : "Send a JSON object.",
  });
}
