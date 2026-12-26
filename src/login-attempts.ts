import { createHash } from "node:crypto";

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

/** Counts login attempts per username and IP address, in memory only. */
export class LoginAttempts {
  /** In order of `endsAt`, unless the clock was set back. */
  readonly #windows = new Map<string, { count: number; endsAt: number }>();

  /**
   * Counts an attempt and tells whether it may go ahead. Call it before
   * verifying the password, so that parallel requests cannot exceed the limit.
   */
  tryStart(username: string, ip: string, now: number): boolean {
    this.#evictExpired(now);
    const key = attemptKey(username, ip);
    const window = this.#windows.get(key);
    // Eviction can miss an expired window if the clock was set back.
    if (!window || window.endsAt <= now) {
      this.#windows.delete(key); // So that the new one goes to the end.
      this.#windows.set(key, { count: 1, endsAt: now + WINDOW_MS });
      return true;
    }
    if (window.count >= MAX_ATTEMPTS) {
      return false;
    }
    window.count += 1;
    return true;
  }

  /** Forgets the attempts so far. Call it after a successful login. */
  clear(username: string, ip: string): void {
    this.#windows.delete(attemptKey(username, ip));
  }

  /** Stops at the first window still open, to stay fast with many entries. */
  #evictExpired(now: number): void {
    for (const [key, { endsAt }] of this.#windows) {
      if (endsAt > now) {
        break;
      }
      this.#windows.delete(key);
    }
  }
}

/** Hashed, because a username that breaks the rules can be very long. */
function attemptKey(username: string, ip: string): string {
  return createHash("sha256")
    .update(`${ip} ${username.toLowerCase()}`)
    .digest("base64");
}
