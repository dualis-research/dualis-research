import { describe, expect, it } from "vitest";
import { gapOf, positionReturn, signalWords, tagWord } from "./signal-words";

describe("signal words (Thierry's terms)", () => {
  it("a BUY is an inflection, a SELL a crack", () => {
    expect(signalWords("BUY", "strong")).toBe("Strong BUY");
    expect(signalWords("SELL", "weak")).toBe("Weak SELL");
    expect(signalWords("none", "noise")).toBe("no signal");
  });

  it("the gap is price vs HIS fair value, above or below, and nothing without his number", () => {
    expect(gapOf(17.4, 24)).toEqual({ pct: expect.closeTo(0.275, 3), side: "below" });
    expect(gapOf(30, 24)).toEqual({ pct: expect.closeTo(0.25, 3), side: "above" });
    expect(gapOf(17.4, null)).toBeNull();
    expect(gapOf(null, 24)).toBeNull();
  });

});

describe("position return", () => {

  it("a short's return flips sign; no entry price, no return", () => {
    expect(positionReturn(100, 120, "long")).toBeCloseTo(0.2);
    expect(positionReturn(100, 120, "short")).toBeCloseTo(-0.2);
    expect(positionReturn(null, 120, "long")).toBeNull();
    expect(positionReturn(100, 120, null)).toBeNull();
  });
});

describe("tagWord", () => {
  it("a reversal reads Inflection on the long thesis, Crack on the short one", () => {
    expect(tagWord("reversal", "strong", "long")).toBe("Strong BUY");
    expect(tagWord("reversal", "weak", "short")).toBe("Weak SELL");
    expect(tagWord("continuation", "strong", "long")).toBe("Strong continuation");
    expect(tagWord("noise", "noise", "short")).toBe("Noise");
  });
});
