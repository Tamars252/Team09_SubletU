/**
 * TM09-120 AC1: app.ts exports the Express app; index.ts only listens.
 *
 * The split is what lets every route test in test/routes/ drive the real
 * middleware stack on an ephemeral port against a throwaway database. These
 * tests keep it that way: they fail if routing, middleware or a second
 * listen() creeps into the entry point, or if app.ts starts binding a port.
 */
import "./helpers/env.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { api, startTestServer } from "./helpers/http.ts";
import type { TestServer } from "./helpers/http.ts";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");

/** Every .ts file under src/, relative to it. */
function sourceFiles(dir = SRC): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".ts") ? [path.relative(SRC, full)] : [];
  });
}

/** The module specifiers a file imports. */
function importsOf(file: string): string[] {
  const text = fs.readFileSync(path.join(SRC, file), "utf8");
  return [...text.matchAll(/^import[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1]);
}

describe("the app/index split", () => {
  it("app.ts exports a factory that builds the app without binding a port", () => {
    const app = createApp();
    assert.equal(typeof app, "function", "an Express app is a request handler");
    assert.equal(typeof app.listen, "function");
    // A second call builds a second, independent app: nothing is cached at
    // module level that a test could leak into the next one.
    assert.notEqual(createApp(), app);
  });

  it("index.ts is the only file that calls listen()", () => {
    const callers = sourceFiles().filter((file) =>
      /\.listen\(/.test(fs.readFileSync(path.join(SRC, file), "utf8")),
    );
    assert.deepEqual(callers, ["index.ts"]);
  });

  it("index.ts builds nothing itself: it imports the app, the config and the database only", () => {
    assert.deepEqual(importsOf("index.ts").sort(), ["./app.ts", "./config.ts", "./db.ts"]);
    const text = fs.readFileSync(path.join(SRC, "index.ts"), "utf8");
    assert.doesNotMatch(text, /\.(use|get|post|put|patch|delete)\(/, "no routes or middleware");
  });

  it("app.ts mounts every router", () => {
    const routers = importsOf("app.ts").filter((spec) => spec.startsWith("./routes/"));
    const onDisk = sourceFiles()
      .filter((file) => file.startsWith(`routes${path.sep}`))
      .map((file) => `./${file.split(path.sep).join("/")}`);
    assert.deepEqual(routers.sort(), [...new Set(onDisk)].sort());
  });
});

describe("what the app itself answers", () => {
  let server: TestServer;

  before(async () => {
    server = await startTestServer();
  });

  after(async () => {
    await server.close();
  });

  it("serves the health check from the test database", async () => {
    const res = await api(server, "GET", "/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.service, "subletu-api");
    assert.equal(typeof res.body.activeListings, "number");
  });

  it("answers an unknown API route with a JSON 404, not the web app", async () => {
    const res = await api(server, "GET", "/api/no-such-thing");
    assert.equal(res.status, 404);
    assert.equal(res.body.error, "No route for GET /api/no-such-thing");
  });

  it("answers a body that is not JSON with a 400 instead of a 500", async () => {
    const res = await fetch(`${server.url}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{ not json",
    });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "Request body is not valid JSON" });
  });
});
