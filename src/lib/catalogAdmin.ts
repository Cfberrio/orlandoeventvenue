// E-2 (ClickUp 86e40ach2): client-side mirror of admin_update_catalog_item's
// checks, so the office sees the problem before saving. The database function
// is the authority.

/** Every booking needs these; turning one off would block every checkout. */
export const REQUIRED_CATALOG_KEYS = new Set([
  "hourly_rate",
  "daily_rate",
  "cleaning_fee",
  "deposit_percentage",
  "processing_fee",
]);

export interface CatalogForm {
  item_key: string;
  label: string;
  description: string;
  price: string;
  extra_fee: string;
  is_active: boolean;
  sort_order: string;
}

const MONEY_RE = /^\d+(\.\d{1,2})?$/;

/** null when the form can be saved; otherwise the reason. */
export function catalogSaveError(f: CatalogForm): string | null {
  const label = f.label.trim();
  if (!label) return "Label is required";
  if (label.length > 120) return "Label is too long (120 characters max)";
  if (f.description.trim().length > 500) return "Description is too long (500 characters max)";
  const price = f.price.trim();
  if (!MONEY_RE.test(price)) return "Price must be a number with at most 2 decimals";
  const p = Number(price);
  if (p > 100000) return "Price is too high";
  const extra = (f.extra_fee || "0").trim();
  if (!MONEY_RE.test(extra)) return "Extra fee must be a number with at most 2 decimals";
  if (!/^\d+$/.test((f.sort_order || "0").trim())) return "Sort order must be a whole number (0 or more)";
  if (f.item_key === "deposit_percentage" && (p < 1 || p > 100)) return "Deposit percentage must be between 1 and 100";
  if (f.item_key === "processing_fee" && p > 10) return "Processing fee must be 10% or less";
  if (!f.is_active && REQUIRED_CATALOG_KEYS.has(f.item_key)) {
    return "Every booking needs this item; change its price instead of turning it off";
  }
  return null;
}
