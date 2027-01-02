export type ItemCategory =
  | 'Clothes'
  | 'Shoes'
  | 'Bags'
  | 'Tech'
  | 'Gadgets'
  | 'Games'
  | 'Books'
  | 'Watches';

export type ItemCondition = 'New' | 'Barely Used' | 'Used';

export type EscrowStatus =
  | 'awaiting_payment'
  | 'partial_payment'
  | 'held'
  | 'completed_released'
  | 'forfeited_refunded'
  | 'disputed';

export type PackageStage = 'preparing' | 'leaving' | 'in_transit' | 'arrived';

export interface FollowUserSummary {
  ghost_id: string;
  swap_number: string;
  username: string;
  full_name?: string | null;
  area?: string | null;
  is_live?: boolean;
  is_vip: boolean;
  is_100k_creator: boolean;
  followers_count: number;
}

export interface LiveUserSummary {
  ghost_id: string;
  swap_number: string;
  username: string;
  full_name: string | null;
  area: string | null;
  avatar_url: string | null;
  is_vip: boolean;
  is_live: boolean;
  last_seen_at: string | null;
}

export interface GhostUser {
  ghost_id: string;
  swap_number: string;
  username: string;
  full_name: string | null;
  area: string | null;
  email: string | null;
  google_email?: string | null;
  device_fingerprint_id?: string | null;
  phone_number?: string | null;
  scam_agreement_accepted: boolean;
  accepted_terms: boolean;
  can_make_swap: boolean;
  is_live?: boolean;
  avatar_url: string | null;
  latitude: number | null;
  longitude: number | null;
  location_updated_at: string | null;
  is_vip: boolean;
  is_100k_creator: boolean;
  has_gold_profile: boolean;
  vip_until: string | null;
  swipes_today: number;
  last_swipe_date: string;
  swipes_remaining: number;
  swipes_limit: number; // 30 for free (and 100K-only creators), 50 for VIP
  posts_count: number;
  max_posts: number | null; // 3 for free, null for VIP
  followers_count: number;
  following_count: number;
  likes_count: number | null; // Hidden (null) until user pays VIP
  created_at: string;
}

export interface SwapItem {
  id: string;
  title: string;
  category: ItemCategory;
  size: string;
  condition: ItemCondition;
  description: string;
  photo_urls: string[];
  images?: string[];
  image_url?: string | null;
  country: string;
  owner_ghost_id: string;
  owner_id?: string;
  owner_swap_number?: string;
  owner_username?: string;
  owner_full_name?: string | null;
  owner_area?: string | null;
  owner_avatar_url?: string | null;
  owner_is_vip?: boolean; // Strictly paid VIP only (never true for 100K-only creators)
  owner_is_following?: boolean;
  likes_count?: number 
  liked_by_me?: boolean;
  is_held?: boolean;
  is_swapped?: boolean;
  expires_at: string | null;
  created_at: string;
}

// Strict Public View: Name, Photo, VIP Badge, Area ONLY (NEVER Email or Fingerprint)
export interface PublicUserProfile {
  ghost_id: string;
  swap_number: string;
  username: string;
  full_name: string | null;
  area: string | null;
  is_live?: boolean;
  avatar_url: string | null;
  is_vip: boolean;
  is_100k_creator: boolean;
  has_gold_profile: boolean;
  posts_count: number;
  followers_count: number;
  following_count: number;
  is_following: boolean;
  followers: FollowUserSummary[];
  following: FollowUserSummary[];
  created_at: string;
  items: SwapItem[];
}

export interface MatchView {
  id: string;
  partner_ghost_id: string;
  partner_swap_number: string;
  partner_username: string;
  partner_full_name: string | null;
  partner_area: string | null;
  partner_is_live?: boolean;
  partner_avatar_url: string | null;
  partner_is_vip: boolean;
  // Strictly null until map_unlocked === true; when unlocked, returns Area-level coordinates only
  partner_latitude: number | null;
  partner_longitude: number | null;
  partner_location_updated_at: string | null;
  map_unlocked: boolean;
  my_toll_message: string | null;
  partner_toll_message: string | null;
  my_item: SwapItem;
  partner_item: SwapItem;
  i_proposed: boolean;
  partner_proposed: boolean;
  swap_confirmed: boolean;
  swap_confirmed_at: string | null;
  unread_count: number;
  i_paid: boolean;
  partner_paid: boolean;
  i_shipped_at: string | null;
  partner_shipped_at: string | null;
  i_received_at: string | null;
  partner_received_at: string | null;
  my_package_stage: PackageStage;
  partner_package_stage: PackageStage;
  escrow_status: EscrowStatus;
  escrow_started_at: string | null;
  can_claim_timeout: boolean;
  can_report_dispute: boolean;
  disputed_at: string | null;
  dispute_reason: string | null;
  days_since_escrow: number;
  last_message: string | null;
  last_message_at: string | null;
  created_at: string;
}

export interface SharedPostPreview {
  id: string;
  title: string;
  photo_url: string;
  category: ItemCategory;
  size: string;
  condition: ItemCondition;
}

export interface ChatMessage {
  id: string;
  match_id: string;
  sender_ghost_id: string;
  sender_swap_number: string;
  sender_username: string;
  sender_is_vip: boolean;
  body: string;
  image_url?: string | null;
  shared_item_id?: string | null;
  shared_item?: SharedPostPreview | null;
  created_at: string;
}

export interface IncomingLike {
  swipe_id: string;
  liker_ghost_id: string;
  liker_swap_number?: string;
  liker_username?: string;
  target_item: SwapItem;
  offered_item: SwapItem | null;
  created_at: string;
}


export const ITEM_CATEGORIES: ItemCategory[] = [
  'Clothes',
  'Shoes',
  'Bags',
  'Tech',
  'Gadgets',
  'Games',
  'Books',
  'Watches',
];

export const ITEM_CONDITIONS: ItemCondition[] = ['New', 'Barely Used', 'Used'];
