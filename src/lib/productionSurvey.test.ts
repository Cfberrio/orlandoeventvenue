import { describe, expect, it } from "vitest";
import {
  SURVEY_QUESTIONS,
  answerText,
  blankQuestions,
  emptyProductionSurvey,
  formatTime12,
  isAcknowledged,
  normalizeProductionSurvey,
  normalizeReview,
  reviewError,
  surveyFlags,
  surveyForBooking,
  type ProductionSurvey,
} from "./productionSurvey";

const full = (patch: Partial<ProductionSurvey> = {}): ProductionSurvey => ({
  ...emptyProductionSurvey(),
  eventKind: "conference",
  guests: "50_100",
  need: "both",
  platform: "zoom",
  onStage: "1",
  movement: "stay",
  cameras: "1",
  music: "no",
  screens: "laptop",
  startTime: "14:00",
  ownTechnician: "no",
  notes: "",
  acknowledgedAt: "2026-12-07T15:00:00.000Z",
  ...patch,
});

describe("survey questions", () => {
  it("are the 12 questions of the task, numbered in order, in both languages", () => {
    expect(SURVEY_QUESTIONS.map((q) => q.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (const q of SURVEY_QUESTIONS) {
      expect(q.label.en).toBeTruthy();
      expect(q.label.es).toBeTruthy();
      for (const o of q.options ?? []) {
        expect(o.label.en).toBeTruthy();
        expect(o.label.es).toBeTruthy();
      }
    }
  });
});

describe("normalizeProductionSurvey", () => {
  it("returns null for anything that is not an object", () => {
    expect(normalizeProductionSurvey(null)).toBeNull();
    expect(normalizeProductionSurvey("x")).toBeNull();
    expect(normalizeProductionSurvey([1])).toBeNull();
  });

  it("drops unknown keys and unknown choice values, caps text", () => {
    const s = normalizeProductionSurvey({
      eventKind: "rave",
      cameras: "2",
      evil: "<script>",
      notes: "x".repeat(5000),
      startTime: "25:99",
    })!;
    expect(s.eventKind).toBe("");
    expect(s.cameras).toBe("2");
    expect("evil" in s).toBe(false);
    expect(s.notes.length).toBe(1000);
    expect(s.startTime).toBe("");
  });

  it("clears the platform when the client is not streaming", () => {
    const s = normalizeProductionSurvey(full({ need: "recording", platform: "zoom" }))!;
    expect(s.platform).toBe("");
  });

  it("keeps 'Other' text only when Other is chosen", () => {
    expect(normalizeProductionSurvey(full({ eventKind: "panel", eventKindOther: "Gala" }))!.eventKindOther).toBe("");
    expect(normalizeProductionSurvey(full({ eventKind: "other", eventKindOther: " Gala " }))!.eventKindOther).toBe("Gala");
  });
});

describe("surveyForBooking", () => {
  it("saves the survey only for the workshop package", () => {
    expect(surveyForBooking("workshop", full())).not.toBeNull();
    expect(surveyForBooking("basic", full())).toBeNull();
    expect(surveyForBooking("none", full())).toBeNull();
    expect(surveyForBooking(undefined, full())).toBeNull();
  });
});

describe("isAcknowledged", () => {
  it("needs the checkbox time", () => {
    expect(isAcknowledged(full())).toBe(true);
    expect(isAcknowledged(full({ acknowledgedAt: null }))).toBe(false);
    expect(isAcknowledged(undefined)).toBe(false);
  });
});

describe("blankQuestions", () => {
  it("is empty for a complete survey; Q12 is never blank", () => {
    expect(blankQuestions(full())).toEqual([]);
  });

  it("skips Q4 when not streaming and flags 'Other' with no text", () => {
    const s = full({ need: "recording", platform: "", eventKind: "other", eventKindOther: "" });
    expect(blankQuestions(s).map((q) => q.number)).toEqual([1]);
  });

  it("lists every unanswered question for an empty survey", () => {
    expect(blankQuestions(emptyProductionSurvey()).map((q) => q.number)).toEqual([1, 2, 3, 5, 6, 7, 8, 9, 10, 11]);
  });
});

describe("surveyFlags", () => {
  it("flags nothing for a calm afternoon event", () => {
    expect(surveyFlags(full(), "es")).toEqual([]);
  });

  it("flags the task's risky answers, in order", () => {
    const s = full({ music: "stream", cameras: "2", onStage: "3_plus", movement: "walk", startTime: "09:30" });
    const codes = surveyFlags(s, "es").map((f) => f.code);
    expect(codes).toEqual(["stream_music", "two_cameras", "busy_stage", "early_start"]);
    const es = surveyFlags(s, "es").map((f) => f.text).join(" | ");
    expect(es).toContain("transmisión");
    expect(es).toContain("9:30 AM");
  });

  it("flags walking alone, or 3+ alone", () => {
    expect(surveyFlags(full({ movement: "walk" }), "en").map((f) => f.code)).toEqual(["busy_stage"]);
    expect(surveyFlags(full({ onStage: "3_plus" }), "en").map((f) => f.code)).toEqual(["busy_stage"]);
  });

  it("does not flag room-only music or a noon start", () => {
    expect(surveyFlags(full({ music: "room", startTime: "12:00" }), "en")).toEqual([]);
  });

  it("lists blank answers with their numbers", () => {
    const flags = surveyFlags(full({ cameras: "", screens: "" }), "en");
    expect(flags[flags.length - 1]).toEqual({ code: "blank", text: "Not answered: Q7, Q9" });
  });
});

describe("answerText", () => {
  const q = (n: number) => SURVEY_QUESTIONS[n - 1];
  it("shows the label in the requested language, with Other text", () => {
    const s = full({ eventKind: "other", eventKindOther: "Gala" });
    expect(answerText(s, q(1), "es")).toBe("Otro: Gala");
    expect(answerText(s, q(7), "en")).toBe("1 camera (one wide shot)");
    expect(answerText(s, q(10), "en")).toBe("2:00 PM");
    expect(answerText(full({ need: "recording" }), q(4), "es")).toBe("No aplica (sin transmisión)");
    expect(answerText(full({ guests: "" }), q(2), "es")).toBe("Sin responder");
  });
});

describe("formatTime12", () => {
  it("formats midnight and noon", () => {
    expect(formatTime12("00:05")).toBe("12:05 AM");
    expect(formatTime12("12:00")).toBe("12:00 PM");
  });
});

describe("reviewError", () => {
  it("requires a decision", () => {
    expect(reviewError({ decision: "", reason: "", costPerHour: "" })).toMatch(/Elija/);
  });
  it("requires a reason to say no", () => {
    expect(reviewError({ decision: "cannot_do", reason: "  ", costPerHour: "" }, "en")).toMatch(/why/);
    expect(reviewError({ decision: "cannot_do", reason: "No audio console", costPerHour: "" })).toBeNull();
  });
  it("requires a sane cost per hour to say yes", () => {
    expect(reviewError({ decision: "can_do", reason: "", costPerHour: "" })).toMatch(/costo/);
    expect(reviewError({ decision: "can_do", reason: "", costPerHour: "-5" })).toMatch(/entre/);
    expect(reviewError({ decision: "can_do", reason: "", costPerHour: "abc" })).toMatch(/entre/);
    expect(reviewError({ decision: "can_do", reason: "", costPerHour: "75" })).toBeNull();
  });
});

describe("normalizeReview", () => {
  it("reads the RPC/table shape and rejects junk", () => {
    expect(normalizeReview(null)).toBeNull();
    expect(normalizeReview({ decision: "maybe" })).toBeNull();
    expect(
      normalizeReview({ decision: "can_do", cost_per_hour: "75.50", reason: null, reviewed_at: "t", reviewed_by: "Pablo" }),
    ).toEqual({ decision: "can_do", cost_per_hour: 75.5, reason: null, reviewed_at: "t", reviewed_by: "Pablo" });
  });
});
