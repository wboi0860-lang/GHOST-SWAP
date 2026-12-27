import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { uploadPhotoToCloudflareR2 } from './src/server/r2.ts';
import { TESTING_UNLOCK_ALL } from './src/shared/testingMode.ts';
import {
  acceptUserTerms,
  authenticateWithGoogleAndFingerprint,
  BANNED_DEVICE_MESSAGE,
  claimSevenDayTimeout,
  completeSwapTollPayment,
  createItemPost,
  createOrGetDirectChatMatch,
  deleteUserItem,
  ensureSeedInSupabaseIfNeeded,
  followUserBySwapNumber,
  getFollowListsForUser,
  getIncomingLikes,
  getItemByIdForViewer,
  getMatchForUser,
  getMatchParticipants,
  getMessagesForMatch,
  getPublicProfileBySwapNumber,
  getPublicSupabaseConfig,
  getSwipeDeck,
  getUserItems,
  getUserPaymentStatus,
  getUserProfile,
  initSwapTollCheckout,
  isSessionDeviceActive,
  isUserDeviceBanned,
  listLiveUsers,
  listMatchesForUser,
  markItemAsSwapped,
  markMatchAsRead,
  markReceivedForMatch,
  markShippedForMatch,
  paySwapProtectForMatch,
  processPaystackWebhookPayment,
  proposeSwapForMatch,
  purgeExpiredItemsAndPhotos,
  recordSwipe,
  reportMatchDispute,
  sendMessageInMatch,
  setCachedAuthUserId,
  setGhostUserPin,
  setUserLiveStatus,
  startVipCheckout,
  toggleItemHold,
  unfollowUserBySwapNumber,
  updateUserAvatar,
  updateUserLocation,  updateUserArea,
  updateUserUsername,
  upgradeUserToVip,
  verifySessionTokenPayload,
  type VipPlan,
} from './src/server/store.ts';
import {
  ITEM_CATEGORIES,
  ITEM_CONDITIONS,
  type ChatMessage,
  type ItemCategory,
  type ItemCondition,
} from './src/types.ts';

interface AuthRequest extends Request {
  ghostId?: string;
  deviceFp?: string | null;
  authUserId?: string | null;
}

const SESSION_REPLACED_MESSAGE =
  'You were signed out because your account logged in on another device.';

function requireGhostAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing session token.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifySessionTokenPayload(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session.' });
    return;
  }
  const isMeRoute = req.path === '/api/me';
  void isSessionDeviceActive(payload.ghostId, payload.fp, isMeRoute)
    .then((active) => {
      if (!active) {
        res.status(401).json({
          error: SESSION_REPLACED_MESSAGE,
          code: 'SESSION_REPLACED',
        });
        return;
      }
      req.ghostId = payload.ghostId;
      req.deviceFp = payload.fp;
      req.authUserId = payload.authUserId ?? null;
      if (payload.authUserId) {
        setCachedAuthUserId(payload.ghostId, payload.authUserId);
      }
      next();
    })
    .catch(() => {
      res.status(503).json({ error: 'Could not verify session. Please retry.' });
    });
}

const wsClients = new Map<string, Set<WebSocket>>();
const wsDeviceFp = new WeakMap<WebSocket, string | null>();

function disconnectOtherDeviceSockets(ghostId: string, activeFp: string): void {
  const sockets = wsClients.get(ghostId);
  if (!sockets || sockets.size === 0) return;
  const logoutFrame = JSON.stringify({
    type: 'auth:logout',
    reason: SESSION_REPLACED_MESSAGE,
  });
  for (const sock of Array.from(sockets)) {
    const sockFp = wsDeviceFp.get(sock) ?? null;
    if (sockFp !== activeFp) {
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(logoutFrame);
      }
      sock.close(4002, 'Signed in on another device');
      sockets.delete(sock);
    }
  }
  if (sockets.size === 0) {
    wsClients.delete(ghostId);
  }
}

function sendWsPayload(ghostId: string, payload: unknown): void {
  const sockets = wsClients.get(ghostId);
  if (!sockets || sockets.size === 0) return;
  const serialized = JSON.stringify(payload);
  for (const sock of sockets) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(serialized);
    }
  }
}

function broadcastPresenceUpdate(ghostId: string, isLive: boolean): void {
  const serialized = JSON.stringify({
    type: 'presence:update',
    ghostId,
    isLive,
  });
  for (const [uid, sockets] of wsClients.entries()) {
    if (uid === ghostId) continue;
    for (const sock of sockets) {
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(serialized);
      }
    }
  }
}

async function broadcastMatchSync(
  matchId: string,
  eventType: 'match:created' | 'match:updated' | 'chat:message',
  message?: ChatMessage,
): Promise<void> {
  const participants = await getMatchParticipants(matchId);
  await Promise.all(
    participants.map(async (participantGhostId) => {
      const sockets = wsClients.get(participantGhostId);
      if (!sockets || sockets.size === 0) return;
      const match = await getMatchForUser(participantGhostId, matchId);
      if (!match) return;
      sendWsPayload(participantGhostId, {
        type: eventType,
        match,
        message,
      });
    }),
  );
}

async function startServer(): Promise<void> {
  await ensureSeedInSupabaseIfNeeded().catch((err) => {
    console.error('Supabase seed check warning:', err);
  });
  await purgeExpiredItemsAndPhotos().catch((err) => {
    console.error('Expired image cleanup warning:', err);
  });
  setInterval(() => {
    void purgeExpiredItemsAndPhotos().catch((err) => {
      console.error('Scheduled image cleanup error:', err);
    });
  }, 60 * 60 * 1000);

  const app = express();
  app.set('trust proxy', true);

  // Direct binary upload to Cloudflare R2 (returns real R2 error if upload fails)
  app.post(
    '/api/r2/upload',
    requireGhostAuth,
    express.raw({
      type: [
        'image/jpeg',
        'image/jpg',
        'image/png',
        'image/webp',
        'video/webm',
        'video/mp4',
        'video/quicktime',
      ],
      limit: '25mb',
    }),
    async (req: AuthRequest, res: Response) => {
      try {
        const body = req.body;
        if (!Buffer.isBuffer(body) || body.length === 0) {
          res.status(400).json({ error: 'Binary media file payload is required.' });
          return;
        }
        const rawKind = typeof req.query['kind'] === 'string' ? req.query['kind'] : 'item';
        const contentType = req.headers['content-type'] || 'image/jpeg';

        if (rawKind === 'id_document' || rawKind === 'face_video') {
          res.status(400).json({
            error: 'Unsupported upload kind.',
          });
          return;
        }

        if (rawKind === 'chat') {
          res.status(400).json({
            error: 'Chat image uploads are disabled. Send text or a post link instead.',
          });
          return;
        }

        const photoKind = rawKind === 'avatar' ? 'avatar' : 'item';
        const uploaded = await uploadPhotoToCloudflareR2(
          req.ghostId!,
          body,
          contentType,
          photoKind,
        );
        res.json(uploaded);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Cloudflare R2 upload failed.';
        res.status(400).json({ error: msg });
      }
    },
  );

  // Paystack webhook (raw body signature verification before express.json)
  app.post(
    '/api/webhooks/paystack',
    express.raw({ type: 'application/json', limit: '1mb' }),
    async (req: Request, res: Response) => {
      try {
        const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
        const paystackSecret = (process.env['PAYSTACK_SECRET_KEY'] || '').trim();
        if (!paystackSecret) {
          res.status(503).json({
            error: 'Paystack webhook cannot be verified because PAYSTACK_SECRET_KEY is not configured.',
          });
          return;
        }

        const sigHeader = req.headers['x-paystack-signature'];
        const sig = Array.isArray(sigHeader) ? sigHeader[0] || '' : sigHeader || '';
        const expected = crypto
          .createHmac('sha512', paystackSecret)
          .update(rawBody)
          .digest('hex');
        const sigBuf = Buffer.from(sig, 'utf8');
        const expBuf = Buffer.from(expected, 'utf8');
        if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
          res.status(401).json({ error: 'Invalid Paystack webhook signature.' });
          return;
        }

        const event = JSON.parse(rawBody.toString('utf8') || '{}') as {
          event?: string;
          data?: {
            status?: string;
            reference?: string;
            amount?: number;
            currency?: string;
            customer?: { email?: string };
            page?: { slug?: string };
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
          };
        };

        if (event.event === 'charge.success' && event.data?.status === 'success') {
          const result = await processPaystackWebhookPayment({
            reference: event.data.reference || '',
            amountKobo: Number(event.data.amount || 0),
            currency: event.data.currency || '',
            customerEmail: event.data.customer?.email || null,
            metadata: event.data.metadata,
            pageSlug: event.data.page?.slug || null,
          });
          if (result.matchId) {
            void broadcastMatchSync(result.matchId, 'match:updated');
            if (result.postedMessage) {
              void broadcastMatchSync(result.matchId, 'chat:message', result.postedMessage);
            }
          }
          res.status(200).json({ ok: true, handled: result.handled, paymentType: result.paymentType });
          return;
        }

        res.status(200).json({ ok: true, ignored: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Paystack webhook error.';
        res.status(400).json({ error: msg });
      }
    },
  );

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Public Supabase client config (URL + anon key only, NEVER service role key)
  app.get('/api/auth/config', (_req: Request, res: Response) => {
    res.json(getPublicSupabaseConfig());
  });

  // Google Sign-In via Supabase Auth + FingerprintJS device check & ban enforcement
  app.post('/api/auth/google', async (req: Request, res: Response) => {
    try {
      const access_token =
        typeof req.body?.access_token === 'string' ? req.body.access_token : '';
      const device_fingerprint_id =
        typeof req.body?.device_fingerprint_id === 'string'
          ? req.body.device_fingerprint_id
          : '';
      const result = await authenticateWithGoogleAndFingerprint({
        access_token,
        device_fingerprint_id,
      });
      if (result.deviceChanged) {
        disconnectOtherDeviceSockets(result.user.ghost_id, result.activeDeviceFp);
      }
      res.json({
        user: result.user,
        token: result.token,
        notice: result.notice,
        deviceChanged: result.deviceChanged,
      });
    } catch (err) {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'statusCode' in err &&
        typeof (err as { statusCode?: unknown }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 400;
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      res.status(status).json({ error: msg });
    }
  });

  // Legacy password/guest auth disabled — Google is the only sign-in method
  app.post('/api/auth/signup', (_req: Request, res: Response) => {
    res.status(410).json({ error: 'Please use Continue with Google to sign in.' });
  });
  app.post('/api/auth/signin', (_req: Request, res: Response) => {
    res.status(410).json({ error: 'Please use Continue with Google to sign in.' });
  });
  app.post('/api/auth/forgot-password', (_req: Request, res: Response) => {
    res.status(410).json({ error: 'Please use Continue with Google to sign in.' });
  });
  app.post('/api/auth/init', (_req: Request, res: Response) => {
    res.status(410).json({ error: 'Please use Continue with Google to sign in.' });
  });
  app.post('/api/auth/recover', (_req: Request, res: Response) => {
    res.status(410).json({ error: 'Please use Continue with Google to sign in.' });
  });

  app.post('/api/auth/pin', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
    const ok = await setGhostUserPin(req.ghostId!, pin);
    if (!ok) {
      res.status(400).json({ error: 'PIN must be at least 4 characters.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/profile/username', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const username = typeof req.body?.username === 'string' ? req.body.username : '';
      const user = await updateUserUsername(req.ghostId!, username);
      res.json({ user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update username.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/profile/avatar', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const avatarUrl =
        typeof req.body?.avatar_url === 'string' ? req.body.avatar_url : null;
      const user = await updateUserAvatar(req.ghostId!, avatarUrl);
      res.json({ user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update profile avatar.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/profile/accept-terms', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const user = await acceptUserTerms(req.ghostId!, req.authUserId);
      res.json({ user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save Terms acceptance.';
      res.status(400).json({ error: msg });
    }
  });
  app.post('/api/profile/area', requireGhostAuth, async (req: AuthRequest, res: Response) => {
        try {
              const area = typeof req.body?.area === 'string' ? req.body.area : '';
                    if (!area.trim()) return res.status(400).json({ error: 'Area is required.' });
                          const user = await updateUserArea(req.ghostId!, area, req.authUserId);
                                res.json({ user });
                                    } catch (err) {
                                          const msg = err instanceof Error ? err.message : 'Failed to update area.';
                                                res.status(400).json({ error: msg });
                                                    }
                                                      });

  }
  app.post('/api/profile/location', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const latitude = Number(req.body?.latitude);
      const longitude = Number(req.body?.longitude);
      const result = await updateUserLocation(req.ghostId!, latitude, longitude);
      for (const mId of result.matchIds) {
        void broadcastMatchSync(mId, 'match:updated');
      }
      res.json({ user: result.user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update location.';
      res.status(400).json({ error: msg });
    }
  });

  // Profile & Follow lists
  app.get('/api/me', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    const banned = await isUserDeviceBanned(req.ghostId!);
    if (banned) {
      res.status(403).json({ error: BANNED_DEVICE_MESSAGE });
      return;
    }
    const user = await getUserProfile(req.ghostId!, req.authUserId);
    if (!user) {
      res.status(404).json({ error: 'SWAP user not found.' });
      return;
    }
    const [myItems, followLists] = await Promise.all([
      getUserItems(req.ghostId!),
      getFollowListsForUser(req.ghostId!),
    ]);
    res.json({
      user,
      myItems,
      followers: followLists.followers,
      following: followLists.following,
    });
  });

  app.get('/api/users/live', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const users = await listLiveUsers(req.ghostId!);
      res.json({ users });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch live SWAP users.';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/users/by-swap/:swapNumber', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const rawSwapNumber = decodeURIComponent(req.params['swapNumber'] || '');
      const profile = await getPublicProfileBySwapNumber(rawSwapNumber, req.ghostId!);
      if (!profile) {
        res.status(404).json({ error: 'No trader found with that SWAP Number.' });
        return;
      }
      res.json({ profile });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lookup failed.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/users/:swapNumber/follow', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const rawSwapNumber = decodeURIComponent(req.params['swapNumber'] || '');
      const profile = await followUserBySwapNumber(req.ghostId!, rawSwapNumber);
      const [user, followLists] = await Promise.all([
        getUserProfile(req.ghostId!),
        getFollowListsForUser(req.ghostId!),
      ]);
      res.json({
        profile,
        user,
        followers: followLists.followers,
        following: followLists.following,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not follow trader.';
      res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/users/:swapNumber/follow', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const rawSwapNumber = decodeURIComponent(req.params['swapNumber'] || '');
      const profile = await unfollowUserBySwapNumber(req.ghostId!, rawSwapNumber);
      const [user, followLists] = await Promise.all([
        getUserProfile(req.ghostId!),
        getFollowListsForUser(req.ghostId!),
      ]);
      res.json({
        profile,
        user,
        followers: followLists.followers,
        following: followLists.following,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not unfollow trader.';
      res.status(400).json({ error: msg });
    }
  });

  // Swipe Deck & Items
  app.get('/api/deck', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    const rawCat = typeof req.query['category'] === 'string' ? req.query['category'] : 'All';
    const validCat =
      rawCat === 'All' || ITEM_CATEGORIES.includes(rawCat as ItemCategory)
        ? (rawCat as ItemCategory | 'All')
        : 'All';
    const searchQuery = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    const items = await getSwipeDeck(req.ghostId!, validCat, searchQuery);
    res.json({ items });
  });

  app.get('/api/items/:id', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const itemId = typeof req.params['id'] === 'string' ? req.params['id'].trim() : '';
      if (!itemId) {
        res.status(400).json({ error: 'Item ID is required.' });
        return;
      }
      const item = await getItemByIdForViewer(req.ghostId!, itemId);
      if (!item) {
        res.status(404).json({ error: 'Item not found.' });
        return;
      }
      res.json({ item });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load item.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/items', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const title = typeof req.body?.title === 'string' ? req.body.title : '';
      const category = req.body?.category as ItemCategory;
      const size = typeof req.body?.size === 'string' ? req.body.size : '';
      const condition = req.body?.condition as ItemCondition;
      const description =
        typeof req.body?.description === 'string' ? req.body.description : '';
      const country = typeof req.body?.country === 'string' ? req.body.country : '';
      const photo_urls = Array.isArray(req.body?.photo_urls)
        ? req.body.photo_urls.filter((u: unknown): u is string => typeof u === 'string')
        : [];

      if (!title.trim() || !size.trim() || !description.trim() || !country.trim()) {
        res.status(400).json({ error: 'All item fields are required.' });
        return;
      }
      if (!ITEM_CATEGORIES.includes(category)) {
        res.status(400).json({ error: 'Invalid category.' });
        return;
      }
      if (!ITEM_CONDITIONS.includes(condition)) {
        res.status(400).json({ error: 'Invalid condition.' });
        return;
      }

      const item = await createItemPost(req.ghostId!, {
        title,
        category,
        size,
        condition,
        description,
        photo_urls,
        country,
      });
      const user = await getUserProfile(req.ghostId!);
      res.status(201).json({ item, user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to post item.';
      res.status(400).json({ error: msg });
    }
  });

  app.patch('/api/items/:id/hold', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const itemId = typeof req.params['id'] === 'string' ? req.params['id'].trim() : '';
      if (!itemId) {
        res.status(400).json({ error: 'Item ID is required.' });
        return;
      }
      if (typeof req.body?.held !== 'boolean') {
        res.status(400).json({ error: 'held boolean is required.' });
        return;
      }
      const result = await toggleItemHold(req.ghostId!, itemId, req.body.held);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not update hold status.';
      const status = msg === 'Unauthorized item access.' ? 403 : msg === 'Item not found.' ? 404 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.patch('/api/items/:id/swap', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const itemId = typeof req.params['id'] === 'string' ? req.params['id'].trim() : '';
      if (!itemId) {
        res.status(400).json({ error: 'Item ID is required.' });
        return;
      }
      const result = await markItemAsSwapped(req.ghostId!, itemId);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not mark item as swapped.';
      const status = msg === 'Unauthorized item access.' ? 403 : msg === 'Item not found.' ? 404 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.delete('/api/items/:id', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const itemId = typeof req.params['id'] === 'string' ? req.params['id'].trim() : '';
      if (!itemId) {
        res.status(400).json({ error: 'Item ID is required.' });
        return;
      }
      const result = await deleteUserItem(req.ghostId!, itemId);
      res.json({ ok: true, ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not delete item.';
      const status = msg === 'Unauthorized item access.' ? 403 : msg === 'Item not found.' ? 404 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/swipes', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const targetItemId =
        typeof req.body?.target_item_id === 'string' ? req.body.target_item_id : '';
      const direction =
        req.body?.direction === 'like'
          ? 'like'
          : req.body?.direction === 'hate'
            ? 'hate'
            : null;
      const offeredItemId =
        typeof req.body?.offered_item_id === 'string' ? req.body.offered_item_id : null;

      if (!targetItemId || !direction) {
        res.status(400).json({ error: 'Invalid swipe request.' });
        return;
      }

      const result = await recordSwipe(req.ghostId!, targetItemId, direction, offeredItemId);
      if (result.matched && result.match) {
        void broadcastMatchSync(result.match.id, 'match:created');
      }
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Swipe failed.';
      res.status(400).json({ error: msg });
    }
  });

  // Incoming Likes (VIP feature)
  app.get('/api/likes', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const data = await getIncomingLikes(req.ghostId!);
      res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load likes.';
      res.status(400).json({ error: msg });
    }
  });

  // Matches & Chat (including direct live SWAP chat/voice thread)
  app.get('/api/matches', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    const matches = await listMatchesForUser(req.ghostId!);
    res.json({ matches });
  });

  app.post('/api/chats/direct', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const targetSwapNumber =
        typeof req.body?.target_swap_number === 'string' ? req.body.target_swap_number : '';
      const result = await createOrGetDirectChatMatch(req.ghostId!, targetSwapNumber);
      if (result.created) {
        void broadcastMatchSync(result.match.id, 'match:created');
      }
      res.json({ match: result.match });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not open direct SWAP chat.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/matches/:id/read', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const matchId = req.params['id'] || '';
      const match = await markMatchAsRead(req.ghostId!, matchId);
      res.json({ match });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not mark read.';
      res.status(403).json({ error: msg });
    }
  });

  app.post('/api/matches/:id/propose', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const matchId = req.params['id'] || '';
      const match = await proposeSwapForMatch(req.ghostId!, matchId);
      void broadcastMatchSync(matchId, 'match:updated');
      res.json({ match });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not propose swap.';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/matches/:id/messages', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const matchId = req.params['id'] || '';
      const messages = await getMessagesForMatch(req.ghostId!, matchId);
      res.json({ messages });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cannot access chat.';
      res.status(403).json({ error: msg });
    }
  });

  app.post('/api/matches/:id/messages', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const matchId = req.params['id'] || '';
      if (typeof req.body?.image_url === 'string' && req.body.image_url.trim().length > 0) {
        res.status(400).json({
          error: 'Pictures, videos, and files cannot be sent in chat. Use Send Post Link instead.',
        });
        return;
      }
      const body = typeof req.body?.body === 'string' ? req.body.body : '';
      const sharedItemId =
        typeof req.body?.shared_item_id === 'string' ? req.body.shared_item_id : null;
      const message = await sendMessageInMatch(req.ghostId!, matchId, body, sharedItemId);
      void broadcastMatchSync(matchId, 'chat:message', message);
      res.status(201).json({ message });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send message.';
      res.status(400).json({ error: msg });
    }
  });

  // Paystack $5 SWAP Toll Gate (non-refundable admin fee)
  app.post('/api/matches/:id/paystack/init', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const matchId = req.params['id'] || '';
      const result = await initSwapTollCheckout(req.ghostId!, matchId, req.authUserId);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not initialize Paystack checkout.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/matches/:id/paystack/verify', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const matchId = req.params['id'] || '';
      const reference =
        typeof req.body?.reference === 'string' ? req.body.reference : undefined;
      const result = await completeSwapTollPayment(req.ghostId!, matchId, reference, {
        authUserId: req.authUserId,
      });
      void broadcastMatchSync(matchId, 'match:updated');
      if (result.postedMessage) {
        void broadcastMatchSync(matchId, 'chat:message', result.postedMessage);
      }
      res.json({
        match: result.match,
        tollMessage: result.tollMessage,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Paystack verification failed.';
      res.status(400).json({ error: msg });
    }
  });

  // Legacy route delegating to Paystack $5 SWAP Toll Gate
  app.post('/api/matches/:id/pay-protect', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const matchId = req.params['id'] || '';
      const result = await paySwapProtectForMatch(req.ghostId!, matchId, req.authUserId);
      void broadcastMatchSync(matchId, 'match:updated');
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SWAP payment failed.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/matches/:id/ship', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const matchId = req.params['id'] || '';
      const match = await markShippedForMatch(req.ghostId!, matchId);
      void broadcastMatchSync(matchId, 'match:updated');
      res.json({ match });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not mark shipped.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/matches/:id/receive', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const matchId = req.params['id'] || '';
      const match = await markReceivedForMatch(req.ghostId!, matchId);
      void broadcastMatchSync(matchId, 'match:updated');
      res.json({ match });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not confirm receipt.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/matches/:id/claim-timeout', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const matchId = req.params['id'] || '';
      const match = await claimSevenDayTimeout(req.ghostId!, matchId);
      void broadcastMatchSync(matchId, 'match:updated');
      res.json({ match });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Timeout claim unavailable.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/matches/:id/dispute', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const matchId = req.params['id'] || '';
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
      const match = await reportMatchDispute(req.ghostId!, matchId, reason);
      void broadcastMatchSync(matchId, 'match:updated');
      res.json({ match });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not submit dispute.';
      res.status(400).json({ error: msg });
    }
  });

  // Verified payment status from existing Supabase "payments" table
  app.get('/api/payments/status', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const status = await getUserPaymentStatus(req.ghostId!, req.authUserId);
      res.json(status);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not fetch payment status.';
      res.status(400).json({ error: msg });
    }
  });

  // VIP Upgrade ($5/week or $15/month via Paystack, verified against "payments" table)
  app.post('/api/vip/start-checkout', requireGhostAuth, (req: AuthRequest, res: Response) => {
    const plan: VipPlan = req.body?.plan === 'weekly' ? 'weekly' : 'monthly';
    const session = startVipCheckout(req.ghostId!, plan);
    res.json(session);
  });

  app.post('/api/vip/upgrade', requireGhostAuth, async (req: AuthRequest, res: Response) => {
    try {
      const plan: VipPlan = req.body?.plan === 'weekly' ? 'weekly' : 'monthly';
      const checkoutToken =
        typeof req.body?.checkoutToken === 'string' ? req.body.checkoutToken : '';
      const reference =
        typeof req.body?.reference === 'string' ? req.body.reference : undefined;
      const result = await upgradeUserToVip(req.ghostId!, {
        plan,
        checkoutToken,
        reference,
        authUserId: req.authUserId,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'VIP upgrade failed.';
      res.status(400).json({ error: msg });
    }
  });

  // Vite dev middleware or production static assets
  const isProd = process.env['NODE_ENV'] === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  // Real-time WebSocket server attached to the same HTTP server on port 3000
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });
  const aliveSockets = new WeakMap<WebSocket, boolean>();

  const wsHeartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (aliveSockets.get(client) === false) {
        client.terminate();
        continue;
      }
      aliveSockets.set(client, false);
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
  }, 25000);

  wss.on('close', () => {
    clearInterval(wsHeartbeatTimer);
  });

  wss.on('connection', (ws: WebSocket) => {
    let authedGhostId: string | null = null;
    aliveSockets.set(ws, true);

    ws.on('pong', () => {
      aliveSockets.set(ws, true);
    });

    ws.on('message', (raw: Buffer) => {
      void (async () => {
        try {
          const msg = JSON.parse(raw.toString('utf8')) as {
            type?: string;
            token?: string;
            matchId?: string;
            payload?: unknown;
          };
          if (msg.type === 'ping') {
            aliveSockets.set(ws, true);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'pong' }));
            }
            return;
          }
          if (msg.type === 'auth' && typeof msg.token === 'string') {
            const payload = verifySessionTokenPayload(msg.token);
            if (!payload) {
              ws.send(JSON.stringify({ type: 'auth:error' }));
              ws.close(4001, 'Invalid session');
              return;
            }
            const active = await isSessionDeviceActive(
              payload.ghostId,
              payload.fp,
              true,
            );
            if (!active) {
              ws.send(
                JSON.stringify({
                  type: 'auth:logout',
                  reason: SESSION_REPLACED_MESSAGE,
                }),
              );
              ws.close(4002, 'Signed in on another device');
              return;
            }
            if (authedGhostId && wsClients.has(authedGhostId)) {
              wsClients.get(authedGhostId)!.delete(ws);
            }
            authedGhostId = payload.ghostId;
            wsDeviceFp.set(ws, payload.fp);
            if (!wsClients.has(payload.ghostId)) {
              wsClients.set(payload.ghostId, new Set());
            }
            wsClients.get(payload.ghostId)!.add(ws);
            await setUserLiveStatus(payload.ghostId, true);
            broadcastPresenceUpdate(payload.ghostId, true);
            ws.send(JSON.stringify({ type: 'auth:ok', ghostId: payload.ghostId }));
            return;
          }
        } catch {
          // Ignore malformed frames
        }
      })();
    });

    ws.on('close', () => {
      if (authedGhostId && wsClients.has(authedGhostId)) {
        const set = wsClients.get(authedGhostId)!;
        set.delete(ws);
        if (set.size === 0) {
          wsClients.delete(authedGhostId);
          void setUserLiveStatus(authedGhostId, false);
          broadcastPresenceUpdate(authedGhostId, false);
        }
      }
    });
  });

  server.listen(3000, '0.0.0.0', () => {
    console.log('Swap server running on http://0.0.0.0:3000');
  });
}

startServer().catch((err) => {
  console.error('Failed to start Swap server:', err);
  process.exit(1);
});
