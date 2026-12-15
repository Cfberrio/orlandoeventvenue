import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { useCheckFeature } from "@/lib/check-feature";
import { newMoment } from "@/lib/productionSchedule";
import MomentCard from "./MomentCard";

const moment = newMoment("video");

function Harness() {
  const check = useCheckFeature([
    { name: `moment-${moment.id}-title`, ok: false, message: "Please add a short description." },
  ]);
  return (
    <>
      <MomentCard
        index={0}
        total={1}
        moment={moment}
        token="t"
        disabled={false}
        onChange={vi.fn()}
        onMove={vi.fn()}
        onRemove={vi.fn()}
        onUploadingChange={vi.fn()}
        check={check}
      />
      <button type="button" onClick={check.run}>
        Submit
      </button>
    </>
  );
}

describe("MomentCard check feature", () => {
  it("focuses the description, not the type buttons, when it is missing", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(screen.getByLabelText("Description")).toHaveFocus();
    expect(screen.getByText("Please add a short description.")).toBeInTheDocument();
  });
});
