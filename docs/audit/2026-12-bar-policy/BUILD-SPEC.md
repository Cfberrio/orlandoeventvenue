# Build spec: BYOB + required OEV bartender (ClickUp 1dfqjx6yzpd)

Luis decided 2026-12-11 (ClickUp comments):

- Bartender: **$99/hour, paid by the guest, 2-hour minimum**.
- Serving alcohol without an OEV bartender: **$500 fee**.
- Bar Setup: **$99 flat** (Cris's proposal; Luis has not confirmed the number, so it is the one value flagged for him in the before/after).
- Per-guest bar packages are retired. Guests may bring beer, wine or liquor. If alcohol is served, an OEV bartender must be booked by the hour, selected like the production-package hours.
- Food/catering, vendors and decor stay free.

Nothing here goes live before Luis approves the before/after copy. Migrations are written to files and **not applied**.

## Copy (use these strings exactly)

**ALCOHOL_LONG** (booking terms rule, event page rules, Planning Kit, AI venue facts):

> Alcohol: You're welcome to bring your own beer, wine or liquor. If alcohol is served at your event, an Orlando Event Venue bartender must serve it: $99/hour, 2-hour minimum, booked with your reservation. Guests must be 21 or older to drink. Serving alcohol without an OEV bartender carries a $500 fee.

**BAR_SETUP** (add-on description):

> Bar Setup ($99 flat): 2 high-top cocktail tables, 1 tall serving table/bar, a cooler or drink tubs, and serving utensils. Drinks and ice are not included.

**ALCOHOL_SHORT** (FAQ, footer, listing bullets, SMS):

> Bring your own drinks. If alcohol is served, book an OEV bartender ($99/hr, 2-hr minimum). Food, vendors and decor are free to bring.

**FAQ answer** (homepage, question about alcohol):

> Yes. You can bring your own beer, wine or liquor. If alcohol is served, an OEV bartender serves it: $99/hour, 2-hour minimum, booked with your reservation. Optional Bar Setup is $99 flat. Food, vendors and decor are free to bring.

**Footer line:** `Alcohol: bring your own, served by an OEV bartender ($99/hr, 2-hr min).`

**Booking step 3 labels:**
- Checkbox: `Will alcohol be served at your event?`
- Helper under it: `Bring your own beer, wine or liquor. An OEV bartender must serve it: $99/hour, 2-hour minimum.`
- Time pickers heading: `Bartender hours` (same component/validation pattern as production-package hours)
- Validation errors: `Choose bartender hours: alcohol can only be served by an OEV bartender.` / `Bartender hours must be at least 2 hours.` / `Bartender hours must fall inside your reservation.`
- Checkbox: `Bar Setup ($99 flat)` with helper = BAR_SETUP text after the colon.

**Summary / receipt lines:** `OEV Bartender (7:00 PM – 10:00 PM) 3 h × $99` and `Bar Setup $99`.

**Homepage add-ons section:** replace the 4 per-guest tiles and the "Bar service, handled" heading with two tiles: `OEV Bartender — $99/hour, 2-hour minimum. Required when alcohol is served. Bring your own drinks.` and `Bar Setup — $99 flat` + BAR_SETUP items. Line under: `Food, vendors and decor are free to bring.` Remove "No outside alcohol or outside bartenders permitted" everywhere.

**GHL calendar notes** (`sync-ghl-calendar`): replace both "No Alcohol: $250 fee. Strictly prohibited…" and "Beer & wine only (no liquor)" with ALCOHOL_LONG, once.

**External booking confirmation:** "…we'll check in about bartender hours, A/V and add-ons."

**Virtual tour caption:** "Full prep kitchen for catering and drinks."

**AI agents** (`_shared/venue-facts.ts` alcohol_rule and the 3 OEV `brand_prompts` rows sms/email/gmail): ALCOHOL_LONG + BAR_SETUP; remove Chara Mobile Bar, the $250 vetting fee, the per-guest list and the "Bar for 90 guests ≈ $2,129" example. Suggested reply: `Yes, bring your own drinks. If alcohol is served we just need an OEV bartender, $99/hr with a 2-hour minimum. Want me to add it to your quote?`

**Event page** (`venue_access_content.venue_rules`): alcohol rule = ALCOHOL_LONG. Catering line: `Outside caterers are welcome. Professional caterers show proof of insurance.`

## Data model (migration file, not applied)

1. `bookings`: `alcohol_served boolean not null default false`, `bartender_start_time time`, `bartender_end_time time`, `bartender_cost numeric not null default 0`, `bar_setup boolean not null default false`, `bar_setup_cost numeric not null default 0`. Keep every legacy `bar_*` column; new code writes `bar_package='none'`.
2. `venue_pricing`: insert `bartender` (category `service`, label `OEV Bartender`, price 99, price_unit `per_hour`) and `bar_setup` (category `service`, label `Bar Setup`, price 99, `flat`); set `is_active=false` on the 4 `bar_service` rows.
3. Separate copy migration: `venue_access_content` rules and the 3 OEV `brand_prompts` rows (new version rows if the table versions them; read how previous prompt migrations did it).

## Code

- `src/lib/bookingPricing.ts` and `supabase/functions/_shared/booking-pricing.ts` stay byte-identical (a test enforces it). Add rates `bartender_rate`, `bar_setup`, inputs `alcoholServed`, `bartenderStartTime`, `bartenderEndTime`, `barSetup`. Bartender + setup go on the existing `bar` line (label from the strings above). Validation helper exported and used both client side and in `create-checkout` (server rejects alcohol without valid bartender hours: ≥2 h, inside the rental window; for daily bookings use the same window rule production hours use).
- Booking flow: `AddOnsStep`, `Book.tsx`, `SummaryStep`, `ContactPoliciesStep` (rule 1 = ALCOHOL_LONG, remove the beer & wine box), `useCreateBooking` persists the new columns.
- Staff: when `alcohol_served`, the bartender role is required; its hours come from the bartender window (follow how payroll already falls back to package hours). Read `src/lib/staffingRoles*`, `staffPay.ts`.
- Admin: BookingDetail shows alcohol + bartender hours + bar setup; EditServicesDialog / services-change can edit them (server twin `_shared/services-change.ts`); CreateAddonInvoiceDialog replaces the 4 tiers with bartender hours + bar setup. Legacy BarServiceCard shows only when `bar_package <> 'none'`.
- Emails/receipt: `_shared/invoice-model.ts` lines; `send-booking-confirmation`, `send-balance-confirmation` read the new fields.
- `voice-availability`: `isWindowAvailable` treats every block as all-day; make hourly blocks with times block only their window (same overlap rule as `voice-check-availability`). Needed because 200 hourly D&R lease blocks (Mon–Thu 17:00–23:00) were added on 2026-12-11.
- Copy edits listed above in: FaqSection, AddonsSection, OevFooter, Footer, planningKitContent, tourScenes, venue-facts, sync-ghl-calendar, send-external-booking-confirmation.

## Done

`bun run test` and `bun run test:edge` green; tests that asserted per-guest bar pricing updated to the new model; new tests for bartender pricing (2 h min, window, server rejection). Commit on `feat/bar-policy-bartender-hours`, no push.
