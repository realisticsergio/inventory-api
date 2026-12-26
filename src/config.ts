import { z } from "zod";

const wholeNumber = z
  .string()
  .regex(/^\d+$/, "must be a whole number")
  .transform(Number);

const configSchema = z.object({
  PORT: wholeNumber.pipe(z.number().min(1).max(65535)).default(3000),
  HOST: z.string().trim().min(1).default("127.0.0.1"),
  DATABASE_PATH: z.string().trim().min(1).default("./data/inventory.db"),
  // Not coerced to a boolean, which would read the text "false" as true.
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .default(true),
  // How many reverse proxies are in front of the server.
  TRUST_PROXY: wholeNumber.default(0),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** Loads the configuration of this process, or ends it with a clear message. */
export function readConfig(): Config {
  try {
    return loadConfig(process.env);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
