import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../src/config.ts";

describe("loadConfig", () => {
  it("applies defaults", () => {
    assert.deepEqual(loadConfig({}), {
      PORT: 3000,
      HOST: "127.0.0.1",
      DATABASE_PATH: "./data/inventory.db",
    });
  });

  it("reads values from the environment", () => {
    const env = { PORT: "8080", HOST: "0.0.0.0", DATABASE_PATH: "/tmp/x.db" };
    assert.deepEqual(loadConfig(env), { ...env, PORT: 8080 });
  });

  const invalid = [
    { PORT: "" },
    { PORT: "abc" },
    { PORT: "0" },
    { PORT: "65536" },
    { PORT: "80.5" },
    { HOST: "" },
    { DATABASE_PATH: "" },
  ];
  for (const env of invalid) {
    it(`rejects ${JSON.stringify(env)}`, () => {
      const [name] = Object.keys(env);
      assert.throws(() => loadConfig(env), new RegExp(`${name}`));
    });
  }
});
