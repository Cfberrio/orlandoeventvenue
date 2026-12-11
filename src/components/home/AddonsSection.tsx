import { Loader2 } from "lucide-react";
import { usePricing } from "@/hooks/usePricing";
import { PRODUCTION_PACKAGES, type PackageKey } from "@/lib/packageCatalog";

/* Line icons, 24px grid, stroke 1.7 — same family as the hero glyphs. */
const ICONS: Record<string, JSX.Element> = {
  mic: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7" />
    </svg>
  ),
  screen: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M12 16v4M8 20h8" />
    </svg>
  ),
  stream: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="7" width="12" height="11" rx="2.5" />
      <path d="m15 11 6-3v9l-6-3" />
    </svg>
  ),
  wine: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
      <path d="M8 3h8l-1 7a3.5 3.5 0 0 1-6 0Z" />
      <path d="M12 13.5V20M9 20h6" />
    </svg>
  ),
};

/* Bar policy (ClickUp 1dfqjx6yzpd): guests bring their own drinks; an OEV
   bartender serves them by the hour. Copy is fixed by Luis's before/after. */
const BAR_TILES = [
  {
    key: "bartender",
    name: "OEV Bartender",
    price: "$99/hour, 2-hour minimum",
    features: ["Required when alcohol is served.", "Bring your own drinks."],
  },
  {
    key: "bar_setup",
    name: "Bar Setup",
    price: "$99 flat",
    features: [
      "2 high-top cocktail tables",
      "1 tall serving table/bar",
      "A cooler or drink tubs",
      "Serving utensils",
      "Drinks and ice are not included.",
    ],
  },
];

const AddonsSection = () => {
  const { pricing: p, items, isLoading } = usePricing();

  const labelFor = (key: string, fallback: string) =>
    items.find((i) => i.item_key === key)?.label ?? fallback;

  const PACKAGE_ICON: Record<PackageKey, keyof typeof ICONS> = { basic: "mic", led: "screen", workshop: "stream" };

  const production = PRODUCTION_PACKAGES.map((pkg) => ({
    icon: PACKAGE_ICON[pkg.key],
    name: labelFor(pkg.pricingKey, pkg.defaultName),
    price: p[pkg.pricingKey],
    features: pkg.features,
  }));

  return (
    <section id="add-ons">
      <div className="wrap">
        <div className="shead">
          <h2 data-rv>Optional add-ons.</h2>
          <p className="lead" data-rv>
            Production support, an OEV bartender, and extras. Mix and match to fit your event.
          </p>
        </div>

        <h3 className="addon-h" data-rv>
          Production packages <em>per hour, added to your rental</em>
        </h3>
        <div className="atile-grid snap-row" data-rv-group>
          {production.map((pkg) => (
            <article className="atile" data-draw data-wiggle key={pkg.name}>
              {ICONS[pkg.icon]}
              <p className="lbl">{pkg.name}</p>
              <p className="aprice">
                {isLoading ? <Loader2 className="pspin" aria-label="Loading price" /> : `$${pkg.price}/hr`}
              </p>
              <ul>
                {pkg.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>

        <h3 className="addon-h" data-rv>
          Bar <em>bring your own drinks</em>
        </h3>
        <div className="atile-grid bar snap-row" data-rv-group>
          {BAR_TILES.map((tile) => (
            <article className="atile" data-draw data-wiggle key={tile.key}>
              {ICONS.wine}
              <p className="lbl">{tile.name}</p>
              <p className="aprice">{tile.price}</p>
              <ul>
                {tile.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
        <p className="addon-note" data-rv>
          Food, vendors and decor are free to bring.
        </p>

        <h3 className="addon-h" data-rv>
          Extras
        </h3>
        <div className="extras" data-rv-group>
          <div className="extra-row">
            <span>Setup &amp; breakdown</span>
            <strong>
              {isLoading ? <Loader2 className="pspin" aria-label="Loading price" /> : `$${p.setup_breakdown}`}
            </strong>
          </div>
          <div className="extra-row">
            <span>Tablecloth</span>
            <strong>
              {isLoading ? (
                <Loader2 className="pspin" aria-label="Loading price" />
              ) : (
                `$${p.tablecloth_rental}/ea + $${p.tablecloth_cleaning_fee} cleaning`
              )}
            </strong>
          </div>
        </div>

        <div className="pricing-cta" data-rv>
          <a className="btn btn-primary btn-lg" href="/book">
            Add to My Booking
          </a>
        </div>
      </div>
    </section>
  );
};

export default AddonsSection;
