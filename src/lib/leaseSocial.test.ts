import { describe, expect, it } from "vitest";
import { SOCIAL_TIME_OPTIONS, formatSocialDate, formatSocialTime, hashSocialToken, newSocialToken } from "./leaseSocial";

describe("leaseSocial", () => {
  it("offers 48 half-hour slots", () => {
    expect(SOCIAL_TIME_OPTIONS).toHaveLength(48);
    expect(SOCIAL_TIME_OPTIONS[0]).toBe("00:00");
    expect(SOCIAL_TIME_OPTIONS[39]).toBe("19:30");
  });
  it("formats times and dates", () => {
    expect(formatSocialTime("00:30:00")).toBe("12:30 AM");
    expect(formatSocialTime("20:00")).toBe("8:00 PM");
    expect(formatSocialDate("2027-01-02")).toBe("Sat, Jan 2, 2027");
  });
  it("makes tokens the edge function accepts and hashes them like the server", async () => {
    const t = newSocialToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{32,128}$/);
    expect(await hashSocialToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
