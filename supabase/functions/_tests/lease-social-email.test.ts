import { describe, expect, it } from "vitest";
import { buildSocialDecisionEmail, greetingNames, socialWhen } from "../_shared/lease-social-email";

const row = {
  event_date: "2027-01-02",
  start_time: "20:00:00",
  end_time: "01:00:00",
  ends_next_day: true,
  event_name: "Monthly <Social>",
  expected_guests: 60,
  decision_note: null as string | null,
};

describe("lease social decision email", () => {
  it("names the first names of every contact once", () => {
    expect(greetingNames(["Delia Madera", "Raúl Smill"])).toEqual("Delia and Raúl");
    expect(greetingNames(["Delia Madera", "Delia M"])).toEqual("Delia");
    expect(greetingNames([])).toEqual("there");
  });

  it("shows overnight times as next day", () => {
    expect(socialWhen(row)).toEqual("Saturday, January 2, 2027, 8:00 PM to 1:00 AM (next day)");
  });

  it("approved says confirmed and on the calendar", () => {
    const e = buildSocialDecisionEmail("approved", row, ["Delia Madera"]);
    expect(e.subject).toEqual("Your Social Is Confirmed: Monthly <Social>, Saturday, January 2, 2027");
    expect(e.text).toContain("on the venue calendar");
    expect(e.html).toContain("Confirmed");
  });

  it("declined says nothing was added and asks for a new request", () => {
    const e = buildSocialDecisionEmail("declined", { ...row, decision_note: "Private event <b>that night</b>" }, ["Raúl"]);
    expect(e.subject.startsWith("We Can't Host This Social")).toBe(true);
    expect(e.text).toContain("nothing was added to the calendar");
    expect(e.text).toContain("Note from Luis: Private event <b>that night</b>");
    expect(e.html).toContain("Private event &lt;b&gt;that night&lt;/b&gt;");
  });

  it("escapes the event name in html", () => {
    const e = buildSocialDecisionEmail("cancelled", row, ["Raúl"]);
    expect(e.html).toContain("Monthly &lt;Social&gt;");
    expect(e.html).not.toContain("Monthly <Social>");
  });
});
