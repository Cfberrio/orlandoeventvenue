// E-6 (86e40ach2): validation for the pay override form; the database
// (admin_set_assignment_pay) enforces the same rules.
// 2026-11-30: + "hourly" (the assignment's own rate per hour, optional label).

import { validateHourlyRate } from "@/lib/staffingRoles";

export type PayMode = "computed" | "override" | "excluded" | "hourly";

export function validatePayOverride(input: {
  mode: PayMode;
  amount: string;
  reason: string;
  rate?: string;
  label?: string;
}): string | null {
  if (input.mode === "computed") return null;
  if (input.mode === "hourly") return validateHourlyRate(input.rate ?? "", input.label ?? "");
  if (!input.reason.trim()) return "Say why the pay is changed";
  if (input.mode === "override") {
    const n = Number(input.amount);
    if (input.amount.trim() === "" || !Number.isFinite(n) || n < 0) return "Enter the agreed amount";
    if (n > 10000) return "Amount must be $10,000 or less";
  }
  if ((input.label ?? "").trim().length > 80) return "Label must be 80 characters or less";
  return null;
}

export function payModeOf(row: { pay_override_mode?: string | null } | null | undefined): PayMode {
  const m = row?.pay_override_mode;
  return m === "override" || m === "excluded" || m === "hourly" ? m : "computed";
}

/** Arguments for admin_set_assignment_pay. */
export function payRpcArgs(
  assignmentId: string,
  input: { mode: PayMode; amount: string; reason: string; rate?: string; label?: string },
) {
  const label = (input.label ?? "").trim();
  return {
    p_assignment_id: assignmentId,
    p_mode: input.mode,
    p_amount: input.mode === "override" ? Number(input.amount) : null,
    p_reason: input.mode === "computed" || !input.reason.trim() ? null : input.reason.trim(),
    p_rate: input.mode === "hourly" ? Number(input.rate) : null,
    p_label: (input.mode === "hourly" || input.mode === "override") && label ? label : null,
  };
}
