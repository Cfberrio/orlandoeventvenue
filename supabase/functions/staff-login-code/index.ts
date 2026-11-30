// staff-login-code — emails a one-time login code (the OEV Ops one login).
// Serves both the office account and staff; the name stays for the deployed
// endpoint the web login already calls.
//
// Public at the gateway (verify_jwt = false): the caller is not signed in yet.
// Flow:
//   1. Rate-limit by IP and by email (both fail closed).
//   1b. Admin wins: if the email is the admin account (user_roles 'admin',
//      get_admin_login_user_id), the code is generated for that account and
//      mailed to the business Gmail (ADMIN_CODE_INBOX), never to the typed
//      address (decision D1 = B). The password keeps working as backup.
//   2. Otherwise look the email up in staff_members. Unknown or inactive emails get the
//      same 200 response as real ones, so the endpoint does not reveal who is
//      on staff, and nothing is created or sent.
//   3. Make sure an Auth user exists (admin API bypasses "Disable sign-up",
//      which stays on so nobody can self-register) and link it to the
//      staff_members row through user_id.
//   4. Generate the code with auth.admin.generateLink (it does NOT send mail)
//      and send it ourselves over the OEV Gmail SMTP using the shared email
//      design system, so it looks like every other OEV email.
//
// The browser then calls supabase.auth.verifyOtp({ email, token, type: "email" })
// or, from the email button, verifyOtp({ token_hash, type: "email" }).
//
// Signed-in staff get read access only (is_active_staff policies); they are
// deliberately not given the 'staff' role in user_roles. See
// supabase/migrations/20261130120000_staff_otp_login.sql.
//
// Known, accepted risks (6-person staff, reviewed 2026-11-30):
//   * each request issues a fresh code and voids the previous one, so someone
//     who knows a staff email can void codes up to EMAIL_LIMIT times per window;
//   * unknown emails answer faster than real ones (no SMTP), a timing hint
//     about who is on staff.
// Admin branch (2026-11-30): whoever reads the business Gmail can open the
// dashboard, so that inbox must have 2FA. Someone who knows the admin@
// address can void the admin's codes the same way (EMAIL_LIMIT); the password
// login is the fallback.
// While Gmail SMTP or generateLink fails, real accounts get a 500 and unknown
// emails a 200, which tells them apart. Accepted: it only happens during an
// outage, and answering 200 would tell a real user "sent" when nothing went.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { claimRateSlot, clientIp } from "../_shared/rate-limit.ts";
import { sanitizeForSmtp } from "../_shared/email-layout.ts";
import {
  ADMIN_CODE_INBOX,
  STAFF_CODE_LENGTH,
  adminLoginLink,
  buildAdminLoginEmail,
  buildStaffLoginEmail,
  normalizeStaffEmail,
  staffLoginLink,
  type StaffLoginEmail,
} from "../_shared/staff-login.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const IP_LIMIT = { bucket: "staff_login_code_ip", max: 10, windowSeconds: 15 * 60 };
const EMAIL_LIMIT = { bucket: "staff_login_code_email", max: 5, windowSeconds: 15 * 60 };

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Same body for "sent" and "not on staff": the caller cannot tell them apart.
const ACCEPTED = { ok: true };

class EmailNotConfigured extends Error {}

/** Sends one login email over the OEV Gmail SMTP. Throws when it was not sent. */
async function sendLoginEmail(to: string, message: StaffLoginEmail): Promise<void> {
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!gmailUser || !gmailPassword) throw new EmailNotConfigured();

  const client = new SMTPClient({
    connection: {
      hostname: "smtp.gmail.com",
      port: 465,
      tls: true,
      auth: { username: gmailUser, password: gmailPassword },
    },
  });
  try {
    await client.send({
      from: `Orlando Event Venue <${gmailUser}>`,
      to,
      subject: message.subject,
      content: message.text,
      html: sanitizeForSmtp(message.html),
    });
  } finally {
    // A close failure after a successful send must not report "not sent".
    try {
      await client.close();
    } catch (closeErr) {
      console.warn("[staff-login-code] SMTP close failed after send:", closeErr);
    }
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json(405, { ok: false, error: "method_not_allowed" });
  }

  let payload: { email?: unknown };
  try {
    payload = await req.json();
  } catch {
    return json(400, { ok: false, error: "invalid_body" });
  }

  const email = normalizeStaffEmail(payload?.email);
  if (!email) {
    return json(400, { ok: false, error: "invalid_email" });
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // public_rate_slots.ip is free text; the email bucket keys on the address.
  if (!(await claimRateSlot(admin, clientIp(req), IP_LIMIT))) {
    return json(429, { ok: false, error: "rate_limited" });
  }
  if (!(await claimRateSlot(admin, email.slice(0, 64), EMAIL_LIMIT))) {
    return json(429, { ok: false, error: "rate_limited" });
  }

  try {
    // 1b. Admin account: code to the business Gmail. Checked before
    // generateLink, which would create an auth user for an unknown email.
    const { data: adminUserId, error: adminLookupError } = await admin.rpc("get_admin_login_user_id", {
      p_email: email,
    });
    if (adminLookupError) {
      console.error("[staff-login-code] admin lookup failed:", adminLookupError);
      return json(500, { ok: false, error: "lookup_failed" });
    }
    if (adminUserId) {
      const { data: adminLink, error: adminLinkError } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email,
      });
      const adminOtp = adminLink?.properties?.email_otp;
      const adminTokenHash = adminLink?.properties?.hashed_token;
      if (adminLinkError || !adminOtp || !adminTokenHash || adminLink?.user?.id !== adminUserId) {
        console.error("[staff-login-code] admin generateLink failed:", adminLinkError ?? "missing properties or user mismatch");
        return json(500, { ok: false, error: "code_failed" });
      }
      await sendLoginEmail(
        ADMIN_CODE_INBOX,
        buildAdminLoginEmail({ accountEmail: email, code: adminOtp, link: adminLoginLink(adminTokenHash) }),
      );
      console.log("[staff-login-code] admin code sent to the business inbox");
      return json(200, ACCEPTED);
    }

    const { data: staff, error: staffError } = await admin
      .from("staff_members")
      .select("id, full_name, email, is_active, user_id")
      // staff_members.email is stored lowercased (0 exceptions on 2026-11-30);
      // eq, not ilike, so "_" and "%" in an address are not wildcards.
      .eq("email", email)
      .eq("is_active", true)
      .maybeSingle();

    if (staffError) {
      console.error("[staff-login-code] staff lookup failed:", staffError);
      return json(500, { ok: false, error: "lookup_failed" });
    }
    if (!staff) {
      console.log("[staff-login-code] no active staff member for submitted email");
      return json(200, ACCEPTED);
    }

    // 3. Auth user. createUser fails with email_exists when it is already there.
    const { error: createError } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: staff.full_name, staff_member_id: staff.id },
    });
    if (createError) {
      const code = (createError as { code?: string }).code;
      const exists = code === "email_exists" || /already (been )?registered|already exists/i.test(createError.message);
      if (!exists) {
        console.error("[staff-login-code] createUser failed:", createError);
        return json(500, { ok: false, error: "user_create_failed" });
      }
    }

    // 4. Code + hashed token. generateLink never sends an email itself.
    const { data: link, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email,
    });
    const otp = link?.properties?.email_otp;
    const tokenHash = link?.properties?.hashed_token;
    const userId = link?.user?.id;
    if (linkError || !otp || !tokenHash || !userId) {
      console.error("[staff-login-code] generateLink failed:", linkError ?? "missing properties");
      return json(500, { ok: false, error: "code_failed" });
    }
    if (otp.length !== STAFF_CODE_LENGTH) {
      // Auth "Email OTP length" changed: the login screen has the wrong number
      // of boxes. Still send (the email button works); fix STAFF_CODE_LENGTH.
      console.error(
        `[staff-login-code] OTP length ${otp.length} != STAFF_CODE_LENGTH ${STAFF_CODE_LENGTH}; update the login screen`,
      );
    }

    // An account that holds any user_roles row (admin) must never be opened
    // by an emailed code: that would be a passwordless way into the dashboard.
    const { data: roles, error: rolesError } = await admin
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);
    if (rolesError) {
      console.error("[staff-login-code] role check failed:", rolesError);
      return json(500, { ok: false, error: "lookup_failed" });
    }
    if ((roles ?? []).length > 0) {
      console.warn("[staff-login-code] refused: email belongs to a dashboard account", staff.id);
      return json(200, ACCEPTED);
    }

    if (staff.user_id !== userId) {
      // user_id is UNIQUE. If another row still points at this auth user
      // (email moved to a new staff row), release it first or the link
      // would fail on every login.
      const { error: releaseError } = await admin
        .from("staff_members")
        .update({ user_id: null })
        .eq("user_id", userId)
        .neq("id", staff.id);
      if (releaseError) {
        console.error("[staff-login-code] releasing old user_id link failed:", releaseError);
        return json(500, { ok: false, error: "link_failed" });
      }
      const { error: linkStaffError } = await admin
        .from("staff_members")
        .update({ user_id: userId })
        .eq("id", staff.id);
      if (linkStaffError) {
        console.error("[staff-login-code] linking staff_members.user_id failed:", linkStaffError);
        return json(500, { ok: false, error: "link_failed" });
      }
    }

    await sendLoginEmail(
      staff.email,
      buildStaffLoginEmail({
        fullName: staff.full_name,
        code: otp,
        link: staffLoginLink(tokenHash),
      }),
    );

    console.log("[staff-login-code] code sent to staff member", staff.id);
    return json(200, ACCEPTED);
  } catch (err) {
    if (err instanceof EmailNotConfigured) {
      console.error("[staff-login-code] Gmail credentials not configured");
      return json(500, { ok: false, error: "email_not_configured" });
    }
    console.error("[staff-login-code] unexpected error:", err);
    return json(500, { ok: false, error: "send_failed" });
  }
});
