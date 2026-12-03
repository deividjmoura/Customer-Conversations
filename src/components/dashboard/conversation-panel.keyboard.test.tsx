import { describe, expect, it } from "vitest";
import { getKeyboardAwareScrollPadding, getVisualViewportKeyboardInset } from "./conversation-panel";

describe("mobile composer visual viewport inset", () => {
  it("returns the obscured keyboard height when the visual viewport shrinks", () => {
    expect(getVisualViewportKeyboardInset(800, 480, 0)).toBe(320);
  });

  it("accounts for a visual viewport shifted by browser chrome or scrolling", () => {
    expect(getVisualViewportKeyboardInset(800, 500, 20)).toBe(280);
  });

  it("never returns a negative offset when the keyboard is closed", () => {
    expect(getVisualViewportKeyboardInset(800, 820, 0)).toBe(0);
  });
});

describe("keyboard-aware message history", () => {
  it("adds the keyboard inset to the history scroll area while the composer is lifted", () => {
    expect(getKeyboardAwareScrollPadding(300)).toBe("calc(9rem + 300px)");
  });

  it("keeps the normal responsive padding when the keyboard is closed", () => {
    expect(getKeyboardAwareScrollPadding(0)).toBeUndefined();
  });
});
