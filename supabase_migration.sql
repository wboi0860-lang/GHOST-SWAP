-- Run this SQL in your Supabase SQL Editor to enable Google + Device Fingerprint auth
-- and device banning for SWAP.

-- 1. Add Google email and device fingerprint columns to public.users
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS google_email TEXT,
  ADD COLUMN IF NOT EXISTS device_fingerprint_id TEXT;

-- Optional lookup indexes for fast sign-in checks
CREATE INDEX IF NOT EXISTS idx_users_google_email
  ON public.users (lower(google_email));

CREATE INDEX IF NOT EXISTS idx_users_device_fingerprint_id
  ON public.users (device_fingerprint_id);

-- 2. Create banned_devices table (manage bans directly in Supabase Table Editor)
CREATE TABLE IF NOT EXISTS public.banned_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_fingerprint_id TEXT UNIQUE NOT NULL,
  reason TEXT DEFAULT 'Banned for scam',
  banned_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable RLS (server uses SUPABASE_SERVICE_ROLE_KEY to check bans securely)
ALTER TABLE public.banned_devices ENABLE ROW LEVEL SECURITY;

-- Example: To ban a scammer's device in Supabase SQL Editor:
-- INSERT INTO public.banned_devices (device_fingerprint_id, reason)
-- VALUES ('PASTE_DEVICE_FINGERPRINT_ID_HERE', 'Banned for scam');

-- 3. Track one-time Terms and Conditions acceptance on public.users
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS accepted_terms BOOLEAN NOT NULL DEFAULT false;
