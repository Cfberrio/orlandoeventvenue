-- Bar policy copy (ClickUp 1dfqjx6yzpd, Luis 2026-12-11). NOT APPLIED by the
-- author: apply only after Luis approves the before/after copy, and after
-- 20261211120000 (schema + pricing). Idempotent: safe to run twice.
--
-- 1. Event Page rules (venue_access_content.venue_rules): the alcohol rule
--    becomes ALCOHOL_LONG and the catering line drops "must be approved".
--    The rules are editable in admin Page Content, so rows are matched by
--    their opening words, not by the full seeded text.
-- 2. The three OEV AI prompts (brand_prompts, channels sms / email / gmail):
--    a new version row per channel replaces the active one (same pattern the
--    agents read: one active row per brand_id + channel). Every line that
--    carries the old bar model (Chara Mobile Bar, the $250 vetting fee, the
--    per-guest package list, the "Bar for 90 guests" example) is removed and
--    a bar policy block with ALCOHOL_LONG + BAR_SETUP + the suggested reply is
--    appended. A guard at the end aborts the whole migration if any old
--    phrase is still live, so nothing half-updated ships.
--
-- Before applying, read the live prompts once to confirm the removed lines
-- are only bar lines:
--   SELECT channel, version, prompt_text FROM brand_prompts bp JOIN brand b ON b.id = bp.brand_id
--   WHERE b.code = 'OEV' AND bp.active;

-- ---------------------------------------------------------------------------
-- 1. Event Page rules
-- ---------------------------------------------------------------------------
UPDATE public.venue_access_content vc
SET venue_rules = (
  SELECT jsonb_agg(
           CASE WHEN jsonb_typeof(section->'rules') = 'array' THEN
             jsonb_set(section, '{rules}', (
               SELECT COALESCE(jsonb_agg(
                 CASE
                   WHEN r->>'rule' ILIKE 'All alcohol service must be arranged%'
                     OR r->>'rule' ILIKE '%bringing your own alcohol are not allowed%'
                   THEN jsonb_build_object(
                     'rule', 'Alcohol: You''re welcome to bring your own beer, wine or liquor. If alcohol is served at your event, an Orlando Event Venue bartender must serve it: $99/hour, 2-hour minimum, booked with your reservation. Guests must be 21 or older to drink. Serving alcohol without an OEV bartender carries a $500 fee.',
                     'fee', NULL)
                   WHEN r->>'rule' ILIKE 'Outside caterers are welcome but must be approved%'
                   THEN jsonb_set(r, '{rule}', to_jsonb('Outside caterers are welcome. Professional caterers show proof of insurance.'::text))
                   -- Caterers no longer need approval, so the cooking fee stops mentioning "unapproved caterer".
                   WHEN r->>'fee' ILIKE '%unapproved caterer%'
                   THEN jsonb_set(r, '{fee}', to_jsonb('$500 for cooking on site'::text))
                   ELSE r
                 END ORDER BY ord), '[]'::jsonb)
               FROM jsonb_array_elements(section->'rules') WITH ORDINALITY AS x(r, ord)
             ))
           ELSE section END
           ORDER BY sord)
  FROM jsonb_array_elements(vc.venue_rules) WITH ORDINALITY AS s(section, sord)
)
WHERE jsonb_typeof(vc.venue_rules) = 'array'
  AND jsonb_array_length(vc.venue_rules) > 0
  AND (vc.venue_rules::text ILIKE '%All alcohol service must be arranged%'
    OR vc.venue_rules::text ILIKE '%bringing your own alcohol are not allowed%'
    OR vc.venue_rules::text ILIKE '%Outside caterers are welcome but must be approved%'
    OR vc.venue_rules::text ILIKE '%unapproved caterer%');

-- ---------------------------------------------------------------------------
-- 2. OEV AI prompts: new version per channel
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_brand uuid;
  v_row public.brand_prompts%ROWTYPE;
  v_text text;
  v_version text;
  v_policy constant text :=
    E'\n\nBAR & ALCOHOL POLICY (December 2026; this replaces any older bar, alcohol or bartender rule):\n'
    || E'- Alcohol: You''re welcome to bring your own beer, wine or liquor. If alcohol is served at your event, an Orlando Event Venue bartender must serve it: $99/hour, 2-hour minimum, booked with your reservation. Guests must be 21 or older to drink. Serving alcohol without an OEV bartender carries a $500 fee.\n'
    || E'- Bar Setup ($99 flat): 2 high-top cocktail tables, 1 tall serving table/bar, a cooler or drink tubs, and serving utensils. Drinks and ice are not included.\n'
    || E'- Food, catering, vendors and decor are free to bring. Never say alcohol is not allowed, and never quote per-guest bar packages (they are retired).\n'
    || E'- Suggested reply when a lead asks about alcohol or bar service: "Yes, bring your own drinks. If alcohol is served we just need an OEV bartender, $99/hr with a 2-hour minimum. Want me to add it to your quote?"';
  -- The bar lines of the live v3 prompts, by their opening words (dry run
  -- 12/11 against prod: a broad keyword match also removed the escalation
  -- list and the SMS length rule). 'n' = newline-sensitive, 'g' = every match.
  v_old_lines constant text :=
    '^[^\n]*(Bar service \(paid add-on|Alcohol rule \(|Alcohol \(non-profit|\) ALCOHOL/BAR)[^\n]*(\n|$)';
BEGIN
  SELECT id INTO v_brand FROM public.brand WHERE code = 'OEV';
  IF v_brand IS NULL THEN
    RAISE NOTICE 'brand OEV not found; prompts skipped';
    RETURN;
  END IF;

  FOR v_row IN
    SELECT * FROM public.brand_prompts
    WHERE brand_id = v_brand AND active AND channel IN ('sms', 'email', 'gmail')
    ORDER BY channel
  LOOP
    -- Already migrated (second run): leave it alone.
    CONTINUE WHEN v_row.prompt_text LIKE '%BAR & ALCOHOL POLICY (December 2026%';

    v_text := regexp_replace(v_row.prompt_text, v_old_lines, '', 'gn');
    -- Escalation lists keep their other items; only the Chara item goes.
    v_text := replace(v_text, 'non-Chara vendor decisions, ', '');
    v_text := rtrim(v_text) || v_policy;
    v_version := v_row.version || '-bar2026-12';

    UPDATE public.brand_prompts SET active = false, updated_at = now() WHERE id = v_row.id;
    INSERT INTO public.brand_prompts (brand, brand_id, channel, version, prompt_text, active, notes)
    VALUES (v_row.brand, v_row.brand_id, v_row.channel, v_version, v_text, true,
            'Bar policy 2026-12 (ClickUp 1dfqjx6yzpd): BYOB + required OEV bartender $99/h, 2-h min; Bar Setup $99. Previous version: '
            || v_row.version || ' (id ' || v_row.id || ').');
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Guard: nothing with the old policy may still be live.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(bp.channel || ' ' || bp.version, ', ') INTO v_bad
  FROM public.brand_prompts bp
  JOIN public.brand b ON b.id = bp.brand_id
  WHERE b.code = 'OEV' AND bp.active
    -- \mChara\M: whole word, so the SMS rule "160 characters" does not trip it.
    AND (bp.prompt_text ~* '(\mChara\M|vetting fee|/guest|House Beer|2,129)');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'old bar policy still in active OEV prompts: %', v_bad;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.venue_access_content
    WHERE venue_rules::text ILIKE '%bringing your own alcohol are not allowed%'
       OR venue_rules::text ILIKE '%Outside alcohol, outside bartenders%'
  ) THEN
    RAISE EXCEPTION 'old alcohol rule still on the Event Page (venue_access_content.venue_rules)';
  END IF;
END $$;
