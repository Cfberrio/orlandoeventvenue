import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CheckField, CheckSummary, checkSummary, useCheckFeature } from "./check-feature";

const scrolled: string[] = [];

beforeEach(() => {
  scrolled.length = 0;
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
    scrolled.push(this.getAttribute("data-testid") ?? "?");
  });
});
afterEach(cleanup);

function Demo({ onSend }: { onSend: () => void }) {
  const [name, setName] = useState("");
  const [terms, setTerms] = useState(false);
  // Rules are in the opposite order of the page on purpose.
  const check = useCheckFeature([
    { name: "terms", ok: terms, label: "terms", message: "Please check this box." },
    { name: "name", ok: name.trim().length > 1, label: "full name", message: "Please enter your name." },
  ]);
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (check.run()) onSend();
      }}
    >
      <CheckField check={check} name="name" data-testid="name-item">
        <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      </CheckField>
      <CheckField check={check} name="terms" data-testid="terms-item">
        <input type="checkbox" aria-label="Terms" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
      </CheckField>
      <CheckSummary check={check} />
      <button>Send</button>
    </form>
  );
}

const send = () => act(() => void fireEvent.click(screen.getByText("Send")));

describe("check feature", () => {
  it("is quiet until the first tap", () => {
    render(<Demo onSend={vi.fn()} />);
    expect(screen.queryByText("Please enter your name.")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("does not submit, goes to the top missing item and says what is missing", () => {
    const onSend = vi.fn();
    render(<Demo onSend={onSend} />);
    send();
    expect(onSend).not.toHaveBeenCalled();
    expect(scrolled).toEqual(["name-item"]);
    const input = screen.getByLabelText("Name");
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toBe("Please enter your name.");
    expect(screen.getByText("Please check this box.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("2 items left: terms, full name");
  });

  it("clears each message when done, then goes to the next item, then submits", () => {
    const onSend = vi.fn();
    render(<Demo onSend={onSend} />);
    send();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ana" } });
    expect(screen.queryByText("Please enter your name.")).toBeNull();
    expect(screen.getByLabelText("Name").getAttribute("aria-invalid")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("1 item left: terms");
    send();
    expect(scrolled).toEqual(["name-item", "terms-item"]);
    expect(document.activeElement).toBe(screen.getByLabelText("Terms"));
    fireEvent.click(screen.getByLabelText("Terms"));
    expect(screen.getByRole("status").textContent).toBe("");
    send();
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("keeps two forms on one page apart", () => {
    render(
      <>
        <Demo onSend={vi.fn()} />
        <Demo onSend={vi.fn()} />
      </>,
    );
    act(() => void fireEvent.click(screen.getAllByText("Send")[1]));
    expect(document.activeElement).toBe(screen.getAllByLabelText("Name")[1]);
    expect(screen.getAllByText("Please enter your name.")).toHaveLength(1);
  });

  it("focuses the item itself when it only holds a signature canvas", () => {
    function Pad() {
      const check = useCheckFeature([{ name: "sign", ok: false, message: "Please sign in the box." }]);
      return (
        <>
          <CheckField check={check} name="sign" data-testid="sign-item">
            <canvas />
          </CheckField>
          <button onClick={() => check.run()}>Send</button>
        </>
      );
    }
    render(<Pad />);
    send();
    expect(document.activeElement).toBe(screen.getByTestId("sign-item"));
  });

  it("writes the summary in English and Spanish", () => {
    const rules = [{ name: "a", ok: false, message: "", label: "nombre" }];
    expect(checkSummary(rules)).toBe("1 item left: nombre");
    expect(checkSummary(rules, "es")).toBe("Falta 1 dato: nombre");
    const six = ["a", "b", "c", "d", "e", "f"].map((name) => ({ name, ok: false, message: "" }));
    expect(checkSummary(six)).toBe("6 items left: a, b, c and 3 more");
    expect(checkSummary([])).toBeNull();
  });
});
