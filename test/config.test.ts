import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../src/config.ts";

describe("loadConfig", () => {
  it("applies defaults", () => {
    assert.deepEqual(loadConfig({}), {
      PORT: 3000,
      HOST: "127.0.0.1",
      DATABASE_PATH: "./data/inventory.db",
      COOKIE_SECURE: true,
    });
  });

  it("reads values from the environment", () => {
    const env = { PORT: "8080", HOST: "0.0.0.0", DATABASE_PATH: "/tmp/x.db" };
    assert.deepEqual(loadConfig(env), {
      ...env,
      PORT: 8080,
      COOKIE_SECURE: true,
    });
  });

  it("reads COOKIE_SECURE as text", () => {
    assert.equal(loadConfig({ COOKIE_SECURE: "false" }).COOKIE_SECURE, false);
    assert.equal(loadConfig({ COOKIE_SECURE: "true" }).COOKIE_SECURE, true);
  });

  const invalid = [
    { PORT: "" },
    { PORT: "abc" },
    { PORT: "0" },
    { PORT: "65536" },
    { PORT: "80.5" },
    { HOST: "" },
    { DATABASE_PATH: "" },
    { COOKIE_SECURE: "" },
    { COOKIE_SECURE: "no" },
  ];
  for (const env of invalid) {
    it(`rejects ${JSON.stringify(env)}`, () => {
      const [name] = Object.keys(env);
      assert.throws(() => loadConfig(env), new RegExp(`${name}`));
    });
  }
});
