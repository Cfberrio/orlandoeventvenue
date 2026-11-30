-- OEV Ops push (phase 5b follow-up, 2026-11-30): the "new booking" push only
-- fired when payment_status left 'pending'. A booking that goes from
-- 'invoiced' or 'failed' to paid sent nothing. Now pending, invoiced, failed
-- (or NULL) -> paid is a new paid booking. 'refunded' is NOT an origin:
-- _sync_cancelled_payment_status moves a cancelled booking from refunded back
-- to deposit_paid/fully_paid when money is kept, and that is not a new
-- booking. Cancelled or declined bookings never push (a late payment on a
-- cancelled booking is not news for the lock screen). Paid -> paid changes
-- (fully_paid -> deposit_paid after an edit) still send nothing, and
-- deposit_paid -> fully_paid is still the balance push. The dedupe key
-- (kind:booking:admin) keeps one "new booking" push per booking.
--
-- Replaces only the trigger function; the trigger itself is unchanged.

CREATE OR REPLACE FUNCTION public.tg_booking_payment_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
DECLARE
  v_kind text;
  v_title text;
  v_body text;
  v_admin uuid;
  v_queued boolean := false;
BEGIN
  BEGIN
    IF NEW.payment_status IS NOT DISTINCT FROM OLD.payment_status THEN
      RETURN NULL;
    END IF;
    IF NEW.status::text IN ('cancelled', 'declined')
       OR COALESCE(NEW.lifecycle_status, '') = 'cancelled' THEN
      RETURN NULL;
    END IF;
    IF COALESCE(OLD.payment_status::text, 'pending') IN ('pending', 'invoiced', 'failed')
       AND NEW.payment_status::text IN ('deposit_paid', 'fully_paid') THEN
      v_kind := 'booking_deposit_paid';
      v_title := CASE WHEN NEW.payment_status::text = 'fully_paid'
                      THEN 'New booking — paid in full'
                      ELSE 'New booking — deposit paid' END;
    ELSIF OLD.payment_status::text = 'deposit_paid' AND NEW.payment_status::text = 'fully_paid' THEN
      v_kind := 'booking_balance_paid';
      v_title := 'Balance paid';
    ELSE
      RETURN NULL;
    END IF;
    -- Date only. Not the reservation number: /accesscode turns it into the
    -- client's contact details and the door code, and the lock screen is public.
    v_body := 'Event on ' || to_char(NEW.event_date, 'Dy, Mon FMDD') || '. Tap to open.';

    FOR v_admin IN
      SELECT DISTINCT ur.user_id FROM public.user_roles ur
       WHERE ur.role = 'admin' AND ur.user_id IS DISTINCT FROM auth.uid()
    LOOP
      v_queued := public._queue_push(
        v_admin, v_kind, v_title, v_body, '/admin/bookings/' || NEW.id::text,
        v_kind || ':' || NEW.id::text || ':' || v_admin::text) OR v_queued;
    END LOOP;
    IF v_queued THEN
      PERFORM public._kick_push();
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'booking payment push failed: %', SQLERRM;
  END;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_booking_payment_push() FROM PUBLIC, anon, authenticated;
