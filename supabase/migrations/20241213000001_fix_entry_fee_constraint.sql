-- Fix: Allow free competitions (entry_fee = 0)
-- The existing constraint "positive_entry_fee" requires entry_fee > 0,
-- but the join_competition RPC blocks ALL paid entries (entry_fee > 0).
-- This means no competition can be joined. Free competitions need entry_fee = 0.

ALTER TABLE public.competitions DROP CONSTRAINT IF EXISTS positive_entry_fee;
ALTER TABLE public.competitions ADD CONSTRAINT non_negative_entry_fee CHECK (entry_fee >= 0);
