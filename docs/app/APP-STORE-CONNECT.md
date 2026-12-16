# OEV Ops: App Store Connect copy sheet

App: OEV Ops, Apple ID `6841063484`, bundle `com.trellis.oev`, SKU `oev-ops-001`.
The fixed review code is not in this file: replace `XXXXXXXX` when pasting.

## App Information

- **Subtitle (30 max):** `Venue schedule and bookings`
- **Primary category:** Business. **Secondary:** Productivity.
- **Content rights:** no third-party content.
- **Age rating:** every question "No" / "None", except **Alcohol, Tobacco, or Drug Use or References: Infrequent** (the booking detail says whether alcohol is served and the bartender hours).
- **Privacy Policy URL:** https://orlandoeventvenue.org/privacy-policy

## Pricing and availability

- Free. 147 countries: exclude the 27 European Union countries (trader status not declared) and China mainland (needs a security assessment).
- iPhone only: Mac and Vision Pro availability off.
- Screenshots: the required size is 6.3" (1206 × 2622); 6.9" (1320 × 2868) is optional. Both sets are uploaded.
- Distribution: **Unlisted** (Apple's request form, sent together with the submission).

## Version 1.0

- **Support URL:** https://orlandoeventvenue.org/contact
- **Copyright:** 2026 Global Ministries Orlando Inc
- **Release:** manually release this version.
- **Keywords:** `venue,events,bookings,schedule,staff,cleaning,operations`
- **Promotional text:** `Today's events, your assignments and every booking, on your phone.`

**Description**

```
OEV Ops is the team app of Orlando Event Venue. It is for our staff and office; accounts are created by the venue.

Staff
- See your upcoming events with date, hours, guests and setup notes
- Accept or decline an assignment
- Mark tablecloths and setup as done
- Send the cleaning report with photos
- Check supplies and update stock
- See your own payments

Office
- Booking pipeline with what needs attention first
- Schedule by week or month
- Full booking detail: guest, package, staff, payments and documents
- Send payment links and invoices
- Manage discount codes

Notifications remind staff about tomorrow's event, and tell the office about new bookings, paid balances and tomorrow's events.

Planning an event? Book at orlandoeventvenue.org.
```

## App Privacy

Tracking: **No**. Data collected, all for App Functionality only:

| Data type | Linked to the user |
|---|---|
| Name | Yes |
| Email address | Yes |
| User ID | Yes |
| Device ID (push token) | Yes |
| Photos or videos | Yes |
| Other diagnostic data (error reports, no names or emails) | No |

Same list as `ios/App/App/PrivacyInfo.xcprivacy`. Change both together.

## App Review Information

Sign-in required: yes. User name `appreview-office@orlandoeventvenue.org`, password `XXXXXXXX`. Attach the screen recording.

**Notes**

```
1. SCREEN RECORDING
Attached. Recorded on a physical iPhone. It starts at app launch and shows sign-in, the staff side (assignments, accepting an event, cleaning report, inventory) and the office side (pipeline, booking detail, schedule, invoices).

2. PURPOSE AND AUDIENCE
Internal operations app of Orlando Event Venue, an event space in Orlando, Florida. Used by our cleaning and production staff and by our office. We request unlisted distribution: the app is not useful to the general public.

3. ACCESS / DEMO ACCOUNTS
Enter the email, tap "Send Login Code", then type the fixed 8-digit code. No email is needed for these two accounts:
- Office: appreview-office@orlandoeventvenue.org   code: XXXXXXXX
- Staff:  appreview-staff@orlandoeventvenue.org    code: XXXXXXXX
Both show fictional bookings and people. Changes made in them stay on the device, no emails or payment links are sent, and some office actions answer "Not available in the demo account". Real accounts sign in the same way with a code sent to their work email.

Accounts are created by the venue for its team. There is no sign-up in the app, so there is no in-app account deletion; a team member's account is closed by the office.

4. EXTERNAL SERVICES
- Supabase: sign-in, database and file storage
- Stripe: payment links and invoices for venue rentals, which are real-world services used in person (guideline 3.1.3(e)). Guests pay on the web; nothing is sold in the app.
- Apple Push Notification service: event reminders and booking alerts
- HighLevel and Google: calendar and email on the server side
No advertising, analytics or tracking SDKs.

5. REGIONAL DIFFERENCES
None. The venue is in Orlando, Florida and the app is in English.

6. REGULATED INDUSTRY
Not applicable.
```

## Screen recording (about 2 minutes, physical iPhone)

Start recording with the app closed.

1. Open the app. Sign in as **staff**.
2. My Bookings → OEV-DEMO03 → **Accept**.
3. OEV-DEMO01 → cleaning report: fill one section and add a photo.
4. Schedule, Inventory (change one quantity), Sign Out.
5. Sign in as **office**.
6. Pipeline → Casey Whitfield → tabs Review, Checklist, Staff.
7. Schedule, Invoices, Sign Out.

## Uploading a build

1. `bun run mobile:sync`, always before Archive.
2. Raise `CURRENT_PROJECT_VERSION` in Debug and Release (not needed for the first upload, which is build 1).
3. Xcode → Any iOS Device → Archive → Distribute → App Store Connect.
