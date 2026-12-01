/**
 * TM09-153 AC1: the filter sheet stacks above its backdrop.
 *
 * Stacking is CSS, so this reads the stylesheet: the sheet and its backdrop
 * share one isolated layer, the layer sits above the header and tab bar, and
 * inside it the sheet outranks the backdrop. Components must wrap both in it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const css = readFileSync(new URL("../src/styles/theme.css", import.meta.url), "utf8");

/** The declarations of the first `selector { … }` rule, as a map. */
function rule(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(match, `no rule for ${selector}`);
  const out: Record<string, string> = {};
  for (const line of match[1].split(";")) {
    const [key, ...rest] = line.split(":");
    if (key.trim() && rest.length) out[key.trim()] = rest.join(":").trim();
  }
  return out;
}

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("sheet layering", () => {
  it("puts the layer above the header and the tab bar", () => {
    const layer = Number(rule(".sheet-layer")["z-index"]);
    assert.ok(layer > Number(rule(".header")["z-index"]));
    assert.ok(layer > Number(rule(".nav")["z-index"]));
  });

  it("isolates the layer so nothing outside can reorder its children", () => {
    assert.equal(rule(".sheet-layer").isolation, "isolate");
  });

  it("stacks the sheet above its backdrop", () => {
    assert.ok(Number(rule(".sheet")["z-index"]) > Number(rule(".sheet-backdrop")["z-index"]));
  });

  it("wraps both sheets in the layer", () => {
    for (const file of ["../src/components/FilterSheet.tsx", "../src/components/ContactHostSheet.tsx"]) {
      assert.match(read(file), /className="sheet-layer"/, file);
    }
  });
});

describe("Post button", () => {
  it("is in the top bar, not the tab bar", () => {
    assert.match(read("../src/components/AppShell.tsx"), /to=\{POST_PATH\}/);
    assert.doesNotMatch(read("../src/components/BottomNav.tsx"), /POST_PATH/);
  });
});
