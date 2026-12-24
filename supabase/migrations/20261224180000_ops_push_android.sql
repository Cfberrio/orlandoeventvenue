-- OEV Ops on Android: the device registry takes FCM tokens too.
-- Additive: every existing row is 'ios' and stays valid. send-push reads both
-- platforms; an older send-push keeps reading only 'ios', so the order of this
-- migration and the function deploy does not matter for iPhones.
ALTER TABLE public.push_device DROP CONSTRAINT IF EXISTS push_device_platform_check;
ALTER TABLE public.push_device
  ADD CONSTRAINT push_device_platform_check CHECK (platform IN ('ios', 'android'));

-- A user with an iPhone and an Android: when one provider fails, the retry
-- skips the phones that already got the push. claim_push_outbox returns the
-- whole row, so it carries this column without a change.
ALTER TABLE public.push_outbox
  ADD COLUMN IF NOT EXISTS delivered_device_ids uuid[] NOT NULL DEFAULT '{}';
