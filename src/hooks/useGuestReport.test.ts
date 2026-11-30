import { describe, it, expect, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { guestReportErrorMessage } from "./useGuestReport";

describe("guestReportErrorMessage", () => {
  it("explains a report sent before the window opens", () => {
    expect(guestReportErrorMessage("report_window_not_open")).toMatch(/one hour before your reservation ends/);
  });
  it("explains a report sent after the 6h window", () => {
    expect(guestReportErrorMessage("report_window_closed")).toMatch(/6 hours after/);
  });
  it("falls back to a retry message", () => {
    expect(guestReportErrorMessage("boom")).toMatch(/try again/);
    expect(guestReportErrorMessage(undefined)).toMatch(/try again/);
  });
});
