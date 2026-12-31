import type {
  ChatMessage,
  FollowUserSummary,
  GhostUser,
  IncomingLike,
  ItemCategory,
  ItemCondition,
  LiveUserSummary,
  MatchView,
  PublicUserProfile,
  SwapItem,
} from '../types';

const SESSION_STORAGE_KEY = 'swap_session_token';
const SWAP_ID_STORAGE_KEY = 'swap_id';

function readStoredToken(): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
  return null;
}

export function getStoredSwapId(): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(SWAP_ID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
  return null;
}

export function setStoredSwapId(swapId: string | null): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (swapId) {
        window.localStorage.setItem(SWAP_ID_STORAGE_KEY, swapId);
      } else {
        window.localStorage.removeItem(SWAP_ID_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage restrictions
  }
}

let memoryToken: string | null = readStoredToken();

export function setMemorySessionToken(token: string | null): void {
  memoryToken = token;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (token) {
        window.localStorage.setItem(SESSION_STORAGE_KEY, token);
      } else {
        window.localStorage.removeItem(SESSION_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function getMemorySessionToken(): string | null {
  if (!memoryToken) {
    memoryToken = readStoredToken();
  }
  return memoryToken;
}

export function clearAuthSession(): void {
  setMemorySessionToken(null);
  setStoredSwapId(null);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 15000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (init.signal) {
    init.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function requestJson<T>(
  url: string,
  init: RequestInit = {},
  options: { retry?: boolean; timeoutMs?: number } = {},
): Promise<T> {
  const method = (init.method || 'GET').toUpperCase();
  const shouldRetry = options.retry ?? method === 'GET';
  const maxAttempts = shouldRetry ? 3 : 1;
  const timeoutMs = options.timeoutMs ?? 15000;

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const headers = new Headers(init.headers);
    const activeToken = getMemorySessionToken();
    if (activeToken) {
      headers.set('Authorization', `Bearer ${activeToken}`);
    }
    if (typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    try {
      const res = await fetchWithTimeout(url, { ...init, headers }, timeoutMs);
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
      } & T;
      if (!res.ok) {
        if (
          res.status === 401 &&
          data.code === 'SESSION_REPLACED' &&
          !url.startsWith('/api/auth/') &&
          typeof window !== 'undefined'
        ) {
          window.dispatchEvent(
            new CustomEvent('swap-session-invalidated', {
              detail: {
                message:
                  data.error ||
                  'You were signed out because your account logged in on another device.',
              },
            }),
          );
        }
        const isTransientStatus = res.status === 502 || res.status === 503 || res.status === 504;
        if (isTransientStatus && attempt < maxAttempts - 1) {
          await sleep(attempt === 0 ? 350 : 900);
          continue;
        }
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      return data;
    } catch (err) {
      lastError = err;
      const isAbort = err instanceof Error && err.name === 'AbortError';
      const isNetworkErr = err instanceof TypeError || isAbort;
      if (isNetworkErr && attempt < maxAttempts - 1) {
        await sleep(attempt === 0 ? 350 : 900);
        continue;
      }
      if (isAbort) {
        throw new Error('Connection timed out. Check your internet and try again.');
      }
      if (err instanceof TypeError) {
        throw new Error('Connection lost. Check your internet and try again.');
      }
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Connection failed.');
}

export async function completeGoogleSignIn(payload: {
  access_token: string;
  device_fingerprint_id: string;
}): Promise<{
  user: GhostUser;
  token: string;
  notice?: string;
  deviceChanged?: boolean;
}> {
  const data = await requestJson<{
    user: GhostUser;
    token: string;
    notice?: string;
    deviceChanged?: boolean;
  }>(
    '/api/auth/google',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  setMemorySessionToken(data.token);
  setStoredSwapId(data.user.swap_number);
  return data;
}

export async function initGhostSession(pin?: string): Promise<{
  user: GhostUser;
  token: string;
}> {
  const data = await requestJson<{ user: GhostUser; token: string }>(
    '/api/auth/init',
    {
      method: 'POST',
      body: JSON.stringify({ pin }),
    },
    { retry: true },
  );
  setMemorySessionToken(data.token);
  setStoredSwapId(data.user.swap_number);
  return data;
}

export async function recoverGhostSession(
  ghostId: string,
  pin: string,
): Promise<{ user: GhostUser; token: string }> {
  const data = await requestJson<{ user: GhostUser; token: string }>('/api/auth/recover', {
    method: 'POST',
    body: JSON.stringify({ ghost_id: ghostId, pin }),
  });
  setMemorySessionToken(data.token);
  return data;
}

export async function saveRecoveryPin(pin: string): Promise<void> {
  await requestJson<{ ok: boolean }>('/api/auth/pin', {
    method: 'POST',
    body: JSON.stringify({ pin }),
  });
}

export async function updateUsername(username: string): Promise<GhostUser> {
  const data = await requestJson<{ user: GhostUser }>('/api/profile/username', {
    method: 'POST',
    body: JSON.stringify({ username }),
  });
  return data.user;
}

export async function updateProfileAvatar(avatarUrl: string | null): Promise<GhostUser> {
  const data = await requestJson<{ user: GhostUser }>('/api/profile/avatar', {
    method: 'POST',
    body: JSON.stringify({ avatar_url: avatarUrl }),
  });
  return data.user;
}

export async function acceptTerms(): Promise<GhostUser> {
  const data = await requestJson<{ user: GhostUser }>('/api/profile/accept-terms', {
    method: 'POST',
  });
  return data.user;
}
export async function updateProfileArea(area: string): Promise<GhostUser> {
    const data = await requestJson<{ user: GhostUser }>('/api/profile/area', {
        method: 'POST',
            body: JSON.stringify({ area }),
              });
                return data.user;
                }

export async function updateProfileName(fullName: string): Promise<GhostUser> {
    const data = await requestJson<{ user: GhostUser }>('/api/profile/name', {
        method: 'POST',
            body: JSON.stringify({ full_name: fullName }),
              });
                return data.user;
                }


export async function updateLiveLocation(
  latitude: number,
  longitude: number,
): Promise<GhostUser> {
  const data = await requestJson<{ user: GhostUser }>('/api/profile/location', {
    method: 'POST',
    body: JSON.stringify({ latitude, longitude }),
  });
  return data.user;
}

export async function fetchMyState(): Promise<{
  user: GhostUser;
  myItems: SwapItem[];
  followers: FollowUserSummary[];
  following: FollowUserSummary[];
}> {
  return requestJson('/api/me');
}

export async function fetchLiveUsers(): Promise<LiveUserSummary[]> {
  const data = await requestJson<{ users: LiveUserSummary[] }>('/api/users/live');
  return data.users;
}

export async function lookupUserBySwapNumber(swapNumber: string): Promise<PublicUserProfile> {
  const data = await requestJson<{ profile: PublicUserProfile }>(
    `/api/users/by-swap/${encodeURIComponent(swapNumber.trim())}`,
  );
  return data.profile;
}

export async function followUser(swapNumber: string): Promise<{
  profile: PublicUserProfile;
  user: GhostUser;
  followers: FollowUserSummary[];
  following: FollowUserSummary[];
}> {
  return requestJson(`/api/users/${encodeURIComponent(swapNumber.trim())}/follow`, {
    method: 'POST',
  });
}

export async function unfollowUser(swapNumber: string): Promise<{
  profile: PublicUserProfile;
  user: GhostUser;
  followers: FollowUserSummary[];
  following: FollowUserSummary[];
}> {
  return requestJson(`/api/users/${encodeURIComponent(swapNumber.trim())}/follow`, {
    method: 'DELETE',
  });
}

export async function fetchSwipeDeck(
  category: ItemCategory | 'All',
  query = '',
): Promise<SwapItem[]> {
  const params = new URLSearchParams();
  if (category !== 'All') {
    params.set('category', category);
  }
  const trimmed = query.trim();
  if (trimmed) {
    params.set('q', trimmed);
  }
  const qs = params.toString() ? `?${params.toString()}` : '';
  const data = await requestJson<{ items: SwapItem[] }>(`/api/deck${qs}`);
  return data.items;
}

export async function fetchItemById(itemId: string): Promise<SwapItem> {
  const data = await requestJson<{ item: SwapItem }>(
    `/api/items/${encodeURIComponent(itemId)}`,
  );
  return data.item;
}

export async function uploadPhotoToR2(
  file: File,
  kind: 'item' | 'avatar' = 'item',
): Promise<{
  publicUrl: string;
}> {
  const rawType = (file.type || 'image/jpeg').split(';')[0]?.trim().toLowerCase() || 'image/jpeg';
  const resolvedType = rawType === 'image/jpg' ? 'image/jpeg' : rawType;

  const headers = new Headers();
  const activeToken = getMemorySessionToken();
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }
  headers.set('Content-Type', resolvedType);

  let res: Response;
  try {
    res = await fetchWithTimeout(
      `/api/r2/upload?kind=${encodeURIComponent(kind)}`,
      {
        method: 'POST',
        headers,
        body: file,
      },
      45000,
    );
  } catch (err) {
    throw new Error(
      err instanceof Error && err.name === 'AbortError'
        ? 'Cloudflare R2 upload timed out. Check your connection and retry.'
        : 'Cloudflare R2 upload failed. Check your connection.',
    );
  }

  const data = (await res.json().catch(() => ({}))) as {
    publicUrl?: string;
    error?: string;
  };

  if (!res.ok || !data.publicUrl) {
    throw new Error(
      data.error || `Cloudflare R2 upload failed (${res.status}).`,
    );
  }

  return { publicUrl: data.publicUrl };
}

export async function postSwapItem(payload: {
  title: string;
  category: ItemCategory;
  size: string;
  condition: ItemCondition;
  description: string;
  photo_urls: string[];
  country: string;
}): Promise<{ item: SwapItem; user: GhostUser }> {
  return requestJson('/api/items', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function setItemHoldStatus(
  itemId: string,
  held: boolean,
): Promise<{ item: SwapItem; user: GhostUser }> {
  return requestJson(`/api/items/${encodeURIComponent(itemId)}/hold`, {
    method: 'PATCH',
    body: JSON.stringify({ held }),
  });
}

export async function markPostedItemSwapped(
  itemId: string,
): Promise<{ item: SwapItem; user: GhostUser }> {
  return requestJson(`/api/items/${encodeURIComponent(itemId)}/swap`, {
    method: 'PATCH',
  });
}

export async function deletePostedItem(
  itemId: string,
): Promise<{ ok: boolean; id: string; user: GhostUser }> {
  return requestJson(`/api/items/${encodeURIComponent(itemId)}`, {
    method: 'DELETE',
  });
}

export async function submitSwipe(
  targetItemId: string,
  direction: 'like' | 'hate',
  offeredItemId?: string | null,
): Promise<{
  matched: boolean;
  match: MatchView | null;
  user: GhostUser;
}> {
  return requestJson('/api/swipes', {
    method: 'POST',
    body: JSON.stringify({
      target_item_id: targetItemId,
      direction,
      offered_item_id: offeredItemId ?? null,
    }),
  });
}

export async function fetchIncomingLikes(): Promise<{
  is_vip: boolean;
  count: number;
  likes: IncomingLike[];
}> {
  return requestJson('/api/likes');
}

export async function fetchMatches(): Promise<MatchView[]> {
  const data = await requestJson<{ matches: MatchView[] }>('/api/matches');
  return data.matches;
}

export async function markMatchRead(matchId: string): Promise<MatchView> {
  const data = await requestJson<{ match: MatchView }>(
    `/api/matches/${encodeURIComponent(matchId)}/read`,
    { method: 'POST' },
  );
  return data.match;
}

export async function openDirectSwapChat(targetSwapNumber: string): Promise<MatchView> {
  const data = await requestJson<{ match: MatchView }>('/api/chats/direct', {
    method: 'POST',
    body: JSON.stringify({ target_swap_number: targetSwapNumber }),
  });
  return data.match;
}

export async function proposeSwap(matchId: string): Promise<MatchView> {
  const data = await requestJson<{ match: MatchView }>(
    `/api/matches/${encodeURIComponent(matchId)}/propose`,
    { method: 'POST' },
  );
  return data.match;
}

export async function fetchMatchMessages(matchId: string): Promise<ChatMessage[]> {
  const data = await requestJson<{ messages: ChatMessage[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/messages`,
  );
  return data.messages;
}

export async function sendChatMessage(
  matchId: string,
  body: string,
  sharedItemId?: string | null,
): Promise<ChatMessage> {
  const data = await requestJson<{ message: ChatMessage }>(
    `/api/matches/${encodeURIComponent(matchId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({ body, shared_item_id: sharedItemId ?? null }),
    },
  );
  return data.message;
}

export async function initPaystackSwapFee(matchId: string): Promise<{
  reference: string;
  checkoutUrl: string;
  amountUsd: number;
  amountNgn: number;
  paymentType: 'swap_fee';
  alreadyVerifiedInPayments: boolean;
  paystackConfigured: boolean;
}> {
  return requestJson(`/api/matches/${encodeURIComponent(matchId)}/paystack/init`, {
    method: 'POST',
  });
}

export async function verifyPaystackSwapFee(
  matchId: string,
  reference?: string,
): Promise<{
  match: MatchView;
  tollMessage: string;
}> {
  return requestJson(`/api/matches/${encodeURIComponent(matchId)}/paystack/verify`, {
    method: 'POST',
    body: JSON.stringify({ reference }),
  });
}

export async function paySwapProtect(matchId: string): Promise<{
  match: MatchView;
}> {
  return requestJson(`/api/matches/${encodeURIComponent(matchId)}/pay-protect`, {
    method: 'POST',
  });
}

export async function markItemShipped(matchId: string): Promise<MatchView> {
  const data = await requestJson<{ match: MatchView }>(
    `/api/matches/${encodeURIComponent(matchId)}/ship`,
    { method: 'POST' },
  );
  return data.match;
}

export async function markItemReceived(matchId: string): Promise<MatchView> {
  const data = await requestJson<{ match: MatchView }>(
    `/api/matches/${encodeURIComponent(matchId)}/receive`,
    { method: 'POST' },
  );
  return data.match;
}

export async function claimSevenDayRefund(matchId: string): Promise<MatchView> {
  const data = await requestJson<{ match: MatchView }>(
    `/api/matches/${encodeURIComponent(matchId)}/claim-timeout`,
    { method: 'POST' },
  );
  return data.match;
}

export async function reportSwapDispute(
  matchId: string,
  reason: string,
): Promise<MatchView> {
  const data = await requestJson<{ match: MatchView }>(
    `/api/matches/${encodeURIComponent(matchId)}/dispute`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    },
  );
  return data.match;
}

export async function fetchPaymentStatus(): Promise<{
  has_swap_fee: boolean;
  swap_fee_reference: string | null;
  has_vip_weekly: boolean;
  has_vip_monthly: boolean;
  vip_active: boolean;
  vip_until: string | null;
}> {
  return requestJson('/api/payments/status');
}

export async function startVipCheckout(plan: 'weekly' | 'monthly'): Promise<{
  checkoutToken: string;
  checkoutUrl: string;
  plan: 'weekly' | 'monthly';
  paymentType: 'vip_weekly' | 'vip_monthly';
  amountUsd: number;
  amountNgn: number;
}> {
  return requestJson('/api/vip/start-checkout', {
    method: 'POST',
    body: JSON.stringify({ plan }),
  });
}

export async function confirmVipUpgrade(payload: {
  plan: 'weekly' | 'monthly';
  checkoutToken: string;
  reference?: string;
}): Promise<{
  user: GhostUser;
}> {
  return requestJson('/api/vip/upgrade', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
