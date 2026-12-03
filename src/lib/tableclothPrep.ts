// Tablecloths and setup the staff must prepare before doors open
// (ClickUp 1dfqjx6x0p9). Merges what the booking was sold with the add-on
// invoices billed later, without touching the booking row: bookings.tablecloths
// feeds repricing, revenue and payroll, so add-ons are never written there.

export type TableclothColor = "black" | "white";
export type PrepItemKey = "tablecloths" | "setup_breakdown";

export const TABLECLOTH_COLORS: ReadonlyArray<{ value: TableclothColor; label: string }> = [
  { value: "white", label: "White" },
  { value: "black", label: "Black" },
];

export function normalizeTableclothColor(value: unknown): TableclothColor | null {
  return value === "black" || value === "white" ? value : null;
}

export function tableclothColorLabel(color: string | null | undefined): string {
  const c = normalizeTableclothColor(color);
  return c ? TABLECLOTH_COLORS.find((o) => o.value === c)!.label : "Color not set";
}

export interface TableclothSource {
  tablecloths?: boolean | null;
  tablecloth_quantity?: number | null;
  tablecloth_color?: string | null;
  setup_breakdown?: boolean | null;
}

export interface TableclothLine {
  color: TableclothColor | null;
  quantity: number;
}

export interface PrepCheck {
  item: string;
  done_at: string | null;
  done_by: string | null;
}

export interface PrepItem {
  key: PrepItemKey;
  /** What staff read, e.g. "10 white tablecloths". */
  label: string;
  /** paid = covered by the booking or a paid add-on. pending = only in an unpaid add-on invoice. */
  status: "paid" | "pending";
  /** Pending part shown next to a paid item, e.g. 5 more black still unpaid. */
  pendingNote: string | null;
  done: PrepCheck | null;
}

const qtyOf = (s: TableclothSource) => (s.tablecloths ? Math.max(0, Number(s.tablecloth_quantity) || 0) : 0);

function addTo(lines: TableclothLine[], color: TableclothColor | null, quantity: number, mode: "sum" | "max") {
  if (quantity <= 0) return;
  const line = lines.find((l) => l.color === color);
  if (!line) lines.push({ color, quantity });
  else line.quantity = mode === "sum" ? line.quantity + quantity : Math.max(line.quantity, quantity);
}

/**
 * Paid tablecloths add up (booking + every paid add-on). Pending invoices do
 * NOT add up: the office often sends a second link for the same items (e.g.
 * one with setup, one without) and the guest pays one, so per color we show
 * the largest pending quantity, never the sum.
 */
export function tableclothLines(
  booking: TableclothSource,
  paidAddons: TableclothSource[] = [],
  pendingAddons: TableclothSource[] = [],
): { paid: TableclothLine[]; pending: TableclothLine[] } {
  const paid: TableclothLine[] = [];
  addTo(paid, normalizeTableclothColor(booking.tablecloth_color), qtyOf(booking), "sum");
  for (const a of paidAddons) addTo(paid, normalizeTableclothColor(a.tablecloth_color), qtyOf(a), "sum");

  const pending: TableclothLine[] = [];
  for (const a of pendingAddons) addTo(pending, normalizeTableclothColor(a.tablecloth_color), qtyOf(a), "max");
  return { paid, pending };
}

export function describeTablecloths(lines: TableclothLine[]): string {
  return lines
    .map((l) => {
      const noun = l.quantity === 1 ? "tablecloth" : "tablecloths";
      return l.color ? `${l.quantity} ${l.color} ${noun}` : `${l.quantity} ${noun} (color not set)`;
    })
    .join(" + ");
}

/** The checklist staff see for one booking. Empty when there is nothing to prepare. */
export function buildPrepItems(
  booking: TableclothSource,
  paidAddons: TableclothSource[] = [],
  pendingAddons: TableclothSource[] = [],
  checks: PrepCheck[] = [],
): PrepItem[] {
  const doneFor = (key: PrepItemKey) => checks.find((c) => c.item === key) ?? null;
  const items: PrepItem[] = [];

  const { paid, pending } = tableclothLines(booking, paidAddons, pendingAddons);
  if (paid.length > 0) {
    items.push({
      key: "tablecloths",
      label: describeTablecloths(paid),
      status: "paid",
      pendingNote:
        pending.length > 0
          ? `Another invoice for ${describeTablecloths(pending)} is not paid yet. Set out only the paid ones unless the office says otherwise.`
          : null,
      done: doneFor("tablecloths"),
    });
  } else if (pending.length > 0) {
    items.push({
      key: "tablecloths",
      label: describeTablecloths(pending),
      status: "pending",
      pendingNote: null,
      done: doneFor("tablecloths"),
    });
  }

  const setupPaid = !!booking.setup_breakdown || paidAddons.some((a) => !!a.setup_breakdown);
  const setupPending = !setupPaid && pendingAddons.some((a) => !!a.setup_breakdown);
  if (setupPaid || setupPending) {
    items.push({
      key: "setup_breakdown",
      label: "Setup & breakdown (tables and chairs)",
      status: setupPaid ? "paid" : "pending",
      pendingNote: null,
      done: doneFor("setup_breakdown"),
    });
  }

  return items;
}

/** Shape of get_staff_bookings.prep and of the detail payload: service fields only, never money. */
export interface PrepSources {
  booking?: TableclothSource | null;
  paid_addons?: TableclothSource[] | null;
  pending_addons?: TableclothSource[] | null;
  prep_checks?: PrepCheck[] | null;
}

export function prepItemsFrom(sources: PrepSources | null | undefined): PrepItem[] {
  if (!sources) return [];
  return buildPrepItems(
    sources.booking ?? {},
    sources.paid_addons ?? [],
    sources.pending_addons ?? [],
    sources.prep_checks ?? [],
  );
}

/** Words on the status badge. Pending = guest has not paid; staff ask before setting out. */
export function prepStatusLabel(item: Pick<PrepItem, "status" | "done">): string {
  if (item.done) return "Set out";
  return item.status === "paid" ? "Paid" : "Pending payment: confirm with the office";
}
