import { readFileSync } from "node:fs";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { CalendarDays } from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DashboardHeader from "@/components/dashboard/DashboardHeader";
import DashboardShell from "@/components/dashboard/DashboardShell";
import EmailCodeForm from "@/components/auth/EmailCodeForm";
import LesseeDashboard from "@/pages/LesseeDashboard";
import { L } from "@/lib/lesseePortal";
import { LANG_LABEL } from "@/lib/leaseRequest";
import { dashboardName, dashboardTabTitle, useDashboardTitle } from "@/lib/oevDashboard";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
vi.mock("@/lib/leaseRequestCopy", () => ({ useLeaseCopy: () => true }));

// input-otp looks for password-manager badges; jsdom has no layout.
document.elementFromPoint ??= () => null;

const read = (p: string) => readFileSync(p, "utf8");

// 1dfqjx71353: every OEV dashboard is "OEV <Role> Dashboard" on screen and in
// the tab, and Admin, Staff and Lessee share one login page and one header.
describe("OEV dashboard naming", () => {
  it("name and tab title", () => {
    expect(dashboardName("Staff")).toBe("OEV Staff Dashboard");
    expect(dashboardTabTitle(dashboardName("Admin"))).toBe("OEV Admin Dashboard | Orlando Event Venue");
    expect(L.title.en).toBe(dashboardName("Lessee"));
  });

  it("the tab gets its old title back on the way out", () => {
    document.title = "Public site";
    const Page = () => {
      useDashboardTitle("OEV Admin Dashboard");
      return null;
    };
    const { unmount } = render(<Page />);
    expect(document.title).toBe("OEV Admin Dashboard | Orlando Event Venue");
    unmount();
    expect(document.title).toBe("Public site");
  });
});

describe("one login, one header", () => {
  it.each([
    "src/pages/Auth.tsx",
    "src/pages/staff/StaffLogin.tsx",
    "src/pages/LesseeDashboard.tsx",
    "src/pages/app/AppEntry.tsx",
  ])("%s uses the shared login page and sets the tab title", (path) => {
    expect(read(path)).toContain("<DashboardLoginShell");
    expect(read(path)).toContain("useDashboardTitle(");
  });

  it.each(["src/components/admin/AdminLayout.tsx", "src/components/staff/StaffLayout.tsx"])(
    "%s has no header of its own",
    (path) => {
      expect(read(path)).toContain("<DashboardShell");
      expect(read(path)).not.toContain("<header");
    },
  );

  it("the lessee dashboard uses the shared header", () => {
    expect(read("src/pages/LesseeDashboard.tsx")).toContain("<DashboardHeader");
    expect(read("src/pages/LesseeDashboard.tsx")).not.toContain("<header");
  });

  it("the private dashboards load no analytics in index.html or TrackingRoot", () => {
    for (const p of ["admin", "staff", "lessee", "auth", "app"]) {
      expect(read("src/components/tracking/TrackingRoot.tsx")).toContain(`"/${p}"`);
      expect(read("index.html")).toMatch(new RegExp(`\\(admin\\|[a-z|]*\\)`));
      expect(read("index.html").match(/\^\\\/\(([a-z|]+)\)/)?.[1].split("|")).toContain(p);
    }
  });
});

describe("DashboardHeader", () => {
  it("shows the role next to the logo and signs out once", async () => {
    let finish = () => {};
    const onSignOut = vi.fn(() => new Promise<void>((r) => (finish = r)));
    render(<DashboardHeader name="OEV Lessee Dashboard" detail="FCG" onSignOut={onSignOut} />);
    expect(screen.getByRole("heading", { name: "OEV Lessee Dashboard" }).textContent).toBe("Lessee Dashboard");
    expect(screen.getByText("FCG")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Sign Out" }) as HTMLButtonElement;
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onSignOut).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("drops the brand from the Spanish title too", () => {
    render(<DashboardHeader name={L.title.es} onSignOut={() => {}} />);
    expect(screen.getByRole("heading").textContent).toBe("Panel de arrendatarios");
  });
});

describe("DashboardShell", () => {
  it("opens the menu, and closes it with Escape or by picking a page", () => {
    render(
      <MemoryRouter>
        <DashboardShell role="Staff" items={[{ to: "/staff", icon: CalendarDays, label: "My Bookings" }]} onSignOut={() => {}}>
          page
        </DashboardShell>
      </MemoryRouter>,
    );
    const open = screen.getByRole("button", { name: "Open menu" });
    const expanded = () => open.getAttribute("aria-expanded");
    fireEvent.click(open);
    expect(expanded()).toBe("true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(expanded()).toBe("false");
    fireEvent.click(open);
    fireEvent.click(screen.getByText("My Bookings"));
    expect(expanded()).toBe("false");
  });
});

describe("EmailCodeForm", () => {
  const text = {
    email: "Email", emailPlaceholder: "", badEmail: "Bad email", emailLabel: "email", send: "Send", badCode: "Bad code",
    codeLabel: "code", signIn: "Sign In", otherEmail: "Other", resend: "Resend", resendIn: (n: number) => `${n}s`,
  };

  it("checks the email, sends it lowercased, and goes back to the email when the account is refused", async () => {
    const onSend = vi.fn(async () => true);
    const onVerify = vi.fn(async () => "restart" as const);
    render(<EmailCodeForm codeLength={6} text={text} sentHint={(e) => <p>sent {e}</p>} onSend={onSend} onVerify={onVerify} />);
    fireEvent.click(screen.getByText("Send"));
    expect(screen.getByText("Bad email")).toBeTruthy();
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: " Ana@Example.com " } });
    fireEvent.click(screen.getByText("Send"));
    await screen.findByText("sent ana@example.com");
    expect(onSend).toHaveBeenCalledWith("ana@example.com", false);
    fireEvent.click(screen.getByText("Sign In"));
    expect(screen.getByText("Bad code")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "123456" } });
    await waitFor(() => expect(onVerify).toHaveBeenCalledWith("ana@example.com", "123456"));
    await screen.findByLabelText("Email");
  });
});

describe("lessee login", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    invoke.mockReset();
  });

  it("says what is missing, in the language picked, and shows a wrong code", async () => {
    render(<LesseeDashboard />);
    fireEvent.click(screen.getByRole("button", { name: LANG_LABEL.es }));
    expect(document.title).toBe("Panel de arrendatarios OEV | Orlando Event Venue");
    fireEvent.click(screen.getByText(L.sendCode.es));
    expect(screen.getByText(L.badEmail.es)).toBeTruthy();
    expect(invoke).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: LANG_LABEL.en }));
    invoke.mockResolvedValueOnce({ data: { ok: true }, error: null });
    fireEvent.change(screen.getByLabelText(L.email.en), { target: { value: "ana@example.com" } });
    fireEvent.click(screen.getByText(L.sendCode.en));
    await screen.findByText(L.codeTitle.en);

    invoke.mockResolvedValueOnce({ data: { ok: false, state: "wrong_code" }, error: null });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "111111" } });
    await screen.findByText(L.wrongCode.en);
    fireEvent.click(screen.getByRole("button", { name: LANG_LABEL.es }));
    expect(screen.getByText(L.wrongCode.es)).toBeTruthy();
    expect(localStorage.getItem("oev-lessee-session")).toBeNull();
  });
});
