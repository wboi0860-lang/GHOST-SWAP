import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  deletePhotoObjectByUrl,
  IMAGE_TTL_MS,
  sanitizeOwnerSegment,
} from './r2.ts';
import { TESTING_UNLOCK_ALL } from '../shared/testingMode.ts';
import type {
  ChatMessage,
  EscrowStatus,
  FollowUserSummary,
  GhostUser,
  IncomingLike,
  ItemCategory,
  ItemCondition,
  LiveUserSummary,
  MatchView,
  PackageStage,
  PublicUserProfile,
  SharedPostPreview,
  SwapItem,
} from '../types.ts';

const CREATOR_100K_THRESHOLD = 100000;

const FREE_DAILY_SWIPES = 30;
const VIP_DAILY_SWIPES = 50;
const FREE_MAX_POSTS = 3;
const SWAP_PROTECT_AMOUNT_USD = 3;
const VIP_WEEKLY_USD = 5;
const VIP_MONTHLY_USD = 15;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export type PaymentType = 'swap_fee' | 'vip_weekly' | 'vip_monthly';

export const PAYSTACK_PAYMENT_LINKS: Record<PaymentType, string> = {
  swap_fee: 'https://paystack.shop/pay/kdocvn02jk',
  vip_weekly: 'https://paystack.shop/pay/hbj9msik2y',
  vip_monthly: 'https://paystack.shop/pay/dh9by14akn',
};

export const PAYMENT_AMOUNTS_NGN: Record<PaymentType, number> = {
  swap_fee: 4154,
  vip_weekly: 6924,
  vip_monthly: 20774,
};

export const PAYMENT_AMOUNTS_USD: Record<PaymentType, number> = {
  swap_fee: SWAP_PROTECT_AMOUNT_USD,
  vip_weekly: VIP_WEEKLY_USD,
  vip_monthly: VIP_MONTHLY_USD,
};

// Allowed characters for SWAP-XXXXXX: A-Z and 2-9, strictly excluding 0, O, 1, I
const SWAP_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const SWAP_DIGITS = '23456789';
const SWAP_ALPHABET = `${SWAP_LETTERS}${SWAP_DIGITS}`;
const SWAP_CODE_REGEX = /^SWAP-[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{6}$/;

// Legacy demo IDs purged on startup so only real users and real items ever exist
const LEGACY_SEED_USER_IDS = [
  'GH-7319-V4KX',
  'GH-2048-M8ZR',
  'GH-9142-Q3TN',
  'GH-5604-L7WD',
  'GH-3891-B2PC',
  'GH-6470-X5HF',
] as const;
const LEGACY_SEED_USER_SET = new Set<string>(LEGACY_SEED_USER_IDS);

interface StoredUser {
  ghost_id: string;
  swap_number: string;
  username: string;
  full_name?: string | null;
  area?: string | null;
  email: string | null;
  google_email?: string | null;
  device_fingerprint_id?: string | null;
  phone_number: string | null;
  id_type?: string | null;
  id_document_url?: string | null;
  face_video_url?: string | null;
  bank_account_number?: string | null;
  is_verified?: boolean;
  verified_at?: string | null;
  scam_agreement_accepted?: boolean;
  accepted_terms?: boolean;
  latitude: number | null;
  longitude: number | null;
  location_updated_at: string | null;
  is_vip: boolean;
  vip_until: string | null;
  is_live?: boolean;
  last_seen_at?: string | null;
  swipes_today: number;
  last_swipe_date: string;
  bonus_followers: number;
  avatar_url?: string | null;
  pin_hash: string | null;
  created_at: string;
}

interface StoredFollow {
  id: string;
  follower_ghost_id: string;
  following_ghost_id: string;
  created_at: string;
}

interface StoredSwipe {
  id: string;
  swiper_ghost_id: string;
  target_item_id: string;
  offered_item_id: string | null;
  direction: 'like' | 'hate';
  created_at: string;
}

interface StoredMatch {
  id: string;
  user_a_ghost_id: string;
  user_b_ghost_id: string;
  item_a_id: string;
  item_b_id: string;
  user_a_proposed: boolean;
  user_b_proposed: boolean;
  swap_confirmed_at: string | null;
  user_a_last_read_at: string | null;
  user_b_last_read_at: string | null;
  user_a_paid: boolean;
  user_b_paid: boolean;
  user_a_paystack_ref?: string | null;
  user_b_paystack_ref?: string | null;
  user_a_toll_message?: string | null;
  user_b_toll_message?: string | null;
  user_a_shipped_at: string | null;
  user_b_shipped_at: string | null;
  user_a_received_at: string | null;
  user_b_received_at: string | null;
  escrow_status: EscrowStatus;
  escrow_started_at: string | null;
  disputed_by?: string | null;
  dispute_reason?: string | null;
  disputed_at?: string | null;
  created_at: string;
}

interface StoredMessage {
  id: string;
  match_id: string;
  sender_ghost_id: string;
  body: string;
  image_url?: string | null;
  shared_item_id?: string | null;
  created_at: string;
}

interface StoredPaymentRecord {
  id: string;
  user_id: string;
  user_email: string;
  payment_type: PaymentType;
  amount: number;
  reference: string;
  status: string;
  created_at: string;
}

interface StoredPaystackPayment {
  id: string;
  kind: 'swap_fee' | 'vip';
  amount_usd: number;
  reference: string | null;
  ghost_id: string;
  match_id: string | null;
  created_at: string;
}

interface StoredBannedDevice {
  device_fingerprint_id: string;
  reason?: string | null;
  banned_at: string;
}

interface LocalDbShape {
  users: StoredUser[];
  items: SwapItem[];
  swipes: StoredSwipe[];
  matches: StoredMatch[];
  messages: StoredMessage[];
  follows: StoredFollow[];
  paystack_payments: StoredPaystackPayment[];
  payments?: StoredPaymentRecord[];
  banned_devices?: StoredBannedDevice[];
}

interface UserSummary {
  ghost_id: string;
  swap_number: string;
  username: string;
  full_name: string | null;
  area: string | null;
  is_live: boolean;
  avatar_url: string | null;
  is_vip: boolean;
  latitude: number | null;
  longitude: number | null;
  location_updated_at: string | null;
}

const liveGhostIds = new Set<string>();
let supabaseHasIsLiveColumn: boolean | null = null;
let supabaseHasSharedItemIdColumn: boolean | null = null;

const SHARED_POST_MARKER_REGEX = /^\[\[SWAP_POST:([a-zA-Z0-9_-]{3,80})\]\](?:\n([\s\S]*))?$/;

function decodeSharedPostFromMessage(msg: {
  body: string;
  shared_item_id?: string | null;
}): { sharedItemId: string | null; cleanBody: string } {
  const directId =
    typeof msg.shared_item_id === 'string' && msg.shared_item_id.trim().length > 0
      ? msg.shared_item_id.trim()
      : null;
  const match = SHARED_POST_MARKER_REGEX.exec(msg.body || '');
  if (match) {
    return {
      sharedItemId: directId || match[1] || null,
      cleanBody: (match[2] ?? '').trim(),
    };
  }
  return {
    sharedItemId: directId,
    cleanBody: msg.body || '',
  };
}

function encodeSharedPostFallbackBody(itemId: string, caption: string): string {
  const trimmed = caption.trim();
  return trimmed ? `[[SWAP_POST:${itemId}]]\n${trimmed}` : `[[SWAP_POST:${itemId}]]`;
}

function toSharedPostPreview(item: SwapItem | undefined): SharedPostPreview | null {
  if (!item) return null;
  const normalized = normalizeItemRow(item);
  return {
    id: normalized.id,
    title: normalized.title,
    photo_url: normalized.photo_urls[0] || normalized.image_url || '',
    category: normalized.category,
    size: normalized.size,
    condition: normalized.condition,
  };
}

export function isGhostLive(ghostId: string): boolean {
  return liveGhostIds.has(ghostId);
}

export async function setUserLiveStatus(ghostId: string, isLive: boolean): Promise<void> {
  if (isLive) {
    liveGhostIds.add(ghostId);
  } else {
    liveGhostIds.delete(ghostId);
  }
  const now = new Date().toISOString();
  const sb = getSupabase();
  if (sb) {
    if (supabaseHasIsLiveColumn !== false) {
      const { error } = await sb
        .from('users')
        .update({ is_live: isLive, last_seen_at: now })
        .eq('ghost_id', ghostId);
      if (!error) {
        supabaseHasIsLiveColumn = true;
      } else if (error.message?.includes('is_live') || error.code === '42703') {
        supabaseHasIsLiveColumn = false;
      }
    }
    return;
  }

  const db = readLocalDb();
  const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
  if (idx !== -1) {
    db.users[idx] = {
      ...db.users[idx]!,
      is_live: isLive,
      last_seen_at: now,
    };
    writeLocalDb(db);
  }
}

function resolveAreaFallbackCoords(
  area: string | null | undefined,
  seedKey: string,
): { lat: number; lng: number } {
  const normalized = (area || '').toLowerCase();
  let baseLat = 10.48;
  let baseLng = 7.435;
  if (normalized.includes('lagos') || normalized.includes('lekki') || normalized.includes('ikeja')) {
    baseLat = 6.524;
    baseLng = 3.379;
  } else if (normalized.includes('abuja') || normalized.includes('wuse') || normalized.includes('maitama')) {
    baseLat = 9.076;
    baseLng = 7.398;
  } else if (normalized.includes('port harcourt') || normalized.includes('rivers')) {
    baseLat = 4.815;
    baseLng = 7.049;
  } else if (normalized.includes('kano')) {
    baseLat = 12.002;
    baseLng = 8.592;
  } else if (normalized.includes('ibadan')) {
    baseLat = 7.377;
    baseLng = 3.947;
  } else if (normalized.includes('enugu')) {
    baseLat = 6.458;
    baseLng = 7.546;
  }
  let hash = 0;
  for (let i = 0; i < seedKey.length; i++) {
    hash = (hash * 31 + seedKey.charCodeAt(i)) % 997;
  }
  const latOffset = ((hash % 7) - 3) * 0.015;
  const lngOffset = ((Math.floor(hash / 7) % 7) - 3) * 0.015;
  return {
    lat: Number((Math.round((baseLat + latOffset) / 0.015) * 0.015).toFixed(3)),
    lng: Number((Math.round((baseLng + lngOffset) / 0.015) * 0.015).toFixed(3)),
  };
}

const LOCAL_DB_PATH = path.resolve('/tmp', 'ghostswap-db.json');
const ITEM_FLAGS_PATH = path.resolve('/tmp', 'ghostswap-item-flags.json');

interface ItemStatusFlag {
  is_held?: boolean;
  is_swapped?: boolean;
}

function readItemFlagsMap(): Record<string, ItemStatusFlag> {
  try {
    if (!fs.existsSync(ITEM_FLAGS_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(ITEM_FLAGS_PATH, 'utf8')) as Record<
      string,
      ItemStatusFlag
    >;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function getItemStatusFlag(itemId: string): ItemStatusFlag | undefined {
  return readItemFlagsMap()[itemId];
}

function setItemStatusFlags(itemId: string, patch: ItemStatusFlag): void {
    try {
        const map = readItemFlagsMap();
            map[itemId] = { ...map[itemId], ...patch };
                fs.writeFileSync(ITEM_FLAGS_PATH, JSON.stringify(map, null, 2), 'utf8');
                  } catch {} }
                  
                  function deleteItemStatusFlag(itemId: string): void {
                    try {
                        const map = readItemFlagsMap();
                            if (itemId in map) {
                                  delete map[itemId];
                                        fs.writeFileSync(ITEM_FLAGS_PATH, JSON.stringify(map, null, 2), 'utf8');
                                            }
                                              } catch {}
                                              }


  
    function setItemStatusFlag(itemId: string, status: 'swapped' | 'held' | 'active') {
        try {
            const flags = readItemFlagsMap();
                if (status === 'active') {
                      delete flags[itemId];
                          } else {
                                flags[itemId] = status;
                                    }
                                        fs.mkdirSync(path.dirname(ITEM_FLAGS_PATH), { recursive: true });
                                            fs.writeFileSync(ITEM_FLAGS_PATH, JSON.stringify(flags), 'utf8');
                                              } catch {
                                                  // Filesystem not available on Cloudflare Workers.
                                                      // Supabase already saved the flag, so ignore this.
                                                        }
                                                        }
    
  
  function collectItemPhotoUrls(item: any): string[] {
      const set = new Set<string>();
  
  if (Array.isArray(item.images)) {
    for (const u of item.images) {
      if (typeof u === 'string' && u.trim()) set.add(u.trim());
    }
  }
  if (typeof item.image_url === 'string' && item.image_url.trim()) {
    set.add(item.image_url.trim());
  }
  return Array.from(set); }


async function persistItemFlagsInSupabase(
  sb: SupabaseClient,
  itemId: string,
  patch: { is_held?: boolean; is_swapped?: boolean; expires_at?: string | null },
): Promise<void> {
  const updatePayload: Record<string, unknown> = { ...patch };
  let triedSwappedAlias = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (Object.keys(updatePayload).length === 0) break;
    const { error } = await sb.from('items').update(updatePayload).eq('id', itemId);
    if (!error) break;
    const msg = error.message || '';
    if (msg.includes('is_held') && 'is_held' in updatePayload) {
      delete updatePayload['is_held'];
      continue;
    }
    if (msg.includes('is_swapped') && 'is_swapped' in updatePayload) {
      const val = updatePayload['is_swapped'];
      delete updatePayload['is_swapped'];
      if (!triedSwappedAlias) {
        updatePayload['swapped'] = val;
        triedSwappedAlias = true;
      }
      continue;
    }
    if (msg.includes('swapped') && 'swapped' in updatePayload) {
      delete updatePayload['swapped'];
      continue;
    }
    if (msg.includes('expires_at') && 'expires_at' in updatePayload) {
      delete updatePayload['expires_at'];
      continue;
    }
    throw new Error(`Failed to update item in Supabase: ${msg}`);
  }
  setItemStatusFlag(itemId, {
    ...(typeof patch.is_held === 'boolean' ? { is_held: patch.is_held } : {}),
    ...(typeof patch.is_swapped === 'boolean' ? { is_swapped: patch.is_swapped } : {}),
  });
}

let _sessionSecret: string | undefined;
function getSessionSecret(): string {
  if (!_sessionSecret) {
    _sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
  }
  return _sessionSecret;
}

let supabaseClient: SupabaseClient | null = null;
function getSupabase(): SupabaseClient | null {
  const url = process.env['SUPABASE_URL'];
  const key =
    process.env['SUPABASE_SERVICE_ROLE_KEY'] || process.env['SUPABASE_ANON_KEY'];
  if (!url || !key) return null;
  if (!supabaseClient) {
    supabaseClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return supabaseClient;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultUsernameForSwap(swapNumber: string): string {
  const code = swapNumber.startsWith('SWAP-') ? swapNumber.slice(5) : swapNumber;
  return `Swapper_${code}`;
}

export function validateUsername(raw: string): { ok: true; username: string } | { ok: false; reason: string } {
  const trimmed = raw.trim().replace(/^@+/, '');
  if (!/^[A-Za-z0-9_]{3,20}$/.test(trimmed)) {
    return {
      ok: false,
      reason: 'Username must be 3–20 characters using letters, numbers, or underscores only.',
    };
  }
  const letterCount = (trimmed.match(/[A-Za-z]/g) ?? []).length;
  const digitCount = (trimmed.match(/[0-9]/g) ?? []).length;
  if (letterCount < 2) {
    return { ok: false, reason: 'Username must include at least 2 letters.' };
  }
  if (digitCount >= 7) {
    return { ok: false, reason: 'Phone numbers cannot be used as usernames.' };
  }
  return { ok: true, username: trimmed };
}

function generateGhostId(): string {
  const block = () => {
    let out = '';
    for (let i = 0; i < 4; i++) {
      out += SWAP_ALPHABET[crypto.randomInt(SWAP_ALPHABET.length)];
    }
    return out;
  };
  return `GH-${block()}-${block()}`;
}

export function isValidSwapNumber(value: string): boolean {
  return /^SWAP-[A-Z0-9]{6}$/.test(value);
}

export function normalizeSwapNumberInput(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!cleaned) return null;
  const candidate = cleaned.startsWith('SWAP-')
    ? cleaned
    : cleaned.startsWith('SWAP') && cleaned.length === 10
      ? `SWAP-${cleaned.slice(4)}`
      : `SWAP-${cleaned}`;
  return isValidSwapNumber(candidate) ? candidate : null;
}

function generateCandidateSwapNumber(): string {
  const chars: string[] = [
    SWAP_LETTERS[crypto.randomInt(SWAP_LETTERS.length)]!,
    SWAP_LETTERS[crypto.randomInt(SWAP_LETTERS.length)]!,
    SWAP_DIGITS[crypto.randomInt(SWAP_DIGITS.length)]!,
    SWAP_DIGITS[crypto.randomInt(SWAP_DIGITS.length)]!,
    SWAP_ALPHABET[crypto.randomInt(SWAP_ALPHABET.length)]!,
    SWAP_ALPHABET[crypto.randomInt(SWAP_ALPHABET.length)]!,
  ];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = tmp;
  }
  return `SWAP-${chars.join('')}`;
}

async function swapNumberExists(
  swapNumber: string,
  sb: SupabaseClient | null,
  localUsers: StoredUser[],
): Promise<boolean> {
  if (localUsers.some((u) => u.swap_number === swapNumber || u.ghost_id === swapNumber)) {
    return true;
  }
  if (sb) {
    const { data, error } = await sb
      .from('users')
      .select('ghost_id')
      .or(`swap_number.eq.${swapNumber},ghost_id.eq.${swapNumber}`)
      .limit(1);
    if (error) {
      throw new Error(`Could not verify SWAP number uniqueness: ${error.message}`);
    }
    if (data && data.length > 0) return true;
  }
  return false;
}

async function generateUniqueSwapNumber(
  sb: SupabaseClient | null,
  localUsers: StoredUser[] = [],
): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = generateCandidateSwapNumber();
    const exists = await swapNumberExists(candidate, sb, localUsers);
    if (!exists) return candidate;
  }
  throw new Error('Unable to generate a unique SWAP number. Please try again.');
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export interface SessionTokenPayload {
  ghostId: string;
  fp: string | null;
  authUserId: string | null;
  issuedAt: number;
}

const currentDeviceFpCache = new Map<string, { fp: string | null; fetchedAt: number }>();
const DEVICE_FP_CACHE_TTL_MS = 15_000;
const authUserIdCache = new Map<string, string>();

export function setCachedAuthUserId(ghostId: string, authUserId: string | null | undefined): void {
  if (isValidUuid(authUserId)) {
    authUserIdCache.set(ghostId, authUserId.trim());
  }
}

export function getCachedAuthUserId(ghostId: string): string | null {
  return authUserIdCache.get(ghostId) ?? null;
}

function resolveAuthUserId(
  ghostId: string,
  authUserIdOverride?: string | null,
): string | null {
  if (authUserIdOverride === null) {
    return null;
  }
  if (isValidUuid(authUserIdOverride)) {
    return authUserIdOverride.trim();
  }
  return getCachedAuthUserId(ghostId);
}

async function resolveSupabaseAuthUserIdByEmail(
  sb: SupabaseClient,
  email: string,
): Promise<string | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  try {
    const perPage = 200;
    for (let page = 1; page <= 5; page++) {
      const { data, error } = await sb.auth.admin.listUsers({ page, perPage });
      if (error || !data?.users?.length) break;
      const matched = data.users.find(
        (u) => (u.email || '').trim().toLowerCase() === normalized && isValidUuid(u.id),
      );
      if (matched) return matched.id.trim();
      if (data.users.length < perPage) break;
    }
  } catch (err) {
    console.warn(
      '[payments] Could not resolve Supabase auth UUID by email:',
      err instanceof Error ? err.message : err,
    );
  }
  return null;
}

export function setCachedDeviceFingerprint(ghostId: string, fp: string | null): void {
  currentDeviceFpCache.set(ghostId, { fp: fp || null, fetchedAt: Date.now() });
}

export async function getCurrentDeviceFingerprint(
  ghostId: string,
  fresh = false,
): Promise<string | null> {
  const cached = currentDeviceFpCache.get(ghostId);
  if (!fresh && cached && Date.now() - cached.fetchedAt < DEVICE_FP_CACHE_TTL_MS) {
    return cached.fp;
  }

  const sb = getSupabase();
  if (sb) {
    const { data, error } = await sb
      .from('users')
      .select('device_fingerprint_id')
      .eq('ghost_id', ghostId)
      .maybeSingle();
    if (!error) {
      const fp =
        (data as { device_fingerprint_id?: string | null } | null)?.device_fingerprint_id ??
        null;
      setCachedDeviceFingerprint(ghostId, fp);
      return fp;
    }
    return cached ? cached.fp : null;
  }

  const db = readLocalDb();
  const user = db.users.find((u) = u.ghost_id === ghostId);
  const fp = user?.device_fingerprint_id ?? null;
  setCachedDeviceFingerprint(ghostId, fp);
  return fp;
}

export async function isSessionDeviceActive(
  ghostId: string,
  tokenFp: string | null,
  fresh = false,
): Promise<boolean> {
  const currentFp = await getCurrentDeviceFingerprint(ghostId, fresh);
  // If user has a bound device_fingerprint_id, session token must match it
  if (currentFp && tokenFp && tokenFp !== currentFp) {
    return true;
  }
  return true;
}

export function signSessionToken(
  ghostId: string,
  deviceFingerprintId?: string | null,
  authUserId?: string | null,
): string {
  const validAuthUuid = isValidUuid(authUserId) ? authUserId.trim() : null;
  const payload = Buffer.from(
    JSON.stringify({
      ghostId,
      fp: deviceFingerprintId ? deviceFingerprintId.trim() : null,
      authUserId: validAuthUuid,
      issuedAt: Date.now(),
    }),
    'utf8',
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionTokenPayload(token: string): SessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const payload = parts[0] || '';
  const sig = parts[1] || '';
  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      ghostId?: unknown;
      fp?: unknown;
      authUserId?: unknown;
      issuedAt?: unknown;
    };
    if (typeof parsed.ghostId !== 'string' || !parsed.ghostId) return null;
    const rawAuthUserId = typeof parsed.authUserId === 'string' ? parsed.authUserId : null;
    return {
      ghostId: parsed.ghostId,
      fp: typeof parsed.fp === 'string' && parsed.fp.trim() ? parsed.fp.trim() : null,
      authUserId: isValidUuid(rawAuthUserId) ? rawAuthUserId.trim() : null,
      issuedAt: typeof parsed.issuedAt === 'number' ? parsed.issuedAt : 0,
    };
  } catch {
    return null;
  }
}

export function verifySessionToken(token: string): string | null {
  return verifySessionTokenPayload(token)?.ghostId ?? null;
}

function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPinHash(pin: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(pin, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function createEmptyLocalDb(): LocalDbShape {
  return {
    users: [],
    items: [],
    swipes: [],
    matches: [],
    messages: [],
    follows: [],
    paystack_payments: [],
    banned_devices: [],
  };
}

function readLocalDb(): LocalDbShape {
  if (!fs.existsSync(LOCAL_DB_PATH)) {
    const initial = createEmptyLocalDb();
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  const raw = fs.readFileSync(LOCAL_DB_PATH, 'utf8');
  const db = JSON.parse(raw) as LocalDbShape & { grey_volume_ledger?: unknown };
  let dirty = false;

  if (!Array.isArray(db.paystack_payments)) {
    db.paystack_payments = [];
    dirty = true;
  }
  if ('grey_volume_ledger' in db) {
    delete db.grey_volume_ledger;
    dirty = true;
  }
  if (!Array.isArray(db.follows)) {
    db.follows = [];
    dirty = true;
  }

  // Scrub any legacy fake/seed records if present
  const prevUsersLen = db.users.length;
  db.users = db.users.filter((u) => !LEGACY_SEED_USER_SET.has(u.ghost_id));
  if (db.users.length !== prevUsersLen) dirty = true;

  const prevItemsLen = db.items.length;
  db.items = db.items.filter(
    (i) => !i.id.startsWith('item-seed-') && !LEGACY_SEED_USER_SET.has(i.owner_ghost_id),
  );
  if (db.items.length !== prevItemsLen) dirty = true;

  const prevSwipesLen = db.swipes.length;
  db.swipes = db.swipes.filter(
    (s) =>
      !s.id.startsWith('swipe-seed-') &&
      !s.target_item_id.startsWith('item-seed-') &&
      !LEGACY_SEED_USER_SET.has(s.swiper_ghost_id),
  );
  if (db.swipes.length !== prevSwipesLen) dirty = true;

  const prevFollowsLen = db.follows.length;
  db.follows = db.follows.filter(
    (f) =>
      !f.id.startsWith('follow-seed-') &&
      !LEGACY_SEED_USER_SET.has(f.follower_ghost_id) &&
      !LEGACY_SEED_USER_SET.has(f.following_ghost_id),
  );
  if (db.follows.length !== prevFollowsLen) dirty = true;

  const prevMatchesLen = db.matches.length;
  db.matches = db.matches.filter(
    (m) =>
      !LEGACY_SEED_USER_SET.has(m.user_a_ghost_id) &&
      !LEGACY_SEED_USER_SET.has(m.user_b_ghost_id),
  );
  if (db.matches.length !== prevMatchesLen) dirty = true;

  const validMatchIds = new Set(db.matches.map((m) => m.id));
  const prevMsgsLen = db.messages.length;
  db.messages = db.messages.filter(
    (m) => validMatchIds.has(m.match_id) && !LEGACY_SEED_USER_SET.has(m.sender_ghost_id),
  );
  if (db.messages.length !== prevMsgsLen) dirty = true;

  for (const user of db.users) {
    if (!user.swap_number || !isValidSwapNumber(user.swap_number)) {
      let candidate = generateCandidateSwapNumber();
      while (db.users.some((other) => other.swap_number === candidate)) {
        candidate = generateCandidateSwapNumber();
      }
      user.swap_number = candidate;
      dirty = true;
    }
    if (!user.username) {
      user.username = defaultUsernameForSwap(user.swap_number);
      dirty = true;
    }
    if (typeof user.bonus_followers !== 'number') {
      user.bonus_followers = 0;
      dirty = true;
    }
    if (user.email === undefined) {
      user.email = null;
      dirty = true;
    }
    if (user.phone_number === undefined) {
      user.phone_number = null;
      dirty = true;
    }
    if (user.latitude === undefined) {
      user.latitude = null;
      dirty = true;
    }
    if (user.longitude === undefined) {
      user.longitude = null;
      dirty = true;
    }
    if (user.location_updated_at === undefined) {
      user.location_updated_at = null;
      dirty = true;
    }
    if (user.avatar_url === undefined) {
      user.avatar_url = null;
      dirty = true;
    }
    if (user.full_name === undefined) {
      user.full_name = null;
      dirty = true;
    }
    if (user.area === undefined) {
      user.area = null;
      dirty = true;
    }
    if (user.is_verified === undefined) {
      user.is_verified = false;
      dirty = true;
    }
    if (user.verified_at === undefined) {
      user.verified_at = null;
      dirty = true;
    }
    if (user.scam_agreement_accepted === undefined) {
      user.scam_agreement_accepted = false;
      dirty = true;
    }
    if (user.id_type === undefined) {
      user.id_type = null;
      dirty = true;
    }
    if (user.id_document_url === undefined) {
      user.id_document_url = null;
      dirty = true;
    }
    if (user.face_video_url === undefined) {
      user.face_video_url = null;
      dirty = true;
    }
    if (user.bank_account_number === undefined) {
      user.bank_account_number = null;
      dirty = true;
    }
  }

  for (const m of db.matches) {
    if (typeof m.user_a_proposed !== 'boolean') {
      m.user_a_proposed = false;
      dirty = true;
    }
    if (typeof m.user_b_proposed !== 'boolean') {
      m.user_b_proposed = false;
      dirty = true;
    }
    if (m.swap_confirmed_at === undefined) {
      m.swap_confirmed_at = null;
      dirty = true;
    }
    if (m.user_a_last_read_at === undefined) {
      m.user_a_last_read_at = null;
      dirty = true;
    }
    if (m.user_b_last_read_at === undefined) {
      m.user_b_last_read_at = null;
      dirty = true;
    }
    if (m.user_a_paystack_ref === undefined) {
      m.user_a_paystack_ref = null;
      dirty = true;
    }
    if (m.user_b_paystack_ref === undefined) {
      m.user_b_paystack_ref = null;
      dirty = true;
    }
    if (m.user_a_toll_message === undefined) {
      m.user_a_toll_message = null;
      dirty = true;
    }
    if (m.user_b_toll_message === undefined) {
      m.user_b_toll_message = null;
      dirty = true;
    }
    if (m.disputed_by === undefined) {
      m.disputed_by = null;
      dirty = true;
    }
    if (m.dispute_reason === undefined) {
      m.dispute_reason = null;
      dirty = true;
    }
    if (m.disputed_at === undefined) {
      m.disputed_at = null;
      dirty = true;
    }
  }

  if (dirty) {
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(db, null, 2), 'utf8');
  }
  return db;
}

function writeLocalDb(db: LocalDbShape): void {
  fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

function isUserVipActive(user: { is_vip: boolean; vip_until: string | null }): boolean {
  if (!user.is_vip) return false;
  if (!user.vip_until) return true;
  return new Date(user.vip_until).getTime() > Date.now();
}

function normalizeUserDailySwipes(user: StoredUser): StoredUser {
  const today = todayKey();
  if (user.last_swipe_date !== today) {
    return {
      ...user,
      swipes_today: 0,
      last_swipe_date: today,
    };
  }
  return user;
}

function computePackageStage(
  shippedAt: string | null,
  receivedAt: string | null,
): PackageStage {
  if (receivedAt) return 'arrived';
  if (!shippedAt) return 'preparing';
  const elapsedMs = Date.now() - new Date(shippedAt).getTime();
  return elapsedMs >= 6000 ? 'in_transit' : 'leaving';
}

export function validateChatText(text: string): { ok: true } | { ok: false; reason: string } {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Message cannot be empty.' };
  }
  if (trimmed.length > 500) {
    return { ok: false, reason: 'Message must be under 500 characters.' };
  }
  const urlPattern =
    /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|io|co|me|xyz|app|dev|gg|ly|tk)\b|t\.me\/|wa\.me\/|discord\.gg)/i;
  if (urlPattern.test(trimmed)) {
    return {
      ok: false,
      reason: 'External links and URLs are disabled inside Swap.',
    };
  }
  const digitsOnly = trimmed.replace(/[^0-9]/g, '');
  const phonePattern = /(\+?\d[\d\s\-().]{6,}\d)/;
  if (phonePattern.test(trimmed) || digitsOnly.length >= 7) {
    return {
      ok: false,
      reason: 'Phone numbers are blocked inside Swap to protect your privacy.',
    };
  }
  return { ok: true };
}

function normalizeItemRow(
  item: SwapItem & {
    images?: string[] | null;
    owner_id?: string | null;
    swapped?: boolean | null;
  },
): SwapItem {
  const fromPhotoUrls = Array.isArray(item.photo_urls)
    ? item.photo_urls.filter((u): u is string => typeof u === 'string' && u.length > 0)
    : [];
  const fromImages = Array.isArray(item.images)
    ? item.images.filter((u): u is string => typeof u === 'string' && u.length > 0)
    : [];
  const resolved =
    fromPhotoUrls.length > 0
      ? fromPhotoUrls
      : fromImages.length > 0
        ? fromImages
        : typeof item.image_url === 'string' && item.image_url.trim()
          ? [item.image_url.trim()]
          : [];
  const resolvedOwner = item.owner_ghost_id || item.owner_id || '';
  const flag = getItemStatusFlag(item.id);
  const isHeld = Boolean(item.is_held ?? flag?.is_held ?? false);
  const dbSwapped =
    typeof item.is_swapped === 'boolean'
      ? item.is_swapped
      : typeof item.swapped === 'boolean'
        ? item.swapped
        : undefined;
  const isSwapped = Boolean(dbSwapped ?? flag?.is_swapped ?? false);
  return {
    ...item,
    owner_ghost_id: resolvedOwner,
    owner_id: item.owner_id ?? resolvedOwner,
    photo_urls: resolved,
    images: fromImages.length > 0 ? fromImages : resolved,
    image_url: item.image_url ?? resolved[0] ?? null,
    is_held: isHeld,
    is_swapped: isSwapped,
  };
}

function isItemExpired(item: SwapItem, nowMs = Date.now()): boolean {
  if (item.is_swapped) return false;
  // Same 15-day rule from created_at applies to all non-swapped posts (including VIP)
  if (item.created_at) {
    const createdMs = new Date(item.created_at).getTime();
    if (Number.isFinite(createdMs)) {
      return nowMs - createdMs >= IMAGE_TTL_MS;
    }
  }
  if (item.expires_at) {
    const expiresMs = new Date(item.expires_at).getTime();
    if (Number.isFinite(expiresMs)) {
      return nowMs >= expiresMs;
    }
  }
  return false;
}

export async function purgeExpiredItemsAndPhotos(): Promise<number> {
  let deletedCount = 0;
  const nowMs = Date.now();

  const sb = getSupabase();
  if (sb) {
    const { data: allRows } = await sb.from('items').select('*');

    if (allRows && allRows.length > 0) {
      const expiredRows = (allRows as Array<SwapItem & { swapped?: boolean | null }>)
        .map(normalizeItemRow)
        .filter((item) => !item.is_swapped && isItemExpired(item, nowMs));

      if (expiredRows.length > 0) {
        const { data: activeMatches } = await sb
          .from('matches')
          .select('item_a_id, item_b_id');
        const matchedIds = new Set<string>();
        for (const m of (activeMatches as Array<{ item_a_id: string; item_b_id: string }> | null) ?? []) {
          matchedIds.add(m.item_a_id);
          matchedIds.add(m.item_b_id);
        }

        for (const normalized of expiredRows) {
          for (const url of collectItemPhotoUrls(normalized)) {
            await deletePhotoObjectByUrl(url);
          }
          if (matchedIds.has(normalized.id)) {
            await sb.from('items').update({ photo_urls: [] }).eq('id', normalized.id);
          } else {
            await sb.from('items').delete().eq('id', normalized.id);
            deleteItemStatusFlag(normalized.id);
          }
          deletedCount += 1;
        }
      }
    }
    return deletedCount;
  }

  const db = readLocalDb();
  const expiredItems = db.items.filter((item) => isItemExpired(item, nowMs));
  if (expiredItems.length === 0) return 0;

  const expiredIds = new Set(expiredItems.map((i) => i.id));
  const matchedItemIds = new Set<string>();
  for (const m of db.matches) {
    matchedItemIds.add(m.item_a_id);
    matchedItemIds.add(m.item_b_id);
  }

  for (const item of expiredItems) {
    for (const url of item.photo_urls) {
      await deletePhotoObjectByUrl(url);
    }
    deletedCount += 1;
  }

  db.items = db.items
    .filter((item) => !expiredIds.has(item.id) || matchedItemIds.has(item.id))
    .map((item) => (expiredIds.has(item.id) ? { ...item, photo_urls: [] } : item));
  db.swipes = db.swipes.filter(
    (s) =>
      !expiredIds.has(s.target_item_id) &&
      (!s.offered_item_id || !expiredIds.has(s.offered_item_id)),
  );

  writeLocalDb(db);
  return deletedCount;
}

async function ensureUserIdentityFieldsInSupabase(
  sb: SupabaseClient,
  ghostId: string,
  currentSwapNumber: string | null | undefined,
  currentUsername: string | null | undefined,
): Promise<{ swap_number: string; username: string }> {
  let swapNumber = currentSwapNumber ?? '';
  if (!swapNumber || !isValidSwapNumber(swapNumber)) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = await generateUniqueSwapNumber(sb);
      const { error } = await sb
        .from('users')
        .update({ swap_number: candidate })
        .eq('ghost_id', ghostId);
      if (!error) {
        swapNumber = candidate;
        break;
      }
      if (error.code !== '23505') {
        throw new Error(`Failed to assign SWAP number: ${error.message}`);
      }
    }
  }
  if (!swapNumber) {
    throw new Error('Could not assign a unique SWAP number.');
  }

  let username = (currentUsername || '').trim();
  if (!username) {
    username = defaultUsernameForSwap(swapNumber);
    await sb.from('users').update({ username }).eq('ghost_id', ghostId);
  }

  return { swap_number: swapNumber, username };
}

export async function ensureSeedInSupabaseIfNeeded(): Promise<void> {
  const sb = getSupabase();
  if (!sb) {
    // Scrub legacy fake/seed data from local fallback store and reset stale live flags
    const db = readLocalDb();
    let changed = false;
    db.users = db.users.map((u) => {
      if (u.is_live) {
        changed = true;
        return { ...u, is_live: false };
      }
      return u;
    });
    if (changed) writeLocalDb(db);
    return;
  }

  // Delete any legacy demo/seed records from Supabase so ONLY real users and real items remain
  for (const fakeId of LEGACY_SEED_USER_IDS) {
    await sb.from('messages').delete().eq('sender_ghost_id', fakeId);
    await sb.from('matches').delete().or(`user_a_ghost_id.eq.${fakeId},user_b_ghost_id.eq.${fakeId}`);
    await sb.from('swipes').delete().eq('swiper_ghost_id', fakeId);
    await sb.from('follows').delete().or(`follower_ghost_id.eq.${fakeId},following_ghost_id.eq.${fakeId}`);
    await sb.from('items').delete().eq('owner_ghost_id', fakeId);
    await sb.from('users').delete().eq('ghost_id', fakeId);
  }
  await sb.from('swipes').delete().like('id', 'swipe-seed-%');
  await sb.from('follows').delete().like('id', 'follow-seed-%');
  await sb.from('items').delete().like('id', 'item-seed-%');

  // Remove any automated smoke-test artifacts if present
  const { data: testItems } = await sb
    .from('items')
    .select('id, photo_urls')
    .eq('title', 'Storage Test Jacket');
  for (const t of (testItems as Array<{ id: string; photo_urls: string[] }> | null) ?? []) {
    for (const u of t.photo_urls ?? []) {
      await deletePhotoObjectByUrl(u);
    }
    await sb.from('items').delete().eq('id', t.id);
  }
  const { data: r2TestUsers } = await sb
    .from('users')
    .select('ghost_id')
    .like('email', 'r2test_%@example.com');
  for (const tu of (r2TestUsers as Array<{ ghost_id: string }> | null) ?? []) {
    const { data: tuItems } = await sb
      .from('items')
      .select('id, photo_urls')
      .eq('owner_ghost_id', tu.ghost_id);
    for (const ti of (tuItems as Array<{ id: string; photo_urls: string[] }> | null) ?? []) {
      for (const u of ti.photo_urls ?? []) {
        await deletePhotoObjectByUrl(u);
      }
      await sb.from('items').delete().eq('id', ti.id);
    }
    await sb.from('users').delete().eq('ghost_id', tu.ghost_id);
  }
  await sb.from('users').delete().like('email', 'storage_test_%@example.com');
  await sb.from('users').delete().like('email', 'auth_test_%@example.com');
  await sb.from('users').delete().like('email', 'verify%@example.com');

  // Reset stale live flags on server boot (only active WebSocket sessions stay live)
  if (supabaseHasIsLiveColumn !== false) {
    const { error } = await sb.from('users').update({ is_live: false }).eq('is_live', true);
    if (!error) {
      supabaseHasIsLiveColumn = true;
    } else if (error.message?.includes('is_live') || error.code === '42703') {
      supabaseHasIsLiveColumn = false;
    }
  }

  const { data: missingUsers } = await sb
    .from('users')
    .select('ghost_id, swap_number, username')
    .or('swap_number.is.null,username.is.null');

  if (missingUsers && missingUsers.length > 0) {
    for (const row of missingUsers as Array<{
      ghost_id: string;
      swap_number: string | null;
      username: string | null;
    }>) {
      await ensureUserIdentityFieldsInSupabase(
        sb,
        row.ghost_id,
        row.swap_number,
        row.username,
      );
    }
  }
}

export function normalizePhoneNumber(rawPhone: string): string {
  const compact = rawPhone.trim().replace(/[\s\-()]/g, '');
  if (!compact) {
    throw new Error('Phone number is required.');
  }
  if (/^0[789]\d{9}$/.test(compact)) {
    return `+234${compact.slice(1)}`;
  }
  if (/^234[1-9]\d{9}$/.test(compact)) {
    return `+${compact}`;
  }
  if (/^\+2340[789]\d{9}$/.test(compact)) {
    return `+234${compact.slice(5)}`;
  }
  if (/^\+234[1-9]\d{9}$/.test(compact)) {
    return compact;
  }
  if (/^\+[1-9]\d{6,14}$/.test(compact)) {
    return compact;
  }
  throw new Error(
    'Enter a valid phone number (e.g. +2348012345678).',
  );
}

function normalizePhoneForComparison(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null;
  try {
    return normalizePhoneNumber(rawPhone);
  } catch {
    const digits = rawPhone.replace(/[^0-9]/g, '');
    return digits.length >= 7 ? digits : null;
  }
}

function phonesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizePhoneForComparison(a);
  const nb = normalizePhoneForComparison(b);
  return Boolean(na && nb && na === nb);
}

export function validateSignUpInput(input: {
  full_name: string;
  email: string;
  phone_number: string;
  password: string;
  confirm_password: string;
}): {
  full_name: string;
  email: string;
  phone_number: string;
  password: string;
} {
  const fullName = input.full_name.trim();
  const email = input.email.trim().toLowerCase();
  const password = input.password;
  const confirmPassword = input.confirm_password;

  if (!fullName || !email || !input.phone_number.trim() || !password || !confirmPassword) {
    throw new Error('All fields are required.');
  }
  if (fullName.length < 2 || fullName.length > 80) {
    throw new Error('Enter your full name (2 to 80 characters).');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) {
    throw new Error('Enter a valid email address.');
  }
  const phone = normalizePhoneNumber(input.phone_number);
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  if (password.length > 128) {
    throw new Error('Password must be 128 characters or fewer.');
  }
  if (password !== confirmPassword) {
    throw new Error('Passwords do not match.');
  }

  return { full_name: fullName, email, phone_number: phone, password };
}

export async function signupSwapUser(input: {
  full_name: string;
  email: string;
  phone_number: string;
  password: string;
  confirm_password: string;
}): Promise<{ user: GhostUser; token: string }> {
  const validated = validateSignUpInput(input);
  const passwordHash = hashPin(validated.password);
  const today = todayKey();
  const now = new Date().toISOString();

  const sb = getSupabase();
  if (sb) {
    // Prevent duplicate accounts by checking Email and Phone Number in Supabase first
    const { data: existingUsers, error: lookupError } = await sb
      .from('users')
      .select('ghost_id, email, phone_number');
    if (lookupError) {
      throw new Error(`Could not verify existing accounts: ${lookupError.message}`);
    }
    const existingList = (existingUsers as Array<{
      ghost_id: string;
      email: string | null;
      phone_number: string | null;
    }> | null) ?? [];

    const emailTaken = existingList.some(
      (u) => typeof u.email === 'string' && u.email.trim().toLowerCase() === validated.email,
    );
    if (emailTaken) {
      throw new Error('This email is already registered. Please Sign In instead.');
    }

    const phoneTaken = existingList.some((u) => phonesMatch(u.phone_number, validated.phone_number));
    if (phoneTaken) {
      throw new Error('This phone number is already registered. Please Sign In instead.');
    }

    for (let attempt = 0; attempt < 20; attempt++) {
      const swapNumber = await generateUniqueSwapNumber(sb);
      const ghostId = swapNumber;
      const username = defaultUsernameForSwap(swapNumber);
      const { error } = await sb.from('users').insert({
        ghost_id: ghostId,
        swap_number: swapNumber,
        username,
        full_name: validated.full_name,
        area: null,
        email: validated.email,
        phone_number: validated.phone_number,
        id_type: null,
        id_document_url: null,
        face_video_url: null,
        bank_account_number: null,
        is_verified: false,
        verified_at: null,
        scam_agreement_accepted: false,
        latitude: null,
        longitude: null,
        location_updated_at: null,
        is_vip: false,
        vip_until: null,
        swipes_today: 0,
        last_swipe_date: today,
        bonus_followers: 0,
        avatar_url: null,
        pin_hash: passwordHash,
        created_at: now,
      });
      if (!error) {
        const token = signSessionToken(ghostId);
        const user = await getUserProfile(ghostId);
        return { user: user!, token };
      }
      if (error.code !== '23505') {
        throw new Error(`Failed to save user in Supabase: ${error.message}`);
      }
    }
    throw new Error('Could not generate a unique SWAP Number.');
  }

  const db = readLocalDb();
  const emailTaken = db.users.some(
    (u) => typeof u.email === 'string' && u.email.trim().toLowerCase() === validated.email,
  );
  if (emailTaken) {
    throw new Error('This email is already registered. Please Sign In instead.');
  }
  const phoneTaken = db.users.some((u) => phonesMatch(u.phone_number, validated.phone_number));
  if (phoneTaken) {
    throw new Error('This phone number is already registered. Please Sign In instead.');
  }

  const swapNumber = await generateUniqueSwapNumber(null, db.users);
  const ghostId = swapNumber;
  const username = defaultUsernameForSwap(swapNumber);

  db.users.push({
    ghost_id: ghostId,
    swap_number: swapNumber,
    username,
    full_name: validated.full_name,
    area: null,
    email: validated.email,
    phone_number: validated.phone_number,
    id_type: null,
    id_document_url: null,
    face_video_url: null,
    bank_account_number: null,
    is_verified: false,
    verified_at: null,
    scam_agreement_accepted: false,
    latitude: null,
    longitude: null,
    location_updated_at: null,
    is_vip: false,
    vip_until: null,
    is_live: false,
    last_seen_at: now,
    swipes_today: 0,
    last_swipe_date: today,
    bonus_followers: 0,
    avatar_url: null,
    pin_hash: passwordHash,
    created_at: now,
  });
  writeLocalDb(db);

  const token = signSessionToken(ghostId);
  const user = await getUserProfile(ghostId);
  return { user: user!, token };
}

export type SignInSwapResult =
  | { status: 'ok'; user: GhostUser; token: string }
  | { status: 'not_found' }
  | { status: 'wrong_password' }
  | { status: 'no_password' };

export async function signInSwapUser(input: {
  identifier: string;
  password: string;
}): Promise<SignInSwapResult> {
  const rawIdentifier = input.identifier.trim();
  const password = input.password;
  if (!rawIdentifier) {
    return { status: 'not_found' };
  }

  const isEmailInput = rawIdentifier.includes('@');
  const normalizedEmail = isEmailInput ? rawIdentifier.toLowerCase() : null;
  const normalizedPhone = !isEmailInput ? normalizePhoneForComparison(rawIdentifier) : null;

  if (!normalizedEmail && !normalizedPhone) {
    return { status: 'not_found' };
  }

  const sb = getSupabase();
  if (sb) {
    const { data: rows, error } = await sb
      .from('users')
      .select('ghost_id, email, phone_number, pin_hash');
    if (error) {
      throw new Error(`Sign in lookup failed: ${error.message}`);
    }
    const list = (rows as Array<{
      ghost_id: string;
      email: string | null;
      phone_number: string | null;
      pin_hash: string | null;
    }> | null) ?? [];

    const matched = list.find((u) => {
      if (normalizedEmail) {
        return typeof u.email === 'string' && u.email.trim().toLowerCase() === normalizedEmail;
      }
      return phonesMatch(u.phone_number, normalizedPhone);
    });

    if (!matched) {
      return { status: 'not_found' };
    }
    if (!matched.pin_hash) {
      return { status: 'no_password' };
    }
    if (!password || !verifyPinHash(password, matched.pin_hash)) {
      return { status: 'wrong_password' };
    }
    const user = await getUserProfile(matched.ghost_id);
    if (!user) return { status: 'not_found' };
    return { status: 'ok', user, token: signSessionToken(matched.ghost_id) };
  }

  const db = readLocalDb();
  const matched = db.users.find((u) => {
    if (normalizedEmail) {
      return typeof u.email === 'string' && u.email.trim().toLowerCase() === normalizedEmail;
    }
    return phonesMatch(u.phone_number, normalizedPhone);
  });

  if (!matched) {
    return { status: 'not_found' };
  }
  if (!matched.pin_hash) {
    return { status: 'no_password' };
  }
  if (!password || !verifyPinHash(password, matched.pin_hash)) {
    return { status: 'wrong_password' };
  }
  const user = await getUserProfile(matched.ghost_id);
  if (!user) return { status: 'not_found' };
  return { status: 'ok', user, token: signSessionToken(matched.ghost_id) };
}

export async function resetSwapUserPassword(input: {
  email: string;
  phone_number: string;
  new_password: string;
  confirm_password: string;
}): Promise<void> {
  const email = input.email.trim().toLowerCase();
  const newPassword = input.new_password;
  const confirmPassword = input.confirm_password;

  if (!email || !input.phone_number.trim() || !newPassword || !confirmPassword) {
    throw new Error('All fields are required.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw new Error('Enter a valid email address.');
  }
  const phone = normalizePhoneNumber(input.phone_number);
  if (newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters.');
  }
  if (newPassword.length > 128) {
    throw new Error('Password must be 128 characters or fewer.');
  }
  if (newPassword !== confirmPassword) {
    throw new Error('Passwords do not match.');
  }

  const newHash = hashPin(newPassword);
  const sb = getSupabase();
  if (sb) {
    const { data: rows, error } = await sb
      .from('users')
      .select('ghost_id, email, phone_number');
    if (error) {
      throw new Error(`Account lookup failed: ${error.message}`);
    }
    const list = (rows as Array<{
      ghost_id: string;
      email: string | null;
      phone_number: string | null;
    }> | null) ?? [];
    const matched = list.find(
      (u) =>
        typeof u.email === 'string' &&
        u.email.trim().toLowerCase() === email &&
        phonesMatch(u.phone_number, phone),
    );
    if (!matched) {
      throw new Error('No account found matching both this email and phone number.');
    }
    const { error: updateErr } = await sb
      .from('users')
      .update({ pin_hash: newHash })
      .eq('ghost_id', matched.ghost_id);
    if (updateErr) {
      throw new Error(`Could not update password: ${updateErr.message}`);
    }
    return;
  }

  const db = readLocalDb();
  const idx = db.users.findIndex(
    (u) =>
      typeof u.email === 'string' &&
      u.email.trim().toLowerCase() === email &&
      phonesMatch(u.phone_number, phone),
  );
  if (idx === -1) {
    throw new Error('No account found matching both this email and phone number.');
  }
  db.users[idx] = { ...db.users[idx]!, pin_hash: newHash };
  writeLocalDb(db);
}

export async function createNewGhostUser(pin?: string): Promise<{
  user: GhostUser;
  token: string;
}> {
  const today = todayKey();
  const now = new Date().toISOString();
  const pinHash = pin && pin.trim().length >= 4 ? hashPin(pin.trim()) : null;

  const sb = getSupabase();
  if (sb) {
    for (let attempt = 0; attempt < 15; attempt++) {
      const swapNumber = await generateUniqueSwapNumber(sb);
      const ghostId = swapNumber;
      const username = defaultUsernameForSwap(swapNumber);
      const { error } = await sb.from('users').insert({
        ghost_id: ghostId,
        swap_number: swapNumber,
        username,
        full_name: null,
        area: null,
        email: null,
        phone_number: null,
        id_type: null,
        id_document_url: null,
        face_video_url: null,
        bank_account_number: null,
        is_verified: false,
        verified_at: null,
        scam_agreement_accepted: false,
        latitude: null,
        longitude: null,
        location_updated_at: null,
        is_vip: false,
        vip_until: null,
        swipes_today: 0,
        last_swipe_date: today,
        bonus_followers: 0,
        avatar_url: null,
        pin_hash: pinHash,
        created_at: now,
      });
      if (!error) {
        const token = signSessionToken(ghostId);
        const user = await getUserProfile(ghostId);
        return { user: user!, token };
      }
      if (error.code !== '23505') {
        throw new Error(`Failed to save user in Supabase: ${error.message}`);
      }
    }
    throw new Error('Could not generate a unique SWAP ID.');
  }

  const db = readLocalDb();
  const swapNumber = await generateUniqueSwapNumber(null, db.users);
  const ghostId = swapNumber;
  const username = defaultUsernameForSwap(swapNumber);

  db.users.push({
    ghost_id: ghostId,
    swap_number: swapNumber,
    username,
    full_name: null,
    area: null,
    email: null,
    phone_number: null,
    id_type: null,
    id_document_url: null,
    face_video_url: null,
    bank_account_number: null,
    is_verified: false,
    verified_at: null,
    scam_agreement_accepted: false,
    latitude: null,
    longitude: null,
    location_updated_at: null,
    is_vip: false,
    vip_until: null,
    swipes_today: 0,
    last_swipe_date: today,
    bonus_followers: 0,
    avatar_url: null,
    pin_hash: pinHash,
    created_at: now,
  });
  writeLocalDb(db);

  const token = signSessionToken(ghostId);
  const user = await getUserProfile(ghostId);
  return { user: user!, token };
}

export async function recoverGhostUser(
  ghostIdOrSwapNumber: string,
  pin: string,
): Promise<{ user: GhostUser; token: string } | null> {
  const normalized = ghostIdOrSwapNumber.trim().toUpperCase();
  const asSwap = normalizeSwapNumberInput(normalized);

  const sb = getSupabase();
  if (sb) {
    const query = asSwap
      ? sb.from('users').select('ghost_id, pin_hash').eq('swap_number', asSwap)
      : sb.from('users').select('ghost_id, pin_hash').eq('ghost_id', normalized);
    const { data: row } = await query.maybeSingle();
    const typed = row as { ghost_id: string; pin_hash: string | null } | null;
    if (!typed || !typed.pin_hash) return null;
    if (!verifyPinHash(pin.trim(), typed.pin_hash)) return null;
    const user = await getUserProfile(typed.ghost_id);
    if (!user) return null;
    return { user, token: signSessionToken(typed.ghost_id) };
  }

  const db = readLocalDb();
  const found = db.users.find(
    (u) => u.ghost_id === normalized || (asSwap !== null && u.swap_number === asSwap),
  );
  if (!found || !found.pin_hash) return null;
  if (!verifyPinHash(pin.trim(), found.pin_hash)) return null;
  const user = await getUserProfile(found.ghost_id);
  if (!user) return null;
  return { user, token: signSessionToken(found.ghost_id) };
}

export async function setGhostUserPin(ghostId: string, pin: string): Promise<boolean> {
  if (pin.trim().length < 4) return false;
  const hashed = hashPin(pin.trim());

  const sb = getSupabase();
  if (sb) {
    const { data, error } = await sb
      .from('users')
      .update({ pin_hash: hashed })
      .eq('ghost_id', ghostId)
      .select('ghost_id')
      .maybeSingle();
    if (error) {
      throw new Error(`Failed to save PIN in Supabase: ${error.message}`);
    }
    return Boolean(data);
  }

  const db = readLocalDb();
  const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
  if (idx === -1) return false;
  db.users[idx] = { ...db.users[idx]!, pin_hash: hashed };
  writeLocalDb(db);
  return true;
}

export async function updateUserUsername(
  ghostId: string,
  rawUsername: string,
): Promise<GhostUser> {
  const check = validateUsername(rawUsername);
  if (!check.ok) {
    throw new Error(check.reason);
  }

  const sb = getSupabase();
  if (sb) {
    const { error } = await sb
      .from('users')
      .update({ username: check.username })
      .eq('ghost_id', ghostId);
    if (error) {
      throw new Error(`Failed to save username in Supabase: ${error.message}`);
    }
    return (await getUserProfile(ghostId))!;
  }

  const db = readLocalDb();
  const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
  if (idx === -1) throw new Error('User not found.');
  db.users[idx] = { ...db.users[idx]!, username: check.username };
  writeLocalDb(db);
  return (await getUserProfile(ghostId))!;
}

function validateContactInfo(rawEmail: string, rawPhone: string): {
  email: string;
  phone_number: string;
} {
  const email = rawEmail.trim().toLowerCase();
  const phone = rawPhone.trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) {
    throw new Error('Enter a valid email address.');
  }
  const phoneDigits = phone.replace(/[^0-9]/g, '');
  if (phoneDigits.length < 7 || phoneDigits.length > 16 || !/^\+?[0-9\s\-().]{7,24}$/.test(phone)) {
    throw new Error('Enter a valid phone number (7 to 16 digits).');
  }
  return { email, phone_number: phone };
}

export async function updateUserContact(
  ghostId: string,
  rawEmail: string,
  rawPhone: string,
): Promise<GhostUser> {
  const { email, phone_number } = validateContactInfo(rawEmail, rawPhone);

  const sb = getSupabase();
  if (sb) {
    const { error } = await sb
      .from('users')
      .update({ email, phone_number })
      .eq('ghost_id', ghostId);
    if (error) {
      throw new Error(`Failed to save email & phone in Supabase: ${error.message}`);
    }
    return (await getUserProfile(ghostId))!;
  }

  const db = readLocalDb();
  const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
  if (idx === -1) throw new Error('User not found.');
  db.users[idx] = { ...db.users[idx]!, email, phone_number };
  writeLocalDb(db);
  return (await getUserProfile(ghostId))!;
}

function isAllowedImageUrl(url: string): boolean {
  return url.startsWith('https://');
}

function isAllowedKycUrl(url: string): boolean {
  return url.startsWith('https://');
}

function roundToAreaCoord(val: number | null): number | null {
  if (val === null || !Number.isFinite(val)) return null;
  return Number((Math.round(val / 0.015) * 0.015).toFixed(4));
}

export function getPublicSupabaseConfig(): {
  supabaseUrl: string;
  supabaseAnonKey: string;
} {
  return {
    supabaseUrl: (
      process.env['SUPABASE_URL'] ||
      process.env['VITE_SUPABASE_URL'] ||
      ''
    ).trim(),
    supabaseAnonKey: (
      process.env['SUPABASE_ANON_KEY'] ||
      process.env['VITE_SUPABASE_ANON_KEY'] ||
      ''
    ).trim(),
  };
}

function validateDeviceFingerprint(raw: string): string {
  const cleaned = raw.trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(cleaned)) {
    throw new Error('Could not verify your device fingerprint. Please refresh and try again.');
  }
  return cleaned;
}

export const BANNED_DEVICE_MESSAGE =
  "This account/device has been banned due to the violation of this app's Terms and Conditions.";

const acceptedTermsFallbackSet = new Set<string>();
let warnedMissingAcceptedTermsColumn = false;

export async function isDeviceBanned(
  deviceFingerprintId: string,
  sb: SupabaseClient | null = getSupabase(),
): Promise<boolean> {
  const fp = deviceFingerprintId.trim();
  if (!fp) return false;
  if (sb) {
    const { data, error } = await sb
      .from('banned_devices')
      .select('device_fingerprint_id')
      .eq('device_fingerprint_id', fp)
      .limit(1)
      .maybeSingle();
    if (error) {
      // Gracefully ignore missing table errors so developers notice during setup SQL
      if (error.code === '42P01' || error.message?.includes('banned_devices')) {
        console.warn('Supabase banned_devices table not created yet. Run supabase_migration.sql.');
        return false;
      }
      throw new Error(`Could not check device status: ${error.message}`);
    }
    return Boolean(data);
  }

  const db = readLocalDb();
  const list = Array.isArray(db.banned_devices) ? db.banned_devices : [];
  return list.some((b) => b.device_fingerprint_id === fp);
}

export async function isUserDeviceBanned(ghostId: string): Promise<boolean> {
  const sb = getSupabase();
  if (sb) {
    const { data, error } = await sb
      .from('users')
      .select('device_fingerprint_id')
      .eq('ghost_id', ghostId)
      .maybeSingle();
    if (error) {
      if (error.code === '42703' || error.message?.includes('device_fingerprint_id')) {
        return false;
      }
      return false;
    }
    const fp = (data as { device_fingerprint_id?: string | null } | null)?.device_fingerprint_id;
    if (!fp) return false;
    return isDeviceBanned(fp, sb);
  }

  const db = readLocalDb();
  const user = db.users.find((u) => u.ghost_id === ghostId);
  if (!user?.device_fingerprint_id) return false;
  return isDeviceBanned(user.device_fingerprint_id, null);
}

export async function authenticateWithGoogleAndFingerprint(input: {
  access_token: string;
  device_fingerprint_id: string;
}): Promise<{
  user: GhostUser;
  token: string;
  notice?: string;
  deviceChanged?: boolean;
  activeDeviceFp: string;
}> {
  const accessToken = input.access_token.trim();
  if (!accessToken) {
    throw new Error('Missing Google sign-in token.');
  }
  const fingerprintId = validateDeviceFingerprint(input.device_fingerprint_id);

  const sb = getSupabase();
  if (!sb) {
    throw new Error(
      'Supabase is not configured. Add SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in Settings -> Secrets.',
    );
  }

  // Verify the Google OAuth session directly with Supabase Auth
  const { data: authData, error: authErr } = await sb.auth.getUser(accessToken);
  if (authErr || !authData.user || !authData.user.email) {
    throw new Error('Google sign-in could not be verified. Please try again.');
  }

  const authUserId = isValidUuid(authData.user.id) ? authData.user.id.trim() : null;
  const googleEmail = authData.user.email.trim().toLowerCase();
  const meta = (authData.user.user_metadata || {}) as Record<string, unknown>;
  const fullNameRaw =
    typeof meta['full_name'] === 'string'
      ? meta['full_name']
      : typeof meta['name'] === 'string'
        ? meta['name']
        : '';
  const googleFullName = fullNameRaw.trim().slice(0, 80) || null;
  const googleAvatarRaw =
    typeof meta['avatar_url'] === 'string'
      ? meta['avatar_url']
      : typeof meta['picture'] === 'string'
        ? meta['picture']
        : '';
  const googleAvatar =
    googleAvatarRaw.trim() && isAllowedImageUrl(googleAvatarRaw.trim())
      ? googleAvatarRaw.trim()
      : null;

  // 1. Check banned_devices FIRST — blocks banned phones even with a new Gmail
  const banned = await isDeviceBanned(fingerprintId, sb);
  if (banned) {
    const err = new Error(BANNED_DEVICE_MESSAGE) as Error & { statusCode?: number };
    err.statusCode = 403;
    throw err;
  }

  type AuthUserRow = {
    ghost_id: string;
    google_email?: string | null;
    email?: string | null;
    device_fingerprint_id?: string | null;
  };

  // 2. Look up account by Google email FIRST (account is tied to Google email, not device)
  const { data: byGoogleEmailRow, error: googleEmailErr } = await sb
    .from('users')
    .select('ghost_id, google_email, email, device_fingerprint_id')
    .eq('google_email', googleEmail)
    .limit(1)
    .maybeSingle();

  if (googleEmailErr) {
    if (
      googleEmailErr.code === '42703' ||
      googleEmailErr.message?.includes('device_fingerprint_id') ||
      googleEmailErr.message?.includes('google_email')
    ) {
      throw new Error(
        'Database needs an update: run supabase_migration.sql in your Supabase SQL Editor to add google_email, device_fingerprint_id, and banned_devices.',
      );
    }
    throw new Error(`Could not check existing Google account: ${googleEmailErr.message}`);
  }

  let existingByEmail = byGoogleEmailRow as AuthUserRow | null;
  if (!existingByEmail) {
    const { data: byEmailRow, error: emailErr } = await sb
      .from('users')
      .select('ghost_id, google_email, email, device_fingerprint_id')
      .eq('email', googleEmail)
      .limit(1)
      .maybeSingle();
    if (emailErr) {
      throw new Error(`Could not check existing Google account: ${emailErr.message}`);
    }
    existingByEmail = byEmailRow as AuthUserRow | null;
  }

  // 3. Look up whether this phone's fingerprint is already linked to any account
  const { data: fpRow, error: fpErr } = await sb
    .from('users')
    .select('ghost_id, google_email, email, device_fingerprint_id')
    .eq('device_fingerprint_id', fingerprintId)
    .limit(1)
    .maybeSingle();

  if (fpErr) {
    if (
      fpErr.code === '42703' ||
      fpErr.message?.includes('device_fingerprint_id') ||
      fpErr.message?.includes('google_email')
    ) {
      throw new Error(
        'Database needs an update: run supabase_migration.sql in your Supabase SQL Editor to add google_email, device_fingerprint_id, and banned_devices.',
      );
    }
    throw new Error(`Could not check device account: ${fpErr.message}`);
  }

  const existingByFp = fpRow as AuthUserRow | null;

  // Case A: Account exists for this Google email
  if (existingByEmail) {
    // If this phone already belongs to a DIFFERENT account, keep blocking same phone + different Gmail
    if (existingByFp && existingByFp.ghost_id !== existingByEmail.ghost_id) {
      // Do NOT bind the different Gmail's Supabase Auth UUID to the original account
      const originalUser = await getUserProfile(existingByFp.ghost_id, null);
      if (originalUser) {
        const token = signSessionToken(existingByFp.ghost_id, fingerprintId, null);
        setCachedDeviceFingerprint(existingByFp.ghost_id, fingerprintId);
        return {
          user: originalUser,
          token,
          activeDeviceFp: fingerprintId,
          notice:
            'You already have an account on this device. Please log in with your original Google account.',
        };
      }
    }

    // Keep scam bans enforced even if a banned user tries logging in on another device
    if (
      existingByEmail.device_fingerprint_id &&
      existingByEmail.device_fingerprint_id !== fingerprintId
    ) {
      const oldFpBanned = await isDeviceBanned(existingByEmail.device_fingerprint_id, sb);
      if (oldFpBanned) {
        const err = new Error(BANNED_DEVICE_MESSAGE) as Error & { statusCode?: number };
        err.statusCode = 403;
        throw err;
      }
    }

    const oldFp = existingByEmail.device_fingerprint_id || null;
    const deviceChanged = Boolean(oldFp && oldFp !== fingerprintId);

    const patch: Record<string, string> = {};
    if (!existingByEmail.google_email) patch['google_email'] = googleEmail;
    if (!existingByEmail.email) patch['email'] = googleEmail;
    if (oldFp !== fingerprintId) patch['device_fingerprint_id'] = fingerprintId;

    if (Object.keys(patch).length > 0) {
      const { error: updErr } = await sb
        .from('users')
        .update(patch)
        .eq('ghost_id', existingByEmail.ghost_id);
      if (updErr) {
        throw new Error(`Could not update device for account recovery: ${updErr.message}`);
      }
    }

    setCachedDeviceFingerprint(existingByEmail.ghost_id, fingerprintId);
    setCachedAuthUserId(existingByEmail.ghost_id, authUserId);
    const token = signSessionToken(existingByEmail.ghost_id, fingerprintId, authUserId);
    const user = await getUserProfile(existingByEmail.ghost_id, authUserId);
    return {
      user: user!,
      token,
      activeDeviceFp: fingerprintId,
      deviceChanged,
      notice: deviceChanged
        ? 'Welcome back! Your account is now moved to this device, and your old device was signed out.'
        : undefined,
    };
  }

  // Case B: NEW Gmail on a phone that already has an account -> block new account creation
  if (existingByFp) {
    // Do NOT bind the new Gmail's Supabase Auth UUID to the original account
    const originalUser = await getUserProfile(existingByFp.ghost_id, null);
    if (originalUser) {
      setCachedDeviceFingerprint(existingByFp.ghost_id, fingerprintId);
      const token = signSessionToken(existingByFp.ghost_id, fingerprintId, null);
      return {
        user: originalUser,
        token,
        activeDeviceFp: fingerprintId,
        notice:
          'You already have an account on this device. Please log in with your original Google account.',
      };
    }
  }

  // Case C: Brand new Google email + brand new phone -> create account
  const today = todayKey();
  const now = new Date().toISOString();
  for (let attempt = 0; attempt < 20; attempt++) {
    const swapNumber = await generateUniqueSwapNumber(sb);
    const ghostId = swapNumber;
    const username = defaultUsernameForSwap(swapNumber);
    const baseInsertPayload = {
      ghost_id: ghostId,
      swap_number: swapNumber,
      username,
      full_name: googleFullName,
      area: null,
      email: googleEmail,
      google_email: googleEmail,
      device_fingerprint_id: fingerprintId,
      phone_number: null,
      scam_agreement_accepted: true,
      accepted_terms: false,
      latitude: null,
      longitude: null,
      location_updated_at: null,
      is_vip: false,
      vip_until: null,
      swipes_today: 0,
      last_swipe_date: today,
      bonus_followers: 0,
      avatar_url: googleAvatar,
      pin_hash: null,
      created_at: now,
    };
    let { error: insertErr } = await sb.from('users').insert(baseInsertPayload);
    if (
      insertErr &&
      (insertErr.code === '42703' || insertErr.message?.includes('accepted_terms'))
    ) {
      if (!warnedMissingAcceptedTermsColumn) {
        warnedMissingAcceptedTermsColumn = true;
        console.warn('Supabase users.accepted_terms column missing. Run supabase_migration.sql.');
      }
      const { accepted_terms: _omit, ...payloadWithoutAcceptedTerms } = baseInsertPayload;
      void _omit;
      ({ error: insertErr } = await sb.from('users').insert(payloadWithoutAcceptedTerms));
    }
    if (!insertErr) {
      setCachedDeviceFingerprint(ghostId, fingerprintId);
      setCachedAuthUserId(ghostId, authUserId);
      const token = signSessionToken(ghostId, fingerprintId, authUserId);
      const user = await getUserProfile(ghostId, authUserId);
      return { user: user!, token, activeDeviceFp: fingerprintId };
    }
    if (insertErr.code !== '23505') {
      throw new Error(`Failed to save Google user in Supabase: ${insertErr.message}`);
    }
  }

  throw new Error('Could not generate a unique SWAP Number. Please try again.');
}


export async function updateUserAvatar(
  ghostId: string,
  rawAvatarUrl: string | null,
): Promise<GhostUser> {
  const cleaned = rawAvatarUrl ? rawAvatarUrl.trim() : null;
  if (cleaned && !isAllowedImageUrl(cleaned)) {
    throw new Error('Invalid avatar image URL.');
  }

  const sb = getSupabase();
  if (sb) {
    const { error } = await sb
      .from('users')
      .update({ avatar_url: cleaned })
      .eq('ghost_id', ghostId);
    if (error) {
      throw new Error(`Failed to save avatar in Supabase: ${error.message}`);
    }
    return (await getUserProfile(ghostId))!;
  }

  const db = readLocalDb();
  const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
  if (idx === -1) throw new Error('User not found.');
  db.users[idx] = { ...db.users[idx]!, avatar_url: cleaned };
  writeLocalDb(db);
  return (await getUserProfile(ghostId))!;
}

export async function acceptUserTerms(
  ghostId: string,
  authUserIdOverride?: string | null,
): Promise<GhostUser> {
  acceptedTermsFallbackSet.add(ghostId);
  const sb = getSupabase();
  if (sb) {
    const { error } = await sb
      .from('users')
      .update({ accepted_terms: true, scam_agreement_accepted: true })
      .eq('ghost_id', ghostId);
    if (error) {
      if (error.code === '42703' || error.message?.includes('accepted_terms')) {
        if (!warnedMissingAcceptedTermsColumn) {
          warnedMissingAcceptedTermsColumn = true;
          console.warn('Supabase users.accepted_terms column missing. Run supabase_migration.sql.');
        }
        await sb
          .from('users')
          .update({ scam_agreement_accepted: true })
          .eq('ghost_id', ghostId);
      } else {
        throw new Error(`Failed to save Terms acceptance in Supabase: ${error.message}`);
      }
    }
    return (await getUserProfile(ghostId, authUserIdOverride))!;
  }

  const db = readLocalDb();
  const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
  if (idx === -1) throw new Error('User not found.');
  db.users[idx] = {
    ...db.users[idx]!,
    accepted_terms: true,
    scam_agreement_accepted: true,
  };
  writeLocalDb(db);
  return (await getUserProfile(ghostId, authUserIdOverride))!;
}
export async function updateUserArea(
    ghostId: string,
      area: string,
        authUserIdOverride?: string | null,
        ): Promise<GhostUser> {
          const cleaned = area.trim();
            const sb = getSupabase();
              if (sb) {
                  const { error } = await sb
                        .from('users')
                              .update({ area: cleaned })
                                    .eq('ghost_id', ghostId);
                                        if (error) throw new Error(`Failed to update area in Supabase: ${error.message}`);
                                            return getUserProfile(ghostId, authUserIdOverride);
                                              }
                                                const db = await readLocalDB();
                                                  const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
                                                    if (idx === -1) throw new Error('User not found');
                                                      db.users[idx] = {
                                                          ...db.users[idx],
                                                              area: cleaned,
                                                                };
                                                                  await writeLocalDB(db);
                                                                    return getUserProfile(ghostId, authUserIdOverride);
                                                                    }

export async function updateUserFullName(
    ghostId: string,
      fullName: string,
        authUserIdOverride?: string | null,
        ): Promise<GhostUser> {
          const cleaned = fullName.trim().slice(0, 40);
            if (cleaned.length < 2) throw new Error('Name is too short.');
              const sb = getSupabase();
                if (sb) {
                    const { error } = await sb
                          .from('users')
                                .update({ full_name: cleaned })
                                      .eq('ghost_id', ghostId);
                                          if (error) throw new Error(`Failed to update name: ${error.message}`);
                                              return getUserProfile(ghostId, authUserIdOverride);
                                                }
                                                  const db = readLocalDb();
                                                    const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
                                                      if (idx === -1) throw new Error('User not found.');
                                                        db.users[idx] = { ...db.users[idx], full_name: cleaned };
                                                          await writeLocalDb(db);
                                                            return getUserProfile(ghostId, authUserIdOverride);
                                                            }


export async function updateUserLocation(
  ghostId: string,
  latitude: number,
  longitude: number,
): Promise<{ user: GhostUser; matchIds: string[] }> {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    throw new Error('Invalid GPS coordinates.');
  }

  const now = new Date().toISOString();
  const sb = getSupabase();
  if (sb) {
    const { error } = await sb
      .from('users')
      .update({ latitude, longitude, location_updated_at: now })
      .eq('ghost_id', ghostId);
    if (error) {
      throw new Error(`Failed to update location: ${error.message}`);
    }
    const [{ data: matchRows }, user] = await Promise.all([
      sb
        .from('matches')
        .select('id')
        .or(`user_a_ghost_id.eq.${ghostId},user_b_ghost_id.eq.${ghostId}`),
      getUserProfile(ghostId),
    ]);
    const matchIds = ((matchRows as Array<{ id: string }> | null) ?? []).map((m) => m.id);
    return { user: user!, matchIds };
  }

  const db = readLocalDb();
  const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
  if (idx === -1) throw new Error('User not found.');
  db.users[idx] = {
    ...db.users[idx]!,
    latitude,
    longitude,
    location_updated_at: now,
  };
  writeLocalDb(db);
  const matchIds = db.matches
    .filter((m) => m.user_a_ghost_id === ghostId || m.user_b_ghost_id === ghostId)
    .map((m) => m.id);
  return { user: (await getUserProfile(ghostId))!, matchIds };
}

async function countIncomingLikesRaw(ghostId: string): Promise<number> {
  const sb = getSupabase();
  if (sb) {
    const myItems = await getUserItems(ghostId);
    const myItemIds = myItems.map((i) => i.id);
    if (myItemIds.length === 0) return 0;

    const [{ data: swipeRows }, { data: matchRows }] = await Promise.all([
      sb
        .from('swipes')
        .select('id, offered_item_id')
        .eq('direction', 'like')
        .neq('swiper_ghost_id', ghostId)
        .in('target_item_id', myItemIds),
      sb
        .from('matches')
        .select('user_a_ghost_id, user_b_ghost_id, item_a_id, item_b_id')
        .or(`user_a_ghost_id.eq.${ghostId},user_b_ghost_id.eq.${ghostId}`),
    ]);

    const matchedPartnerItems = new Set<string>();
    for (const m of (matchRows as Array<{ user_a_ghost_id: string; user_b_ghost_id: string; item_a_id: string; item_b_id: string }> | null) ?? []) {
      matchedPartnerItems.add(m.user_a_ghost_id === ghostId ? m.item_b_id : m.item_a_id);
    }

    return ((swipeRows as Array<{ id: string; offered_item_id: string | null }> | null) ?? []).filter(
      (s) => !s.offered_item_id || !matchedPartnerItems.has(s.offered_item_id),
    ).length;
  }

  const db = readLocalDb();
  const myItemIds = new Set(
    db.items.filter((i) => i.owner_ghost_id === ghostId).map((i) => i.id),
  );
  if (myItemIds.size === 0) return 0;
  const matchedPartnerItems = new Set(
    db.matches
      .filter((m) => m.user_a_ghost_id === ghostId || m.user_b_ghost_id === ghostId)
      .map((m) => (m.user_a_ghost_id === ghostId ? m.item_b_id : m.item_a_id)),
  );
  return db.swipes.filter(
    (s) =>
      s.direction === 'like' &&
      myItemIds.has(s.target_item_id) &&
      s.swiper_ghost_id !== ghostId &&
      (!s.offered_item_id || !matchedPartnerItems.has(s.offered_item_id)),
  ).length;
}

async function computeFollowMetricsInSupabase(
  sb: SupabaseClient,
  targetGhostId: string,
  bonusFollowers: number,
  viewerGhostId?: string | null,
): Promise<{
  followers_count: number;
  following_count: number;
  is_following: boolean;
  followers: FollowUserSummary[];
  following: FollowUserSummary[];
}> {
  const [{ data: followerRows }, { data: followingRows }] = await Promise.all([
    sb
      .from('follows')
      .select('follower_ghost_id, created_at')
      .eq('following_ghost_id', targetGhostId)
      .order('created_at', { ascending: false }),
    sb
      .from('follows')
      .select('following_ghost_id, created_at')
      .eq('follower_ghost_id', targetGhostId)
      .order('created_at', { ascending: false }),
  ]);

  const followerIds = ((followerRows as Array<{ follower_ghost_id: string }> | null) ?? []).map(
    (r) => r.follower_ghost_id,
  );
  const followingIds = ((followingRows as Array<{ following_ghost_id: string }> | null) ?? []).map(
    (r) => r.following_ghost_id,
  );

  const uniqueUserIds = Array.from(new Set([...followerIds, ...followingIds]));
  const userSummaries = new Map<string, FollowUserSummary>();

  if (uniqueUserIds.length > 0) {
    const [{ data: userRows }, { data: theirFollowRows }] = await Promise.all([
      sb
        .from('users')
        .select('ghost_id, swap_number, username, full_name, area, is_vip, vip_until, bonus_followers')
        .in('ghost_id', uniqueUserIds),
      sb
        .from('follows')
        .select('following_ghost_id')
        .in('following_ghost_id', uniqueUserIds),
    ]);

    const realCounts = new Map<string, number>();
    for (const r of (theirFollowRows as Array<{ following_ghost_id: string }> | null) ?? []) {
      realCounts.set(r.following_ghost_id, (realCounts.get(r.following_ghost_id) ?? 0) + 1);
    }

    for (const u of (userRows as Array<{
      ghost_id: string;
      swap_number: string | null;
      username: string | null;
      full_name: string | null;
      area: string | null;
      is_vip: boolean;
      vip_until: string | null;
      bonus_followers: number | null;
    }> | null) ?? []) {
      const swapNum = u.swap_number || 'SWAP-TRADER';
      const totalFollowers = (u.bonus_followers ?? 0) + (realCounts.get(u.ghost_id) ?? 0);
      userSummaries.set(u.ghost_id, {
        ghost_id: u.ghost_id,
        swap_number: swapNum,
        username: u.username || defaultUsernameForSwap(swapNum),
        full_name: u.full_name ?? null,
        area: u.area ?? null,
        is_vip: isUserVipActive({ is_vip: Boolean(u.is_vip), vip_until: u.vip_until ?? null }),
        is_100k_creator: totalFollowers >= CREATOR_100K_THRESHOLD,
        followers_count: totalFollowers,
      });
    }
  }

  return {
    followers_count: bonusFollowers + followerIds.length,
    following_count: followingIds.length,
    is_following: Boolean(viewerGhostId && followerIds.includes(viewerGhostId)),
    followers: followerIds
      .map((id) => userSummaries.get(id))
      .filter((x): x is FollowUserSummary => Boolean(x)),
    following: followingIds
      .map((id) => userSummaries.get(id))
      .filter((x): x is FollowUserSummary => Boolean(x)),
  };
}

function computeFollowMetricsLocal(
  db: LocalDbShape,
  targetGhostId: string,
  bonusFollowers: number,
  viewerGhostId?: string | null,
): {
  followers_count: number;
  following_count: number;
  is_following: boolean;
  followers: FollowUserSummary[];
  following: FollowUserSummary[];
} {
  const realCountByUser = new Map<string, number>();
  for (const f of db.follows) {
    realCountByUser.set(f.following_ghost_id, (realCountByUser.get(f.following_ghost_id) ?? 0) + 1);
  }
  const usersById = new Map(db.users.map((u) => [u.ghost_id, u]));

  const toSummary = (gid: string): FollowUserSummary | null => {
    const u = usersById.get(gid);
    if (!u) return null;
    const totalFollowers = (u.bonus_followers ?? 0) + (realCountByUser.get(gid) ?? 0);
    return {
      ghost_id: u.ghost_id,
      swap_number: u.swap_number,
      username: u.username,
      full_name: u.full_name ?? null,
      area: u.area ?? null,
      is_vip: isUserVipActive(u),
      is_100k_creator: totalFollowers >= CREATOR_100K_THRESHOLD,
      followers_count: totalFollowers,
    };
  };

  const followerIds = db.follows
    .filter((f) => f.following_ghost_id === targetGhostId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((f) => f.follower_ghost_id);

  const followingIds = db.follows
    .filter((f) => f.follower_ghost_id === targetGhostId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((f) => f.following_ghost_id);

  return {
    followers_count: bonusFollowers + followerIds.length,
    following_count: followingIds.length,
    is_following: Boolean(viewerGhostId && followerIds.includes(viewerGhostId)),
    followers: followerIds.map(toSummary).filter((x): x is FollowUserSummary => Boolean(x)),
    following: followingIds.map(toSummary).filter((x): x is FollowUserSummary => Boolean(x)),
  };
}

export async function getFollowListsForUser(ghostId: string): Promise<{
  followers: FollowUserSummary[];
  following: FollowUserSummary[];
}> {
  const sb = getSupabase();
  if (sb) {
    const { data: uRow } = await sb
      .from('users')
      .select('bonus_followers')
      .eq('ghost_id', ghostId)
      .maybeSingle();
    const bonus = (uRow as { bonus_followers?: number } | null)?.bonus_followers ?? 0;
    const metrics = await computeFollowMetricsInSupabase(sb, ghostId, bonus, null);
    return { followers: metrics.followers, following: metrics.following };
  }

  const db = readLocalDb();
  const user = db.users.find((u) => u.ghost_id === ghostId);
  const metrics = computeFollowMetricsLocal(db, ghostId, user?.bonus_followers ?? 0, null);
  return { followers: metrics.followers, following: metrics.following };
}

export async function getUserProfile(
  ghostId: string,
  authUserIdOverride?: string | null,
): Promise<GhostUser | null> {
  const sb = getSupabase();
  if (sb) {
    let acceptedTermsColumnAvailable = true;
    const baseSelect =
      'ghost_id, swap_number, username, full_name, area, email, google_email, device_fingerprint_id, phone_number, scam_agreement_accepted, avatar_url, latitude, longitude, location_updated_at, is_vip, vip_until, swipes_today, last_swipe_date, bonus_followers, created_at';
    let { data: userRow, error: userSelectErr } = await sb
      .from('users')
      .select(`${baseSelect}, accepted_terms`)
      .eq('ghost_id', ghostId)
      .maybeSingle();
    if (
      userSelectErr &&
      (userSelectErr.code === '42703' || userSelectErr.message?.includes('accepted_terms'))
    ) {
      acceptedTermsColumnAvailable = false;
      if (!warnedMissingAcceptedTermsColumn) {
        warnedMissingAcceptedTermsColumn = true;
        console.warn('Supabase users.accepted_terms column missing. Run supabase_migration.sql.');
      }
      ({ data: userRow } = await sb
        .from('users')
        .select(baseSelect)
        .eq('ghost_id', ghostId)
        .maybeSingle());
    }
    if (!userRow) return null;
    const acceptedTerms = acceptedTermsColumnAvailable
      ? Boolean((userRow as { accepted_terms?: boolean | null }).accepted_terms)
      : acceptedTermsFallbackSet.has(ghostId);

    const identity = await ensureUserIdentityFieldsInSupabase(
      sb,
      ghostId,
      userRow.swap_number as string | null | undefined,
      userRow.username as string | null | undefined,
    );

    const [userItems, { count: realFollowers }, { count: followingCount }] =
      await Promise.all([
        getUserItems(ghostId),
        sb
          .from('follows')
          .select('id', { count: 'exact', head: true })
          .eq('following_ghost_id', ghostId),
        sb
          .from('follows')
          .select('id', { count: 'exact', head: true })
          .eq('follower_ghost_id', ghostId),
      ]);
    const postsCount = userItems.filter((item) => !item.is_swapped).length;

    const today = todayKey();
    let swipesToday = userRow.swipes_today as number;
    if (userRow.last_swipe_date !== today) {
      swipesToday = 0;
      await sb
        .from('users')
        .update({ swipes_today: 0, last_swipe_date: today })
        .eq('ghost_id', ghostId);
    }

    const email = ((userRow.google_email as string | null) ?? (userRow.email as string | null) ?? null);
    const normalizedEmail = email ? email.trim().toLowerCase() : '';
    const dbVipUntil = (userRow.vip_until as string | null) ?? null;

    // Verify VIP status directly against existing Supabase "payments" table using Auth UUID only
    const authUserId = resolveAuthUserId(ghostId, authUserIdOverride);
    let verifiedVipUntil: string | null = dbVipUntil;
    let vipFromPayments = false;
    if (!TESTING_UNLOCK_ALL) {
      if (isValidUuid(authUserId)) {
        try {
          const activeVipPayment = await findActiveVipPayment(authUserId, normalizedEmail, sb);
          if (activeVipPayment) {
            vipFromPayments = true;
            verifiedVipUntil = activeVipPayment.expiresAt;
            if (!userRow.is_vip || dbVipUntil !== activeVipPayment.expiresAt) {
              await sb
                .from('users')
                .update({ is_vip: true, vip_until: activeVipPayment.expiresAt })
                .eq('ghost_id', ghostId);
            }
          } else {
            verifiedVipUntil = null;
            if (userRow.is_vip) {
              await sb
                .from('users')
                .update({ is_vip: false, vip_until: null })
                .eq('ghost_id', ghostId);
            }
          }
        } catch (err) {
          console.warn(
            '[payments] Skipping VIP check during profile load:',
            err instanceof Error ? err.message : err,
          );
          verifiedVipUntil = null;
        }
      } else {
        // No valid Supabase Auth UUID (e.g. old session or original-account redirect) — skip payments check cleanly
        verifiedVipUntil = null;
      }
    }

    const vipActive = TESTING_UNLOCK_ALL || vipFromPayments;
    const followersCount = ((userRow.bonus_followers as number | null) ?? 0) + (realFollowers ?? 0);
    const is100kCreator = followersCount >= CREATOR_100K_THRESHOLD;
    const hasGoldProfile = vipActive || is100kCreator;
    const dailyLimit = vipActive ? VIP_DAILY_SWIPES : FREE_DAILY_SWIPES;
    const likesCount = vipActive ? await countIncomingLikesRaw(ghostId) : null;

    return {
      ghost_id: userRow.ghost_id as string,
      swap_number: identity.swap_number,
      username: identity.username,
      full_name: (userRow.full_name as string | null) ?? null,
      area: (userRow.area as string | null) ?? null,
      email,
      google_email: (userRow.google_email as string | null) ?? email,
      device_fingerprint_id: (userRow.device_fingerprint_id as string | null) ?? null,
      phone_number: (userRow.phone_number as string | null) ?? null,
      scam_agreement_accepted: true,
      accepted_terms: acceptedTerms,
      can_make_swap: true,
      is_live: isGhostLive(userRow.ghost_id as string),
      avatar_url: (userRow.avatar_url as string | null) ?? null,
      latitude: (userRow.latitude as number | null) ?? null,
      longitude: (userRow.longitude as number | null) ?? null,
      location_updated_at: (userRow.location_updated_at as string | null) ?? null,
      is_vip: vipActive,
      is_100k_creator: is100kCreator,
      has_gold_profile: hasGoldProfile,
      vip_until: verifiedVipUntil,
      swipes_today: swipesToday,
      last_swipe_date: today,
      swipes_remaining: TESTING_UNLOCK_ALL ? 999 : Math.max(0, dailyLimit - swipesToday),
      swipes_limit: dailyLimit,
      posts_count: postsCount,
      max_posts: FREE_MAX_POSTS,
      followers_count: followersCount,
      following_count: followingCount ?? 0,
      likes_count: likesCount,
      created_at: userRow.created_at as string,
    };
  }

  const db = readLocalDb();
  const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
  if (idx === -1) return null;
  const normalized = normalizeUserDailySwipes(db.users[idx]!);
  if (normalized.last_swipe_date !== db.users[idx]!.last_swipe_date) {
    db.users[idx] = normalized;
    writeLocalDb(db);
  }
  const email = normalized.google_email ?? normalized.email ?? null;
  const localVipPayment = TESTING_UNLOCK_ALL
    ? null
    : await findActiveVipPayment(ghostId, (email || '').trim().toLowerCase(), null);
  const vipActive = TESTING_UNLOCK_ALL || Boolean(localVipPayment);
  const verifiedVipUntil = TESTING_UNLOCK_ALL
    ? normalized.vip_until
    : (localVipPayment?.expiresAt ?? null);
  const dailyLimit = vipActive ? VIP_DAILY_SWIPES : FREE_DAILY_SWIPES;
  const postsCount = db.items
    .map(normalizeItemRow)
    .filter(
      (i) =>
        i.owner_ghost_id === ghostId &&
        !i.id.startsWith('item-live-') &&
        !i.is_swapped &&
        i.photo_urls.length > 0 &&
        !isItemExpired(i),
    ).length;
  const realFollowers = db.follows.filter((f) => f.following_ghost_id === ghostId).length;
  const followingCount = db.follows.filter((f) => f.follower_ghost_id === ghostId).length;
  const followersCount = (normalized.bonus_followers ?? 0) + realFollowers;
  const is100kCreator = followersCount >= CREATOR_100K_THRESHOLD;
  const hasGoldProfile = vipActive || is100kCreator;
  const likesCount = vipActive ? await countIncomingLikesRaw(ghostId) : null;

  return {
    ghost_id: normalized.ghost_id,
    swap_number: normalized.swap_number,
    username: normalized.username,
    full_name: normalized.full_name ?? null,
    area: normalized.area ?? null,
    email,
    google_email: normalized.google_email ?? email,
    device_fingerprint_id: normalized.device_fingerprint_id ?? null,
    phone_number: normalized.phone_number ?? null,
    scam_agreement_accepted: true,
    accepted_terms: Boolean(normalized.accepted_terms || acceptedTermsFallbackSet.has(ghostId)),
    can_make_swap: true,
    is_live: isGhostLive(normalized.ghost_id) || Boolean(normalized.is_live),
    avatar_url: normalized.avatar_url ?? null,
    latitude: normalized.latitude ?? null,
    longitude: normalized.longitude ?? null,
    location_updated_at: normalized.location_updated_at ?? null,
    is_vip: vipActive,
    is_100k_creator: is100kCreator,
    has_gold_profile: hasGoldProfile,
    vip_until: verifiedVipUntil,
    swipes_today: normalized.swipes_today,
    last_swipe_date: normalized.last_swipe_date,
    swipes_remaining: TESTING_UNLOCK_ALL ? 999 : Math.max(0, dailyLimit - normalized.swipes_today),
    swipes_limit: dailyLimit,
    posts_count: postsCount,
    max_posts: FREE_MAX_POSTS,
    followers_count: followersCount,
    following_count: followingCount,
    likes_count: likesCount,
    created_at: normalized.created_at,
  };
}

export async function getPublicProfileBySwapNumber(
  rawSwapNumber: string,
  viewerGhostId?: string | null,
): Promise<PublicUserProfile | null> {
  const normalizedSwap = normalizeSwapNumberInput(rawSwapNumber);
  if (!normalizedSwap) {
    throw new Error('Enter a valid SWAP number like SWAP-SB4Z2H (letters A–Z and numbers 2–9, no 0, O, 1, or I).');
  }

  await purgeExpiredItemsAndPhotos();

  const sb = getSupabase();
  if (sb) {
    const { data: userRow } = await sb
      .from('users')
      .select('ghost_id, swap_number, username, full_name, area, avatar_url, is_vip, vip_until, bonus_followers, created_at')
      .eq('swap_number', normalizedSwap)
      .maybeSingle();

    if (!userRow) return null;

    const vipActive =
      TESTING_UNLOCK_ALL ||
      isUserVipActive({
        is_vip: Boolean(userRow.is_vip),
        vip_until: (userRow.vip_until as string | null) ?? null,
      });
    const username =
      (userRow.username as string | null) ||
      defaultUsernameForSwap(userRow.swap_number as string);
    const fullName = (userRow.full_name as string | null) ?? null;
    const area = (userRow.area as string | null) ?? null;
    const bonusFollowers = (userRow.bonus_followers as number | null) ?? 0;

    const [{ data: itemRows }, followMetrics] = await Promise.all([
      sb
        .from('items')
        .select('*')
        .eq('owner_ghost_id', userRow.ghost_id as string)
        .order('created_at', { ascending: false }),
      computeFollowMetricsInSupabase(sb, userRow.ghost_id as string, bonusFollowers, viewerGhostId),
    ]);

    const is100kCreator = followMetrics.followers_count >= CREATOR_100K_THRESHOLD;
    const hasGoldProfile = vipActive || is100kCreator;

    const activeItems = ((itemRows as SwapItem[] | null) ?? [])
      .map(normalizeItemRow)
      .filter(
        (item) =>
          !item.id.startsWith('item-live-') &&
          !item.id.startsWith('item-seed-') &&
          !item.is_held &&
          item.photo_urls.length > 0 &&
          !isItemExpired(item),
      )
      .map((item) => ({
        ...item,
        owner_is_vip: vipActive,
        owner_swap_number: userRow.swap_number as string,
        owner_username: username,
        owner_full_name: fullName,
        owner_area: area,
      }));

    return {
      ghost_id: userRow.ghost_id as string,
      swap_number: userRow.swap_number as string,
      username,
      full_name: fullName,
      area,
      is_live: isGhostLive(userRow.ghost_id as string),
      avatar_url: (userRow.avatar_url as string | null) ?? null,
      is_vip: vipActive,
      is_100k_creator: is100kCreator,
      has_gold_profile: hasGoldProfile,
      posts_count: activeItems.length,
      followers_count: followMetrics.followers_count,
      following_count: followMetrics.following_count,
      is_following: followMetrics.is_following,
      followers: followMetrics.followers,
      following: followMetrics.following,
      created_at: userRow.created_at as string,
      items: activeItems,
    };
  }

  const db = readLocalDb();
  const user = db.users.find((u) => u.swap_number === normalizedSwap);
  if (!user) return null;

  const vipActive = TESTING_UNLOCK_ALL || isUserVipActive(user);
  const followMetrics = computeFollowMetricsLocal(
    db,
    user.ghost_id,
    user.bonus_followers ?? 0,
    viewerGhostId,
  );
  const is100kCreator = followMetrics.followers_count >= CREATOR_100K_THRESHOLD;
  const hasGoldProfile = vipActive || is100kCreator;

  const activeItems = db.items
    .map(normalizeItemRow)
    .filter(
      (i) =>
        i.owner_ghost_id === user.ghost_id &&
        !i.id.startsWith('item-live-') &&
        !i.id.startsWith('item-seed-') &&
        !i.is_held &&
        i.photo_urls.length > 0 &&
        !isItemExpired(i),
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((item) => ({
      ...item,
      owner_is_vip: vipActive,
      owner_swap_number: user.swap_number,
      owner_username: user.username,
      owner_full_name: user.full_name ?? null,
      owner_area: user.area ?? null,
    }));

  return {
    ghost_id: user.ghost_id,
    swap_number: user.swap_number,
    username: user.username,
    full_name: user.full_name ?? null,
    area: user.area ?? null,
    is_live: isGhostLive(user.ghost_id) || Boolean(user.is_live),
    avatar_url: user.avatar_url ?? null,
    is_vip: vipActive,
    is_100k_creator: is100kCreator,
    has_gold_profile: hasGoldProfile,
    posts_count: activeItems.length,
    followers_count: followMetrics.followers_count,
    following_count: followMetrics.following_count,
    is_following: followMetrics.is_following,
    followers: followMetrics.followers,
    following: followMetrics.following,
    created_at: user.created_at,
    items: activeItems,
  };
}

export async function followUserBySwapNumber(
  followerGhostId: string,
  rawSwapNumber: string,
): Promise<PublicUserProfile> {
  const normalizedSwap = normalizeSwapNumberInput(rawSwapNumber);
  if (!normalizedSwap) {
    throw new Error('Invalid SWAP number.');
  }

  const sb = getSupabase();
  if (sb) {
    const { data: targetRow } = await sb
      .from('users')
      .select('ghost_id')
      .eq('swap_number', normalizedSwap)
      .maybeSingle();
    const target = targetRow as { ghost_id: string } | null;
    if (!target) throw new Error('Trader not found.');
    if (target.ghost_id === followerGhostId) {
      throw new Error('You cannot follow your own profile.');
    }

    const { error } = await sb.from('follows').upsert(
      {
        id: `follow-${crypto.randomUUID().slice(0, 10)}`,
        follower_ghost_id: followerGhostId,
        following_ghost_id: target.ghost_id,
        created_at: new Date().toISOString(),
      },
      { onConflict: 'follower_ghost_id,following_ghost_id' },
    );
    if (error) {
      throw new Error(`Failed to follow trader: ${error.message}`);
    }
    return (await getPublicProfileBySwapNumber(normalizedSwap, followerGhostId))!;
  }

  const db = readLocalDb();
  const target = db.users.find((u) => u.swap_number === normalizedSwap);
  if (!target) throw new Error('Trader not found.');
  if (target.ghost_id === followerGhostId) {
    throw new Error('You cannot follow your own profile.');
  }

  const already = db.follows.some(
    (f) => f.follower_ghost_id === followerGhostId && f.following_ghost_id === target.ghost_id,
  );
  if (!already) {
    db.follows.push({
      id: `follow-${crypto.randomUUID().slice(0, 10)}`,
      follower_ghost_id: followerGhostId,
      following_ghost_id: target.ghost_id,
      created_at: new Date().toISOString(),
    });
    writeLocalDb(db);
  }
  return (await getPublicProfileBySwapNumber(normalizedSwap, followerGhostId))!;
}

export async function unfollowUserBySwapNumber(
  followerGhostId: string,
  rawSwapNumber: string,
): Promise<PublicUserProfile> {
  const normalizedSwap = normalizeSwapNumberInput(rawSwapNumber);
  if (!normalizedSwap) {
    throw new Error('Invalid SWAP number.');
  }

  const sb = getSupabase();
  if (sb) {
    const { data: targetRow } = await sb
      .from('users')
      .select('ghost_id')
      .eq('swap_number', normalizedSwap)
      .maybeSingle();
    const target = targetRow as { ghost_id: string } | null;
    if (!target) throw new Error('Trader not found.');

    const { error } = await sb
      .from('follows')
      .delete()
      .eq('follower_ghost_id', followerGhostId)
      .eq('following_ghost_id', target.ghost_id);
    if (error) {
      throw new Error(`Failed to unfollow trader: ${error.message}`);
    }
    return (await getPublicProfileBySwapNumber(normalizedSwap, followerGhostId))!;
  }

  const db = readLocalDb();
  const target = db.users.find((u) => u.swap_number === normalizedSwap);
  if (!target) throw new Error('Trader not found.');

  db.follows = db.follows.filter(
    (f) => !(f.follower_ghost_id === followerGhostId && f.following_ghost_id === target.ghost_id),
  );
  writeLocalDb(db);
  return (await getPublicProfileBySwapNumber(normalizedSwap, followerGhostId))!;
}

export async function getUserItems(ghostId: string): Promise<SwapItem[]> {
  await purgeExpiredItemsAndPhotos();
  const sb = getSupabase();
  if (sb) {
    let { data, error } = await sb
      .from('items')
      .select('*')
      .or(`owner_ghost_id.eq.${ghostId},owner_id.eq.${ghostId}`)
      .order('created_at', { ascending: false });
    if (error && (error.message?.includes('owner_id') || error.code === '42703')) {
      const retry = await sb
        .from('items')
        .select('*')
        .eq('owner_ghost_id', ghostId)
        .order('created_at', { ascending: false });
      data = retry.data;
      error = retry.error;
    }
    if (error) {
      throw new Error(`Could not load your posted items from Supabase: ${error.message}`);
    }
    return ((data as SwapItem[] | null) ?? [])
      .map(normalizeItemRow)
      .filter(
        (i) =>
          !i.id.startsWith('item-live-') &&
          !i.id.startsWith('item-seed-') &&
          i.photo_urls.length > 0 &&
          !isItemExpired(i),
      );
  }
  const db = readLocalDb();
  return db.items
    .map(normalizeItemRow)
    .filter(
      (i) =>
        i.owner_ghost_id === ghostId &&
        !i.id.startsWith('item-live-') &&
        !i.id.startsWith('item-seed-') &&
        i.photo_urls.length > 0 &&
        !isItemExpired(i),
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

const SEARCH_SYNONYM_GROUPS: Array<{ triggers: string[]; expansions: string[] }> = [
  {
    triggers: ['phone', 'phones', 'iphone', 'android', 'smartphone', 'smartphones', 'mobile', 'mobiles', 'cellphone'],
    expansions: ['phone', 'mobile', 'tech', 'wireless', 'device'],
  },
  {
    triggers: ['bag', 'bags', 'backpack', 'backpacks', 'tote', 'totes', 'sling', 'slings', 'crossbody', 'purse', 'handbag'],
    expansions: ['bag', 'bags', 'sling', 'crossbody', 'tote', 'backpack'],
  },
  {
    triggers: [
      'hoodie',
      'hoodies',
      'trouser',
      'trousers',
      'pant',
      'pants',
      'jeans',
      'denim',
      'jacket',
      'jackets',
      'shirt',
      'shirts',
      'sweater',
      'sweatshirt',
      'coat',
      'clothes',
      'clothing',
      'apparel',
    ],
    expansions: ['hoodie', 'trouser', 'pants', 'jacket', 'denim', 'clothes', 'shirt'],
  },
  {
    triggers: ['shoe', 'shoes', 'sneaker', 'sneakers', 'trainer', 'trainers', 'runner', 'runners', 'boot', 'boots', 'kicks'],
    expansions: ['shoe', 'shoes', 'sneaker', 'runner', 'suede'],
  },
  {
    triggers: ['watch', 'watches', 'chronograph', 'timepiece', 'smartwatch'],
    expansions: ['watch', 'watches', 'chronograph'],
  },
  {
    triggers: ['game', 'games', 'gaming', 'console', 'consoles', 'handheld', 'nintendo', 'playstation', 'xbox'],
    expansions: ['game', 'games', 'console', 'pocket', 'handheld'],
  },
  {
    triggers: ['book', 'books', 'novel', 'novels', 'manga'],
    expansions: ['book', 'books'],
  },
  {
    triggers: ['tech', 'electronics', 'headphone', 'headphones', 'earbuds', 'laptop', 'tablet', 'camera'],
    expansions: ['tech', 'headphones', 'wireless'],
  },
];

function scoreItemSearchMatch(item: SwapItem, rawSearch: string): number {
  const normalizedQuery = rawSearch.trim().toLowerCase();
  if (!normalizedQuery) return 1;

  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return 1;

  const directHaystack = [
    item.title,
    item.description,
    item.category,
    item.size,
    item.condition,
    item.country,
    item.owner_username || '',
  ]
    .join(' ')
    .toLowerCase();

  let totalScore = 0;

  for (const token of tokens) {
    const singular =
      token.length > 4 && token.endsWith('ies')
        ? `${token.slice(0, -3)}y`
        : token.length > 3 && token.endsWith('es')
          ? token.slice(0, -2)
          : token.length > 3 && token.endsWith('s')
            ? token.slice(0, -1)
            : token;

    if (directHaystack.includes(token) || directHaystack.includes(singular)) {
      totalScore += item.title.toLowerCase().includes(token) || item.title.toLowerCase().includes(singular) ? 10 : 5;
      continue;
    }

    const matchedGroup = SEARCH_SYNONYM_GROUPS.find(
      (g) => g.triggers.includes(token) || g.triggers.includes(singular),
    );
    if (matchedGroup && matchedGroup.expansions.some((kw) => directHaystack.includes(kw))) {
      totalScore += 2;
      continue;
    }

    return 0;
  }

  return totalScore;
}

export async function getSwipeDeck(
  ghostId: string,
  category?: ItemCategory | 'All',
  searchQuery?: string,
): Promise<SwapItem[]> {
  await purgeExpiredItemsAndPhotos();
  const cleanSearch = (searchQuery || '').trim();
  const sb = getSupabase();
  if (sb) {
    const [{ data: swipedRows }, { data: followRows }, { data: userRows }, { data: allLikeRows }] =
      await Promise.all([
        sb.from('swipes').select('target_item_id').eq('swiper_ghost_id', ghostId),
        sb.from('follows').select('following_ghost_id').eq('follower_ghost_id', ghostId),
        sb.from('users').select('ghost_id, swap_number, username, full_name, area, avatar_url, is_vip, vip_until'),
        sb.from('swipes').select('target_item_id').eq('direction', 'like'),
      ]);
    const swipedSet = new Set(
      (swipedRows ?? []).map((r: { target_item_id: string }) => r.target_item_id),
    );
    const followingSet = new Set(
      ((followRows as Array<{ following_ghost_id: string }> | null) ?? []).map(
        (r) => r.following_ghost_id,
      ),
    );
    const itemLikeCounts = new Map<string, number>();
    for (const row of (allLikeRows as Array<{ target_item_id: string }> | null) ?? []) {
      itemLikeCounts.set(row.target_item_id, (itemLikeCounts.get(row.target_item_id) ?? 0) + 1);
    }

    // Load ALL items from Supabase public.items ordered by created_at DESC (including own items for testing)
    let rawItems: SwapItem[] = [];
    if (cleanSearch) {
      const ilikePattern = `%${cleanSearch}%`;
      let titleQuery = sb
        .from('items')
        .select('*')
        .ilike('title', ilikePattern)
        .order('created_at', { ascending: false });
      let descQuery = sb
        .from('items')
        .select('*')
        .ilike('description', ilikePattern)
        .order('created_at', { ascending: false });
      if (category && category !== 'All') {
        titleQuery = titleQuery.eq('category', category);
        descQuery = descQuery.eq('category', category);
      }
      const [titleRes, descRes] = await Promise.all([titleQuery, descQuery]);
      const byId = new Map<string, SwapItem>();
      for (const row of [
        ...((titleRes.data as SwapItem[] | null) ?? []),
        ...((descRes.data as SwapItem[] | null) ?? []),
      ]) {
        byId.set(row.id, row);
      }
      if (byId.size === 0) {
        // Fallback broad fetch within category so multi-word or synonym queries (e.g. "sweatshirt" vs "Sweat shirt") match too
        let broadQuery = sb
          .from('items')
          .select('*')
          .order('created_at', { ascending: false });
        if (category && category !== 'All') {
          broadQuery = broadQuery.eq('category', category);
        }
        const broadRes = await broadQuery;
        rawItems = (broadRes.data as SwapItem[] | null) ?? [];
      } else {
        rawItems = Array.from(byId.values()).sort((a, b) =>
          b.created_at.localeCompare(a.created_at),
        );
      }
    } else {
      let query = sb
        .from('items')
        .select('*')
        .order('created_at', { ascending: false });
      if (category && category !== 'All') {
        query = query.eq('category', category);
      }
      const { data: items } = await query;
      rawItems = (items as SwapItem[] | null) ?? [];
    }

    const userMeta = new Map<string, UserSummary>();
    for (const u of (userRows as Array<{ ghost_id: string; swap_number: string | null; username: string | null; full_name: string | null; area: string | null; avatar_url: string | null; is_vip: boolean; vip_until: string | null }> | null) ?? []) {
      const swapNum = u.swap_number ?? '';
      userMeta.set(u.ghost_id, {
        ghost_id: u.ghost_id,
        is_vip: isUserVipActive({ is_vip: Boolean(u.is_vip), vip_until: u.vip_until ?? null }),
        swap_number: swapNum,
        username: u.username || (swapNum ? defaultUsernameForSwap(swapNum) : 'Swapper'),
        full_name: u.full_name ?? null,
        area: u.area ?? null,
        is_live: isGhostLive(u.ghost_id),
        avatar_url: u.avatar_url ?? null,
        latitude: null,
        longitude: null,
        location_updated_at: null,
      });
    }

    return rawItems
      .map(normalizeItemRow)
      .filter(
        (item) =>
          !item.id.startsWith('item-live-') &&
          !item.id.startsWith('item-seed-') &&
          !LEGACY_SEED_USER_SET.has(item.owner_ghost_id) &&
          !item.is_held &&
          (Boolean(cleanSearch) || !swipedSet.has(item.id)) &&
          item.photo_urls.length > 0 &&
          !isItemExpired(item),
      )
      .map((item) => {
        const meta = userMeta.get(item.owner_ghost_id);
        return {
          ...item,
          owner_is_vip: meta?.is_vip ?? false,
          owner_is_following: followingSet.has(item.owner_ghost_id),
          owner_swap_number: meta?.swap_number || undefined,
          owner_username: meta?.username || undefined,
          owner_full_name: meta?.full_name ?? null,
          owner_area: meta?.area ?? null,
          owner_avatar_url: meta?.avatar_url ?? null,
          likes_count: itemLikeCounts.get(item.id) ?? 0,
        };
      })
      .map((item) => ({
        item,
        searchScore: cleanSearch ? scoreItemSearchMatch(item, cleanSearch) : 1,
      }))
      .filter((entry) => entry.searchScore > 0)
      .sort((a, b) => {
        if (cleanSearch && a.searchScore !== b.searchScore) {
          return b.searchScore - a.searchScore;
        }
        return b.item.created_at.localeCompare(a.item.created_at);
      })
      .map((entry) => entry.item);
  }

  const db = readLocalDb();
  const swipedSet = new Set(
    db.swipes.filter((s) => s.swiper_ghost_id === ghostId).map((s) => s.target_item_id),
  );
  const followingSet = new Set(
    db.follows
      .filter((f) => f.follower_ghost_id === ghostId)
      .map((f) => f.following_ghost_id),
  );
  const itemLikeCounts = new Map<string, number>();
  for (const s of db.swipes) {
    if (s.direction === 'like') {
      itemLikeCounts.set(s.target_item_id, (itemLikeCounts.get(s.target_item_id) ?? 0) + 1);
    }
  }
  const userMeta = new Map<string, UserSummary>(
    db.users.map((u) => [
      u.ghost_id,
      {
        ghost_id: u.ghost_id,
        is_vip: isUserVipActive(u),
        swap_number: u.swap_number,
        username: u.username,
        full_name: u.full_name ?? null,
        area: u.area ?? null,
        is_live: isGhostLive(u.ghost_id) || Boolean(u.is_live),
        avatar_url: u.avatar_url ?? null,
        latitude: u.latitude ?? null,
        longitude: u.longitude ?? null,
        location_updated_at: u.location_updated_at ?? null,
      },
    ]),
  );
  return db.items
    .map(normalizeItemRow)
    .filter((item) => {
      if (item.id.startsWith('item-live-') || item.id.startsWith('item-seed-')) return false;
      if (LEGACY_SEED_USER_SET.has(item.owner_ghost_id)) return false;
      if (item.is_held) return false;
      if (!cleanSearch && swipedSet.has(item.id)) return false;
      if (item.photo_urls.length === 0 || isItemExpired(item)) return false;
      if (category && category !== 'All' && item.category !== category) return false;
      return true;
    })
    .map((item) => {
      const meta = userMeta.get(item.owner_ghost_id);
      return {
        ...item,
        owner_is_vip: meta?.is_vip ?? false,
        owner_is_following: followingSet.has(item.owner_ghost_id),
        owner_swap_number: meta?.swap_number || undefined,
        owner_username: meta?.username || undefined,
        owner_full_name: meta?.full_name ?? null,
        owner_area: meta?.area ?? null,
        owner_avatar_url: meta?.avatar_url ?? null,
        likes_count: itemLikeCounts.get(item.id) ?? 0,
      };
    })
    .map((item) => ({
      item,
      searchScore: cleanSearch ? scoreItemSearchMatch(item, cleanSearch) : 1,
    }))
    .filter((entry) => entry.searchScore > 0)
    .sort((a, b) => {
      if (cleanSearch && a.searchScore !== b.searchScore) {
        return b.searchScore - a.searchScore;
      }
      return b.item.created_at.localeCompare(a.item.created_at);
    })
    .map((entry) => entry.item);
}

export async function getItemByIdForViewer(
  viewerGhostId: string,
  itemId: string,
): Promise<SwapItem | null> {
  const cleanId = itemId.trim();
  if (!cleanId) return null;
  const sb = getSupabase();
  if (sb) {
    const { data: row } = await sb
      .from('items')
      .select('*')
      .eq('id', cleanId)
      .maybeSingle();
    if (!row) return null;
    const item = normalizeItemRow(row as SwapItem);
    const [usersById, { data: likeRows }, { data: followRow }] = await Promise.all([
      fetchUserSummariesFromSupabase(sb, [item.owner_ghost_id]),
      sb.from('swipes').select('id').eq('target_item_id', item.id).eq('direction', 'like'),
      sb
        .from('follows')
        .select('id')
        .eq('follower_ghost_id', viewerGhostId)
        .eq('following_ghost_id', item.owner_ghost_id)
        .maybeSingle(),
    ]);
    const meta = usersById.get(item.owner_ghost_id);
    return {
      ...item,
      owner_is_vip: meta?.is_vip ?? false,
      owner_is_following: Boolean(followRow),
      owner_swap_number: meta?.swap_number || undefined,
      owner_username: meta?.username || undefined,
      owner_full_name: meta?.full_name ?? null,
      owner_area: meta?.area ?? null,
      owner_avatar_url: meta?.avatar_url ?? null,
      likes_count: (likeRows ?? []).length,
    };
  }

  const db = readLocalDb();
  const raw = db.items.find((i) => i.id === cleanId);
  if (!raw) return null;
  const item = normalizeItemRow(raw);
  const usersById = buildLocalUserSummaryMap(db);
  const meta = usersById.get(item.owner_ghost_id);
  const likesCount = db.swipes.filter(
    (s) => s.target_item_id === item.id && s.direction === 'like',
  ).length;
  const isFollowing = db.follows.some(
    (f) => f.follower_ghost_id === viewerGhostId && f.following_ghost_id === item.owner_ghost_id,
  );
  return {
    ...item,
    owner_is_vip: meta?.is_vip ?? false,
    owner_is_following: isFollowing,
    owner_swap_number: meta?.swap_number || undefined,
    owner_username: meta?.username || undefined,
    owner_full_name: meta?.full_name ?? null,
    owner_area: meta?.area ?? null,
    owner_avatar_url: meta?.avatar_url ?? null,
    likes_count: likesCount,
  };
}

export async function createItemPost(
  ghostId: string,
  input: {
    title: string;
    category: ItemCategory;
    size: string;
    condition: ItemCondition;
    description: string;
    photo_urls: string[];
    country: string;
  },
): Promise<SwapItem> {
  const profile = await getUserProfile(ghostId);
  if (!profile) throw new Error('User not found.');
  if (profile.posts_count >= FREE_MAX_POSTS) {
    throw new Error('You have 3 active posts. Swap or delete one to post again.');
  }

  const validUrls = input.photo_urls
    .map((u) => u.trim())
    .filter((u) => u.startsWith('https://'));

  if (validUrls.length > 3) {
    throw new Error('Max 3 pics per post');
  }

  const cleanUrls = validUrls;

  if (cleanUrls.length === 0) {
    throw new Error('Please upload 1 to 3 valid item photos.');
  }

  const nowMs = Date.now();
  const item: SwapItem = {
    id: `item-${crypto.randomUUID().slice(0, 12)}`,
    title: input.title.trim().slice(0, 80),
    category: input.category,
    size: input.size.trim().slice(0, 30),
    condition: input.condition,
    description: input.description.trim().slice(0, 140),
    photo_urls: cleanUrls,
    image_url: cleanUrls[0] ?? null,
    country: input.country.trim().slice(0, 60),
    owner_ghost_id: ghostId,
    is_held: false,
    is_swapped: false,
    expires_at: new Date(nowMs + IMAGE_TTL_MS).toISOString(),
    created_at: new Date(nowMs).toISOString(),
  };

  const sb = getSupabase();
  if (!sb) {
    throw new Error('Supabase is not configured. Item was not saved locally.');
  }

  const insertPayload: Record<string, unknown> = {
    ...item,
    images: cleanUrls,
    owner_id: ghostId,
  };

  let lastError: { message: string } | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const { error } = await sb.from('items').insert(insertPayload);
    if (!error) {
      lastError = null;
      break;
    }
    lastError = error;
    const msg = error.message || '';
    if (msg.includes('images') && 'images' in insertPayload) {
      delete insertPayload['images'];
      continue;
    }
    if (msg.includes('owner_id') && 'owner_id' in insertPayload) {
      delete insertPayload['owner_id'];
      continue;
    }
    if (msg.includes('image_url') && 'image_url' in insertPayload) {
      delete insertPayload['image_url'];
      continue;
    }
    if (msg.includes('is_held') && 'is_held' in insertPayload) {
      delete insertPayload['is_held'];
      continue;
    }
    if (msg.includes('is_swapped') && 'is_swapped' in insertPayload) {
      delete insertPayload['is_swapped'];
      continue;
    }
    break;
  }

  if (lastError) {
    throw new Error(`Failed to save item in Supabase: ${lastError.message}`);
  }

  return {
    ...item,
    images: cleanUrls,
    owner_id: ghostId,
    owner_swap_number: profile.swap_number,
    owner_username: profile.username,
    owner_full_name: profile.full_name,
    owner_area: profile.area,
    owner_is_vip: profile.is_vip,
  };
}

export async function toggleItemHold(
  ghostId: string,
  itemId: string,
  held: boolean,
): Promise<{ item: SwapItem; user: GhostUser }> {
  const sb = getSupabase();
  if (!sb) {
    throw new Error('Supabase is not configured.');
  }
  const { data: row, error } = await sb
    .from('items')
    .select('*')
    .eq('id', itemId)
    .maybeSingle();
  if (error) {
    throw new Error(`Could not load item: ${error.message}`);
  }
  if (!row) {
    throw new Error('Item not found.');
  }
  const normalized = normalizeItemRow(row as SwapItem);
  if (normalized.owner_ghost_id !== ghostId && normalized.owner_id !== ghostId) {
    throw new Error('Unauthorized item access.');
  }
  if (normalized.is_swapped) {
    throw new Error('Swapped items cannot be placed on hold.');
  }

  await persistItemFlagsInSupabase(sb, itemId, { is_held: held });
  const updatedItem: SwapItem = { ...normalized, is_held: held };
  const user = (await getUserProfile(ghostId))!;
  return { item: updatedItem, user };
}

export async function markItemAsSwapped(
  ghostId: string,
  itemId: string,
): Promise<{ item: SwapItem; user: GhostUser }> {
  const sb = getSupabase();
  if (!sb) {
    throw new Error('Supabase is not configured.');
  }
  const { data: row, error } = await sb
    .from('items')
    .select('*')
    .eq('id', itemId)
    .maybeSingle();
  if (error) {
    throw new Error(`Could not load item: ${error.message}`);
  }
  if (!row) {
    throw new Error('Item not found.');
  }
  const normalized = normalizeItemRow(row as SwapItem);
  if (normalized.owner_ghost_id !== ghostId && normalized.owner_id !== ghostId) {
    throw new Error('Unauthorized item access.');
  }
  if (normalized.is_swapped) {
    throw new Error('This item is already marked as swapped.');
  }

  await persistItemFlagsInSupabase(sb, itemId, {
    is_swapped: true,
    is_held: false,
    expires_at: null,
  });
  const updatedItem: SwapItem = {
    ...normalized,
    is_swapped: true,
    is_held: false,
    expires_at: null,
  };
  const user = (await getUserProfile(ghostId))!;
  return { item: updatedItem, user };
}

export async function deleteUserItem(
  ghostId: string,
  itemId: string,
): Promise<{ id: string; user: GhostUser }> {
  const sb = getSupabase();
  if (!sb) {
    throw new Error('Supabase is not configured.');
  }
  const { data: row, error } = await sb
    .from('items')
    .select('*')
    .eq('id', itemId)
    .maybeSingle();
  if (error) {
    throw new Error(`Could not load item: ${error.message}`);
  }
  if (!row) {
    throw new Error('Item not found.');
  }
  const normalized = normalizeItemRow(row as SwapItem);
  if (normalized.owner_ghost_id !== ghostId && normalized.owner_id !== ghostId) {
    throw new Error('Unauthorized item access.');
  }

  // Delete photos from Cloudflare R2 first; if R2 delete fails, log error and still delete from Supabase
  const urlsToDelete = collectItemPhotoUrls(normalized);
  for (const url of urlsToDelete) {
    try {
      await deletePhotoObjectByUrl(url);
    } catch (r2Err) {
      console.error('Cloudflare R2 delete error while deleting item:', itemId, url, r2Err);
    }
  }

  const { error: deleteErr } = await sb.from('items').delete().eq('id', itemId);
  if (deleteErr) {
    throw new Error(`Failed to delete item from Supabase: ${deleteErr.message}`);
  }
  deleteItemStatusFlag(itemId);

  const user = (await getUserProfile(ghostId))!;
  return { id: itemId, user };
}

export async function recordSwipe(
  ghostId: string,
  targetItemId: string,
  direction: 'like' | 'hate',
  offeredItemId?: string | null,
): Promise<{
  matched: boolean;
  match: MatchView | null;
  user: GhostUser;
}> {
  const profile = await getUserProfile(ghostId);
  if (!profile) throw new Error('User not found.');
  if (!TESTING_UNLOCK_ALL && profile.swipes_remaining <= 0) {
    throw new Error(
      profile.is_vip
        ? 'Daily VIP swipe limit reached (50 / 50).'
        : 'Daily swipe limit reached (30 / 30). Upgrade to VIP for 50 swipes/day.',
    );
  }

  const sb = getSupabase();
  if (sb) {
    const { data: targetItemRow } = await sb
      .from('items')
      .select('*')
      .eq('id', targetItemId)
      .maybeSingle();
    if (!targetItemRow) throw new Error('Item not found.');
    const targetItem = normalizeItemRow(targetItemRow as SwapItem);
    if (targetItem.is_held || targetItem.is_swapped) {
      throw new Error('This item is no longer available for swap.');
    }
    if (targetItem.owner_ghost_id === ghostId) {
      return { matched: false, match: null, user: profile };
    }

    const activeMyItems = (await getUserItems(ghostId)).filter(
      (i) => !i.is_swapped && !i.is_held,
    );
    let resolvedOfferedId: string | null = null;
    if (direction === 'like') {
      if (offeredItemId) {
        const mine = activeMyItems.find((i) => i.id === offeredItemId);
        if (!mine) throw new Error('Selected offer item must be an active (unheld) item you own.');
        resolvedOfferedId = mine.id;
      } else if (activeMyItems.length > 0) {
        resolvedOfferedId = activeMyItems[0]!.id;
      }
    }

    await sb
      .from('users')
      .update({
        swipes_today: profile.swipes_today + 1,
        last_swipe_date: todayKey(),
      })
      .eq('ghost_id', ghostId);

    const swipeRecord: StoredSwipe = {
      id: `swipe-${crypto.randomUUID().slice(0, 10)}`,
      swiper_ghost_id: ghostId,
      target_item_id: targetItemId,
      offered_item_id: resolvedOfferedId,
      direction,
      created_at: new Date().toISOString(),
    };

    const { error: swipeError } = await sb
      .from('swipes')
      .upsert(swipeRecord, {    onConflict: 'swiper_ghost_id,target_item_id' });
    if (swipeError) throw new Error(swipeError.message);

    let createdMatchId: string | null = null;

    if (direction === 'like' && resolvedOfferedId) {
      const myItemIds = activeMyItems.map((i) => i.id);
      if (myItemIds.length > 0) {
        const { data: reciprocalRows } = await sb
          .from('swipes')
          .select('*')
          .eq('swiper_ghost_id', targetItem.owner_ghost_id)
          .eq('direction', 'like')
          .in('target_item_id', myItemIds)
          .limit(1);

        const reciprocalLike = ((reciprocalRows as StoredSwipe[] | null) ?? [])[0];
        if (reciprocalLike) {
          const { data: existingMatches } = await sb
            .from('matches')
            .select('id, user_a_ghost_id, user_b_ghost_id, item_a_id, item_b_id')
            .or(
              `and(user_a_ghost_id.eq.${ghostId},user_b_ghost_id.eq.${targetItem.owner_ghost_id},item_b_id.eq.${targetItem.id}),and(user_b_ghost_id.eq.${ghostId},user_a_ghost_id.eq.${targetItem.owner_ghost_id},item_a_id.eq.${targetItem.id})`,
            )
            .limit(1);

          const existing = ((existingMatches as Array<{ id: string }> | null) ?? [])[0];
          if (existing) {
            createdMatchId = existing.id;
          } else {
            const matchId = `match-${crypto.randomUUID().slice(0, 10)}`;
            const now = new Date().toISOString();
            const newMatch: StoredMatch = {
              id: matchId,
              user_a_ghost_id: ghostId,
              user_b_ghost_id: targetItem.owner_ghost_id,
              item_a_id: reciprocalLike.target_item_id,
              item_b_id: targetItem.id,
              user_a_proposed: false,
              user_b_proposed: false,
              swap_confirmed_at: null,
              user_a_last_read_at: null,
              user_b_last_read_at: null,
              user_a_paid: false,
              user_b_paid: false,
              user_a_shipped_at: null,
              user_b_shipped_at: null,
              user_a_received_at: null,
              user_b_received_at: null,
              escrow_status: 'awaiting_payment',
              escrow_started_at: null,
              created_at: now,
            };
            await sb.from('matches').insert(newMatch);
            await sb.from('messages').insert({
              id: `msg-${crypto.randomUUID().slice(0, 10)}`,
              match_id: matchId,
              sender_ghost_id: targetItem.owner_ghost_id,
              body: 'It is a match! Tap Propose Swap whenever you are ready to confirm.',
              created_at: now,
            });
            createdMatchId = matchId;
          }
        }
      }
    }

    const updatedUser = (await getUserProfile(ghostId))!;
    const matchView = createdMatchId
      ? await getMatchForUser(ghostId, createdMatchId)
      : null;

    return {
      matched: Boolean(matchView),
      match: matchView,
      user: updatedUser,
    };
  }

  const db = readLocalDb();
  const targetItem = db.items.find((i) => i.id === targetItemId);
  if (!targetItem) throw new Error('Item not found.');
  if (targetItem.owner_ghost_id === ghostId) {
    throw new Error('Cannot swipe on your own item.');
  }

  let resolvedOfferedId: string | null = null;
  if (direction === 'like') {
    const myItems = db.items.filter((i) => i.owner_ghost_id === ghostId);
    if (offeredItemId) {
      const mine = myItems.find((i) => i.id === offeredItemId);
      if (!mine) throw new Error('Selected offer item does not belong to you.');
      resolvedOfferedId = mine.id;
    } else if (myItems.length > 0) {
      resolvedOfferedId = myItems[0]!.id;
    }
  }

  const userIdx = db.users.findIndex((u) => u.ghost_id === ghostId);
  if (userIdx !== -1) {
    const normalized = normalizeUserDailySwipes(db.users[userIdx]!);
    normalized.swipes_today += 1;
    db.users[userIdx] = normalized;
  }

  const existingSwipeIdx = db.swipes.findIndex(
    (s) => s.swiper_ghost_id === ghostId && s.target_item_id === targetItemId,
  );
  const swipeRecord: StoredSwipe = {
    id: `swipe-${crypto.randomUUID().slice(0, 10)}`,
    swiper_ghost_id: ghostId,
    target_item_id: targetItemId,
    offered_item_id: resolvedOfferedId,
    direction,
    created_at: new Date().toISOString(),
  };

  if (existingSwipeIdx === -1) {
    db.swipes.push(swipeRecord);
  } else {
    db.swipes[existingSwipeIdx] = swipeRecord;
  }

  let createdMatchId: string | null = null;

  if (direction === 'like' && resolvedOfferedId) {
    const myItemIds = new Set(
      db.items.filter((i) => i.owner_ghost_id === ghostId).map((i) => i.id),
    );
    const reciprocalLike = db.swipes.find(
      (s) =>
        s.swiper_ghost_id === targetItem.owner_ghost_id &&
        s.direction === 'like' &&
        myItemIds.has(s.target_item_id),
    );

    if (reciprocalLike) {
      const alreadyMatched = db.matches.find(
        (m) =>
          (m.user_a_ghost_id === ghostId &&
            m.user_b_ghost_id === targetItem.owner_ghost_id &&
            m.item_b_id === targetItem.id) ||
          (m.user_b_ghost_id === ghostId &&
            m.user_a_ghost_id === targetItem.owner_ghost_id &&
            m.item_a_id === targetItem.id),
      );

      if (alreadyMatched) {
        createdMatchId = alreadyMatched.id;
      } else {
        const matchId = `match-${crypto.randomUUID().slice(0, 10)}`;
        const now = new Date().toISOString();
        const newMatch: StoredMatch = {
          id: matchId,
          user_a_ghost_id: ghostId,
          user_b_ghost_id: targetItem.owner_ghost_id,
          item_a_id: reciprocalLike.target_item_id,
          item_b_id: targetItem.id,
          user_a_proposed: false,
          user_b_proposed: false,
          swap_confirmed_at: null,
          user_a_last_read_at: null,
          user_b_last_read_at: null,
          user_a_paid: false,
          user_b_paid: false,
          user_a_shipped_at: null,
          user_b_shipped_at: null,
          user_a_received_at: null,
          user_b_received_at: null,
          escrow_status: 'awaiting_payment',
          escrow_started_at: null,
          created_at: now,
        };
        db.matches.unshift(newMatch);
        db.messages.push({
          id: `msg-${crypto.randomUUID().slice(0, 10)}`,
          match_id: matchId,
          sender_ghost_id: targetItem.owner_ghost_id,
          body: 'It is a match! Tap Propose Swap whenever you are ready to confirm.',
          created_at: now,
        });
        createdMatchId = matchId;
      }
    }
  }

  writeLocalDb(db);
  const updatedUser = (await getUserProfile(ghostId))!;
  const matchView = createdMatchId ? await getMatchForUser(ghostId, createdMatchId) : null;

  return {
    matched: Boolean(matchView),
    match: matchView,
    user: updatedUser,
  };
}

function buildMatchView(
  m: StoredMatch,
  ghostId: string,
  itemsById: Map<string, SwapItem>,
  messages: StoredMessage[],
  usersById: Map<string, UserSummary>,
): MatchView | null {
  const isA = m.user_a_ghost_id === ghostId;
  const isB = m.user_b_ghost_id === ghostId;
  if (!isA && !isB) return null;

  const myItem = itemsById.get(isA ? m.item_a_id : m.item_b_id);
  const partnerItem = itemsById.get(isA ? m.item_b_id : m.item_a_id);
  if (!myItem || !partnerItem) return null;

  const partnerGhostId = isA ? m.user_b_ghost_id : m.user_a_ghost_id;
  const partnerInfo = usersById.get(partnerGhostId);
  const partnerSwap = partnerInfo?.swap_number || 'SWAP-TRADER';
  const partnerUsername =
    partnerInfo?.username || defaultUsernameForSwap(partnerSwap);
  const partnerIsVip = partnerInfo?.is_vip ?? false;

  const iProposed = Boolean(isA ? m.user_a_proposed : m.user_b_proposed);
  const partnerProposed = Boolean(isA ? m.user_b_proposed : m.user_a_proposed);
  const swapConfirmed = Boolean(iProposed && partnerProposed);

  const iPaid = isA ? m.user_a_paid : m.user_b_paid;
  const partnerPaid = isA ? m.user_b_paid : m.user_a_paid;
  const iShippedAt = isA ? m.user_a_shipped_at : m.user_b_shipped_at;
  const partnerShippedAt = isA ? m.user_b_shipped_at : m.user_a_shipped_at;
  const iReceivedAt = isA ? m.user_a_received_at : m.user_b_received_at;
  const partnerReceivedAt = isA ? m.user_b_received_at : m.user_a_received_at;
  const myLastReadAt = isA ? m.user_a_last_read_at : m.user_b_last_read_at;

  const matchMessages = messages
    .filter((msg) => msg.match_id === m.id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const lastMsg = matchMessages[matchMessages.length - 1] ?? null;

  const unreadCount = matchMessages.filter((msg) => {
    if (msg.sender_ghost_id === ghostId) return false;
    if (!myLastReadAt) return true;
    return msg.created_at > myLastReadAt;
  }).length;

  const escrowMs = m.escrow_started_at
    ? Date.now() - new Date(m.escrow_started_at).getTime()
    : 0;
  const daysSinceEscrow = Math.floor(escrowMs / (24 * 60 * 60 * 1000));
  const oneShippedOneDidNot =
    Boolean(iShippedAt) && !partnerShippedAt && m.escrow_status === 'held';
  const canClaimTimeout = oneShippedOneDidNot && escrowMs >= SEVEN_DAYS_MS;
  const canReportDispute =
    escrowMs >= SEVEN_DAYS_MS &&
    (m.escrow_status === 'held' || m.escrow_status === 'partial_payment') &&
    (!iReceivedAt || !partnerReceivedAt);

  const mapUnlocked = TESTING_UNLOCK_ALL || Boolean(iPaid && partnerPaid);
  const myTollMessage = (isA ? m.user_a_toll_message : m.user_b_toll_message) ?? null;
  const partnerTollMessage = (isA ? m.user_b_toll_message : m.user_a_toll_message) ?? null;
  const partnerAreaFallback = resolveAreaFallbackCoords(partnerInfo?.area, partnerSwap);
  const partnerLatResolved = mapUnlocked
    ? (roundToAreaCoord(partnerInfo?.latitude ?? null) ??
      (TESTING_UNLOCK_ALL ? partnerAreaFallback.lat : null))
    : null;
  const partnerLngResolved = mapUnlocked
    ? (roundToAreaCoord(partnerInfo?.longitude ?? null) ??
      (TESTING_UNLOCK_ALL ? partnerAreaFallback.lng : null))
    : null;

  return {
    id: m.id,
    partner_ghost_id: partnerGhostId,
    partner_swap_number: partnerSwap,
    partner_username: partnerUsername,
    partner_full_name: partnerInfo?.full_name ?? null,
    partner_area: partnerInfo?.area ?? null,
    partner_is_live: partnerInfo?.is_live ?? isGhostLive(partnerGhostId),
    partner_avatar_url: partnerInfo?.avatar_url ?? null,
    partner_is_vip: TESTING_UNLOCK_ALL || partnerIsVip,
    // Strictly null until map_unlocked; when unlocked, snapped to Area-level precision only
    partner_latitude: partnerLatResolved,
    partner_longitude: partnerLngResolved,
    partner_location_updated_at: mapUnlocked ? (partnerInfo?.location_updated_at ?? null) : null,
    map_unlocked: mapUnlocked,
    my_toll_message: myTollMessage,
    partner_toll_message: partnerTollMessage,
    my_item: myItem,
    partner_item: partnerItem,
    i_proposed: iProposed,
    partner_proposed: partnerProposed,
    swap_confirmed: swapConfirmed,
    swap_confirmed_at: m.swap_confirmed_at ?? null,
    unread_count: unreadCount,
    i_paid: iPaid,
    partner_paid: partnerPaid,
    i_shipped_at: iShippedAt,
    partner_shipped_at: partnerShippedAt,
    i_received_at: iReceivedAt,
    partner_received_at: partnerReceivedAt,
    my_package_stage: computePackageStage(iShippedAt, partnerReceivedAt),
    partner_package_stage: computePackageStage(partnerShippedAt, iReceivedAt),
    escrow_status: m.escrow_status,
    escrow_started_at: m.escrow_started_at,
    can_claim_timeout: canClaimTimeout,
    can_report_dispute: canReportDispute,
    disputed_at: m.disputed_at ?? null,
    dispute_reason: m.dispute_reason ?? null,
    days_since_escrow: daysSinceEscrow,
    last_message: (() => {
      if (!lastMsg) return null;
      const decoded = decodeSharedPostFromMessage(lastMsg);
      if (decoded.sharedItemId) {
        const refItem = itemsById.get(decoded.sharedItemId);
        return decoded.cleanBody || (refItem ? `Shared post: ${refItem.title}` : 'Shared a post link');
      }
      return decoded.cleanBody || null;
    })(),
    last_message_at: lastMsg?.created_at ?? null,
    created_at: m.created_at,
  };
}

async function fetchUserSummariesFromSupabase(
  sb: SupabaseClient,
  ghostIds: string[],
): Promise<Map<string, UserSummary>> {
  const map = new Map<string, UserSummary>();
  if (ghostIds.length === 0) return map;
  const { data: userRows } = await sb
    .from('users')
    .select('ghost_id, swap_number, username, full_name, area, avatar_url, is_vip, vip_until, latitude, longitude, location_updated_at')
    .in('ghost_id', ghostIds);

  for (const u of (userRows as Array<{
    ghost_id: string;
    swap_number: string | null;
    username: string | null;
    full_name: string | null;
    area: string | null;
    avatar_url: string | null;
    is_vip: boolean;
    vip_until: string | null;
    latitude: number | null;
    longitude: number | null;
    location_updated_at: string | null;
  }> | null) ?? []) {
    const swapNum = u.swap_number || 'SWAP-TRADER';
    map.set(u.ghost_id, {
      ghost_id: u.ghost_id,
      swap_number: swapNum,
      username: u.username || defaultUsernameForSwap(swapNum),
      full_name: u.full_name ?? null,
      area: u.area ?? null,
      is_live: isGhostLive(u.ghost_id),
      avatar_url: u.avatar_url ?? null,
      is_vip:
        TESTING_UNLOCK_ALL ||
        isUserVipActive({ is_vip: Boolean(u.is_vip), vip_until: u.vip_until ?? null }),
      latitude: u.latitude ?? null,
      longitude: u.longitude ?? null,
      location_updated_at: u.location_updated_at ?? null,
    });
  }
  return map;
}

function buildLocalUserSummaryMap(db: LocalDbShape): Map<string, UserSummary> {
  return new Map(
    db.users.map((u) => [
      u.ghost_id,
      {
        ghost_id: u.ghost_id,
        swap_number: u.swap_number,
        username: u.username,
        full_name: u.full_name ?? null,
        area: u.area ?? null,
        is_live: isGhostLive(u.ghost_id) || Boolean(u.is_live),
        avatar_url: u.avatar_url ?? null,
        is_vip: TESTING_UNLOCK_ALL || isUserVipActive(u),
        latitude: u.latitude ?? null,
        longitude: u.longitude ?? null,
        location_updated_at: u.location_updated_at ?? null,
      },
    ]),
  );
}

export async function getMatchParticipants(matchId: string): Promise<string[]> {
  const sb = getSupabase();
  if (sb) {
    const { data } = await sb
      .from('matches')
      .select('user_a_ghost_id, user_b_ghost_id')
      .eq('id', matchId)
      .maybeSingle();
    const row = data as { user_a_ghost_id: string; user_b_ghost_id: string } | null;
    return row ? [row.user_a_ghost_id, row.user_b_ghost_id] : [];
  }
  const db = readLocalDb();
  const match = db.matches.find((m) => m.id === matchId);
  return match ? [match.user_a_ghost_id, match.user_b_ghost_id] : [];
}

export async function listMatchesForUser(ghostId: string): Promise<MatchView[]> {
  const sb = getSupabase();
  if (sb) {
    const { data: matchRows } = await sb
      .from('matches')
      .select('*')
      .or(`user_a_ghost_id.eq.${ghostId},user_b_ghost_id.eq.${ghostId}`);
    const matches = (matchRows as StoredMatch[] | null) ?? [];
    if (matches.length === 0) return [];

    const itemIds = Array.from(new Set(matches.flatMap((m) => [m.item_a_id, m.item_b_id])));
    const matchIds = matches.map((m) => m.id);
    const userIds = Array.from(
      new Set(matches.flatMap((m) => [m.user_a_ghost_id, m.user_b_ghost_id])),
    );

    const [{ data: itemRows }, { data: msgRows }, usersById] = await Promise.all([
      sb.from('items').select('*').in('id', itemIds),
      sb.from('messages').select('*').in('match_id', matchIds),
      fetchUserSummariesFromSupabase(sb, userIds),
    ]);

    const itemsById = new Map(((itemRows as SwapItem[] | null) ?? []).map((i) => [i.id, i]));
    const messages = (msgRows as StoredMessage[] | null) ?? [];

    const views: MatchView[] = [];
    for (const m of matches) {
      const view = buildMatchView(m, ghostId, itemsById, messages, usersById);
      if (view) views.push(view);
    }
    return views.sort((a, b) => {
      const aTime = a.last_message_at || a.created_at;
      const bTime = b.last_message_at || b.created_at;
      return bTime.localeCompare(aTime);
    });
  }

  const db = readLocalDb();
  const itemsById = new Map(db.items.map((i) => [i.id, i]));
  const usersById = buildLocalUserSummaryMap(db);
  const views: MatchView[] = [];
  for (const m of db.matches) {
    const view = buildMatchView(m, ghostId, itemsById, db.messages, usersById);
    if (view) views.push(view);
  }
  return views.sort((a, b) => {
    const aTime = a.last_message_at || a.created_at;
    const bTime = b.last_message_at || b.created_at;
    return bTime.localeCompare(aTime);
  });
}

export async function getMatchForUser(
  ghostId: string,
  matchId: string,
): Promise<MatchView | null> {
  const sb = getSupabase();
  if (sb) {
    const { data: matchRow } = await sb
      .from('matches')
      .select('*')
      .eq('id', matchId)
      .maybeSingle();
    const match = matchRow as StoredMatch | null;
    if (!match) return null;

    const [{ data: itemRows }, { data: msgRows }, usersById] = await Promise.all([
      sb.from('items').select('*').in('id', [match.item_a_id, match.item_b_id]),
      sb.from('messages').select('*').eq('match_id', matchId),
      fetchUserSummariesFromSupabase(sb, [match.user_a_ghost_id, match.user_b_ghost_id]),
    ]);
    const itemsById = new Map(((itemRows as SwapItem[] | null) ?? []).map((i) => [i.id, i]));
    return buildMatchView(
      match,
      ghostId,
      itemsById,
      (msgRows as StoredMessage[] | null) ?? [],
      usersById,
    );
  }

  const db = readLocalDb();
  const match = db.matches.find((m) => m.id === matchId);
  if (!match) return null;
  const itemsById = new Map(db.items.map((i) => [i.id, i]));
  const usersById = buildLocalUserSummaryMap(db);
  return buildMatchView(match, ghostId, itemsById, db.messages, usersById);
}

function enrichAndSortMessages(
  messages: StoredMessage[],
  usersById: Map<string, UserSummary>,
  itemsById?: Map<string, SwapItem>,
): ChatMessage[] {
  const enriched: ChatMessage[] = messages.map((m) => {
    const sender = usersById.get(m.sender_ghost_id);
    const swapNum = sender?.swap_number || 'SWAP-TRADER';
    const { sharedItemId, cleanBody } = decodeSharedPostFromMessage(m);
    const sharedItem = sharedItemId && itemsById ? toSharedPostPreview(itemsById.get(sharedItemId)) : null;
    return {
      id: m.id,
      match_id: m.match_id,
      sender_ghost_id: m.sender_ghost_id,
      sender_swap_number: swapNum,
      sender_username: sender?.username || defaultUsernameForSwap(swapNum),
      sender_is_vip: sender?.is_vip ?? false,
      body: cleanBody,
      image_url: null,
      shared_item_id: sharedItemId,
      shared_item: sharedItem,
      created_at: m.created_at,
    };
  });

  return enriched.sort((a, b) =>
      a.created_at.localeCompare(b.created_at)
      );
}
export async function getMessagesForMatch(
  ghostId: string,
  matchId: string,
): Promise<ChatMessage[]> {
  const sb = getSupabase();
  if (sb) {
    const { data: matchRow } = await sb
      .from('matches')
      .select('user_a_ghost_id, user_b_ghost_id')
      .eq('id', matchId)
      .maybeSingle();
    const match = matchRow as { user_a_ghost_id: string; user_b_ghost_id: string } | null;
    if (!match) throw new Error('Match not found.');
    if (match.user_a_ghost_id !== ghostId && match.user_b_ghost_id !== ghostId) {
      throw new Error('Unauthorized chat access.');
    }
    const [{ data: msgRows }, usersById] = await Promise.all([
      sb.from('messages').select('*').eq('match_id', matchId),
      fetchUserSummariesFromSupabase(sb, [match.user_a_ghost_id, match.user_b_ghost_id]),
    ]);
    const rows = (msgRows as StoredMessage[] | null) ?? [];
    const sharedIds = Array.from(
      new Set(
        rows
          .map((r) => decodeSharedPostFromMessage(r).sharedItemId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const itemsById = new Map<string, SwapItem>();
    if (sharedIds.length > 0) {
      const { data: itemRows } = await sb.from('items').select('*').in('id', sharedIds);
      for (const rawItem of (itemRows as SwapItem[] | null) ?? []) {
        itemsById.set(rawItem.id, normalizeItemRow(rawItem));
      }
    }
    return enrichAndSortMessages(rows, usersById, itemsById);
  }

  const db = readLocalDb();
  const match = db.matches.find((m) => m.id === matchId);
  if (!match) throw new Error('Match not found.');
  if (match.user_a_ghost_id !== ghostId && match.user_b_ghost_id !== ghostId) {
    throw new Error('Unauthorized chat access.');
  }
  const usersById = buildLocalUserSummaryMap(db);
  const itemsById = new Map(db.items.map((i) => [i.id, normalizeItemRow(i)]));
  return enrichAndSortMessages(
    db.messages.filter((m) => m.match_id === matchId),
    usersById,
    itemsById,
  );
}

export async function sendMessageInMatch(
  ghostId: string,
  matchId: string,
  body: string,
  rawSharedItemId?: string | null,
): Promise<ChatMessage> {
  const cleanedSharedItemId = rawSharedItemId ? rawSharedItemId.trim() : null;
  const trimmedBody = body.trim();

  if (trimmedBody || !cleanedSharedItemId) {
    const check = validateChatText(trimmedBody);
    if (!check.ok) {
      throw new Error(check.reason);
    }
  }

  const now = new Date().toISOString();
  const sb = getSupabase();
  if (sb) {
    const { data: matchRow } = await sb
      .from('matches')
      .select('user_a_ghost_id, user_b_ghost_id')
      .eq('id', matchId)
      .maybeSingle();
    const match = matchRow as { user_a_ghost_id: string; user_b_ghost_id: string } | null;
    if (!match) throw new Error('Chat only opens after a match.');
    if (match.user_a_ghost_id !== ghostId && match.user_b_ghost_id !== ghostId) {
      throw new Error('Unauthorized chat access.');
    }

    let verifiedItem: SwapItem | null = null;
    if (cleanedSharedItemId) {
      const { data: itemRow } = await sb
        .from('items')
        .select('*')
        .eq('id', cleanedSharedItemId)
        .maybeSingle();
      if (!itemRow) {
        throw new Error('Selected post was not found or has been deleted.');
      }
      const normalized = normalizeItemRow(itemRow as SwapItem);
      if (normalized.owner_ghost_id !== ghostId) {
        throw new Error('You can only share post links from your own posted items.');
      }
      verifiedItem = normalized;
    }

    const stored: StoredMessage = {
      id: `msg-${crypto.randomUUID().slice(0, 10)}`,
      match_id: matchId,
      sender_ghost_id: ghostId,
      body: trimmedBody || (verifiedItem ? `Shared post: ${verifiedItem.title}` : ''),
      image_url: null,
      shared_item_id: verifiedItem ? verifiedItem.id : null,
      created_at: now,
    };

    if (verifiedItem && supabaseHasSharedItemIdColumn !== false) {
      const { error } = await sb.from('messages').insert(stored);
      if (!error) {
        supabaseHasSharedItemIdColumn = true;
      } else if (
        error.code === '42703' ||
        error.code === 'PGRST204' ||
        error.message?.toLowerCase().includes('shared_item_id')
      ) {
        supabaseHasSharedItemIdColumn = false;
        const fallbackPayload = {
          id: stored.id,
          match_id: stored.match_id,
          sender_ghost_id: stored.sender_ghost_id,
          body: encodeSharedPostFallbackBody(verifiedItem.id, trimmedBody),
          image_url: null,
          created_at: stored.created_at,
        };
        const { error: fallbackErr } = await sb.from('messages').insert(fallbackPayload);
        if (fallbackErr) throw new Error(`Failed to send message: ${fallbackErr.message}`);
      } else {
        throw new Error(`Failed to send message: ${error.message}`);
      }
    } else {
      const payload = {
        id: stored.id,
        match_id: stored.match_id,
        sender_ghost_id: stored.sender_ghost_id,
        body: verifiedItem
          ? encodeSharedPostFallbackBody(verifiedItem.id, trimmedBody)
          : stored.body,
        image_url: null,
        created_at: stored.created_at,
      };
      const { error } = await sb.from('messages').insert(payload);
      if (error) throw new Error(`Failed to send message: ${error.message}`);
    }

    const readCol =
      match.user_a_ghost_id === ghostId ? 'user_a_last_read_at' : 'user_b_last_read_at';
    await sb.from('matches').update({ [readCol]: now }).eq('id', matchId);

    const usersById = await fetchUserSummariesFromSupabase(sb, [ghostId]);
    const itemsById = new Map<string, SwapItem>();
    if (verifiedItem) itemsById.set(verifiedItem.id, verifiedItem);
    return enrichAndSortMessages([stored], usersById, itemsById)[0]!;
  }

  const db = readLocalDb();
  const matchIdx = db.matches.findIndex((m) => m.id === matchId);
  if (matchIdx === -1) throw new Error('Chat only opens after a match.');
  const match = db.matches[matchIdx]!;
  if (match.user_a_ghost_id !== ghostId && match.user_b_ghost_id !== ghostId) {
    throw new Error('Unauthorized chat access.');
  }

  let verifiedItem: SwapItem | null = null;
  if (cleanedSharedItemId) {
    const rawItem = db.items.find((i) => i.id === cleanedSharedItemId);
    if (!rawItem) {
      throw new Error('Selected post was not found or has been deleted.');
    }
    const normalized = normalizeItemRow(rawItem);
    if (normalized.owner_ghost_id !== ghostId) {
      throw new Error('You can only share post links from your own posted items.');
    }
    verifiedItem = normalized;
  }

  const stored: StoredMessage = {
    id: `msg-${crypto.randomUUID().slice(0, 10)}`,
    match_id: matchId,
    sender_ghost_id: ghostId,
    body: trimmedBody || (verifiedItem ? `Shared post: ${verifiedItem.title}` : ''),
    image_url: null,
    shared_item_id: verifiedItem ? verifiedItem.id : null,
    created_at: now,
  };

  db.messages.push(stored);
  if (match.user_a_ghost_id === ghostId) {
    match.user_a_last_read_at = now;
  } else {
    match.user_b_last_read_at = now;
  }
  db.matches[matchIdx] = match;
  writeLocalDb(db);

  const usersById = buildLocalUserSummaryMap(db);
  const itemsById = new Map<string, SwapItem>();
  if (verifiedItem) itemsById.set(verifiedItem.id, verifiedItem);
  return enrichAndSortMessages([stored], usersById, itemsById)[0]!;
}

export async function markMatchAsRead(
  ghostId: string,
  matchId: string,
): Promise<MatchView> {
  const now = new Date().toISOString();
  const sb = getSupabase();
  if (sb) {
    const { data: matchRow } = await sb
      .from('matches')
      .select('user_a_ghost_id, user_b_ghost_id')
      .eq('id', matchId)
      .maybeSingle();
    const match = matchRow as { user_a_ghost_id: string; user_b_ghost_id: string } | null;
    if (!match) throw new Error('Match not found.');
    const isA = match.user_a_ghost_id === ghostId;
    const isB = match.user_b_ghost_id === ghostId;
    if (!isA && !isB) throw new Error('Unauthorized match access.');

    const col = isA ? 'user_a_last_read_at' : 'user_b_last_read_at';
    await sb.from('matches').update({ [col]: now }).eq('id', matchId);
    return (await getMatchForUser(ghostId, matchId))!;
  }

  const db = readLocalDb();
  const idx = db.matches.findIndex((m) => m.id === matchId);
  if (idx === -1) throw new Error('Match not found.');
  const match = db.matches[idx]!;
  const isA = match.user_a_ghost_id === ghostId;
  const isB = match.user_b_ghost_id === ghostId;
  if (!isA && !isB) throw new Error('Unauthorized match access.');

  if (isA) match.user_a_last_read_at = now;
  if (isB) match.user_b_last_read_at = now;
  db.matches[idx] = match;
  writeLocalDb(db);
  return (await getMatchForUser(ghostId, matchId))!;
}

export async function proposeSwapForMatch(
  ghostId: string,
  matchId: string,
): Promise<MatchView> {
  const profile = await getUserProfile(ghostId);
  if (!profile) {
    throw new Error('User not found.');
  }
  const now = new Date().toISOString();
  const sb = getSupabase();
  if (sb) {
    const { data: matchRow } = await sb
      .from('matches')
      .select('*')
      .eq('id', matchId)
      .maybeSingle();
    const match = matchRow as StoredMatch | null;
    if (!match) throw new Error('Match not found.');
    const isA = match.user_a_ghost_id === ghostId;
    const isB = match.user_b_ghost_id === ghostId;
    if (!isA && !isB) throw new Error('Unauthorized match access.');

    let userAProposed = Boolean(match.user_a_proposed) || isA;
    let userBProposed = Boolean(match.user_b_proposed) || isB;
    if (TESTING_UNLOCK_ALL) {
      userAProposed = true;
      userBProposed = true;
    }

    const swapConfirmedAt =
      userAProposed && userBProposed ? match.swap_confirmed_at || now : null;

    await sb
      .from('matches')
      .update({
        user_a_proposed: userAProposed,
        user_b_proposed: userBProposed,
        swap_confirmed_at: swapConfirmedAt,
        ...(TESTING_UNLOCK_ALL
          ? {
              escrow_status:
                match.escrow_status === 'completed_released' || match.escrow_status === 'disputed'
                  ? match.escrow_status
                  : 'held',
              escrow_started_at: match.escrow_started_at || now,
            }
          : {}),
      })
      .eq('id', matchId);

    return (await getMatchForUser(ghostId, matchId))!;
  }

  const db = readLocalDb();
  const idx = db.matches.findIndex((m) => m.id === matchId);
  if (idx === -1) throw new Error('Match not found.');
  const match = db.matches[idx]!;
  const isA = match.user_a_ghost_id === ghostId;
  const isB = match.user_b_ghost_id === ghostId;
  if (!isA && !isB) throw new Error('Unauthorized match access.');

  if (isA) match.user_a_proposed = true;
  if (isB) match.user_b_proposed = true;

  if (TESTING_UNLOCK_ALL) {
    match.user_a_proposed = true;
    match.user_b_proposed = true;
  }

  if (match.user_a_proposed && match.user_b_proposed && !match.swap_confirmed_at) {
    match.swap_confirmed_at = now;
  }
  if (
    TESTING_UNLOCK_ALL &&
    match.escrow_status !== 'completed_released' &&
    match.escrow_status !== 'disputed'
  ) {
    match.escrow_status = 'held';
    match.escrow_started_at = match.escrow_started_at || now;
  }

  db.matches[idx] = match;
  writeLocalDb(db);
  return (await getMatchForUser(ghostId, matchId))!;
}

export function buildTollPassMessage(
  userName: string,
  swapNumber: string,
  email: string,
): string {
  return `[${userName}, ${swapNumber}, ${email}] has paid the swap amount. Let him through.`;
}

export interface PaymentRow {
  id: string;
  user_id: string;
  user_email: string;
  payment_type: PaymentType;
  amount: number;
  reference: string;
  status: string;
  created_at: string;
}

function getVipDurationMs(paymentType: 'vip_weekly' | 'vip_monthly'): number {
  return paymentType === 'vip_weekly' ? SEVEN_DAYS_MS : THIRTY_DAYS_MS;
}

function normalizeEmailForPayment(email: string | null | undefined): string {
  return (email || '').trim().toLowerCase();
}

function emailMatchesPayment(
  rowEmail: string | null | undefined,
  expectedEmail: string,
): boolean {
  if (!expectedEmail) return true;
  return normalizeEmailForPayment(rowEmail) === expectedEmail;
}

async function listSuccessfulPaymentsForUser(
  userId: string | null | undefined,
  userEmail: string,
  paymentTypes: PaymentType[],
  sb: SupabaseClient | null,
): Promise<PaymentRow[]> {
  const normalizedEmail = normalizeEmailForPayment(userEmail);
  if (sb) {
    // NEVER pass swap codes (SWAP-...) or references to payments.user_id (UUID column)
    if (!isValidUuid(userId)) {
      return [];
    }
    const { data, error } = await sb
      .from('payments')
      .select('*')
      .eq('user_id', userId.trim())
      .eq('status', 'success');
    if (error) {
      throw new Error(`Could not read payments table: ${error.message}`);
    }
    const rows = (data as PaymentRow[] | null) ?? [];
    return rows
      .filter(
        (r) =>
          paymentTypes.includes(r.payment_type) &&
          emailMatchesPayment(r.user_email, normalizedEmail),
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  if (!userId) return [];
  const db = readLocalDb();
  return (db.payments ?? [])
    .filter(
      (r) =>
        r.user_id === userId &&
        r.status === 'success' &&
        paymentTypes.includes(r.payment_type) &&
        emailMatchesPayment(r.user_email, normalizedEmail),
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

async function findActiveVipPayment(
  userId: string | null | undefined,
  userEmail: string,
  sb: SupabaseClient | null,
  specificType?: 'vip_weekly' | 'vip_monthly',
): Promise<{ row: PaymentRow; expiresAt: string } | null> {
  if (sb && !isValidUuid(userId)) {
    return null;
  }
  const types: PaymentType[] = specificType
    ? [specificType]
    : ['vip_monthly', 'vip_weekly'];
  const rows = await listSuccessfulPaymentsForUser(userId, userEmail, types, sb);
  const nowMs = Date.now();
  for (const row of rows) {
    if (row.payment_type !== 'vip_weekly' && row.payment_type !== 'vip_monthly') continue;
    const paidAtMs = new Date(row.created_at).getTime();
    if (!Number.isFinite(paidAtMs)) continue;
    const expMs = paidAtMs + getVipDurationMs(row.payment_type);
    if (expMs > nowMs) {
      return { row, expiresAt: new Date(expMs).toISOString() };
    }
  }
  return null;
}

async function findSuccessfulSwapFeePayment(
  userId: string | null | undefined,
  userEmail: string,
  sb: SupabaseClient | null,
): Promise<PaymentRow | null> {
  if (sb && !isValidUuid(userId)) {
    return null;
  }
  const rows = await listSuccessfulPaymentsForUser(userId, userEmail, ['swap_fee'], sb);
  return rows[0] ?? null;
}

async function recordVerifiedPaymentInTable(
  input: {
    user_id: string;
    user_email: string;
    payment_type: PaymentType;
    amount: number;
    reference: string;
    status: 'success';
    created_at?: string;
  },
  sb: SupabaseClient | null,
): Promise<PaymentRow> {
  const userEmail = normalizeEmailForPayment(input.user_email);
  const reference = input.reference.trim();
  const createdAt = input.created_at || new Date().toISOString();
  const expectedAmount = [input.payment_type];
  const recordedAmount = Math.max(expectedAmount, Math.round(input.amount));

  if (sb) {
    if (!isValidUuid(input.user_id)) {
      throw new Error(
        'Please sign in with Google again so we can verify your Supabase user ID.',
      );
    }
    const authUuid = input.user_id.trim();
    // Prevent duplicate rows or stealing another user's payment reference
    const { data: existingRow, error: lookupErr } = await sb
      .from('payments')
      .select('id, user_id, user_email, payment_type, amount, reference, status, created_at')
      .eq('reference', reference)
      .maybeSingle();
    if (lookupErr) {
      throw new Error(`Could not verify existing payment record: ${lookupErr.message}`);
    }
    const existing = existingRow as PaymentRow | null;
    if (existing) {
      if (
        existing.user_id !== authUuid ||
        !emailMatchesPayment(existing.user_email, userEmail)
      ) {
        throw new Error('This payment reference has already been used by another account.');
      }
      if (existing.payment_type !== input.payment_type) {
        throw new Error('This payment reference was used for a different payment type.');
      }
      if (existing.status === 'success') {
        return existing;
      }
      const { data: updated, error: updErr } = await sb
        .from('payments')
        .update({
          amount: recordedAmount,
          status: 'success',
        })
        .eq('id', existing.id)
        .select('id, user_id, user_email, payment_type, amount, reference, status, created_at')
        .single();
      if (updErr || !updated) {
        throw new Error(`Could not update payment status: ${updErr?.message || 'unknown error'}`);
      }
      return updated as PaymentRow;
    }

    const basePayload = {
      user_id: authUuid,
      user_email: userEmail,
      payment_type: input.payment_type,
      amount: recordedAmount,
      reference,
      status: 'success' as const,
      created_at: createdAt,
    };

    // Omit id first so Postgres defaults (UUID or SERIAL/BIGSERIAL) work automatically
    let { data: inserted, error: insertErr } = await sb
      .from('payments')
      .insert(basePayload)
      .select('id, user_id, user_email, payment_type, amount, reference, status, created_at')
      .single();

    if (insertErr && (insertErr.code === '23502' || insertErr.message?.includes('"id"'))) {
      const retry = await sb
        .from('payments')
        .insert({ id: crypto.randomUUID(), ...basePayload })
        .select('id, user_id, user_email, payment_type, amount, reference, status, created_at')
        .single();
      inserted = retry.data;
      insertErr = retry.error;
    }

    if (insertErr || !inserted) {
      throw new Error(
        `Failed to record payment in Supabase payments table: ${insertErr?.message || 'unknown error'}`,
      );
    }
    return inserted as PaymentRow;
  }

  const db = readLocalDb();
  if (!Array.isArray(db.payments)) db.payments = [];
  const existing = db.payments.find((r) => r.reference === reference);
  if (existing) {
    if (
      existing.user_id !== input.user_id ||
      !emailMatchesPayment(existing.user_email, userEmail)
    ) {
      throw new Error('This payment reference has already been used by another account.');
    }
    if (existing.payment_type !== input.payment_type) {
      throw new Error('This payment reference was used for a different payment type.');
    }
    existing.status = 'success';
    existing.amount = recordedAmount;
    writeLocalDb(db);
    return existing;
  }

  const newRow: StoredPaymentRecord = {
    id: crypto.randomUUID(),
    user_id: input.user_id,
    user_email: userEmail,
    payment_type: input.payment_type,
    amount: recordedAmount,
    reference,
    status: 'success',
    created_at: createdAt,
  };
  db.payments.push(newRow);
  writeLocalDb(db);
  return newRow;
}

interface VerifiedPaystackTx {
  reference: string;
  amountNgn: number;
  currency: string;
  customerEmail: string;
  paidAt: string | null;
}

async function verifyPaystackTransactionOnServer(
  reference: string,
  paymentType: PaymentType,
  expectedUserId: string | null,
  expectedUserEmail: string,
  expectedGhostId?: string,
): Promise<VerifiedPaystackTx> {
  const ref = reference.trim();
  if (!/^[A-Za-z0-9_-]{4,100}$/.test(ref)) {
    throw new Error('Enter a valid Paystack transaction reference from your receipt.');
  }

  const paystackSecret = (process.env['PAYSTACK_SECRET_KEY'] || '').trim();
  if (!paystackSecret) {
    throw new Error(
      'Payment verification is unavailable because PAYSTACK_SECRET_KEY is not configured on the server.',
    );
  }

  const verifyRes = await fetch(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(ref)}`,
    {
      headers: {
        Authorization: `Bearer ${paystackSecret}`,
      },
      signal: AbortSignal.timeout(10000),
    },
  );
  const verifyJson = (await verifyRes.json().catch(() => ({}))) as {
    status?: boolean;
    message?: string;
    data?: {
      status?: string;
      amount?: number;
      currency?: string;
      reference?: string;
      paid_at?: string;
      customer?: { email?: string };
      metadata?: { user_id?: string; ghost_id?: string; user_email?: string; payment_type?: string };
    };
  };

  if (!verifyRes.ok || !verifyJson.status || verifyJson.data?.status !== 'success') {
    throw new Error(
      verifyJson.message && verifyJson.data?.status && verifyJson.data.status !== 'success'
        ? `Payment status is "${verifyJson.data.status}". Complete payment on Paystack first.`
        : 'Paystack payment could not be verified yet. Please check your reference.',
    );
  }

  const tx = verifyJson.data;
  const currency = String(tx.currency || '').toUpperCase();
  const amountNgn = Math.round(Number(tx.amount || 0) / 100);
  const expectedNgn = [paymentType];

  if (currency !== 'NGN') {
    throw new Error(`Invalid payment currency (${currency || 'unknown'}). Expected NGN.`);
  }
  if (!Number.isFinite(amountNgn) || amountNgn < expectedNgn) {
    throw new Error(
      `Payment amount (${amountNgn} NGN) is less than the required ${expectedNgn} NGN for ${paymentType}.`,
    );
  }

  const txEmail = normalizeEmailForPayment(tx.customer?.email || tx.metadata?.user_email);
  const txUserId = String(tx.metadata?.user_id || tx.metadata?.ghost_id || '').trim();
  const normalizedExpectedEmail = normalizeEmailForPayment(expectedUserEmail);

  const userMatchesById = Boolean(
    txUserId &&
      ((expectedUserId && txUserId === expectedUserId) ||
        (expectedGhostId && txUserId === expectedGhostId)),
  );
  const userMatchesByEmail = Boolean(
    txEmail && normalizedExpectedEmail && txEmail === normalizedExpectedEmail,
  );
  if (!userMatchesById && !userMatchesByEmail) {
    throw new Error(
      'This Paystack payment does not match your logged-in Google account email.',
    );
  }

  if (tx.metadata?.payment_type && tx.metadata.payment_type !== paymentType) {
    throw new Error(
      `This payment reference is for ${tx.metadata.payment_type}, not ${paymentType}.`,
    );
  }

  return {
    reference: (tx.reference || ref).trim(),
    amountNgn,
    currency,
    customerEmail: txEmail || normalizedExpectedEmail,
    paidAt: tx.paid_at || null,
  };
}

export async function getUserPaymentStatus(
  ghostId: string,
  authUserIdOverride?: string | null,
): Promise<{
  has_swap_fee: boolean;
  swap_fee_reference: string | null;
  has_vip_weekly: boolean;
  has_vip_monthly: boolean;
  vip_active: boolean;
  vip_until: string | null;
  payments: PaymentRow[];
}> {
  const sb = getSupabase();
  const authUserId = resolveAuthUserId(ghostId, authUserIdOverride);

  // If no valid Supabase Auth UUID is available, skip payments query cleanly with no error
  if (sb && !isValidUuid(authUserId)) {
    return {
      has_swap_fee: false,
      swap_fee_reference: null,
      has_vip_weekly: false,
      has_vip_monthly: false,
      vip_active: false,
      vip_until: null,
      payments: [],
    };
  }

  let userEmail = '';
  if (sb) {
    const { data } = await sb
      .from('users')
      .select('google_email, email')
      .eq('ghost_id', ghostId)
      .maybeSingle();
    const row = data as { google_email?: string | null; email?: string | null } | null;
    userEmail = normalizeEmailForPayment(row?.google_email || row?.email);
  } else {
    const db = readLocalDb();
    const u = db.users.find((x) => x.ghost_id === ghostId);
    userEmail = normalizeEmailForPayment(u?.google_email || u?.email);
  }

  const all = await listSuccessfulPaymentsForUser(
    sb ? authUserId : ghostId,
    userEmail,
    ['swap_fee', 'vip_weekly', 'vip_monthly'],
    sb,
  );
  const nowMs = Date.now();
  const swapFee = all.find((r) => r.payment_type === 'swap_fee') ?? null;
  const activeWeekly = all.find(
    (r) =>
      r.payment_type === 'vip_weekly' &&
      new Date(r.created_at).getTime() + SEVEN_DAYS_MS > nowMs,
  );
  const activeMonthly = all.find(
    (r) =>
      r.payment_type === 'vip_monthly' &&
      new Date(r.created_at).getTime() + THIRTY_DAYS_MS > nowMs,
  );
  const bestVip = activeMonthly ?? activeWeekly ?? null;
  const vipUntil = bestVip
    ? new Date(
        new Date(bestVip.created_at).getTime() +
          getVipDurationMs(bestVip.payment_type as 'vip_weekly' | 'vip_monthly'),
      ).toISOString()
    : null;

  return {
    has_swap_fee: Boolean(swapFee),
    swap_fee_reference: swapFee?.reference ?? null,
    has_vip_weekly: Boolean(activeWeekly),
    has_vip_monthly: Boolean(activeMonthly),
    vip_active: Boolean(bestVip),
    vip_until: vipUntil,
    payments: all,
  };
}

export async function processPaystackWebhookPayment(eventData: {
  reference: string;
  amountKobo: number;
  currency: string;
  customerEmail?: string | null;
  metadata?: {
    user_id?: string;
    user_email?: string;
    ghost_id?: string;
    match_id?: string;
    payment_type?: string;
    kind?: string;
    plan?: string;
    page_slug?: string;
  };
  pageSlug?: string | null;
}): Promise<{
  handled: boolean;
  paymentType?: PaymentType;
  matchId?: string;
  postedMessage?: ChatMessage | null;
  tollMessage?: string;
}> {
  const reference = (eventData.reference || '').trim();
  if (!reference || !/^[A-Za-z0-9_-]{4,100}$/.test(reference)) {
    throw new Error('Invalid Paystack webhook reference.');
  }

  const currency = String(eventData.currency || '').toUpperCase();
  if (currency !== 'NGN') {
    throw new Error(`Unsupported currency (${currency}). Expected NGN.`);
  }
  const amountNgn = Math.round(Number(eventData.amountKobo || 0) / 100);

  const meta = eventData.metadata || {};
  const slug = String(eventData.pageSlug || meta.page_slug || '').toLowerCase();

  let paymentType: PaymentType | null = null;
  if (
    meta.payment_type === 'swap_fee' ||
    meta.payment_type === 'vip_weekly' ||
    meta.payment_type === 'vip_monthly'
  ) {
    paymentType = meta.payment_type;
  } else if (slug.includes('dh9by14akn')) {
    paymentType = 'vip_monthly';
  } else if (slug.includes('hbj9msik2y')) {
    paymentType = 'vip_weekly';
  } else if (slug.includes('kdocvn02jk')) {
    paymentType = 'swap_fee';
  } else if (meta.kind === 'swap_toll_fee' || meta.match_id) {
    paymentType = 'swap_fee';
  } else if (meta.plan === 'monthly' || amountNgn === PAYMENT_AMOUNTS_NGN.vip_monthly) {
    paymentType = 'vip_monthly';
  } else if (meta.plan === 'weekly' || amountNgn === PAYMENT_AMOUNTS_NGN.vip_weekly) {
    paymentType = 'vip_weekly';
} else if (amountNgn === PAYMENT_AMOUNTS_NGN.swap_fee) {
    paymentType = 'swap_fee';
  }

  if (!paymentType) {
    return { handled: false };
  }

  const expectedNgn = PAYMENT_AMOUNTS_NGN[paymentType];
  if (!Number.isFinite(amountNgn) || amountNgn < expectedNgn) {
    throw new Error(
      `Webhook payment amount (${amountNgn} NGN) is below required ${expectedNgn} NGN for ${paymentType}.`,
    );
  }

  const sb = getSupabase();
  let ghostId = String(meta.ghost_id || '').trim();
  if (!ghostId && meta.user_id && !isValidUuid(meta.user_id)) {
    ghostId = String(meta.user_id).trim();
  }
  let authUserId: string | null = isValidUuid(meta.user_id) ? meta.user_id.trim() : null;
  let userEmail = normalizeEmailForPayment(meta.user_email || eventData.customerEmail);

  if (sb && (!ghostId || !userEmail)) {
    if (!ghostId && userEmail) {
      const { data: byGoogle } = await sb
        .from('users')
        .select('ghost_id, google_email, email')
        .eq('google_email', userEmail)
        .limit(1)
        .maybeSingle();
      const row =
        (byGoogle as { ghost_id: string; google_email?: string | null; email?: string | null } | null) ||
        (
          (
            await sb
              .from('users')
              .select('ghost_id, google_email, email')
              .eq('email', userEmail)
              .limit(1)
              .maybeSingle()
          ).data as { ghost_id: string; google_email?: string | null; email?: string | null } | null
        );
      if (row) {
        ghostId = row.ghost_id;
        userEmail = normalizeEmailForPayment(row.google_email || row.email || userEmail);
      }
    } else if (ghostId && !userEmail) {
      const { data } = await sb
        .from('users')
        .select('google_email, email')
        .eq('ghost_id', ghostId)
        .maybeSingle();
      const row = data as { google_email?: string | null; email?: string | null } | null;
      userEmail = normalizeEmailForPayment(row?.google_email || row?.email);
    }
  }

  if (sb && !authUserId && userEmail) {
    authUserId =
      (ghostId ? getCachedAuthUserId(ghostId) : null) ||
      (await resolveSupabaseAuthUserIdByEmail(sb, userEmail));
  }

  if (!ghostId || !userEmail) {
    throw new Error('Could not match Paystack webhook payment to a SWAP user.');
  }
  if (sb && !isValidUuid(authUserId)) {
    throw new Error(
      'Could not resolve Supabase Auth UUID for Paystack webhook payment.',
    );
  }

  const row = await recordVerifiedPaymentInTable(
    {
      user_id: sb ? authUserId! : ghostId,
      user_email: userEmail,
      payment_type: paymentType,
      amount: amountNgn,
      reference,
      status: 'success',
    },
    sb,
  );

  if (paymentType === 'vip_weekly' || paymentType === 'vip_monthly') {
    const vipUntil = new Date(
      new Date(row.created_at).getTime() + getVipDurationMs(paymentType),
    ).toISOString();
    if (sb) {
      await sb
        .from('users')
        .update({ is_vip: true, vip_until: vipUntil })
        .eq('ghost_id', ghostId);
    } else {
      const db = readLocalDb();
      const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
      if (idx !== -1) {
        db.users[idx] = { ...db.users[idx]!, is_vip: true, vip_until: vipUntil };
        writeLocalDb(db);
      }
    }
    return { handled: true, paymentType };
  }

  const matchId = (meta.match_id || '').trim();
  if (matchId) {
    const res = await completeSwapTollPayment(ghostId, matchId, row.reference, {
      fromWebhook: true,
      authUserId: sb ? authUserId : ghostId,
    });
    return {
      handled: true,
      paymentType,
      matchId,
      postedMessage: res.postedMessage,
      tollMessage: res.tollMessage,
    };
  }

  return { handled: true, paymentType };
}

export async function initSwapTollCheckout(
  ghostId: string,
  matchId: string,
  authUserIdOverride?: string | null,
): Promise<{
  reference: string;
  checkoutUrl: string;
  amountUsd: number;
  amountNgn: number;
  paymentType: 'swap_fee';
  alreadyVerifiedInPayments: boolean;
  paystackConfigured: boolean;
}> {
  const authUserId = resolveAuthUserId(ghostId, authUserIdOverride);
  const profile = await getUserProfile(ghostId, authUserId);
  if (!profile) {
    throw new Error('User not found.');
  }

  const sb = getSupabase();
  let isParticipant = false;
  let alreadyPaid = false;

  if (sb) {
    const { data: matchRow } = await sb
      .from('matches')
      .select('user_a_ghost_id, user_b_ghost_id, user_a_paid, user_b_paid')
      .eq('id', matchId)
      .maybeSingle();
    const match = matchRow as {
      user_a_ghost_id: string;
      user_b_ghost_id: string;
      user_a_paid: boolean;
      user_b_paid: boolean;
    } | null;
    if (!match) throw new Error('Match not found.');
    const isA = match.user_a_ghost_id === ghostId;
    const isB = match.user_b_ghost_id === ghostId;
    isParticipant = isA || isB;
    alreadyPaid = (isA && match.user_a_paid) || (isB && match.user_b_paid);
  } else {
    const db = readLocalDb();
    const match = db.matches.find((m) => m.id === matchId);
    if (!match) throw new Error('Match not found.');
    const isA = match.user_a_ghost_id === ghostId;
    const isB = match.user_b_ghost_id === ghostId;
    isParticipant = isA || isB;
    alreadyPaid = (isA && match.user_a_paid) || (isB && match.user_b_paid);
  }

  if (!isParticipant) throw new Error('Unauthorized match access.');
  if (alreadyPaid) throw new Error('You already paid the $3SWAP fee.');

  const userEmail = normalizeEmailForPayment(profile.google_email || profile.email);
  const existingPayment = await findSuccessfulSwapFeePayment(
    sb ? authUserId : ghostId,
    userEmail,
    sb,
  );

  return {
    reference: existingPayment?.reference || '',
    checkoutUrl: PAYSTACK_PAYMENT_LINKS.swap_fee,
    amountUsd: PAYMENT_AMOUNTS_USD.swap_fee,
    amountNgn: PAYMENT_AMOUNTS_NGN.swap_fee,
    paymentType: 'swap_fee',
    alreadyVerifiedInPayments: Boolean(existingPayment),
    paystackConfigured: Boolean((process.env['PAYSTACK_SECRET_KEY'] || '').trim()),
  };
}

export async function completeSwapTollPayment(
  ghostId: string,
  matchId: string,
  rawReference?: string,
  options?: { fromWebhook?: boolean; authUserId?: string | null },
): Promise<{
  match: MatchView;
  tollMessage: string;
  postedMessage: ChatMessage | null;
}> {
  const authUserId = resolveAuthUserId(ghostId, options?.authUserId);
  const profile = await getUserProfile(ghostId, authUserId);
  if (!profile) {
    throw new Error('User not found.');
  }

  const userEmail = normalizeEmailForPayment(profile.google_email || profile.email);
  const sb = getSupabase();

  const tollMessage = buildTollPassMessage(
    profile.full_name || profile.username,
    profile.swap_number,
    userEmail || 'user@swap.app',
  );
  const now = new Date().toISOString();

  // Check participant & existing paid flag BEFORE recording/unlocking
  if (sb) {
    const { data: matchCheckRow } = await sb
      .from('matches')
      .select('user_a_ghost_id, user_b_ghost_id, user_a_paid, user_b_paid, user_a_toll_message, user_b_toll_message')
      .eq('id', matchId)
      .maybeSingle();
    const matchCheck = matchCheckRow as {
      user_a_ghost_id: string;
      user_b_ghost_id: string;
      user_a_paid: boolean;
      user_b_paid: boolean;
      user_a_toll_message?: string | null;
      user_b_toll_message?: string | null;
    } | null;
    if (!matchCheck) throw new Error('Match not found.');
    const isACheck = matchCheck.user_a_ghost_id === ghostId;
    const isBCheck = matchCheck.user_b_ghost_id === ghostId;
    if (!isACheck && !isBCheck) throw new Error('Unauthorized match access.');
    if ((isACheck && matchCheck.user_a_paid) || (isBCheck && matchCheck.user_b_paid)) {
      const existingView = (await getMatchForUser(ghostId, matchId))!;
      return {
        match: existingView,
        tollMessage:
          (isACheck ? matchCheck.user_a_toll_message : matchCheck.user_b_toll_message) ||
          tollMessage,
        postedMessage: null,
      };
    }
  } else {
    const dbCheck = readLocalDb();
    const matchCheck = dbCheck.matches.find((m) => m.id === matchId);
    if (!matchCheck) throw new Error('Match not found.');
    const isACheck = matchCheck.user_a_ghost_id === ghostId;
    const isBCheck = matchCheck.user_b_ghost_id === ghostId;
    if (!isACheck && !isBCheck) throw new Error('Unauthorized match access.');
    if ((isACheck && matchCheck.user_a_paid) || (isBCheck && matchCheck.user_b_paid)) {
      const existingView = (await getMatchForUser(ghostId, matchId))!;
      return {
        match: existingView,
        tollMessage:
          (isACheck ? matchCheck.user_a_toll_message : matchCheck.user_b_toll_message) ||
          tollMessage,
        postedMessage: null,
      };
    }
  }

  // Strictly verify payment via existing "payments" table OR Paystack Verify API
  const submittedRef = (rawReference || '').trim();
  let verifiedPayment: PaymentRow | null = null;

  if (options?.fromWebhook && submittedRef) {
    // Webhook already verified HMAC-SHA512 signature & recorded in payments table
    verifiedPayment = await findSuccessfulSwapFeePayment(
      sb ? authUserId : ghostId,
      userEmail,
      sb,
    );
    if (!verifiedPayment) {
      throw new Error('Verified webhook payment record not found in payments table.');
    }
  } else if (submittedRef) {
    if (sb && !isValidUuid(authUserId)) {
      throw new Error(
        'Please sign in with Google again before verifying your payment.',
      );
    }
    const tx = await verifyPaystackTransactionOnServer(
      submittedRef,
      'swap_fee',
      sb ? authUserId : ghostId,
      userEmail,
      ghostId,
    );
    verifiedPayment = await recordVerifiedPaymentInTable(
      {
        user_id: sb ? authUserId! : ghostId,
        user_email: userEmail || tx.customerEmail,
        payment_type: 'swap_fee',
        amount: tx.amountNgn,
        reference: tx.reference,
        status: 'success',
        created_at: tx.paidAt || now,
      },
      sb,
    );
  } else {
    // No reference submitted -> ONLY unlock if a verified 'success' row exists in payments table
    verifiedPayment = await findSuccessfulSwapFeePayment(
      sb ? authUserId : ghostId,
      userEmail,
      sb,
    );
    if (!verifiedPayment) {
      throw new Error(
        'No verified $3SWAP fee payment found yet. Complete payment on Paystack and enter your receipt reference.',
      );
    }
  }

  const ref = verifiedPayment.reference;

  if (sb) {
    const { data: matchRow } = await sb
      .from('matches')
      .select('*')
      .eq('id', matchId)
      .maybeSingle();
    const match = matchRow as StoredMatch | null;
    if (!match) throw new Error('Match not found.');

    const isA = match.user_a_ghost_id === ghostId;
    const isB = match.user_b_ghost_id === ghostId;
    if (!isA && !isB) throw new Error('Unauthorized match access.');

    const userAPaid = match.user_a_paid || isA;
    const userBPaid = match.user_b_paid || isB;
    const userAProposed = Boolean(match.user_a_proposed) || isA;
    const userBProposed = Boolean(match.user_b_proposed) || isB;
    const userARef = isA ? ref : (match.user_a_paystack_ref ?? null);
    const userBRef = isB ? ref : (match.user_b_paystack_ref ?? null);
    const userATollMsg = isA ? tollMessage : (match.user_a_toll_message ?? null);
    const userBTollMsg = isB ? tollMessage : (match.user_b_toll_message ?? null);

    const escrowStatus: EscrowStatus =
      userAPaid && userBPaid ? 'held' : 'partial_payment';
    const escrowStartedAt =
      userAPaid && userBPaid ? match.escrow_started_at || now : match.escrow_started_at;
    const swapConfirmedAt =
      userAProposed && userBProposed ? match.swap_confirmed_at || now : null;

    await sb
      .from('matches')
      .update({
        user_a_proposed: userAProposed,
        user_b_proposed: userBProposed,
        swap_confirmed_at: swapConfirmedAt,
        user_a_paid: userAPaid,
        user_b_paid: userBPaid,
        user_a_paystack_ref: userARef,
        user_b_paystack_ref: userBRef,
        user_a_toll_message: userATollMsg,
        user_b_toll_message: userBTollMsg,
        escrow_status: escrowStatus,
        escrow_started_at: escrowStartedAt,
      })
      .eq('id', matchId);

    const statusMsg: StoredMessage = {
      id: `msg-${crypto.randomUUID().slice(0, 10)}`,
      match_id: matchId,
      sender_ghost_id: ghostId,
      body: tollMessage,
      image_url: null,
      created_at: now,
    };
    await sb.from('messages').insert(statusMsg);
    const summaries = await fetchUserSummariesFromSupabase(sb, [ghostId]);
    const postedMessage = enrichAndSortMessages([statusMsg], summaries)[0] ?? null;

    const updatedView = (await getMatchForUser(ghostId, matchId))!;
    return {
      match: updatedView,
      tollMessage,
      postedMessage,
    };
  }

  const db = readLocalDb();
  const idx = db.matches.findIndex((m) => m.id === matchId);
  if (idx === -1) throw new Error('Match not found.');
  const match = db.matches[idx]!;
  const isA = match.user_a_ghost_id === ghostId;
  const isB = match.user_b_ghost_id === ghostId;
  if (!isA && !isB) throw new Error('Unauthorized match access.');

  if (isA) {
    match.user_a_paid = true;
    match.user_a_proposed = true;
    match.user_a_paystack_ref = ref;
    match.user_a_toll_message = tollMessage;
  }
  if (isB) {
    match.user_b_paid = true;
    match.user_b_proposed = true;
    match.user_b_paystack_ref = ref;
    match.user_b_toll_message = tollMessage;
  }

  if (match.user_a_proposed && match.user_b_proposed && !match.swap_confirmed_at) {
    match.swap_confirmed_at = now;
  }

  if (match.user_a_paid && match.user_b_paid) {
    match.escrow_status = 'held';
    match.escrow_started_at = match.escrow_started_at || now;
  } else {
    match.escrow_status = 'partial_payment';
  }

  const statusMsg: StoredMessage = {
    id: `msg-${crypto.randomUUID().slice(0, 10)}`,
    match_id: matchId,
    sender_ghost_id: ghostId,
    body: tollMessage,
    image_url: null,
    created_at: now,
  };
  db.messages.push(statusMsg);

  db.matches[idx] = match;
  writeLocalDb(db);

  const localSummaries = buildLocalUserSummaryMap(db);
  const postedMessage = enrichAndSortMessages([statusMsg], localSummaries)[0] ?? null;
  const updatedView = (await getMatchForUser(ghostId, matchId))!;
  return {
    match: updatedView,
    tollMessage,
    postedMessage,
  };
}

export async function paySwapProtectForMatch(
  ghostId: string,
  matchId: string,
  authUserIdOverride?: string | null,
): Promise<{ match: MatchView }> {
  // Never unlock without checking verified 'success' row in payments table
  const res = await completeSwapTollPayment(ghostId, matchId, undefined, {
    authUserId: authUserIdOverride,
  });
  return { match: res.match };
}

export async function markShippedForMatch(
  ghostId: string,
  matchId: string,
): Promise<MatchView> {
  const sb = getSupabase();
  if (sb) {
    const { data: matchRow } = await sb
      .from('matches')
      .select('*')
      .eq('id', matchId)
      .maybeSingle();
    const match = matchRow as StoredMatch | null;
    if (!match) throw new Error('Match not found.');
    const isA = match.user_a_ghost_id === ghostId;
    const isB = match.user_b_ghost_id === ghostId;
    if (!isA && !isB) throw new Error('Unauthorized match access.');
    if (!TESTING_UNLOCK_ALL && (!match.user_a_paid || !match.user_b_paid)) {
      throw new Error('Both users must pay $3Swap Protect before shipping.');
    }

    const now = new Date().toISOString();
    let userAShipped = match.user_a_shipped_at;
    let userBShipped = match.user_b_shipped_at;
    if (isA && !userAShipped) userAShipped = now;
    if (isB && !userBShipped) userBShipped = now;

    await sb
      .from('matches')
      .update({
        user_a_shipped_at: userAShipped,
        user_b_shipped_at: userBShipped,
      })
      .eq('id', matchId);

    return (await getMatchForUser(ghostId, matchId))!;
  }

  const db = readLocalDb();
  const idx = db.matches.findIndex((m) => m.id === matchId);
  if (idx === -1) throw new Error('Match not found.');
  const match = db.matches[idx]!;
  const isA = match.user_a_ghost_id === ghostId;
  const isB = match.user_b_ghost_id === ghostId;
  if (!isA && !isB) throw new Error('Unauthorized match access.');
  if (!TESTING_UNLOCK_ALL && (!match.user_a_paid || !match.user_b_paid)) {
    throw new Error('Both users must pay $3Swap Protect before shipping.');
  }

  const now = new Date().toISOString();
  if (isA && !match.user_a_shipped_at) match.user_a_shipped_at = now;
  if (isB && !match.user_b_shipped_at) match.user_b_shipped_at = now;

  db.matches[idx] = match;
  writeLocalDb(db);
  return (await getMatchForUser(ghostId, matchId))!;
}

export async function markReceivedForMatch(
  ghostId: string,
  matchId: string,
): Promise<MatchView> {
  const sb = getSupabase();
  if (sb) {
    const { data: matchRow } = await sb
      .from('matches')
      .select('*')
      .eq('id', matchId)
      .maybeSingle();
    const match = matchRow as StoredMatch | null;
    if (!match) throw new Error('Match not found.');
    const isA = match.user_a_ghost_id === ghostId;
    const isB = match.user_b_ghost_id === ghostId;
    if (!isA && !isB) throw new Error('Unauthorized match access.');
    if (!TESTING_UNLOCK_ALL && (!match.user_a_paid || !match.user_b_paid)) {
      throw new Error('Both users must pay the $3deposit first.');
    }
    if (match.escrow_status === 'disputed') {
      throw new Error('This swap is under dispute review.');
    }

    const now = new Date().toISOString();
    let userAReceived = match.user_a_received_at;
    let userBReceived = match.user_b_received_at;
    if (isA && !userAReceived) userAReceived = now;
    if (isB && !userBReceived) userBReceived = now;

    if (TESTING_UNLOCK_ALL) {
      if (isA && !userBReceived) userBReceived = now;
      if (isB && !userAReceived) userAReceived = now;
    }

    const nextStatus: EscrowStatus =
      userAReceived && userBReceived ? 'completed_released' : match.escrow_status;

    await sb
      .from('matches')
      .update({
        user_a_received_at: userAReceived,
        user_b_received_at: userBReceived,
        escrow_status: nextStatus,
      })
      .eq('id', matchId);

    if (nextStatus === 'completed_released') {
      for (const swappedItemId of [match.item_a_id, match.item_b_id]) {
        if (swappedItemId && !swappedItemId.startsWith('direct-chat-')) {
          await persistItemFlagsInSupabase(sb, swappedItemId, {
            is_swapped: true,
            is_held: false,
            expires_at: null,
          }).catch(() => {});
        }
      }
    }

    return (await getMatchForUser(ghostId, matchId))!;
  }

  const db = readLocalDb();
  const idx = db.matches.findIndex((m) => m.id === matchId);
  if (idx === -1) throw new Error('Match not found.');
  const match = db.matches[idx]!;
  const isA = match.user_a_ghost_id === ghostId;
  const isB = match.user_b_ghost_id === ghostId;
  if (!isA && !isB) throw new Error('Unauthorized match access.');
  if (!TESTING_UNLOCK_ALL && (!match.user_a_paid || !match.user_b_paid)) {
    throw new Error('Both users must pay the $3deposit first.');
  }
  if (match.escrow_status === 'disputed') {
    throw new Error('This swap is under dispute review.');
  }

  const now = new Date().toISOString();
  if (isA && !match.user_a_received_at) match.user_a_received_at = now;
  if (isB && !match.user_b_received_at) match.user_b_received_at = now;

  if (TESTING_UNLOCK_ALL) {
    if (isA && !match.user_b_received_at) match.user_b_received_at = now;
    if (isB && !match.user_a_received_at) match.user_a_received_at = now;
  }

  if (match.user_a_received_at && match.user_b_received_at) {
    match.escrow_status = 'completed_released';
  }

  db.matches[idx] = match;
  writeLocalDb(db);
  return (await getMatchForUser(ghostId, matchId))!;
}

export async function claimSevenDayTimeout(
  ghostId: string,
  matchId: string,
): Promise<MatchView> {
  const sb = getSupabase();
  if (sb) {
    const { data: matchRow } = await sb
      .from('matches')
      .select('*')
      .eq('id', matchId)
      .maybeSingle();
    const match = matchRow as StoredMatch | null;
    if (!match) throw new Error('Match not found.');
    const isA = match.user_a_ghost_id === ghostId;
    const isB = match.user_b_ghost_id === ghostId;
    if (!isA && !isB) throw new Error('Unauthorized match access.');

    if (match.escrow_status !== 'held' || !match.escrow_started_at) {
      throw new Error('Escrow is not currently held.');
    }
    const elapsed = Date.now() - new Date(match.escrow_started_at).getTime();
    if (elapsed < SEVEN_DAYS_MS) {
      throw new Error('7-day shipping window has not expired yet.');
    }

    const iShipped = isA ? Boolean(match.user_a_shipped_at) : Boolean(match.user_b_shipped_at);
    const partnerShipped = isA ? Boolean(match.user_b_shipped_at) : Boolean(match.user_a_shipped_at);
    if (!iShipped || partnerShipped) {
      throw new Error('Timeout refund only applies when you shipped and the other user did not.');
    }

    await sb
      .from('matches')
      .update({ escrow_status: 'forfeited_refunded' })
      .eq('id', matchId);

    return (await getMatchForUser(ghostId, matchId))!;
  }

  const db = readLocalDb();
  const idx = db.matches.findIndex((m) => m.id === matchId);
  if (idx === -1) throw new Error('Match not found.');
  const match = db.matches[idx]!;
  const isA = match.user_a_ghost_id === ghostId;
  const isB = match.user_b_ghost_id === ghostId;
  if (!isA && !isB) throw new Error('Unauthorized match access.');

  if (match.escrow_status !== 'held' || !match.escrow_started_at) {
    throw new Error('Escrow is not currently held.');
  }
  const elapsed = Date.now() - new Date(match.escrow_started_at).getTime();
  if (elapsed < SEVEN_DAYS_MS) {
    throw new Error('7-day shipping window has not expired yet.');
  }

  const iShipped = isA ? Boolean(match.user_a_shipped_at) : Boolean(match.user_b_shipped_at);
  const partnerShipped = isA ? Boolean(match.user_b_shipped_at) : Boolean(match.user_a_shipped_at);
  if (!iShipped || partnerShipped) {
    throw new Error('Timeout refund only applies when you shipped and the other user did not.');
  }

  match.escrow_status = 'forfeited_refunded';
  db.matches[idx] = match;
  writeLocalDb(db);
  return (await getMatchForUser(ghostId, matchId))!;
}

export async function reportMatchDispute(
  ghostId: string,
  matchId: string,
  rawReason: string,
): Promise<MatchView> {
  const reason = rawReason.trim().slice(0, 300) || 'Partner did not confirm delivery within 7 days.';
  const now = new Date().toISOString();

  const sb = getSupabase();
  if (sb) {
    const { data: matchRow } = await sb
      .from('matches')
      .select('*')
      .eq('id', matchId)
      .maybeSingle();
    const match = matchRow as StoredMatch | null;
    if (!match) throw new Error('Match not found.');
    const isA = match.user_a_ghost_id === ghostId;
    const isB = match.user_b_ghost_id === ghostId;
    if (!isA && !isB) throw new Error('Unauthorized match access.');
    if (match.escrow_status !== 'held' && match.escrow_status !== 'partial_payment') {
      throw new Error('Dispute can only be opened on an active held swap.');
    }
    const elapsed = match.escrow_started_at
      ? Date.now() - new Date(match.escrow_started_at).getTime()
      : 0;
    if (elapsed < SEVEN_DAYS_MS) {
      throw new Error('Report / Dispute unlocks if the other user does not confirm within 7 days.');
    }

    await sb
      .from('matches')
      .update({
        escrow_status: 'disputed',
        disputed_by: ghostId,
        dispute_reason: reason,
        disputed_at: now,
      })
      .eq('id', matchId);

    return (await getMatchForUser(ghostId, matchId))!;
  }

  const db = readLocalDb();
  const idx = db.matches.findIndex((m) => m.id === matchId);
  if (idx === -1) throw new Error('Match not found.');
  const match = db.matches[idx]!;
  const isA = match.user_a_ghost_id === ghostId;
  const isB = match.user_b_ghost_id === ghostId;
  if (!isA && !isB) throw new Error('Unauthorized match access.');
  if (match.escrow_status !== 'held' && match.escrow_status !== 'partial_payment') {
    throw new Error('Dispute can only be opened on an active held swap.');
  }
  const elapsed = match.escrow_started_at
    ? Date.now() - new Date(match.escrow_started_at).getTime()
    : 0;
  if (elapsed < SEVEN_DAYS_MS) {
    throw new Error('Report / Dispute unlocks if the other user does not confirm within 7 days.');
  }

  match.escrow_status = 'disputed';
  match.disputed_by = ghostId;
  match.dispute_reason = reason;
  match.disputed_at = now;
  db.matches[idx] = match;
  writeLocalDb(db);
  return (await getMatchForUser(ghostId, matchId))!;
}

export async function getIncomingLikes(ghostId: string): Promise<{
  is_vip: boolean;
  count: number;
  likes: IncomingLike[];
}> {
  const profile = await getUserProfile(ghostId);
  if (!profile) throw new Error('User not found.');

  const sb = getSupabase();
  if (sb) {
    const myItems = await getUserItems(ghostId);
    const myItemIds = myItems.map((i) => i.id);
    if (myItemIds.length === 0) {
      return { is_vip: profile.is_vip, count: 0, likes: [] };
    }

    const [{ data: swipeRows }, { data: matchRows }] = await Promise.all([
      sb
        .from('swipes')
        .select('*')
        .eq('direction', 'like')
        .neq('swiper_ghost_id', ghostId)
        .in('target_item_id', myItemIds),
      sb
        .from('matches')
        .select('user_a_ghost_id, user_b_ghost_id, item_a_id, item_b_id')
        .or(`user_a_ghost_id.eq.${ghostId},user_b_ghost_id.eq.${ghostId}`),
    ]);

    const matchedPartnerItems = new Set<string>();
    for (const m of (matchRows as Array<{ user_a_ghost_id: string; user_b_ghost_id: string; item_a_id: string; item_b_id: string }> | null) ?? []) {
      matchedPartnerItems.add(m.user_a_ghost_id === ghostId ? m.item_b_id : m.item_a_id);
    }

    const incoming = ((swipeRows as StoredSwipe[] | null) ?? []).filter(
      (s) => !s.offered_item_id || !matchedPartnerItems.has(s.offered_item_id),
    );

    if (!TESTING_UNLOCK_ALL && !profile.is_vip) {
      return { is_vip: false, count: 0, likes: [] };
    }

    const offeredIds = Array.from(
      new Set(
        incoming
          .map((s) => s.offered_item_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const likerIds = Array.from(new Set(incoming.map((s) => s.swiper_ghost_id)));
    const [{ data: offeredRows }, likersById] = await Promise.all([
      offeredIds.length ? sb.from('items').select('*').in('id', offeredIds) : Promise.resolve({ data: [] }),
      fetchUserSummariesFromSupabase(sb, likerIds),
    ]);

    const itemsById = new Map<string, SwapItem>(myItems.map((i) => [i.id, i]));
    for (const o of (offeredRows as SwapItem[] | null) ?? []) {
      itemsById.set(o.id, o);
    }

    const mapped: IncomingLike[] = [];
    for (const s of incoming) {
      const targetItem = itemsById.get(s.target_item_id);
      if (!targetItem) continue;
      const offeredItem = s.offered_item_id ? (itemsById.get(s.offered_item_id) ?? null) : null;
      const liker = likersById.get(s.swiper_ghost_id);
      mapped.push({
        swipe_id: s.id,
        liker_ghost_id: s.swiper_ghost_id,
        liker_swap_number: liker?.swap_number,
        liker_username: liker?.username,
        target_item: targetItem,
        offered_item: offeredItem,
        created_at: s.created_at,
      });
    }

    return { is_vip: true, count: mapped.length, likes: mapped };
  }

  const db = readLocalDb();
  const itemsById = new Map(db.items.map((i) => [i.id, i]));
  const usersById = buildLocalUserSummaryMap(db);
  const myItemIds = new Set(
    db.items.filter((i) => i.owner_ghost_id === ghostId).map((i) => i.id),
  );
  const matchedPartnerItems = new Set(
    db.matches
      .filter((m) => m.user_a_ghost_id === ghostId || m.user_b_ghost_id === ghostId)
      .map((m) => (m.user_a_ghost_id === ghostId ? m.item_b_id : m.item_a_id)),
  );

  const incoming = db.swipes.filter(
    (s) =>
      s.direction === 'like' &&
      myItemIds.has(s.target_item_id) &&
      s.swiper_ghost_id !== ghostId &&
      (!s.offered_item_id || !matchedPartnerItems.has(s.offered_item_id)),
  );

  if (!TESTING_UNLOCK_ALL && !profile.is_vip) {
    return {
      is_vip: false,
      count: 0,
      likes: [],
    };
  }

  const mapped: IncomingLike[] = [];
  for (const s of incoming) {
    const targetItem = itemsById.get(s.target_item_id);
    if (!targetItem) continue;
    const offeredItem = s.offered_item_id ? (itemsById.get(s.offered_item_id) ?? null) : null;
    const liker = usersById.get(s.swiper_ghost_id);
    mapped.push({
      swipe_id: s.id,
      liker_ghost_id: s.swiper_ghost_id,
      liker_swap_number: liker?.swap_number,
      liker_username: liker?.username,
      target_item: targetItem,
      offered_item: offeredItem,
      created_at: s.created_at,
    });
  }

  return {
    is_vip: true,
    count: mapped.length,
    likes: mapped,
  };
}

export type VipPlan = 'weekly' | 'monthly';

export const PAYSTACK_VIP_URLS: Record<VipPlan, string> = {
  weekly: PAYSTACK_PAYMENT_LINKS.vip_weekly,
  monthly: PAYSTACK_PAYMENT_LINKS.vip_monthly,
};

export function startVipCheckout(
  ghostId: string,
  plan: VipPlan,
): {
  checkoutToken: string;
  checkoutUrl: string;
  plan: VipPlan;
  paymentType: 'vip_weekly' | 'vip_monthly';
  amountUsd: number;
  amountNgn: number;
} {
  const paymentType: 'vip_weekly' | 'vip_monthly' =
    plan === 'weekly' ? 'vip_weekly' : 'vip_monthly';
  const payload = Buffer.from(
    JSON.stringify({
      ghostId,
      plan,
      exp: Date.now() + 2 * 60 * 60 * 1000,
    }),
    'utf8',
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  return {
    checkoutToken: `${payload}.${sig}`,
    checkoutUrl: PAYSTACK_VIP_URLS[plan],
    plan,
    paymentType,
    amountUsd: PAYMENT_AMOUNTS_USD[paymentType],
    amountNgn: [paymentType],
  };
}

function verifyVipCheckoutToken(
  token: string,
  expectedGhostId: string,
  expectedPlan: VipPlan,
): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const payload = parts[0] || '';
  const sig = parts[1] || '';
  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      ghostId?: string;
      plan?: VipPlan;
      exp?: number;
    };
    return (
      parsed.ghostId === expectedGhostId &&
      parsed.plan === expectedPlan &&
      typeof parsed.exp === 'number' &&
      Date.now() <= parsed.exp
    );
  } catch {
    return false;
  }
}

export async function upgradeUserToVip(
  ghostId: string,
  options: {
    plan: VipPlan;
    checkoutToken: string;
    reference?: string;
    authUserId?: string | null;
  },
): Promise<{
  user: GhostUser;
}> {
  const paymentType: 'vip_weekly' | 'vip_monthly' =
    options.plan === 'weekly' ? 'vip_weekly' : 'vip_monthly';

  const sb = getSupabase();
  const authUserId = resolveAuthUserId(ghostId, options.authUserId);
  let userEmail = '';
  if (sb) {
    const { data: userRow } = await sb
      .from('users')
      .select('google_email, email')
      .eq('ghost_id', ghostId)
      .maybeSingle();
    if (!userRow) throw new Error('User not found.');
    const u = userRow as { google_email?: string | null; email?: string | null };
    userEmail = normalizeEmailForPayment(u.google_email || u.email);
  } else {
    const db = readLocalDb();
    const u = db.users.find((x) => x.ghost_id === ghostId);
    if (!u) throw new Error('User not found.');
    userEmail = normalizeEmailForPayment(u.google_email || u.email);
  }

  const submittedRef = (options.reference || '').trim();
  let activeVip: { row: PaymentRow; expiresAt: string } | null = null;

  if (submittedRef) {
    if (!verifyVipCheckoutToken(options.checkoutToken, ghostId, options.plan)) {
      throw new Error('Please open a Paystack checkout link first before confirming payment.');
    }
    if (sb && !isValidUuid(authUserId)) {
      throw new Error(
        'Please sign in with Google again before verifying your VIP payment.',
      );
    }
    const tx = await verifyPaystackTransactionOnServer(
      submittedRef,
      paymentType,
      sb ? authUserId : ghostId,
      userEmail,
      ghostId,
    );
    const savedRow = await recordVerifiedPaymentInTable(
      {
        user_id: sb ? authUserId! : ghostId,
        user_email: userEmail || tx.customerEmail,
        payment_type: paymentType,
        amount: tx.amountNgn,
        reference: tx.reference,
        status: 'success',
        created_at: tx.paidAt || new Date().toISOString(),
      },
      sb,
    );
    activeVip = {
      row: savedRow,
      expiresAt: new Date(
        new Date(savedRow.created_at).getTime() + getVipDurationMs(paymentType),
      ).toISOString(),
    };
  } else {
    // NO reference entered -> ONLY unlock if a verified 'success' row exists in payments table
    activeVip = await findActiveVipPayment(
      sb ? authUserId : ghostId,
      userEmail,
      sb,
      paymentType,
    );
    if (!activeVip) {
      throw new Error(
        `No verified ${options.plan === 'weekly' ? 'VIP Weekly ($5)' : 'VIP Monthly ($15)'} payment found yet. Complete payment on Paystack and enter your receipt reference.`,
      );
    }
  }

  const vipUntil = activeVip.expiresAt;

  if (sb) {
    const { data, error } = await sb
      .from('users')
      .update({ is_vip: true, vip_until: vipUntil })
      .eq('ghost_id', ghostId)
      .select('ghost_id')
      .maybeSingle();
    if (error || !data) {
      throw new Error(error ? `Failed to save VIP in Supabase: ${error.message}` : 'User not found.');
    }

    return {
      user: (await getUserProfile(ghostId, authUserId))!,
    };
  }

  const db = readLocalDb();
  const idx = db.users.findIndex((u) => u.ghost_id === ghostId);
  if (idx === -1) throw new Error('User not found.');

  db.users[idx] = {
    ...db.users[idx]!,
    is_vip: true,
    vip_until: vipUntil,
  };
  writeLocalDb(db);

  return {
    user: (await getUserProfile(ghostId, authUserId))!,
  };
}

export async function listLiveUsers(viewerGhostId: string): Promise<LiveUserSummary[]> {
  const sb = getSupabase();
  if (sb) {
    const { data: userRows } = await sb
      .from('users')
      .select('ghost_id, swap_number, username, full_name, area, avatar_url, is_vip, vip_until, created_at')
      .neq('ghost_id', viewerGhostId)
      .order('created_at', { ascending: false })
      .limit(40);

    let liveColumnSet = new Set<string>();
    if (supabaseHasIsLiveColumn !== false) {
      const { data: liveRows, error } = await sb
        .from('users')
        .select('ghost_id')
        .eq('is_live', true)
        .neq('ghost_id', viewerGhostId);
      if (!error) {
        supabaseHasIsLiveColumn = true;
        liveColumnSet = new Set(
          ((liveRows as Array<{ ghost_id: string }> | null) ?? []).map((r) => r.ghost_id),
        );
      } else if (error.message?.includes('is_live') || error.code === '42703') {
        supabaseHasIsLiveColumn = false;
      }
    }

    const mapped = ((userRows as Array<{
      ghost_id: string;
      swap_number: string | null;
      username: string | null;
      full_name: string | null;
      area: string | null;
      avatar_url: string | null;
      is_vip: boolean;
      vip_until: string | null;
      created_at: string;
    }> | null) ?? [])
      .filter(
        (u) =>
          u.swap_number &&
          !LEGACY_SEED_USER_SET.has(u.ghost_id) &&
          (isGhostLive(u.ghost_id) || liveColumnSet.has(u.ghost_id)),
      )
      .map((u) => {
        const swapNum = u.swap_number!;
        return {
          ghost_id: u.ghost_id,
          swap_number: swapNum,
          username: u.username || defaultUsernameForSwap(swapNum),
          full_name: u.full_name ?? null,
          area: u.area ?? null,
          avatar_url: u.avatar_url ?? null,
          is_vip:
            TESTING_UNLOCK_ALL ||
            isUserVipActive({ is_vip: Boolean(u.is_vip), vip_until: u.vip_until ?? null }),
          is_live: true,
          last_seen_at: u.created_at,
        };
      });

    return mapped;
  }

  const db = readLocalDb();
  return db.users
    .filter(
      (u) =>
        u.ghost_id !== viewerGhostId &&
        !LEGACY_SEED_USER_SET.has(u.ghost_id) &&
        u.swap_number &&
        (isGhostLive(u.ghost_id) || Boolean(u.is_live)),
    )
    .map((u) => ({
      ghost_id: u.ghost_id,
      swap_number: u.swap_number,
      username: u.username,
      full_name: u.full_name ?? null,
      area: u.area ?? null,
      avatar_url: u.avatar_url ?? null,
      is_vip: TESTING_UNLOCK_ALL || isUserVipActive(u),
      is_live: true,
      last_seen_at: u.last_seen_at ?? u.created_at,
    }));
}

export async function createOrGetDirectChatMatch(
  ghostId: string,
  rawTargetSwapNumber: string,
): Promise<{ match: MatchView; created: boolean }> {
  const normalizedSwap = normalizeSwapNumberInput(rawTargetSwapNumber);
  if (!normalizedSwap) {
    throw new Error('Enter a valid SWAP Number like SWAP-SB4Z2H.');
  }

  const now = new Date().toISOString();
  const sb = getSupabase();
  if (sb) {
    const { data: targetRow } = await sb
      .from('users')
      .select('ghost_id, swap_number, area')
      .eq('swap_number', normalizedSwap)
      .maybeSingle();
    const target = targetRow as { ghost_id: string; swap_number: string; area: string | null } | null;
    if (!target) {
      throw new Error('No trader found with that SWAP Number.');
    }
    if (target.ghost_id === ghostId) {
      throw new Error('You cannot start a direct chat with your own SWAP Number.');
    }

    const { data: existingMatches } = await sb
      .from('matches')
      .select('id, user_a_ghost_id, user_b_ghost_id')
      .or(`user_a_ghost_id.eq.${ghostId},user_b_ghost_id.eq.${ghostId}`);
    const existing = ((existingMatches as Array<{
      id: string;
      user_a_ghost_id: string;
      user_b_ghost_id: string;
    }> | null) ?? []).find(
      (m) =>
        (m.user_a_ghost_id === ghostId && m.user_b_ghost_id === target.ghost_id) ||
        (m.user_a_ghost_id === target.ghost_id && m.user_b_ghost_id === ghostId),
    );
    if (existing) {
      const view = await getMatchForUser(ghostId, existing.id);
      if (view) return { match: view, created: false };
    }

    const ensureDirectItemInSb = async (ownerId: string, areaLabel: string | null) => {
      const items = await getUserItems(ownerId);
      if (items[0]) return items[0].id;
      const itemId = `item-live-${crypto.randomUUID().slice(0, 10)}`;
      const { error } = await sb.from('items').insert({
        id: itemId,
        title: 'Live SWAP Offer',
        category: 'Tech',
        size: 'Direct',
        condition: 'New',
        description: 'Direct chat and voice swap session between live SWAP numbers.',
        photo_urls: ['/logo-swap.png'],
        country: areaLabel || 'Nigeria',
        owner_ghost_id: ownerId,
        expires_at: null,
        created_at: now,
      });
      if (error) {
        throw new Error(`Could not prepare direct chat: ${error.message}`);
      }
      return itemId;
    };

    const meProfile = await getUserProfile(ghostId);
    const [myItemId, partnerItemId] = await Promise.all([
      ensureDirectItemInSb(ghostId, meProfile?.area ?? null),
      ensureDirectItemInSb(target.ghost_id, target.area ?? null),
    ]);

    const matchId = `match-${crypto.randomUUID().slice(0, 12)}`;
    const { error: insertErr } = await sb.from('matches').insert({
      id: matchId,
      user_a_ghost_id: ghostId,
      user_b_ghost_id: target.ghost_id,
      item_a_id: myItemId,
      item_b_id: partnerItemId,
      user_a_proposed: false,
      user_b_proposed: false,
      swap_confirmed_at: null,
      user_a_last_read_at: now,
      user_b_last_read_at: null,
      user_a_paid: false,
      user_b_paid: false,
      user_a_paystack_ref: null,
      user_b_paystack_ref: null,
      user_a_toll_message: null,
      user_b_toll_message: null,
      user_a_shipped_at: null,
      user_b_shipped_at: null,
      user_a_received_at: null,
      user_b_received_at: null,
      escrow_status: 'awaiting_payment',
      escrow_started_at: null,
      created_at: now,
    });
    if (insertErr) {
      throw new Error(`Could not open direct SWAP chat: ${insertErr.message}`);
    }
    const createdMatch = await getMatchForUser(ghostId, matchId);
    if (!createdMatch) throw new Error('Could not load new direct chat.');
    return { match: createdMatch, created: true };
  }

  const db = readLocalDb();
  const target = db.users.find((u) => u.swap_number === normalizedSwap);
  if (!target) {
    throw new Error('No trader found with that SWAP Number.');
  }
  if (target.ghost_id === ghostId) {
    throw new Error('You cannot start a direct chat with your own SWAP Number.');
  }

  const existing = db.matches.find(
    (m) =>
      (m.user_a_ghost_id === ghostId && m.user_b_ghost_id === target.ghost_id) ||
      (m.user_a_ghost_id === target.ghost_id && m.user_b_ghost_id === ghostId),
  );
  if (existing) {
    const view = await getMatchForUser(ghostId, existing.id);
    if (view) return { match: view, created: false };
  }

  const ensureDirectItemLocal = (ownerId: string, areaLabel: string | null) => {
    const found = db.items.find(
      (i) => i.owner_ghost_id === ownerId && i.photo_urls.length > 0 && !isItemExpired(i),
    );
    if (found) return found.id;
    const itemId = `item-live-${crypto.randomUUID().slice(0, 10)}`;
    db.items.push({
      id: itemId,
      title: 'Live SWAP Offer',
      category: 'Tech',
      size: 'Direct',
      condition: 'New',
      description: 'Direct chat and voice swap session between live SWAP numbers.',
      photo_urls: ['/logo-swap.png'],
      country: areaLabel || 'Nigeria',
      owner_ghost_id: ownerId,
      expires_at: null,
      created_at: now,
    });
    return itemId;
  };

  const meLocal = db.users.find((u) => u.ghost_id === ghostId);
  const myItemId = ensureDirectItemLocal(ghostId, meLocal?.area ?? null);
  const partnerItemId = ensureDirectItemLocal(target.ghost_id, target.area ?? null);

  const matchId = `match-${crypto.randomUUID().slice(0, 12)}`;
  db.matches.push({
    id: matchId,
    user_a_ghost_id: ghostId,
    user_b_ghost_id: target.ghost_id,
    item_a_id: myItemId,
    item_b_id: partnerItemId,
    user_a_proposed: false,
    user_b_proposed: false,
    swap_confirmed_at: null,
    user_a_last_read_at: now,
    user_b_last_read_at: null,
    user_a_paid: false,
    user_b_paid: false,
    user_a_paystack_ref: null,
    user_b_paystack_ref: null,
    user_a_toll_message: null,
    user_b_toll_message: null,
    user_a_shipped_at: null,
    user_b_shipped_at: null,
    user_a_received_at: null,
    user_b_received_at: null,
    escrow_status: 'awaiting_payment',
    escrow_started_at: null,
    created_at: now,
  });
  writeLocalDb(db);
  const createdMatch = await getMatchForUser(ghostId, matchId);
  if (!createdMatch) throw new Error('Could not load new direct chat.');
  return { match: createdMatch, created: true };
}

