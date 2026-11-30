/**
 * TM09-123: a horizontal drag on the card must not turn into the browser's
 * back gesture, but a vertical scroll must still scroll.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HORIZONTAL_INTENT_PX, isHorizontalDrag } from "../src/lib/deck.ts";

describe("isHorizontalDrag", () => {
  it("is false for a tap or a tiny wobble", () => {
    assert.equal(isHorizontalDrag(0, 0), false);
    assert.equal(isHorizontalDrag(HORIZONTAL_INTENT_PX, 0), false);
  });

  it("is true once a mostly sideways drag passes the intent distance", () => {
    assert.equal(isHorizontalDrag(HORIZONTAL_INTENT_PX + 1, 2), true);
    assert.equal(isHorizontalDrag(-40, 10), true);
  });

  it("is false for a vertical drag, so scrolling still works", () => {
    assert.equal(isHorizontalDrag(10, 60), false);
    assert.equal(isHorizontalDrag(-12, -30), false);
  });

  it("is false for a perfect diagonal", () => {
    assert.equal(isHorizontalDrag(30, 30), false);
  });
});
