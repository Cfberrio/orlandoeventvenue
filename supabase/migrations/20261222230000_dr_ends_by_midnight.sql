-- Every D&R booking ends at 11:59 PM in the system, socials included
-- (Luis, 2026-12-22, ClickUp 1dfqjx70y4d). They may stay in the building later;
-- that time never goes on the calendar, so the next day's full day stays sellable.
-- Weekly D&R nights were already cut to 11:59 PM; this closes the request paths:
--   socials: any end after midnight is refused (rule + table constraint)
--   changed / extra hours: refused for lessees with ends_by_midnight (D&R)
-- Other lessees keep the 4 AM limit.

ALTER TABLE public.lease_tenants
  ADD COLUMN IF NOT EXISTS ends_by_midnight boolean NOT NULL DEFAULT false;

UPDATE public.lease_tenants SET ends_by_midnight = true
 WHERE id = 'dc1ab772-4152-4b18-ac23-c8f8a5a470c7';

ALTER TABLE public.lease_social_requests
  DROP CONSTRAINT IF EXISTS lease_social_ends_by_midnight;
ALTER TABLE public.lease_social_requests
  ADD CONSTRAINT lease_social_ends_by_midnight CHECK (NOT ends_next_day);

CREATE OR REPLACE FUNCTION public._lease_social_rule_code(p_tenant uuid, p_date date, p_start time without time zone, p_end time without time zone, p_ignore_request uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today date := public._lease_today();
  v_next boolean;
  v_minutes integer;
BEGIN
  IF p_date IS NULL OR p_start IS NULL OR p_end IS NULL THEN
    RETURN jsonb_build_object('code', 'missing_fields');
  END IF;
  IF NOT COALESCE((SELECT t.allows_socials FROM public.lease_tenants t WHERE t.id = p_tenant), false) THEN
    RETURN jsonb_build_object('code', 'socials_not_allowed');
  END IF;
  IF p_date <= v_today THEN
    RETURN jsonb_build_object('code', 'past_date', 'earliest', v_today + 1);
  END IF;
  IF p_date > v_today + 365 THEN
    RETURN jsonb_build_object('code', 'too_far');
  END IF;
  IF p_start < '09:00'::time THEN
    RETURN jsonb_build_object('code', 'social_start_before_9');
  END IF;
  v_next := p_end <= p_start;
  IF v_next THEN
    RETURN jsonb_build_object('code', 'ends_by_midnight');
  END IF;
  v_minutes := (extract(epoch FROM (p_end - p_start))::integer / 60 + CASE WHEN v_next THEN 1440 ELSE 0 END);
  IF v_minutes < 60 THEN
    RETURN jsonb_build_object('code', 'too_short', 'minutes', 60);
  END IF;
  IF v_minutes > 600 THEN
    RETURN jsonb_build_object('code', 'too_long', 'hours', 10);
  END IF;
  IF extract(dow FROM p_date) = 0 AND p_start < '19:00'::time THEN
    RETURN jsonb_build_object('code', 'sunday_before_7');
  END IF;
  IF extract(dow FROM p_date) = 4 AND extract(day FROM p_date) BETWEEN 15 AND 21
     AND p_start < '21:00'::time AND (v_next OR p_end > '19:00'::time) THEN
    RETURN jsonb_build_object('code', 'third_thursday');
  END IF;
  RETURN public._lease_span_conflict(p_tenant, p_date, p_start, p_end, p_ignore_request);
END;
$function$;

CREATE OR REPLACE FUNCTION public._lease_social_rule_check(p_tenant uuid, p_date date, p_start time without time zone, p_end time without time zone, p_ignore_request uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v jsonb := public._lease_social_rule_code(p_tenant, p_date, p_start, p_end, p_ignore_request);
  v_label text;
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  v_label := CASE WHEN v ? 'date' THEN to_char((v->>'date')::date, 'FMDay, FMMonth FMDD') END;
  RETURN CASE v->>'code'
    WHEN 'missing_fields' THEN 'Please pick a date, a start time and an end time.'
    WHEN 'socials_not_allowed' THEN 'Socials are not part of this lease.'
    WHEN 'past_date' THEN 'Pick a date after today.'
    WHEN 'too_far' THEN 'That date is more than a year away. Please request it closer to the date.'
    WHEN 'social_start_before_9' THEN 'A social starts at 9:00 AM or later.'
    WHEN 'ends_by_midnight' THEN 'On the calendar a social ends by 11:59 PM. If you will stay later, say so in the notes.'
    WHEN 'too_short' THEN 'A social must be at least 1 hour long.'
    WHEN 'too_long' THEN 'A social can be at most 10 hours long, setup and cleanup included.'
    WHEN 'sunday_before_7' THEN 'On Sundays the earliest start is 7:00 PM because of church programming.'
    WHEN 'third_thursday' THEN 'The third Thursday of every month is reserved from 7:00 PM to 9:00 PM for the Global Ministries meeting. Please start at 9:00 PM or later, or end by 7:00 PM.'
    WHEN 'closed' THEN format('The venue is closed on %s.', v_label)
    WHEN 'booked' THEN format('Those hours are already booked on %s. Please pick another time or date.', v_label)
    WHEN 'taken'  THEN format('Those hours are already taken on %s. Please pick another time or date.', v_label)
    ELSE 'That time is not available.' END;
END;
$function$;

CREATE OR REPLACE FUNCTION public._lease_hours_rule_code(
  p_tenant uuid, p_kind text, p_from date, p_to date, p_start time, p_end time, p_ignore_request uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_today date := public._lease_today();
  v_next boolean;
  v_minutes integer;
  v_other public.lease_hours_requests%ROWTYPE;
BEGIN
  IF p_kind NOT IN ('closed', 'change', 'extra') OR p_from IS NULL THEN
    RETURN jsonb_build_object('code', 'missing_fields');
  END IF;
  IF p_from <= v_today THEN
    RETURN jsonb_build_object('code', 'past_date', 'earliest', v_today + 1);
  END IF;
  IF p_from > v_today + 365 THEN
    RETURN jsonb_build_object('code', 'too_far');
  END IF;

  IF p_kind = 'closed' THEN
    IF p_to IS NULL OR p_to < p_from THEN
      RETURN jsonb_build_object('code', 'range_backwards');
    END IF;
    IF p_to > p_from + 62 THEN
      RETURN jsonb_build_object('code', 'range_too_long');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public._lease_regular_blocks(p_tenant, p_from, p_to)) THEN
      RETURN jsonb_build_object('code', 'no_regular_hours', 'from', p_from, 'to', p_to);
    END IF;
  ELSE
    IF p_start IS NULL OR p_end IS NULL THEN
      RETURN jsonb_build_object('code', 'missing_fields');
    END IF;
    v_next := p_end <= p_start;
    IF v_next AND COALESCE((SELECT t.ends_by_midnight FROM public.lease_tenants t WHERE t.id = p_tenant), false) THEN
      RETURN jsonb_build_object('code', 'ends_by_midnight');
    END IF;
    IF v_next AND p_end > '04:00'::time THEN
      RETURN jsonb_build_object('code', 'past_midnight_end');
    END IF;
    v_minutes := (extract(epoch FROM (p_end - p_start))::integer / 60 + CASE WHEN v_next THEN 1440 ELSE 0 END);
    IF v_minutes < 30 THEN
      RETURN jsonb_build_object('code', 'too_short', 'minutes', 30);
    END IF;
    IF v_minutes > 960 THEN
      RETURN jsonb_build_object('code', 'too_long', 'hours', 16);
    END IF;
    IF p_kind = 'change' AND NOT EXISTS (SELECT 1 FROM public._lease_regular_blocks(p_tenant, p_from, p_from)) THEN
      RETURN jsonb_build_object('code', 'change_no_regular', 'date', p_from);
    END IF;
  END IF;

  -- One live request per day for closed / changed hours; extra hours may stack
  -- on a day as long as their times do not overlap.
  SELECT r.* INTO v_other FROM public.lease_hours_requests r
   WHERE r.tenant_id = p_tenant
     AND r.status IN ('pending', 'approved')
     AND (p_ignore_request IS NULL OR r.id <> p_ignore_request)
     AND r.start_date <= COALESCE(p_to, p_from) AND r.end_date >= p_from
     AND (
       p_kind <> 'extra' OR r.kind <> 'extra'
       OR tsrange(r.start_date + r.start_time,
                  r.start_date + r.end_time + CASE WHEN r.ends_next_day THEN interval '1 day' ELSE interval '0' END)
          && tsrange(p_from + p_start,
                     p_from + p_end + CASE WHEN p_end <= p_start THEN interval '1 day' ELSE interval '0' END)
     )
   ORDER BY r.start_date
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('code', 'own_overlap', 'date', GREATEST(v_other.start_date, p_from));
  END IF;

  IF p_kind <> 'closed' THEN
    RETURN public._lease_span_conflict(p_tenant, p_from, p_start, p_end, NULL);
  END IF;
  RETURN NULL;
END;
$$;
