-- Swap Supabase Schema (Text/Metadata ONLY — Zero Blobs, Zero Supabase Storage)

create table if not exists public.users (
  ghost_id text primary key,
  swap_number text unique not null,
  username text not null default '',
  full_name text,
  area text,
  email text,
  phone_number text,
  id_type text,
  id_document_url text,
  face_video_url text,
  bank_account_number text,
  is_verified boolean not null default false,
  verified_at timestamptz,
  scam_agreement_accepted boolean not null default false,
  latitude double precision,
  longitude double precision,
  location_updated_at timestamptz,
  is_vip boolean not null default false,
  vip_until timestamptz,
  is_live boolean not null default false,
  last_seen_at timestamptz,
  swipes_today integer not null default 0,
  last_swipe_date text not null,
  bonus_followers integer not null default 0,
  avatar_url text,
  pin_hash text,
  created_at timestamptz not null default now()
);

-- Safe idempotent migrations for existing Supabase projects
alter table public.users add column if not exists swap_number text;
alter table public.users add column if not exists username text;
alter table public.users add column if not exists full_name text;
alter table public.users add column if not exists area text;
alter table public.users add column if not exists email text;
alter table public.users add column if not exists phone_number text;
alter table public.users add column if not exists id_type text;
alter table public.users add column if not exists id_document_url text;
alter table public.users add column if not exists face_video_url text;
alter table public.users add column if not exists bank_account_number text;
alter table public.users add column if not exists is_verified boolean not null default false;
alter table public.users add column if not exists verified_at timestamptz;
alter table public.users add column if not exists scam_agreement_accepted boolean not null default false;
alter table public.users add column if not exists latitude double precision;
alter table public.users add column if not exists longitude double precision;
alter table public.users add column if not exists location_updated_at timestamptz;
alter table public.users add column if not exists is_live boolean not null default false;
alter table public.users add column if not exists last_seen_at timestamptz;
alter table public.users add column if not exists bonus_followers integer not null default 0;
alter table public.users add column if not exists avatar_url text;
alter table public.users add column if not exists pin_hash text;
create unique index if not exists users_swap_number_idx on public.users (swap_number);
create index if not exists users_email_idx on public.users (lower(email));
create index if not exists users_phone_idx on public.users (phone_number);

create table if not exists public.follows (
  id text primary key,
  follower_ghost_id text not null references public.users(ghost_id) on delete cascade,
  following_ghost_id text not null references public.users(ghost_id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (follower_ghost_id, following_ghost_id)
);

create index if not exists follows_follower_idx on public.follows (follower_ghost_id);
create index if not exists follows_following_idx on public.follows (following_ghost_id);

create table if not exists public.items (
  id text primary key,
  title text not null,
  category text not null check (category in ('Clothes', 'Shoes', 'Bags', 'Tech', 'Gadgets', 'Games', 'Books', 'Watches')),
  size text not null,
  condition text not null check (condition in ('New', 'Barely Used', 'Used')),
  description text not null,
  photo_urls text[] not null, -- Cloudflare R2 public URLs
  images text[],
  image_url text,
  country text not null,
  owner_ghost_id text not null references public.users(ghost_id) on delete cascade,
  owner_id text,
  expires_at timestamptz,
  is_held boolean not null default false,
  is_swapped boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.items add column if not exists image_url text;
alter table public.items add column if not exists images text[];
alter table public.items add column if not exists owner_id text;
alter table public.items add column if not exists is_held boolean not null default false;
alter table public.items add column if not exists is_swapped boolean not null default false;
alter table public.items drop constraint if exists items_category_check;
alter table public.items add constraint items_category_check check (category in ('Clothes', 'Shoes', 'Bags', 'Tech', 'Gadgets', 'Games', 'Books', 'Watches'));

create table if not exists public.swipes (
  id text primary key,
  swiper_ghost_id text not null references public.users(ghost_id) on delete cascade,
  target_item_id text not null references public.items(id) on delete cascade,
  offered_item_id text references public.items(id) on delete set null,
  direction text not null check (direction in ('like', 'hate')),
  created_at timestamptz not null default now(),
  unique (swiper_ghost_id, target_item_id)
);

create table if not exists public.matches (
  id text primary key,
  user_a_ghost_id text not null references public.users(ghost_id) on delete cascade,
  user_b_ghost_id text not null references public.users(ghost_id) on delete cascade,
  item_a_id text not null references public.items(id) on delete cascade,
  item_b_id text not null references public.items(id) on delete cascade,
  user_a_proposed boolean not null default false,
  user_b_proposed boolean not null default false,
  swap_confirmed_at timestamptz,
  user_a_last_read_at timestamptz,
  user_b_last_read_at timestamptz,
  user_a_paid boolean not null default false,
  user_b_paid boolean not null default false,
  user_a_paystack_ref text,
  user_b_paystack_ref text,
  user_a_toll_message text,
  user_b_toll_message text,
  user_a_shipped_at timestamptz,
  user_b_shipped_at timestamptz,
  user_a_received_at timestamptz,
  user_b_received_at timestamptz,
  escrow_status text not null default 'awaiting_payment' check (
    escrow_status in ('awaiting_payment', 'partial_payment', 'held', 'completed_released', 'forfeited_refunded', 'disputed')
  ),
  escrow_started_at timestamptz,
  disputed_by text,
  dispute_reason text,
  disputed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.matches add column if not exists user_a_proposed boolean not null default false;
alter table public.matches add column if not exists user_b_proposed boolean not null default false;
alter table public.matches add column if not exists swap_confirmed_at timestamptz;
alter table public.matches add column if not exists user_a_last_read_at timestamptz;
alter table public.matches add column if not exists user_b_last_read_at timestamptz;
alter table public.matches add column if not exists user_a_paystack_ref text;
alter table public.matches add column if not exists user_b_paystack_ref text;
alter table public.matches add column if not exists user_a_toll_message text;
alter table public.matches add column if not exists user_b_toll_message text;
alter table public.matches add column if not exists disputed_by text;
alter table public.matches add column if not exists dispute_reason text;
alter table public.matches add column if not exists disputed_at timestamptz;

create table if not exists public.messages (
  id text primary key,
  match_id text not null references public.matches(id) on delete cascade,
  sender_ghost_id text not null references public.users(ghost_id) on delete cascade,
  body text not null,
  image_url text,
  shared_item_id text,
  created_at timestamptz not null default now()
);

alter table public.messages add column if not exists image_url text;
alter table public.messages add column if not exists shared_item_id text;

create table if not exists public.paystack_payments (
  id text primary key,
  kind text not null check (kind in ('swap_fee', 'vip')),
  amount_usd numeric(10, 2) not null,
  reference text,
  ghost_id text not null,
  match_id text,
  created_at timestamptz not null default now()
);

-- Public Supabase Storage bucket for item photos
insert into storage.buckets (id, name, public)
values ('item-images', 'item-images', true)
on conflict (id) do update set public = true;

do $$
begin
  if not exists (
    select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'Public read item-images'
  ) then
    create policy "Public read item-images"
      on storage.objects for select
      using (bucket_id = 'item-images');
  end if;
  if not exists (
    select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'Upload item-images'
  ) then
    create policy "Upload item-images"
      on storage.objects for insert
      with check (bucket_id = 'item-images');
  end if;
end $$;
