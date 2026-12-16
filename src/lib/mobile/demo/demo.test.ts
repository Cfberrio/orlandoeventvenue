import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { createDemoAwareFetch, demoRoleFromToken, demoSignedUrl } from "./demoBackend";
import { buildDemoTables } from "./demoData";
import { isDemoLogin } from "./demoLogin";
import { fetchAdminPipeline } from "@/hooks/useAdminPipeline";
import { resolveAppRole } from "@/lib/appEntry";
import { orlandoToday } from "@/lib/orlandoDay";

const token = (app_metadata: unknown) =>
  ["h", btoa(JSON.stringify({ sub: "u1", app_metadata })), "s"].join(".");

const client = (app_metadata: unknown, real = vi.fn(async () => new Response("[]", { status: 200 }))) => {
  const db = createClient("https://demo.test", "anon", {
    global: { fetch: createDemoAwareFetch(real as never), headers: { Authorization: `Bearer ${token(app_metadata)}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { db, real };
};

vi.mock("@/integrations/supabase/client", () => {
  const holder: { db?: unknown } = {};
  return {
    holder,
    supabase: new Proxy({}, { get: (_t, k) => (holder.db as Record<string | symbol, unknown>)[k] }),
  };
});

describe("who is a demo account", () => {
  it("only an app_review flag in app_metadata counts", () => {
    expect(demoRoleFromToken(token({ app_review: "staff" }))).toBe("staff");
    expect(demoRoleFromToken(token({ app_review: "admin" }))).toBe("admin");
    expect(demoRoleFromToken(token({ provider: "email" }))).toBeNull();
    expect(demoRoleFromToken(token({ app_review: true }))).toBeNull();
    expect(demoRoleFromToken(["h", btoa(JSON.stringify({ user_metadata: { app_review: "admin" } })), "s"].join("."))).toBeNull();
    expect(demoRoleFromToken("sb_publishable_abc")).toBeNull();
    expect(demoRoleFromToken(null)).toBeNull();
  });

  it("the fixed code is offered only in the app and only to the demo emails", () => {
    expect(isDemoLogin("appreview-staff@orlandoeventvenue.org", true)).toBe(true);
    expect(isDemoLogin("appreview-staff@orlandoeventvenue.org", false)).toBe(false);
    expect(isDemoLogin("admin@orlandoeventvenue.org", true)).toBe(false);
  });
});

describe("routing of requests", () => {
  it("a real account's requests reach the server untouched", async () => {
    const { db, real } = client({ provider: "email" });
    await db.from("bookings").select("*");
    await db.rpc("get_staff_bookings");
    expect(real).toHaveBeenCalledTimes(2);
  });

  it("no demo read or write ever reaches the server", async () => {
    const { db, real } = client({ app_review: "admin" });
    await db.from("bookings").select("*");
    await db.from("bookings").update({ full_name: "x" }).eq("id", "1");
    await db.from("bookings").delete().eq("id", "1");
    await db.from("some_table").insert({ a: 1 });
    await db.rpc("has_role", { _role: "admin" });
    await db.functions.invoke("cancel-booking", { body: {} });
    await db.storage.from("cleaning-media").list();
    expect(real).not.toHaveBeenCalled();
  });

  it("auth still goes to the server", async () => {
    const { db, real } = client({ app_review: "staff" });
    await db.auth.signInWithPassword({ email: "a@b.co", password: "x" });
    expect(real).toHaveBeenCalled();
  });

  it("refuses what it does not know, with a readable reason", async () => {
    const { db } = client({ app_review: "admin" });
    const { error } = await db.rpc("admin_close_event", {});
    expect(error?.message).toBe("Not available in the demo account.");
  });
});

describe("after a demo session", () => {
  it("a request without a user token is refused, sign-in codes pass, a real account lifts it", async () => {
    const real = vi.fn(async () => new Response("[]", { status: 200 }));
    const f = createDemoAwareFetch(real as never);
    const call = (path: string, bearer: string) => f(`https://demo.test${path}`, { headers: { Authorization: `Bearer ${bearer}` } });
    const anon = ["h", btoa(JSON.stringify({ role: "anon" })), "s"].join(".");
    await call("/rest/v1/bookings", anon);
    expect(real).toHaveBeenCalledTimes(1);
    await call("/rest/v1/bookings", token({ app_review: "admin" }));
    expect((await call("/rest/v1/bookings", anon)).status).toBe(400);
    expect(real).toHaveBeenCalledTimes(1);
    await call("/functions/v1/staff-login-code", anon);
    await call("/rest/v1/bookings", token({ provider: "email" }));
    await call("/rest/v1/bookings", anon);
    expect(real).toHaveBeenCalledTimes(4);
  });
});

describe("sign-in of the demo accounts", () => {
  it("each lands on its own side of the app", async () => {
    const mod = (await import("@/integrations/supabase/client")) as unknown as { holder: { db: unknown } };
    mod.holder.db = client({ app_review: "staff" }).db;
    expect(await resolveAppRole("u1")).toBe("staff");
    mod.holder.db = client({ app_review: "admin" }).db;
    expect(await resolveAppRole("u1")).toBe("admin");
  });
});

describe("demo staff", () => {
  it("is staff and not admin, and sees only own bookings without money", async () => {
    const { db } = client({ app_review: "staff" });
    expect((await db.rpc("has_role", { _role: "admin" })).data).toBe(false);
    const { data } = await db.rpc("get_staff_bookings");
    expect(data.length).toBeGreaterThan(4);
    const dates = data.map((b: { event_date: string }) => b.event_date);
    expect(dates).toEqual([...dates].sort());
    const { data: detail } = await db.rpc("get_staff_booking_detail", { p_booking_id: data[0].booking_id });
    expect(detail.team.some((t: { is_me: boolean }) => t.is_me)).toBe(true);
  });

  it("accepts an assignment and the list reflects it", async () => {
    const { db } = client({ app_review: "staff" });
    type Row = { assignment_id: string; response_status: string };
    const pending = ((await db.rpc("get_staff_bookings")).data as Row[]).find((b) => b.response_status === "pending")!;
    await db.rpc("staff_respond_to_assignment", { p_assignment_id: pending.assignment_id, p_response: "accepted" });
    const after = ((await db.rpc("get_staff_bookings")).data as Row[]).find((b) => b.assignment_id === pending.assignment_id);
    expect(after?.response_status).toBe("accepted");
  });
});

describe("demo office", () => {
  it("the real pipeline query runs against the demo set", async () => {
    const { db } = client({ app_review: "admin" });
    const mod = (await import("@/integrations/supabase/client")) as unknown as { holder: { db: unknown } };
    mod.holder.db = db;
    const rows = await fetchAdminPipeline(orlandoToday());
    expect(rows).toHaveLength(9);
    expect(rows.some((r) => r.alerts.length > 0)).toBe(true);
    expect(rows.some((r) => r.alerts.length === 0)).toBe(true);
  });

  it("embeds, filters and single() behave like PostgREST", async () => {
    const { db } = client({ app_review: "admin" });
    const { data: rows } = await db.from("booking_staff_assignments").select("*, staff_member:staff_members!fk(*), bookings(full_name)").not("booking_id", "is", null).limit(1);
    expect(rows![0].staff_member.full_name).toBe("Jordan Ellis");
    expect(rows![0].bookings.full_name).toBe("Avery Collins");
    expect((await db.from("bookings").select("*").eq("id", "nope").single()).error?.code).toBe("PGRST116");
    expect((await db.from("bookings").select("*").eq("id", "nope").maybeSingle()).data).toBeNull();
    const { data: made } = await db.from("invoices").insert({ title: "T", amount: 5 }).select().single();
    expect(made.invoice_number).toMatch(/^INV-DEMO/);
  });
});

describe("demo office actions", () => {
  beforeEach(() => sessionStorage.clear());

  it("cancel survives the page reload the screen does", async () => {
    const { db } = client({ app_review: "admin" });
    const { data: b } = await db.from("bookings").select("id").eq("reservation_number", "OEV-DEMO03").single();
    expect((await db.functions.invoke("cancel-booking", { body: { booking_id: b!.id } })).data.ok).toBe(true);
    const reloaded = client({ app_review: "admin" }).db;
    expect((await reloaded.from("bookings").select("lifecycle_status").eq("id", b!.id).single()).data!.lifecycle_status).toBe("cancelled");
  });

  it("a booking becomes ready when its last person accepts", async () => {
    const { db } = client({ app_review: "admin" });
    const { data: b } = await db.from("bookings").select("id").eq("reservation_number", "OEV-DEMO03").single();
    const before = (await db.rpc("booking_readiness", { p_booking_id: b!.id })).data;
    expect(before).toMatchObject({ ready: false, staff_total: 1, staff_accepted: 0 });
    const { data: a } = await db.from("booking_staff_assignments").select("id").eq("booking_id", b!.id).single();
    await db.rpc("admin_record_staff_response", { p_assignment_id: a!.id, p_response: "accepted" });
    expect((await db.rpc("booking_readiness", { p_booking_id: b!.id })).data).toMatchObject({ ready: true, lifecycle_status: "pre_event_ready" });
  });

  it("creates a blocking booking and records a payment", async () => {
    const { db } = client({ app_review: "admin" });
    const p = { kind: "external", booking_type: "hourly", dates: [orlandoToday()], start_time: "10:00", end_time: "12:00", client_name: "Pat Lane", total_amount: 300 };
    const { data } = await db.rpc("admin_create_blocking_booking", { p });
    const row = (await db.from("bookings").select("*").eq("id", data.booking_ids[0]).single()).data!;
    expect(row).toMatchObject({ full_name: "Pat Lane", total_amount: 300, booking_origin: "external" });
    const due = (await db.from("bookings").select("id").eq("reservation_number", "OEV-DEMO07").single()).data!;
    await db.rpc("admin_record_payment", { p_booking_id: due.id, p_kind: "deposit", p_paid_at: "2026-01-01" });
    expect((await db.from("bookings").select("payment_status").eq("id", due.id).single()).data!.payment_status).toBe("deposit_paid");
  });

  it("an unsupported function explains itself", async () => {
    const { db } = client({ app_review: "admin" });
    const { data, error } = await db.functions.invoke("update-booking-services", { body: {} });
    expect(error).toBeNull();
    expect(data).toMatchObject({ ok: false, message: "Not available in the demo account." });
  });

  it("the sample license shows without a server file", () => {
    expect(demoSignedUrl("driver-licenses", "oev-demo/1")).toMatch(/^data:image/);
    expect(demoSignedUrl("driver-licenses", "real/file.jpg")).toBeNull();
  });
});

describe("demo records", () => {
  it("contain only fictional contacts", () => {
    const text = JSON.stringify(buildDemoTables(new Date()));
    const emails: string[] = text.match(/[\w.+-]+@[\w.-]+/g) ?? [];
    expect(emails.every((e) => e.endsWith("@example.com") || e.startsWith("appreview-"))).toBe(true);
    const phones: string[] = text.match(/\(\d{3}\) \d{3}-\d{4}/g) ?? [];
    expect(phones.length).toBeGreaterThan(5);
    expect(phones.every((p) => p.includes("555-01"))).toBe(true);
  });
});
