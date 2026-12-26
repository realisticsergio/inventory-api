import { createInterface } from "node:readline";
import { Writable } from "node:stream";

/**
 * Asks for a line in the terminal without showing what is typed. Returns
 * undefined if the person cancels with Ctrl+C or Ctrl+D.
 */
export function promptHidden(label: string): Promise<string | undefined> {
  // readline echoes typed characters to its output, so give it one that
  // discards them.
  const discard = new Writable({ write: (_chunk, _encoding, done) => done() });
  const readline = createInterface({
    input: process.stdin,
    output: discard,
    terminal: true,
    historySize: 0,
  });
  process.stderr.write(label);
  return new Promise((resolve) => {
    readline.once("close", () => {
      process.stderr.write("\n");
      resolve(undefined);
    });
    readline.once("line", (line) => {
      resolve(line);
      readline.close();
    });
  });
}
