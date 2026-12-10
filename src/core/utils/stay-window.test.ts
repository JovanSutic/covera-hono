import { describe, expect, it } from "vitest";
import { effectiveCheckIn, hasCheckInPassed } from "./stay-window";

const CHECK_IN = new Date("2026-12-10T15:00:00.000Z");

describe("effectiveCheckIn", () => {
  it("uses the plain check-in when there is no alternative", () => {
    expect(effectiveCheckIn({ checkInDatetime: CHECK_IN }).toISOString()).toBe(
      CHECK_IN.toISOString(),
    );
  });

  it("prefers the alternative when one is set", () => {
    const alternative = new Date("2026-12-10T11:00:00.000Z");

    expect(
      effectiveCheckIn({
        checkInDatetime: CHECK_IN,
        alternativeCheckInDatetime: alternative,
      }).toISOString(),
    ).toBe(alternative.toISOString());
  });

  it("falls through an empty-string alternative rather than reading epoch 0", () => {
    expect(
      effectiveCheckIn({
        checkInDatetime: CHECK_IN,
        alternativeCheckInDatetime: "",
      }).toISOString(),
    ).toBe(CHECK_IN.toISOString());
  });

  it("accepts an ISO string as well as a Date", () => {
    expect(
      effectiveCheckIn({ checkInDatetime: CHECK_IN.toISOString() }).toISOString(),
    ).toBe(CHECK_IN.toISOString());
  });
});

describe("hasCheckInPassed", () => {
  it("is false one millisecond before check-in", () => {
    expect(
      hasCheckInPassed(
        { checkInDatetime: CHECK_IN },
        new Date(CHECK_IN.getTime() - 1),
      ),
    ).toBe(false);
  });

  it("is true AT check-in, not after it", () => {
    expect(hasCheckInPassed({ checkInDatetime: CHECK_IN }, CHECK_IN)).toBe(true);
  });
});
