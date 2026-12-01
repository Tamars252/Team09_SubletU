/**
 * TM09-126: keep the message composer above the on-screen keyboard.
 *
 * On iOS Safari and most Android browsers the keyboard does not shrink the
 * layout viewport, so a screen sized to 100% of the page keeps its bottom
 * edge — and the composer pinned to it — behind the keyboard. The visual
 * viewport (window.visualViewport) is the part of the page actually visible,
 * so the gap between the two is how far the keyboard covers the page.
 */

/**
 * Gaps smaller than this are browser chrome (the URL bar collapsing, a
 * pinch-zoom), not a keyboard. The shortest real keyboards are well over it.
 */
export const KEYBOARD_MIN_PX = 120;

export type ViewportSizes = {
  /** window.innerHeight: the layout viewport. */
  layoutHeight: number;
  /** visualViewport.height: what is really visible. */
  visibleHeight: number;
  /** visualViewport.offsetTop: how far the visible area has scrolled down. */
  visibleOffsetTop: number;
};

/** How many pixels of the page's bottom edge the keyboard is covering. */
export function keyboardInset({
  layoutHeight,
  visibleHeight,
  visibleOffsetTop,
}: ViewportSizes): number {
  const covered = layoutHeight - visibleHeight - visibleOffsetTop;
  return covered >= KEYBOARD_MIN_PX ? Math.round(covered) : 0;
}

/** The slice of the browser's VisualViewport this module uses. */
export type ViewportLike = {
  height: number;
  offsetTop: number;
  addEventListener(type: "resize" | "scroll", listener: () => void): void;
  removeEventListener(type: "resize" | "scroll", listener: () => void): void;
};

/**
 * Reports the keyboard inset now and every time it changes. Returns a function
 * that stops listening. Does nothing where there is no visual viewport (old
 * browsers, tests), so callers don't need to check.
 */
export function watchKeyboardInset(
  viewport: ViewportLike | null | undefined,
  getLayoutHeight: () => number,
  onChange: (inset: number) => void,
): () => void {
  if (!viewport) return () => undefined;

  let last = -1;
  const report = () => {
    const inset = keyboardInset({
      layoutHeight: getLayoutHeight(),
      visibleHeight: viewport.height,
      visibleOffsetTop: viewport.offsetTop,
    });
    if (inset === last) return;
    last = inset;
    onChange(inset);
  };

  viewport.addEventListener("resize", report);
  viewport.addEventListener("scroll", report);
  report();

  return () => {
    viewport.removeEventListener("resize", report);
    viewport.removeEventListener("scroll", report);
  };
}
