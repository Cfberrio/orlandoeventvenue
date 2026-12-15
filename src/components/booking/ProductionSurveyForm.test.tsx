import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import ProductionSurveyForm from "./ProductionSurveyForm";
import { emptyProductionSurvey, type ProductionSurvey } from "@/lib/productionSurvey";
import { useCheckFeature } from "@/lib/check-feature";

function Harness({ onValue, runCheck = false }: { onValue: (s: ProductionSurvey) => void; runCheck?: boolean }) {
  const [s, setS] = useState(emptyProductionSurvey());
  const check = useCheckFeature([
    { name: "surveyAcknowledgement", ok: !!s.acknowledgedAt, message: "Please check this box to continue." },
  ]);
  return (
    <>
    <ProductionSurveyForm
      value={s}
      check={check}
      onChange={(patch) =>
        setS((prev) => {
          const next = { ...prev, ...patch };
          onValue(next);
          return next;
        })
      }
    />
    {runCheck && <button onClick={() => check.run()}>Check</button>}
    </>
  );
}

describe("ProductionSurveyForm", () => {
  it("shows Q4 (platform) only once the client picks streaming", () => {
    render(<Harness onValue={vi.fn()} />);
    expect(screen.queryByText(/If streaming, where\?/)).toBeNull();
    fireEvent.click(screen.getByLabelText("Live stream only"));
    expect(screen.getByText(/If streaming, where\?/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Recording only"));
    expect(screen.queryByText(/If streaming, where\?/)).toBeNull();
  });

  it("asks for text when Other is chosen", () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    fireEvent.click(screen.getAllByLabelText("Other")[0]);
    fireEvent.change(screen.getByLabelText("What kind of event is it? (other)"), { target: { value: "Gala" } });
    expect(onValue.mock.lastCall?.[0]).toMatchObject({ eventKind: "other", eventKindOther: "Gala" });
  });

  it("records the price acknowledgement with a timestamp", () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onValue.mock.lastCall?.[0].acknowledgedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onValue.mock.lastCall?.[0].acknowledgedAt).toBeNull();
  });

  it("keeps every answer when several change before a re-render", () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    fireEvent.click(screen.getByLabelText("Under 50"));
    fireEvent.click(screen.getByLabelText("2 cameras (adds a camera operator, extra cost)"));
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onValue.mock.lastCall?.[0]).toMatchObject({ guests: "under_50", cameras: "2" });
    expect(onValue.mock.lastCall?.[0].acknowledgedAt).toBeTruthy();
  });

  it("shows the error when the box is required but unchecked", () => {
    render(<Harness onValue={vi.fn()} runCheck />);
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    expect(screen.getByText("Please check this box to continue.")).toBeInTheDocument();
  });
});
