import { describe, expect, it } from "vitest";
import { fmt, money, stamp } from "./format";

describe("research value formatting", () => {
  it("keeps absent and invalid observations visible as unavailable", () => {
    expect(fmt(null)).toBe("—");
    expect(fmt("not-a-number")).toBe("—");
    expect(money(undefined)).toBe("—");
  });

  it("uses grouped tabular-style values with bounded precision", () => {
    expect(fmt("1234567.89123", 3)).toBe("1,234,567.891");
    expect(money("0.125")).toBe("$0.13");
  });

  it("labels source timestamps in UTC", () => {
    expect(stamp("2026-11-17T23:00:00")).toContain("UTC");
    expect(stamp("invalid")).toBe("—");
  });
});
