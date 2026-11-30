import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import StaffPackageCard from "./StaffPackageCard";
import { formatClock } from "@/lib/staffPortal";
import type { StaffPaidAddon } from "@/lib/staffBooking";

const base = {
  package: "none",
  package_start_time: null,
  package_end_time: null,
  setup_breakdown: false,
  tablecloths: false,
  tablecloth_quantity: 0,
  bar_package: "none",
  bar_package_label: null,
  bar_guest_count: null,
};

const addon = (over: Partial<StaffPaidAddon>): StaffPaidAddon => ({
  package: "none", package_start_time: null, package_end_time: null, setup_breakdown: false,
  tablecloths: false, tablecloth_quantity: 0, bar_package: "none", bar_package_label: null,
  bar_guest_count: null, paid_at: "2026-11-01T00:00:00Z", ...over,
});

describe("StaffPackageCard", () => {
  it("says plainly when there is no package", () => {
    render(<StaffPackageCard booking={base} />);
    expect(screen.getByText(/No production package/)).toBeInTheDocument();
  });

  it("explains what an LED package includes (Basic + LED), with hours and no prices", () => {
    render(<StaffPackageCard booking={{ ...base, package: "led", package_start_time: "18:00:00", package_end_time: "22:00:00" }} />);
    expect(screen.getByText("LED Wall Package")).toBeInTheDocument();
    expect(screen.getByText("Microphones")).toBeInTheDocument();
    expect(screen.getByText(/Stage LED Wall Screen/)).toBeInTheDocument();
    expect(screen.queryByText("Streaming Tech")).not.toBeInTheDocument();
    expect(screen.getByText("6:00 PM – 10:00 PM")).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });

  it("shows a package bought later by a paid add-on invoice", () => {
    render(<StaffPackageCard booking={base} paidAddons={[addon({ package: "basic", package_start_time: "19:00", package_end_time: "21:00" })]} />);
    expect(screen.getByText("Basic A/V Package")).toBeInTheDocument();
    expect(screen.getByText("Projectors")).toBeInTheDocument();
    expect(screen.getByText("7:00 PM – 9:00 PM")).toBeInTheDocument();
  });

  it("labels a lower-tier extra window when tiers are mixed", () => {
    render(
      <StaffPackageCard
        booking={{ ...base, package: "workshop", package_start_time: "17:00:00", package_end_time: "19:00:00" }}
        paidAddons={[addon({ package: "basic", package_start_time: "19:00", package_end_time: "21:00" })]}
      />,
    );
    expect(screen.getByText("Workshop/Streaming Package")).toBeInTheDocument();
    expect(screen.getByText("Basic")).toBeInTheDocument();
  });
});

describe("formatClock", () => {
  it("formats 24h times", () => {
    expect(formatClock("00:30:00")).toBe("12:30 AM");
    expect(formatClock("12:00")).toBe("12:00 PM");
    expect(formatClock("23:05:00")).toBe("11:05 PM");
    expect(formatClock(null)).toBeNull();
  });
});
