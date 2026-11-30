// E-2 (ClickUp 86e40ach2): what the booking page shows for each service comes
// from the catalog (venue_pricing) the office edits on the admin Pricing page.
// The hardcoded text is only a fallback for when the catalog could not load.

export interface CatalogRow {
  item_key: string;
  label: string;
  description?: string | null;
  is_active?: boolean;
}

export const DEFAULT_SERVICE_TEXT: Record<string, { label: string; description: string }> = {
  package_basic: {
    label: "Basic Package",
    description: "Includes: AV System, Microphones, Speakers, Projectors, Tech Assistant",
  },
  package_led: {
    label: "LED Package",
    description: "Includes Basic + Stage LED Wall (for presentations/immersive experiences)",
  },
  package_workshop: {
    label: "Workshop Package",
    description: "Includes LED + Streaming Equipment + Streaming Tech (for streaming/recording/VC)",
  },
  setup_breakdown: {
    label: "Setup & Breakdown of Chairs/Tables",
    description: "We'll handle all furniture setup and breakdown for your event",
  },
  tablecloth_rental: {
    label: "Tablecloth Rental",
    description: "Professional tablecloths for your event (max 10)",
  },
};

function row(rows: CatalogRow[] | null | undefined, key: string): CatalogRow | undefined {
  return (rows ?? []).find((r) => r.item_key === key && r.is_active !== false);
}

/** Label for a service: catalog first, default text second, the key last. */
export function serviceLabel(rows: CatalogRow[] | null | undefined, key: string): string {
  const label = row(rows, key)?.label?.trim();
  return label || DEFAULT_SERVICE_TEXT[key]?.label || key;
}

export function serviceDescription(rows: CatalogRow[] | null | undefined, key: string): string {
  const d = row(rows, key)?.description?.trim();
  return d || DEFAULT_SERVICE_TEXT[key]?.description || "";
}

/**
 * Whether the guest may pick a service. `rows` are the ACTIVE catalog rows.
 * With no rows at all (catalog failed to load) every service is shown, as
 * before; create-checkout still refuses anything that is turned off.
 */
export function isServiceOffered(rows: CatalogRow[] | null | undefined, key: string): boolean {
  if (!rows || rows.length === 0) return true;
  return !!row(rows, key);
}
