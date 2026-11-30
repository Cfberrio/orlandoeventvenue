// Production package catalog — single source for the public site (AddonsSection)
// and the staff view in the OEV Ops app. Packages do not change per booking,
// so no snapshot is stored; the booking only keeps the package key.

export type PackageKey = "basic" | "led" | "workshop";

export interface ProductionPackage {
  key: PackageKey;
  /** usePricing item key, so an admin-edited label still wins on the site. */
  pricingKey: "package_basic" | "package_led" | "package_workshop";
  defaultName: string;
  /** Bullet list shown on the public site (marketing order, "Includes X +"). */
  features: string[];
  /** What this package adds on top of the lower tier, for the staff view. */
  adds: string[];
}

export const PRODUCTION_PACKAGES: readonly ProductionPackage[] = [
  {
    key: "basic",
    pricingKey: "package_basic",
    defaultName: "Basic A/V Package",
    features: ["AV System", "Microphones", "Speakers", "Projectors", "Tech Assistant"],
    adds: ["AV System", "Microphones", "Speakers", "Projectors", "Tech Assistant"],
  },
  {
    key: "led",
    pricingKey: "package_led",
    defaultName: "LED Wall Package",
    features: ["Includes Basic +", "Stage LED Wall Screen", "For presentations", "Immersive environments"],
    adds: ["Stage LED Wall Screen (presentations, immersive environments)"],
  },
  {
    key: "workshop",
    pricingKey: "package_workshop",
    defaultName: "Workshop/Streaming Package",
    features: ["Includes Basic & LED +", "Streaming Equipment", "Streaming Tech", "Live streaming & recording", "Virtual conferencing"],
    adds: ["Streaming Equipment", "Streaming Tech", "Live streaming & recording", "Virtual conferencing"],
  },
] as const;

const TIER: Record<string, number> = { none: 0, basic: 1, led: 2, workshop: 3 };

export function isPackageKey(value: unknown): value is PackageKey {
  return value === "basic" || value === "led" || value === "workshop";
}

export function getPackage(key: unknown): ProductionPackage | null {
  return PRODUCTION_PACKAGES.find((p) => p.key === key) ?? null;
}

/** Everything a package includes, lower tiers first (LED = Basic + LED). */
export function packageIncludes(key: unknown): string[] {
  const tier = TIER[String(key)] ?? 0;
  return PRODUCTION_PACKAGES.filter((p) => TIER[p.key] <= tier).flatMap((p) => p.adds);
}

/** The higher of two package keys; unknown or "none" counts as nothing. */
export function higherPackage(a: unknown, b: unknown): PackageKey | null {
  const ta = isPackageKey(a) ? TIER[a] : 0;
  const tb = isPackageKey(b) ? TIER[b] : 0;
  if (ta === 0 && tb === 0) return null;
  return (ta >= tb ? a : b) as PackageKey;
}
