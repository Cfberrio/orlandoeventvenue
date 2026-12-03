// Full-day (daily) rental window. ClickUp 86e40ach2, Luis 2026-12-03:
// a full-day booking covers the whole event day, 12:01 AM to 11:59 PM
// (America/New_York). It used to be stored 01:00-23:00 and shown as
// "1 AM - 11 PM", which read as "not really 24 hours".
//
// One source for every place the front stores or shows the window. The
// edge functions mirror it in supabase/functions/_shared/guest-timeline.ts
// and the admin RPC admin_create_blocking_booking (external full days) in
// the database.
export const DAILY_START_TIME = "00:01";
export const DAILY_END_TIME = "23:59";
export const DAILY_WINDOW_LABEL = "12:01 AM – 11:59 PM";
