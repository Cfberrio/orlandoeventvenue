-- Every current lessee can request events (ClickUp 1dfqjx71hkt). Separate from
-- 20261223210000 on purpose: apply it after the new Approve screen is published.
UPDATE public.lease_tenants SET allows_socials = true WHERE NOT allows_socials AND status <> 'former';
