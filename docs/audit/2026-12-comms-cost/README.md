# OEV communications cost audit — November 2026

ClickUp: 1dfqjx6x6zd. Data pulled 2026-12-03.

## Sources (real invoice data, no estimates where a line exists)

| Source | What | Nov 2026 |
|---|---|---|
| GHL agency billing → By Activity → sub-account *Orlando Event Venue* | Every wallet line for OEV | **$15.81** (screenshot `ghl-oev-nov-2026-by-activity.jpg`) |
| GHL Conversations API (location `fSCCE6NpjF7cR5GgzIA0`) | All 864 OEV messages Nov 1–30 ET | `pull.py` → `analyze.py` |
| Supabase `gmail_draft_log`, `sms_draft_log` | Claude Haiku 4.5 tokens ($1 / $5 per MTok) | **$1.55** |
| Gmail SMTP (`orlandoeventvenue@gmail.com`) | All Supabase-sent emails | **$0** marginal (free Gmail) |

GHL wallet total for the agency was $44.36; OEV is $15.81 of it (DR $27.47, CTS ~$1.08).

### OEV GHL invoice lines (Nov)

| Line | Qty | Cost | Unit cost |
|---|---|---|---|
| Outbound SMS | 364 seg | $2.72 | $0.0075/seg |
| SMS carrier fees | 305 seg | $1.93 | $0.0063/seg |
| Inbound SMS | 247 seg | $1.85 | $0.0075/seg |
| MMS in/out + fees, SMS notifications | — | $0.32 | — |
| Voice inbound | 228 min | $2.51 | $0.011/min |
| Voice outbound | 126 min | $1.99 | $0.0158/min |
| Call recording + storage | — | $0.08 | — |
| A2P registration | 1 | $1.50 | fixed |
| Local number | 1 | $1.04 | fixed |
| Caller name lookup / number validation / spam intel / TTS | — | $0.66 | — |
| Emails (GHL) + email notifications | 85 + 24 | $0.08 | $0.0007 |
| Workflow premium triggers (inbound webhooks) | 115 | $1.15 | $0.01 |
| **Total** | | **$15.81** | |

Outbound SMS all-in = **$0.0138 per segment** (send + carrier fee).
Cross-check: inbound call minutes from the API (228) = billed (228). My outbound segment count from bodies (419) is 15% above billed (364), so per-message SMS costs below may run ~15% high; totals use the invoice.

## One row per message (Nov 2026)

| Message | Channel | Trigger | Audience | Sends/mo | Seg/send | $/send | $/mo |
|---|---|---|---|---|---|---|---|
| MCTB missed-call text-back | SMS | Missed call | Callers (leads) | 45 (2 to landlines failed) | 2 | $0.028 | $1.19 |
| R1 event tomorrow / door code | SMS | 24h before event | Booked guests | 8 (2 failed) | **9.5 (UCS-2)** | **$0.131** | $0.79 |
| S04 post-event thank you + Guest Report | SMS | Event end | Booked guests | 5 | **6 (UCS-2)** | $0.083 | $0.41 |
| T01/T02 tour reminder | SMS | Tour −24h, −8h | Tour leads | 6 | 3.7 | $0.051 | $0.30 |
| TC01 tour confirmed | SMS | Tour booked | Tour leads | 6 | 3.3 | $0.046 | $0.28 |
| Planning Kit delivery | SMS | Popup lead | Popup leads | 12 | 1.7 | $0.023 | $0.28 |
| R7 one week away | SMS | Event −7d | Booked guests | 8 (2 failed) | 2.5 | $0.035 | $0.21 |
| Drip 24h / 48h / PLAN50 expires | SMS | Popup lead +24h/+48h/+72h | Popup leads | 7 / 7 / 7 | 1.0–1.3 | $0.014–0.018 | $0.35 |
| T03 thanks for touring | SMS | After tour | Tour leads (incl. booked) | 2 | 1 | $0.014 | $0.03 |
| GHL emails: I02, P01 ×3, R7, Access Page, Guest Report, TC01/T01/T03, Kit | Email | Workflows / calendar | Guests + leads | 85 billed | — | $0.0007 | $0.06 |
| SMTP emails: confirmations, receipts, invoices, balance links, cancel, feedback, staff | Email | Supabase edge fns | Guests + staff | 45 seen in GHL mirror (mirror incomplete) | — | $0 | $0 |
| Webhook-triggered workflow runs (STATUS, Balance, Guest Report) | Workflow | sync-to-ghl etc. | — | 115 | — | $0.01 | $1.15 |
| Manual 1:1 SMS (Luis/staff) | SMS | Human | Leads + guests | 115 | 1.24 | $0.017 | $1.95 |
| Inbound SMS/MMS | SMS | Guest replies | — | 222 | — | $0.0075/seg | $2.02 |
| Calls | Voice | — | — | 107 in / 42 out | — | $0.011–0.016/min | $4.58 |
| Fixed (A2P, number, lookups, recording) | — | Monthly | — | — | — | — | $3.28 |
| AI drafts (Gmail agent 61 runs, SMS/email agent 116 runs) | Anthropic | Inbound messages | — | 177 | — | $0.009 | $1.55 |
| **Total OEV comms** | | | | | | | **$17.36** |

Per-row SMS dollars are priced from message bodies (≈15–20% above billed). Split to the invoice ($4.65 billed outbound SMS): **automated SMS chain ≈ $3.09 (18%)**, human conversation (manual SMS $1.56 + inbound $2.02 + calls $4.58) **≈ $8.16 (47%)**, fixed + premium + AI **$5.98 (34%)**, email $0.08.

## Cost per booking

| Measure | Value |
|---|---|
| Blended: $17.36 ÷ 11 bookings created in Nov | **$1.58 per booking** (includes leads that never booked) |
| Typical booking, end to end (Jaliyla M., OEV-9CMUGG, Oct 28 → Dec 2, no tour) | $0.55 direct GHL + $0.54 share of fixed/AI/premium ≈ **$1.09** |
| Most expensive (Daniella O., popup lead May 23 → event Nov 28: 26 manual SMS, 51 call min) | $2.34 direct + $0.54 ≈ **$2.88** |
| Most expensive inside November (Maribel P., tour + booking) | $1.34 in Nov, $1.51 lifetime so far |

Lifetime figures come from `life.py` (full conversation history priced at Nov rates).

## Waste found

1. **R1 (door code SMS) is billed as 9–10 segments** instead of 4: one em dash ("—") forces UCS-2 encoding. $0.08 extra per send.
2. **S04 (post-event SMS) is billed as 6 segments** instead of 3: invisible `U+FEFF` characters pasted from the editor around the links force UCS-2.
3. **MCTB is 179 characters = 2 segments**; 158 characters fits in 1.
4. **R1 sends in November had a blank start time** ("your event starts at ,"). The fields were created 12/2 (86e3zwmg5); next R1 should be checked.
5. **Keshie Z. (+1 242, Bahamas): all 4 reminder SMS failed** (R7 ×2, R1 ×2, error 21408: country not enabled). She got the emails. Non-US/CA numbers get no SMS at all today and nothing flags it.
6. **I02 email went 2–3× to the same contact** before the 12/2 lock-tag fix. Fixed; cost was $0.002.
7. **Gmail draft agent spends 77% of its tokens on emails it then skips** (43 skips = 455K of 589K input tokens).
8. **sync-to-ghl fires ~3× per checklist change** (known from 12/2). Each fire is a $0.01 premium run. Share of the 115 runs that are duplicates: not measured.
9. T03 to guests who already booked: 2 SMS + few emails in Nov = **$0.03/mo**. Keeping it (Cris's 12/2 decision) costs nothing measurable.
10. GHL email delivery: the API returns no delivery status for the 68 GHL-sent OEV emails. "Undelivered" cannot be claimed from this data (no data).

## Recommended cuts (payment, confirmation, legal/compliance untouched)

| # | Cut | Saves/mo | Effort | Risk |
|---|---|---|---|---|
| C1 | R1: replace "—" with "-" in the GHL template | $0.61 | 2 min | None |
| C2 | S04: retype the two links to strip `U+FEFF` | $0.21 | 2 min | None |
| C3 | MCTB: shorten to 158 chars (copy below) | $0.59 | 2 min | Copy change, needs OK |
| C4 | sync-to-ghl: debounce duplicate fires (code) | up to ~$0.75 (measure first) | 1–2 h | Touches booking sync, needs tests + pre-deploy |
| C5 | Gmail agent: skip known non-lead senders before calling Claude (code) | $0.46 | 1 h | Could skip a real lead if the filter is wrong |
| — | Optional test: drafts on Haiku 5.5 ($0.10/$0.50) instead of Haiku 4.5 | ~$1.40 | 2–3 h + eval | Model migration has breaking changes |

C1–C3 = **$1.41/mo for 6 minutes of work**. C1–C5 = $2.62/mo (15% of OEV comm spend). The bigger reason to do C1/C2 is that shorter, single-encoding texts are less likely to get carrier-filtered.

MCTB proposed copy (158 chars, 1 segment):
> Hi, this is Luis. Sorry I missed your call. What date are you considering for your event? Send it here and I'll check availability: orlandoeventvenue.org/book

Not recommended to cut: calls and manual SMS (real sales conversations, 49% of spend), A2P and the number (compliance / required), caller-name lookup ($0.33, it is how leads get named in GHL), T03 ($0.03).

## Before vs after the changes (added 2026-12-07, Luis's question)

**Which numbers are which:** $17.36 and $1.58 are November's **real mix**: 99 of 106 automated texts used the old copy, 7 used the new. The pure "before" (all old copy) is **$17.47 and $1.59**. $1.09 and $2.88 are pure before: every automated text those two guests got used the old copy. The 11/9 rewrite went live in GHL in stages (tour SMS on 11/23, R7 on 11/28, R1 and S04 on 12/04) and C3 started on 12/05.

`before_after.py` takes November's volumes and prices each automated send twice, once on the old template and once on the current one. Calls, manual texts, inbound texts, fixed costs, webhook runs and AI do not depend on templates, so they stay at the November invoice.

| Measure | Before (old templates) | Nov actual (mix) | After (current templates, projected) |
|---|---|---|---|
| Automated SMS chain | $3.42/mo | $3.31 | **$1.85/mo** |
| OEV comms total | $17.47/mo | $17.36 | **$15.90/mo** (−$1.57, −9%) |
| Blended per booking (÷11) | $1.59 | $1.58 | **$1.45** |
| Typical booking (Jaliyla, OEV-9CMUGG) | $1.09 | — | **$0.88** |
| Most expensive (Daniella) | $2.88 | — | **$2.63** (small drop: most of her cost is calls and texts with Luis) |

Segments per send, before → after: R1 9.5 → 2 · S04 6 → 2 · MCTB 2 → 1.2 · TC01 4 → 1.8 · T01/T02 4 → 2 · R7 3 → 1.8. Unchanged: Kit, drips, T03.

### Confirmation with real December data (Dec 1–7, 227 messages)

| Template | Projected seg/send | Measured Dec | Status |
|---|---|---|---|
| R1 | 2 | 2.0 (2 sends) | ✅ matches. **Not 1 segment** as the 12/04 comment said: 155 chars + first name, so 2 segments for any name longer than 5 letters |
| R7 | 1.8 | 1.0 (2 delivered) | ✅ better |
| MCTB (C3) | 1.2 | 1.08 (12 sends since 12/05) | ✅ |
| TC01 / T01-T02 | 1.8 / 2 | 1.5 / 2.0 | ✅ |
| S04 | 2 | none delivered (2 failed 12/05) | pending |

The full December $/booking comes from the December GHL invoice (By Activity → Orlando Event Venue). Re-run on Jan 2: `pull.py dec.json 2026-12-01 2027-01-01`, `analyze.py`, `before_after.py`.

### Found while re-checking (Dec)

1. **12/05: 3 workflow texts failed** with GHL's generic error "Unable to send message, please contact support!": S04 to Maribel (OEV-E6CHMR) and Tatiana (OEV-KXHDHC), and R7 to Tiffany (OEV-S9F3FS). The same day, 16 manual texts and 1 workflow text went out fine. The contacts have no DND and the API returns no carrier code. The new alert caught all 3 and emailed the office 15 minutes after each one (`sms_failure_alerts`). If it happens again it needs a GHL support ticket.
2. **The missed-call text goes to booked guests, and nothing throttles it.** 16 of 45 in November (36%), 12 of 19 so far in December. On 12/05, during her event, Maribel got "What date are you considering for your event?" **9 times in 7 minutes** while she was calling about the white tablecloths. Cost is small (~$0.25/mo). The guest experience is the bigger cost.
3. The classifier missed the new MCTB copy and the new S04 copy. Fixed in `analyze.py`.

## Re-run next month

```bash
set -a; . ./.env; set +a
SSL_CERT_FILE=/etc/ssl/cert.pem python3 -I docs/audit/2026-12-comms-cost/pull.py /tmp/msgs.json 2026-12-01 2027-01-01   # ET dates, end exclusive
python3 -I docs/audit/2026-12-comms-cost/analyze.py /tmp/msgs.json
python3 -I docs/audit/2026-12-comms-cost/before_after.py /tmp/nov.json /tmp/msgs.json   # before/after per template
```
Invoice lines: GHL agency → Settings → Billing → Wallet & Transactions → By Activity → sub-account Orlando Event Venue → month → Expand all.
