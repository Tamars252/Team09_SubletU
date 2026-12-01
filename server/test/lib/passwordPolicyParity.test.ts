/**
 * TM09-135: the browser and the server apply the same password policy.
 *
 * web/src/auth/passwordPolicy.ts is a copy of server/src/lib/passwordPolicy.ts
 * so the form can explain a rejection before anything is sent. If the copies
 * drifted, the form would accept passwords the server refuses (or the other
 * way round), which is exactly the confusion the form is there to prevent.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomInt } from "node:crypto";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import * as server from "../../src/lib/passwordPolicy.ts";
import * as web from "../../../web/src/auth/passwordPolicy.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const MARKER = "export const MIN_PASSWORD_LENGTH";

function bodyOf(file: string): string {
  const text = fs.readFileSync(path.join(ROOT, file), "utf8");
  const at = text.indexOf(MARKER);
  assert.ok(at > 0, `${file} contains ${MARKER}`);
  return text.slice(at);
}

describe("password policy parity", () => {
  it("keeps the two copies identical below their header comments", () => {
    assert.equal(
      bodyOf("web/src/auth/passwordPolicy.ts"),
      bodyOf("server/src/lib/passwordPolicy.ts"),
      "copy server/src/lib/passwordPolicy.ts below its header into the web copy",
    );
  });

  it("exports the same limits and blocklist", () => {
    assert.equal(web.MIN_PASSWORD_LENGTH, server.MIN_PASSWORD_LENGTH);
    assert.equal(web.MAX_PASSWORD_LENGTH, server.MAX_PASSWORD_LENGTH);
    assert.deepEqual(web.COMMON_PASSWORDS, server.COMMON_PASSWORDS);
  });

  it("gives the same verdict and message on fixed and generated passwords", () => {
    const context = { email: "maya.okafor@syr.edu", name: "Maya Okafor" };
    const fixed = [
      "", "short", "tangerine kayak", "passwordpassword", "P@ssw0rd!P@ssw0rd!",
      "MayaOkafor123456", "123456789012345", "crème brûlée at noon", "🏠🔑🌙🌲🚲🎒📚🎧🍎🚌",
      "x".repeat(201),
    ];
    const chars = "aeiouxyz AEIOU0123456789!@#$é🏠";
    const generated = Array.from({ length: 500 }, () =>
      Array.from({ length: randomInt(8, 30) }, () => [...chars][randomInt([...chars].length)]).join(""),
    );
    for (const password of [...fixed, ...generated]) {
      const verdict = server.checkPassword(password, context);
      assert.equal(web.checkPassword(password, context), verdict, password);
      if (verdict) assert.equal(web.passwordProblemMessage(verdict), server.passwordProblemMessage(verdict));
    }
  });
});
