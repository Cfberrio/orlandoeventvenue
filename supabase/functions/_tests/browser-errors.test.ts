import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GLOBAL_ERROR_MIN_OCCURRENCES, browserErrorIssue, isAlertWorthy } from "../_shared/browser-errors.ts";

const row = (over: Partial<Parameters<typeof browserErrorIssue>[0][number]> = {}) => ({
  source: "query",
  message: "[staff-bookings] Cannot read properties of undefined (reading 'rest')",
  path: "/staff/schedule",
  occurrences: 3,
  last_seen: "2026-12-03T15:00:00Z",
  ...over,
});

describe("browserErrorIssue", () => {
  it("is silent with no errors", () => {
    expect(browserErrorIssue([])).toBeNull();
  });

  it("would have flagged the 11/30 staff portal outage as HIGH", () => {
    const issue = browserErrorIssue([row()])!;
    expect(issue.type).toBe("browser_errors");
    expect(issue.severity).toBe("HIGH");
    expect(issue.count).toBe(1);
    expect(issue.description).toContain("1 distinct error (3 occurrences)");
    expect(issue.failed_jobs[0]).toMatchObject({ reservation_number: "/staff/schedule", attempts: 3, function_name: "browser" });
  });

  it("lists the most frequent first and at most 10", () => {
    const rows = Array.from({ length: 15 }, (_, i) => row({ message: `e${i}`, occurrences: i + 1 }));
    const issue = browserErrorIssue(rows)!;
    expect(issue.failed_jobs).toHaveLength(10);
    expect(issue.failed_jobs[0].error_message).toBe("e14");
    expect(issue.count).toBe(15);
  });

  it("our own code paths alert on the first occurrence; global noise needs repeats", () => {
    expect(isAlertWorthy({ source: "query", occurrences: 1 })).toBe(true);
    expect(isAlertWorthy({ source: "render", occurrences: 1 })).toBe(true);
    expect(isAlertWorthy({ source: "mutation", occurrences: 1 })).toBe(true);
    expect(isAlertWorthy({ source: "window", occurrences: GLOBAL_ERROR_MIN_OCCURRENCES - 1 })).toBe(false);
    expect(isAlertWorthy({ source: "promise", occurrences: GLOBAL_ERROR_MIN_OCCURRENCES })).toBe(true);
    expect(browserErrorIssue([row({ source: "window", occurrences: 1 })])).toBeNull();
  });

  it("a flood of frequent window errors cannot push a query failure off the list", () => {
    const noise = Array.from({ length: 12 }, (_, i) => row({ source: "window", message: `n${i}`, occurrences: 999 }));
    const issue = browserErrorIssue([...noise, row({ occurrences: 1 })])!;
    expect(issue.failed_jobs[0].job_type).toContain("browser query");
  });

  it("escapes untrusted text before it reaches the HTML email", () => {
    const issue = browserErrorIssue([row({ message: '<img src=x onerror="a">', path: "/<b>" })])!;
    expect(issue.failed_jobs[0].error_message).toBe("&lt;img src=x onerror=&quot;a&quot;&gt;");
    expect(issue.failed_jobs[0].reservation_number).toBe("/&lt;b&gt;");
  });
});

describe("client_errors migration", () => {
  const sql = readFileSync("supabase/migrations/20261203200000_client_errors.sql", "utf8");

  it("browsers write only through the SECURITY DEFINER function", () => {
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/REVOKE ALL ON public\.client_errors FROM anon, authenticated/);
    expect(sql).not.toMatch(/CREATE POLICY/i);
    expect(sql).toMatch(/SECURITY DEFINER/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.log_client_error\(text, text, text, text, text\) TO anon, authenticated/);
  });

  it("caps input size and rows per day", () => {
    expect(sql).toMatch(/left\(coalesce\(nullif\(trim\(p_message\), ''\), '\(no message\)'\), 500\)/);
    expect(sql).toMatch(/AND source = v_source\) >= 300 THEN/);
  });

  it("stores the path without query string, booking ids or invoice numbers", () => {
    expect(sql).toMatch(/split_part\(split_part\(coalesce\(p_path, ''\), '\?', 1\), '#', 1\)/);
    expect(sql).toContain("':id', 'g'");
    expect(sql).toContain("'/pay/:invoice'");
  });
});

describe("daily-health-check wiring", () => {
  const src = readFileSync("supabase/functions/daily-health-check/index.ts", "utf8");
  it("reads client_errors, alerts, and prunes old rows", () => {
    expect(src).toContain('from("client_errors")');
    expect(src).toContain("browserErrorIssue(");
    expect(src).toContain('.delete().lt("last_seen", retentionCutoff)');
  });
});
