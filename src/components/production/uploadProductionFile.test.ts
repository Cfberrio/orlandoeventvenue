import { describe, expect, it } from "vitest";
import { isTooLargeResponse } from "./uploadProductionFile";

describe("isTooLargeResponse", () => {
  it("treats HTTP 413 as too large", () => {
    expect(isTooLargeResponse(413, "")).toBe(true);
  });

  it("reads Storage's 400 with statusCode 413 in the body", () => {
    expect(isTooLargeResponse(400, '{"statusCode":"413","error":"Payload too large","message":"The object exceeded the maximum allowed size"}')).toBe(true);
  });

  it("does not flag other failures or successes", () => {
    expect(isTooLargeResponse(400, '{"statusCode":"403","error":"Unauthorized"}')).toBe(false);
    expect(isTooLargeResponse(500, "")).toBe(false);
    expect(isTooLargeResponse(200, "payload too large")).toBe(false);
  });
});
