import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ContactPoliciesStep from "./ContactPoliciesStep";
import { CONTACT_STEP_MESSAGES as MSG } from "@/lib/contactStepMissing";
import type { BookingFormData } from "@/pages/Book";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: { warning: vi.fn() } }));

const SIGNATURE = "data:image/png;base64,AAAA";

// Everything required filled in; company and beer & wine left empty on purpose.
const complete: Partial<BookingFormData> = {
  fullName: "Jane Doe",
  email: "jane@example.com",
  phone: "(407) 555-1234",
  agreeToRules: true,
  agreeToSms: true,
  initials: "JD",
  signerName: "Jane Doe",
  signature: SIGNATURE,
  licenseFrontPath: "front/abc.jpg",
};

const scrollTo = vi.fn();

beforeEach(() => {
  scrollTo.mockClear();
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

function setup(data: Partial<BookingFormData>) {
  const onNext = vi.fn();
  const updateData = vi.fn();
  render(<ContactPoliciesStep data={data} updateData={updateData} onNext={onNext} onBack={vi.fn()} />);
  const proceed = screen.getByRole("button", { name: /proceed to payment/i });
  return { onNext, updateData, proceed };
}

describe("ContactPoliciesStep: Proceed with missing items", () => {
  const cases: Array<[string, Partial<BookingFormData>, string, "input" | "checkbox" | "none"]> = [
    ["fullName", { fullName: "", signerName: "Jane Doe" }, MSG.fullName, "input"],
    ["email", { email: "" }, MSG.email, "input"],
    ["phone", { phone: "(407) 55" }, MSG.phone, "input"],
    ["agreeToRules", { agreeToRules: false }, MSG.agreeToRules, "checkbox"],
    ["agreeToSms", { agreeToSms: false }, MSG.agreeToSms, "checkbox"],
    ["initials", { initials: "" }, MSG.initials, "input"],
    ["signerName", { signerName: " " }, MSG.signerName, "input"],
    ["signature", { signature: "" }, MSG.signature, "none"],
    ["license", { licenseFrontPath: undefined }, MSG.license, "none"],
  ];

  it.each(cases)("missing %s: scrolls to it, shows the message, does not proceed", async (_name, override, message, focusKind) => {
    const { onNext, proceed } = setup({ ...complete, ...override });
    fireEvent.click(proceed);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(onNext).not.toHaveBeenCalled();

    const active = document.activeElement as HTMLElement;
    if (focusKind === "input") expect(active.tagName).toBe("INPUT");
    if (focusKind === "checkbox") expect(active.getAttribute("role")).toBe("checkbox");
    if (focusKind === "none") expect(active.tagName).toBe("DIV"); // the item wrapper, no keyboard
  });

  it("with several missing, goes to the first one top to bottom, then the next", async () => {
    const { proceed } = setup({ ...complete, agreeToRules: false, signature: "", licenseFrontPath: undefined });
    fireEvent.click(proceed);
    await screen.findByText(MSG.agreeToRules);
    expect(document.activeElement?.getAttribute("role")).toBe("checkbox");
    expect(screen.getByText(/3 items left: venue rules checkbox, signature, driver's license/)).toBeInTheDocument();

    // fix the first one: its message clears and the summary shrinks
    fireEvent.click(screen.getByRole("checkbox", { name: /venue rules/i }));
    await waitFor(() => expect(screen.queryByText(MSG.agreeToRules)).not.toBeInTheDocument());
    expect(screen.getByText(/2 items left: signature, driver's license/)).toBeInTheDocument();

    // next tap goes to the signature pad
    fireEvent.click(proceed);
    await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(2));
    expect((document.activeElement as HTMLElement).textContent).toContain("Signature");
  });

  it("clears a text field's message as soon as it is fixed", async () => {
    const { proceed } = setup({ ...complete, initials: "" });
    fireEvent.click(proceed);
    await screen.findByText(MSG.initials);
    fireEvent.change(screen.getByPlaceholderText("e.g., JD"), { target: { value: "jd" } });
    await waitFor(() => expect(screen.queryByText(MSG.initials)).not.toBeInTheDocument());
  });

  it("optional company never blocks", async () => {
    const { onNext, updateData, proceed } = setup(complete);
    fireEvent.click(proceed);
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
    expect(scrollTo).not.toHaveBeenCalled();
    expect(updateData).toHaveBeenCalledWith(expect.objectContaining({ company: "" }));
  });

  it("states the bring-your-own alcohol rule and has no beer & wine box (1dfqjx6yzpd)", () => {
    setup(complete);
    expect(
      screen.getByText(
        "Alcohol: You're welcome to bring your own beer, wine or liquor. If alcohol is served at your event, an Orlando Event Venue bartender must serve it: $99/hour, 2-hour minimum, booked with your reservation. Guests must be 21 or older to drink. Serving alcohol without an OEV bartender carries a $500 fee.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Beer & Wine Service/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No outside alcohol/)).not.toBeInTheDocument();
  });
});
