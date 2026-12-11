# OEV bar & alcohol policy: audit and proposal (ClickUp 1dfqjx6yzpd)

2026-12-11 · Cris · Source: Luis's operations update (Peerspace, calendar, bar policy)

Nothing in this document is live yet. Prices and copy need Luis's OK before anything changes on the site, in the booking flow, in GHL or on Peerspace.

## 1. New policy (one wording, used everywhere)

**Long version** (booking terms, event page, Planning Kit, AI prompts):

> **Alcohol.** You can bring your own beer, wine or liquor. If alcohol is served at your event, an Orlando Event Venue bartender must serve it. Book bartender hours with your reservation: $75/hour, 4-hour minimum. Guests must be 21 or older to drink. Serving alcohol without an OEV bartender: $500 fee and the event may be ended without a refund.
>
> **Bar Setup (optional, $99 flat):** 2 high-top cocktail tables, 1 tall serving table/bar, a cooler or drink tubs, and serving utensils. Drinks and ice are not included.
>
> **Free to bring:** your own caterer or food, your vendors (DJ, photographer, decorator) and your decor. Caterer rules stay the same: professional caterers show proof of insurance, no cooking on site.

**Short version** (FAQ answer, footer, listing bullets, SMS):

> Bring your own drinks. If you serve alcohol, book an OEV bartender ($75/hr, 4-hr minimum). Bar setup is $99 flat. Food, vendors and decor are free to bring.

## 2. Pricing proposal (needs Luis)

| Item | Proposal | Why |
|---|---|---|
| Bartender | **$75/hour, 4-hour minimum** ($300 minimum), 1 bartender covers up to 90 guests | Luis Eduardo is paid $50/h (Staff page). $75 leaves $25/h for the 3.75% card fee, scheduling and no-show risk. 4 h matches the production-package minimum the booking flow already enforces, so the same hour picker can be reused. |
| Bar Setup | **$99 flat** | Same price point as the rest of the catalog ($89/$99/$139/$199/$299). It is furniture plus a cooler and utensils, set before the event by staff already on site. Not hourly, per Luis. |
| Fee for serving alcohol without an OEV bartender | **$500** | The event page already uses $500 for alcohol violations; the booking contract says $250. One number everywhere. |

For comparison: the old House Beer & Wine package for 40 guests was $720. Under the new model the same guest pays $300 (bartender) + $99 (setup) = $399 and brings their own drinks. Bookings with a bar package so far: **0 of 100** (`bar_package = 'none'` on every booking), which matches what Luis said.

Open question for Luis: in the recording the bartender is listed inside the setup and then as paid by the hour. This proposal keeps them separate: setup = furniture, bartender = hours.

## 3. Audit: every place the policy appears

Status today: four different rules are live at the same time.

1. Site, booking terms, event page: "No outside alcohol or outside bartenders", BYOB not allowed.
2. GHL calendar notes sent to every guest: "No Alcohol: $250 fee. Strictly prohibited."
3. Same GHL notes, lower down: "Beer & wine only (no liquor)."
4. AI agents (SMS, email, Gmail): "alcohol must be served by Chara Mobile Bar; a different bartender = $250 vetting fee", and they quote the per-guest packages.

### 3a. Website and booking flow (code, `src/`)

| Location | Current | Proposed | File |
|---|---|---|---|
| Homepage FAQ, alcohol | "Yes, bar service is available as a paid add-on… Packages start at $18/guest. No outside alcohol or outside bartenders are permitted." | "Yes. Bring your own beer, wine or liquor. If alcohol is served, book an OEV bartender ($75/hr, 4-hr minimum). Bar setup is $99 flat." | `src/components/home/FaqSection.tsx:14-16` |
| Homepage add-ons section | "Bar service, handled: pay online, we coordinate the vendor" + 4 per-guest tiles ($18–$39.63/guest, "Most Popular") + "No outside alcohol or outside bartenders permitted." | Two tiles: **Bar Setup $99 flat** (list of items) and **OEV Bartender $75/hr** (required if alcohol is served). Line under: "Bring your own drinks. Food, vendors and decor are free." | `src/components/home/AddonsSection.tsx:65, 89-104` |
| Footer (new + legacy) | "Bar Service: Available as a paid add-on. No outside alcohol or outside bartenders permitted." | "Alcohol: bring your own, served by an OEV bartender." | `src/components/home/OevFooter.tsx:31-33`, `src/components/Footer.tsx:33-34` |
| Booking step 3 (Add-ons) | Bar package radio (per guest) + "Guest count for bar service" + "Bar Service Subtotal N × $rate/guest" | Checkbox **"Will alcohol be served?"** → if yes, bartender start/end time is required (4-hr min, inside the rental window), priced $75/h, same as production hours. Separate checkbox **Bar Setup $99**. | `src/components/booking/AddOnsStep.tsx:13-167, 390-481`, `src/pages/Book.tsx:49-116` |
| Booking step 4 (Summary) | "Bar Service: {package} ({n} guests) (n × $r/guest)" | "OEV Bartender (start–end) h × $75" and "Bar Setup $99" | `src/components/booking/SummaryStep.tsx:98-112, 244-248, 345-355` |
| Booking step 5, signed rules | Rule 1: "Bar service available as a paid add-on. No outside alcohol or outside bartenders permitted: $250 fee" | Long version of the alcohol rule (section 1), fee $500 | `src/components/booking/ContactPoliciesStep.tsx:30-42` |
| Booking step 5, beer & wine box | "Beer and wine must be served by Orlando Event Venue staff… We'll coordinate the details after your booking is confirmed." | Removed. The alcohol question moves to step 3 and is priced at booking, not "coordinated after". | `ContactPoliciesStep.tsx:494-522` |
| Planning Kit page | "Alcohol and bartending must be arranged through Orlando Event Venue. Bar packages begin at $18 per guest." + 8 more lines about "bar service" | Long version; checklist items become "Book an OEV bartender if you serve alcohol" and "Optional: bar setup" | `src/lib/planningKitContent.ts:74, 89-92, 127, 153, 172, 291, 387, 400, 458, 627` |
| Virtual tour caption | "Full prep kitchen for catering and bar service." | "Full prep kitchen for catering and drinks." | `src/lib/tourScenes.ts:107` |
| Pricing data (admin Pricing page) | 4 active `bar_service` rows: House Beer & Wine $18, Essential $25.63, Signature $32.13, Bespoke $39.63 per guest | Deactivate the 4 rows. Add `bar_setup` $99 flat and `bartender` $75 per hour | DB `venue_pricing` |

### 3b. Guest emails, notes and event page

| Location | Current | Proposed | File / workflow |
|---|---|---|---|
| GHL calendar event notes (go to every guest's calendar invite and the staff calendar) | "No Alcohol: $250 fee. Strictly prohibited. Violations may be verified by cameras…" and further down "Beer & wine only (no liquor)." | Long version, one time, no contradiction. Also: the same notes print the Wi-Fi password in plain text. | `supabase/functions/sync-ghl-calendar/index.ts:534-535` + footer block |
| Event Page /accesscode, rules | "All alcohol service must be arranged through Orlando Event Venue. Outside alcohol, outside bartenders, and bringing your own alcohol are not allowed." fee $500 | Long version, fee $500 | DB `venue_access_content.venue_rules` (admin: Page Content) |
| Event Page, catering | "Outside caterers are welcome but must be approved." | "Outside caterers are welcome. Professional caterers show proof of insurance." (drop "approved", per "vendors free") | same row |
| External booking confirmation email | "About a month before, we'll check in about bar service, A/V, and add-ons." | "…about bartender hours, A/V and add-ons." | `supabase/functions/send-external-booking-confirmation/index.ts:87` |
| Receipt PDF in confirmation emails | bar line "N guests × $rate" | "h × $75" / "Bar Setup $99" | `supabase/functions/_shared/invoice-model.ts:132-133` |
| Staff email for bar assignments | "New Bar Service Assignment… contact the client directly" (outside vendor flow) | Bartender shift email (date, hours, pay) like the other staff roles | `supabase/functions/send-staff-assignment/index.ts:57-201` |

### 3c. AI agents (the replies guests actually get)

| Location | Current | Proposed | Where |
|---|---|---|---|
| SMS agent prompt | "Bar service (paid add-on, per guest…): House Beer & Wine $18 · Essential $25.63 · Signature $32.13 · Bespoke $39.63" + "alcohol must be served by our licensed, vetted vendor (Chara Mobile Bar). A different bartender = $250 vetting fee." Suggested reply: "House Beer & Wine is $18/guest. Want me to include it in your quote?" | Short version + suggested reply: "Yes, bring your own drinks. If you serve alcohol we just need an OEV bartender, $75/hr with a 4-hour minimum. Want me to add it to your quote?" | DB `brand_prompts` (OEV, sms, v3) |
| Email agent prompt | Same per-guest list, Chara rule, "Bar for 90 guests ≈ $2,129" | Same as SMS | DB `brand_prompts` (OEV, email, v3) |
| Gmail draft agent prompt | Chara rule + "quote the per-guest packages" | Same as SMS | DB `brand_prompts` (OEV, gmail, v3) |
| Shared venue facts fed to the Gmail agent | `alcohol_rule`: "…must be arranged through… Chara Mobile Bar. A different bartender carries a $250 admin vetting fee." | Long version | `supabase/functions/_shared/venue-facts.ts:32, 56-60` |

### 3d. Marketplace listings (edited by hand)

| Listing | Current | Proposed |
|---|---|---|
| Peerspace, new OEV profile | No add-ons at all. A guest (Franck J.) already asked "how much is the bar service add-on?" | Add: Basic A/V $89/h, LED Wall $99/h, Workshop/Streaming $149/h, Setup & Breakdown $299, Tablecloths $5 each (+$25 cleaning), Bar Setup $99, OEV Bartender $75/h. House rules: short version. |
| Peerspace, old OGM profile | Paused. Rules text is the old "no outside alcohol" | Check during the login for the canceled-bookings review |
| Tagvenue / Giggster drafts (not published) | "No outside alcohol, BYOB, or outside bartenders" | Short version before they are published (`docs/tagvenue/`, `docs/giggster/`) |

### 3e. Admin and staff screens (internal, follow the code change)

Bar Service card and vendor assignment, "Customer Contacted" gate before Pre-Event Ready, Edit services dialog, add-on invoice dialog with the 4 bar tiers, staff portal "Bar Service" card, payroll "Bar Vendor" flat fee. All of these change to "Bartender hours" in the same release. Files: `BarServiceCard.tsx`, `CreateAddonInvoiceDialog.tsx:28-191`, `EditServicesDialog.tsx`, `BookingDetail.tsx:1151-1163`, `StaffBookingDetail.tsx`, `staffPay.ts`, plus the DB functions `admin_assign_bar_vendor`, `enforce_bar_pre_event_ready_gate`, `trg_sync_booking_bar_service_fields`.

## 4. Build plan after approval (one release)

1. Migration first: `venue_pricing` rows `bar_setup` (flat) and `bartender` (per_hour); bookings columns `alcohol_served bool`, `bar_setup bool`, `bartender_start_time`, `bartender_end_time`; keep the old `bar_package` columns (history) but stop writing them; deactivate the 4 per-guest rows.
2. Booking flow: alcohol checkbox → required bartender hours (reuse the production-package time picker and the 4-hr / inside-window checks, client and server); bar setup checkbox; pricing in `bookingPricing.ts` and its server twin `_shared/booking-pricing.ts`; create-checkout re-prices.
3. Staff: bartender required role when `alcohol_served`; hourly pay from bartender hours (same fallback payroll already uses for package hours).
4. Copy: every row in section 3. DB copy (event page rules, 3 AI prompts) via migration so it is versioned.
5. Tests: the ones already asserting per-guest bar pricing (`AddonsSection.test`, `FaqSection.test`, `venue-grounding.test`, booking-pricing, services-change, staffPay, staffingRoles) updated; `bun run test` + `bun run test:edge` green; Claude adversarial review before push.

## 5. Calendar and bookings done on 2026-12-11

- Recurring block "RESERVED: D&R Production (Mon-Thu 5-11 PM)" on the OGM calendar, Dec 14 2026 → Nov 30 2027 (lease term). Event id `aduenmtom6tthhrk1voifuag50`.
- Nykeema F. entered as external booking **OEV-MRX3S2** (Sat Jan 30 2027, 10 AM–2 PM, 40 guests, $524 Peerspace payout, fully paid, GHL appointment + 30/7/1 reminders).
- Kennethia M. (OEV-LYMQLC): 4 pending automated jobs held (1-day reminder Dec 16, lifecycle, 1-hour report, feedback). Original times saved in `scheduled_jobs.last_error`. GHL calendar has no native reminders. The 30-day (Nov 17) and 7-day (Dec 10) reminders had already gone out before the hold.

## 6. Conflicts with the Mon–Thu 5–11 PM block

| Booking | When | Booked | Overlap |
|---|---|---|---|
| Kennethia M. (Peerspace, old profile) OEV-LYMQLC | Thu Dec 17, 4–9 PM | Sep 7 (before the lease) | 5–9 PM |
| Melvin Rios (website) OEV-MEMCUE, $755 paid | Thu Dec 24, 7–11 PM | **Dec 6, after the lease started** | full |
| Franck J. (Peerspace, new profile), not entered yet | Mon Mar 22 2027, 5–10:30 PM | Dec 1 | full |
| Daniel Wicker series OEV-RUREA8 / HTGH2M / 24TDJQ / NPHECJ | Mon–Thu Mar 8–11 2027, 9 AM–6 PM | Nov 17–30 | 5–6 PM |
| "GDV Mar" (calendar only, not in the system) | Every Tuesday 7–9 PM, no end date | — | full |

The block only exists on Google Calendar. The website, the AI agents and the phone agent check `availability_blocks` in the system, where D&R has nothing, so they keep selling Mon–Thu evenings. That is how the Dec 24 booking got in.
