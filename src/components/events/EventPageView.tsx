import { EVENT_PAGES, type EventPage } from "@/lib/eventPages";
import { PRODUCTION_PACKAGES } from "@/lib/packageCatalog";
import type { PricingRates } from "@/lib/bookingPricing";
import "./event-page.css";

interface Props {
  page: EventPage;
  /** Live prices. null while they load, if they fail, and in the build-time HTML. */
  rates: PricingRates | null;
}

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

/**
 * The body of an event page. Also rendered at build time without the database
 * or bundled assets (src/prerender/staticPages.tsx): no hooks here, and images
 * come from /public.
 */
export function EventPageView({ page, rates }: Props) {
  return (
    <>
      <section className="hero ev-hero">
        <div className="photo-backdrop photo-backdrop-hero" aria-hidden="true">
          <div className="photo-band-bg ev-hero-photo" />
          <div className="photo-band-veil" />
        </div>
        <div className="wrap">
          <h1>
            <span className="pre">{page.h1[0]}</span> <span className="giant">{page.h1[1]}</span>
          </h1>
          <p className="lead">{page.intro}</p>
          <div className="hero-cta-row">
            <a className="btn btn-primary btn-lg" href="/book">
              Check Your Date
            </a>
            <a className="btn btn-ghost btn-lg" href="/schedule-tour">
              Schedule a Tour
            </a>
          </div>
          <p className="hero-note">3847 E Colonial Dr, Orlando, FL 32803 · Up to 90 guests · No security deposit</p>
        </div>
      </section>

      <section>
        <div className="wrap">
          <div className="shead">
            <h2>{page.reasonsTitle}</h2>
          </div>
          <div className="grid-3 ev-reasons">
            {page.reasons.map((r) => (
              <div className="vcard" key={r.title}>
                <h3>{r.title}</h3>
                <p>{r.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="band-soft">
        <div className="wrap">
          <div className="shead">
            <h2>{page.includedTitle}</h2>
          </div>
          <div className="ev-split">
            <img src={page.photo.src} alt={page.photo.alt} width={1200} height={688} loading="lazy" />
            <div className="ev-lists">
              <div>
                <h3>Included</h3>
                <ul>
                  {page.included.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h3>You bring</h3>
                <ul>
                  {page.bring.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div className="wrap">
          <div className="shead">
            <h2>What it costs.</h2>
            <p className="lead">Rent by the hour with a 4-hour minimum, or take the full day. Plus one cleaning fee.</p>
          </div>
          {rates ? (
            <dl className="ev-prices">
              <Row label="Hourly rate" value={`${usd(rates.hourly_rate)} / hour`} />
              <Row label="Full day" value={usd(rates.daily_rate)} />
              <Row label="Cleaning fee, once" value={usd(rates.cleaning_fee)} />
              {page.showAv
                ? PRODUCTION_PACKAGES.map((p) => (
                    <Row
                      key={p.key}
                      label={rates.labels?.[p.pricingKey] ?? p.defaultName}
                      value={`${usd(rates[p.pricingKey])} / hour`}
                    />
                  ))
                : null}
              <Row
                strong
                label={`${page.exampleLabel}, cleaning included`}
                value={usd(page.exampleHours * rates.hourly_rate + rates.cleaning_fee)}
              />
            </dl>
          ) : (
            <p className="ev-fine">
              See current prices in the <a href="/#pricing">pricing section</a>. You get the full total before you pay.
            </p>
          )}
          <p className="ev-fine">
            {rates ? `Pay ${rates.deposit_percentage}% to lock your date.` : "A deposit locks your date."} A card processing fee
            applies. If alcohol is served, an OEV bartender is required.
          </p>
          <div className="hero-cta-row">
            <a className="btn btn-primary btn-lg" href="/book">
              Book Now
            </a>
          </div>
        </div>
      </section>

      <section className="band-soft">
        <div className="wrap ev-faq">
          <div className="shead">
            <h2>Good to know.</h2>
          </div>
          {page.faqs.map((f) => (
            <div key={f.q}>
              <h3>{f.q}</h3>
              <p>{f.a}</p>
            </div>
          ))}
          <p className="ev-links">
            Also at Orlando Event Venue:{" "}
            {EVENT_PAGES.filter((p) => p.path !== page.path).map((p) => (
              <a key={p.path} href={p.path}>
                {p.label}
              </a>
            ))}
            <a href="/">See the whole venue</a>
          </p>
        </div>
      </section>
    </>
  );
}

const Row = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <div className={strong ? "ev-total" : undefined}>
    <dt>{label}</dt>
    <dd>{value}</dd>
  </div>
);
