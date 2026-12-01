/**
 * TM09-126: the decisions behind keeping the message composer in view when the
 * on-screen keyboard opens.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { KEYBOARD_MIN_PX, keyboardInset, watchKeyboardInset } from "../src/lib/keyboard.ts";
import type { ViewportLike } from "../src/lib/keyboard.ts";

/** A visual viewport the test can resize, with the listeners it was given. */
function fakeViewport(height: number, offsetTop = 0) {
  const listeners = new Map<string, Set<() => void>>();
  const viewport: ViewportLike = {
    height,
    offsetTop,
    addEventListener(type, listener) {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
  };
  const fire = (type: "resize" | "scroll") => listeners.get(type)?.forEach((l) => l());
  const count = () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
  return { viewport, fire, count };
}

describe("keyboardInset", () => {
  it("is 0 when the whole page is visible", () => {
    assert.equal(keyboardInset({ layoutHeight: 800, visibleHeight: 800, visibleOffsetTop: 0 }), 0);
  });

  it("is the height the keyboard covers", () => {
    assert.equal(keyboardInset({ layoutHeight: 800, visibleHeight: 480, visibleOffsetTop: 0 }), 320);
  });

  it("allows for the visible area having scrolled down", () => {
    // iOS slides the visual viewport down when it brings the focused field up.
    assert.equal(keyboardInset({ layoutHeight: 800, visibleHeight: 480, visibleOffsetTop: 100 }), 220);
  });

  it("treats a collapsing URL bar as no keyboard", () => {
    const urlBar = KEYBOARD_MIN_PX - 1;
    assert.equal(
      keyboardInset({ layoutHeight: 800, visibleHeight: 800 - urlBar, visibleOffsetTop: 0 }),
      0,
    );
  });

  it("counts a gap exactly at the threshold as a keyboard", () => {
    assert.equal(
      keyboardInset({ layoutHeight: 800, visibleHeight: 800 - KEYBOARD_MIN_PX, visibleOffsetTop: 0 }),
      KEYBOARD_MIN_PX,
    );
  });

  it("never goes negative when the page is zoomed in", () => {
    assert.equal(keyboardInset({ layoutHeight: 800, visibleHeight: 900, visibleOffsetTop: 0 }), 0);
  });

  it("rounds fractional pixel sizes", () => {
    assert.equal(keyboardInset({ layoutHeight: 800, visibleHeight: 479.6, visibleOffsetTop: 0 }), 320);
  });
});

describe("watchKeyboardInset", () => {
  it("reports the current inset straight away", () => {
    const { viewport } = fakeViewport(480);
    const seen: number[] = [];
    watchKeyboardInset(viewport, () => 800, (inset) => seen.push(inset));
    assert.deepEqual(seen, [320]);
  });

  it("reports when the keyboard opens and closes", () => {
    const { viewport, fire } = fakeViewport(800);
    const seen: number[] = [];
    watchKeyboardInset(viewport, () => 800, (inset) => seen.push(inset));

    viewport.height = 470;
    fire("resize");
    viewport.height = 800;
    fire("resize");

    assert.deepEqual(seen, [0, 330, 0]);
  });

  it("stays quiet while the inset is unchanged", () => {
    const { viewport, fire } = fakeViewport(480);
    const seen: number[] = [];
    watchKeyboardInset(viewport, () => 800, (inset) => seen.push(inset));

    fire("resize");
    fire("scroll");

    assert.deepEqual(seen, [320]);
  });

  it("follows the visual viewport scrolling", () => {
    const { viewport, fire } = fakeViewport(480);
    const seen: number[] = [];
    watchKeyboardInset(viewport, () => 800, (inset) => seen.push(inset));

    viewport.offsetTop = 100;
    fire("scroll");

    assert.deepEqual(seen, [320, 220]);
  });

  it("stops listening when asked", () => {
    const { viewport, fire, count } = fakeViewport(800);
    const seen: number[] = [];
    const stop = watchKeyboardInset(viewport, () => 800, (inset) => seen.push(inset));
    assert.equal(count(), 2);

    stop();
    viewport.height = 400;
    fire("resize");

    assert.equal(count(), 0);
    assert.deepEqual(seen, [0]);
  });

  it("does nothing without a visual viewport", () => {
    const seen: number[] = [];
    const stop = watchKeyboardInset(undefined, () => 800, (inset) => seen.push(inset));
    stop();
    assert.deepEqual(seen, []);
  });
});
