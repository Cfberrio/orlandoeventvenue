-- Receipt result for paid standalone invoices (ClickUp 1dfqjx6y59h).
-- stripe-webhook used to swallow an SMTP failure after marking the invoice
-- paid: paid, no receipt, nobody knew. It now records the outcome and OEV
-- Admin shows "Receipt not sent". Additive; old functions ignore the columns.
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS receipt_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS receipt_error text;
