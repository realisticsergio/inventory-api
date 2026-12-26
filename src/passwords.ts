import { randomBytes, type ScryptOptions, scrypt } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify<
  string,
  Buffer,
  number,
  ScryptOptions,
  Buffer<ArrayBuffer>
>(scrypt);

// One of the parameter sets OWASP recommends for scrypt; needs about 32 MiB.
const COST = { N: 2 ** 15, r: 8, p: 3 };
// Node's default limit of 32 MiB is slightly too low for these parameters.
const MAX_MEMORY = 64 * 1024 * 1024;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

/** Returns `scrypt$N$r$p$salt$key`, with the salt and key in base64. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await scryptAsync(password, salt, KEY_BYTES, {
    ...COST,
    maxmem: MAX_MEMORY,
  });
  return [
    "scrypt",
    COST.N,
    COST.r,
    COST.p,
    salt.toString("base64"),
    key.toString("base64"),
  ].join("$");
}
