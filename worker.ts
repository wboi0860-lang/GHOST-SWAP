import crypto from 'node:crypto';
import { uploadPhotoToCloudflareR2 } from './src/server/r2.ts';
import {
  acceptUserTerms, authenticateWithGoogleAndFingerprint, BANNED_DEVICE_MESSAGE,
  claimSevenDayTimeout, completeSwapTollPayment, createItemPost,
  createOrGetDirectChatMatch, deleteUserItem, ensureSeedInSupabaseIfNeeded,
  followUserBySwapNumber, getFollowListsForUser, getIncomingLikes,
  getItemByIdForViewer, getMatchForUser, getMatchParticipants,
  getMessagesForMatch, getPublicProfileBySwapNumber, getPublicSupabaseConfig,
  getSwipeDeck, getUserItems, getUserPaymentStatus, getUserProfile,
  initSwapTollCheckout, isSessionDeviceActive, isUserDeviceBanned,
  listLiveUsers, listMatchesForUser, markItemAsSwapped, markMatchAsRead,
  markReceivedForMatch, markShippedForMatch, paySwapProtectForMatch,
  processPaystackWebhookPayment, proposeSwapForMatch, purgeExpiredItemsAndPhotos,
  recordSwipe, reportMatchDispute, sendMessageInMatch, setCachedAuthUserId,
  setGhostUserPin, setUserLiveStatus, startVipCheckout, toggleItemHold,
  unfollowUserBySwapNumber, updateUserAvatar, updateUserLocation,
  updateUserUsername, updateUserArea, upgradeUserToVip, verifySessionTokenPayload,updateUserFullName,  type VipPlan,
} from './src/server/store.ts';
import { ITEM_CATEGORIES, ITEM_CONDITIONS, type ChatMessage, type ItemCategory, type ItemCondition } from './src/types.ts';

interface Env { ASSETS: any; WS_HUB: any; }
const SESSION_REPLACED_MESSAGE = 'You were signed out because your account logged in on another device.';
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const errMsg = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

function hub(env: Env) { return env.WS_HUB.get(env.WS_HUB.idFromName('global')); }
async function hubPost(env: Env, path: string, body: unknown) {
  try { await hub(env).fetch(`https://hub${path}`, { method: 'POST', body: JSON.stringify(body) }); } catch {}
}
const sendWs = (env: Env, ghostId: string, payload: unknown) => hubPost(env, '/send', { ghostId, payload });
const disconnectOther = (env: Env, ghostId: string, activeFp: string) =>
  hubPost(env, '/disconnect-other', { ghostId, activeFp });

async function broadcastMatchSync(env: Env, matchId: string, type: string, message?: ChatMessage) {
  const participants = await getMatchParticipants(matchId);
  await Promise.all(participants.map(async (ghostId) => {
    const match = await getMatchForUser(ghostId, matchId);
    if (match) await sendWs(env, ghostId, { type, match, message });
  }));
}

interface Auth { ghostId: string; fp: string | null; authUserId: string | null; }
async function requireAuth(req: Request, path: string): Promise<Auth | Response> {
  const header = req.headers.get('authorization') || '';
  if (!header.startsWith('Bearer ')) return json({ error: 'Missing session token.' }, 401);
  const payload = verifySessionTokenPayload(header.slice(7).trim());
  if (!payload) return json({ error: 'Invalid or expired session.' }, 401);
  let active: boolean;
  try { active = await isSessionDeviceActive(payload.ghostId, payload.fp, path === '/api/me'); }
  catch { return json({ error: 'Could not verify session. Please retry.' }, 503); }
  if (!active) return json({ error: SESSION_REPLACED_MESSAGE, code: 'SESSION_REPLACED' }, 401);
  if (payload.authUserId) setCachedAuthUserId(payload.ghostId, payload.authUserId);
  return { ghostId: payload.ghostId, fp: payload.fp, authUserId: payload.authUserId ?? null };
}

export class WsHub {
  constructor(private state: any) {}
  sockets() { return this.state.getWebSockets() as WebSocket[]; }
  att(ws: WebSocket) { return (ws as any).deserializeAttachment() || {}; }
  sendTo(ghostId: string, payload: unknown) {
    const s = JSON.stringify(payload);
    for (const ws of this.sockets()) if (this.att(ws).ghostId === ghostId) { try { ws.send(s); } catch {} }
  }
  broadcastExcept(ghostId: string, payload: unknown) {
    const s = JSON.stringify(payload);
    for (const ws of this.sockets()) if (this.att(ws).ghostId && this.att(ws).ghostId !== ghostId) { try { ws.send(s); } catch {} }
  }
  async fetch(req: Request) {
    const url = new URL(req.url);
    if (req.headers.get('upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      this.state.acceptWebSocket(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    const body: any = await req.json().catch(() => ({}));
    if (url.pathname === '/send') this.sendTo(body.ghostId, body.payload);
    if (url.pathname === '/disconnect-other') {
      for (const ws of this.sockets()) {
        const a = this.att(ws);
        if (a.ghostId === body.ghostId && a.fp !== body.activeFp) {
          try { ws.send(JSON.stringify({ type: 'auth:logout', reason: SESSION_REPLACED_MESSAGE })); } catch {}
          try { ws.close(4002, 'Signed in on another device'); } catch {}
        }
      }
    }
    return json({ ok: true });
  }
  async webSocketMessage(ws: WebSocket, raw: string) {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'ping') { ws.send(JSON.stringify({ type: 'pong' })); return; }
      if (msg.type === 'auth' && typeof msg.token === 'string') {
        const payload = verifySessionTokenPayload(msg.token);
        if (!payload) { ws.send(JSON.stringify({ type: 'auth:error' })); ws.close(4001, 'Invalid session'); return; }
        const active = await isSessionDeviceActive(payload.ghostId, payload.fp, true);
        if (!active) {
          ws.send(JSON.stringify({ type: 'auth:logout', reason: SESSION_REPLACED_MESSAGE }));
          ws.close(4002, 'Signed in on another device'); return;
        }
        (ws as any).serializeAttachment({ ghostId: payload.ghostId, fp: payload.fp });
        await setUserLiveStatus(payload.ghostId, true);
        this.broadcastExcept(payload.ghostId, { type: 'presence:update', ghostId: payload.ghostId, isLive: true });
        ws.send(JSON.stringify({ type: 'auth:ok', ghostId: payload.ghostId }));
      }
    } catch {}
  }
  async webSocketClose(ws: WebSocket) {
    const { ghostId } = this.att(ws);
    if (!ghostId) return;
    const still = this.sockets().some((s) => s !== ws && this.att(s).ghostId === ghostId);
    if (!still) {
      await setUserLiveStatus(ghostId, false).catch(() => {});
      this.broadcastExcept(ghostId, { type: 'presence:update', ghostId, isLive: false });
    }
  }
  async webSocketError(ws: WebSocket) { await this.webSocketClose(ws); }
}
export default {
  async scheduled(_event: unknown, _env: Env, ctx: any) {
    ctx.waitUntil((async () => {
      await ensureSeedInSupabaseIfNeeded().catch((e) => console.error('Seed warning:', e));
      await purgeExpiredItemsAndPhotos().catch((e) => console.error('Cleanup warning:', e));
    })());
  },

  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;
    if (path === '/ws') return hub(env).fetch(req);
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(req);

    const seg = path.split('/').filter(Boolean).map(decodeURIComponent);
    let b: any = {};
    if ((req.headers.get('content-type') || '').includes('application/json') && method !== 'GET') {
      // Paystack webhook needs raw body, handled before this parse below
      if (path !== '/api/webhooks/paystack') b = await req.clone().json().catch(() => ({}));
    }
    const str = (v: unknown) => (typeof v === 'string' ? v : '');

    try {
      if (path === '/api/health') return json({ ok: true });
      if (path === '/api/auth/config') return json(getPublicSupabaseConfig());

      if (path === '/api/webhooks/paystack' && method === 'POST') {
        const rawBody = Buffer.from(await req.arrayBuffer());
        const secrets = [process.env.PAYSTACK_SECRET_KEY, process.env.TEST_PAYSTACK_SECRET_KEY]
          .map((s) => (s || "").trim())
            .filter(Boolean);
            if (!secrets.length) return json({ error: "Missing PAYSTACK_SECRET_KEY" }, 500);
            const sig = req.headers.get("x-paystack-signature") || "";
            let valid = false;
            for (const secret of secrets) {
              const expected = crypto.createHmac("sha512", secret).update(rawBody).digest("hex");
                const sigBuf = Buffer.from(sig, "utf8");
                  const expBuf = Buffer.from(expected, "utf8");
                    if (sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)) valid = true;
                    }
                    if (!valid) return json({ error: "Invalid Paystack webhook signature" }, 401);
        const event = JSON.parse(rawBody.toString('utf8') || '{}');
        if (event.event === 'charge.success' && event.data?.status === 'success') {
          const result: any = await processPaystackWebhookPayment({
            reference: event.data.reference || '', amountKobo: Number(event.data.amount || 0),
            currency: event.data.currency || '', customerEmail: event.data.customer?.email || null,
            metadata: event.data.metadata, pageSlug: event.data.page?.slug || null,
          });
          if (result.matchId) {
            await broadcastMatchSync(env, result.matchId, 'match:updated');
            if (result.postedMessage) await broadcastMatchSync(env, result.matchId, 'chat:message', result.postedMessage);
          }
          return json({ ok: true, handled: result.handled, paymentType: result.paymentType });
        }
        return json({ ok: true, ignored: true });
      }

      if (path === '/api/auth/google' && method === 'POST') {
        try {
          const result: any = await authenticateWithGoogleAndFingerprint({
            access_token: str(b.access_token), device_fingerprint_id: str(b.device_fingerprint_id),
          });
          if (result.deviceChanged) await disconnectOther(env, result.user.ghost_id, result.activeDeviceFp);
          return json({ user: result.user, token: result.token, notice: result.notice, deviceChanged: result.deviceChanged });
        } catch (err: any) {
          return json({ error: errMsg(err, 'Google sign-in failed.') },
            typeof err?.statusCode === 'number' ? err.statusCode : 400);
        }
      }
      if (['/api/auth/signup','/api/auth/signin','/api/auth/forgot-password','/api/auth/init','/api/auth/recover'].includes(path))
        return json({ error: 'Please use Continue with Google to sign in.' }, 410);

      // Everything below requires auth
      const auth = await requireAuth(req, path);
      if (auth instanceof Response) return auth;
      const gid = auth.ghostId;

      if (path === '/api/r2/upload' && method === 'POST') {
        const kind = url.searchParams.get('kind') || 'item';
        if (kind === 'id_document' || kind === 'face_video') return json({ error: 'Unsupported upload kind.' }, 400);
        if (kind === 'chat') return json({ error: 'Chat image uploads are disabled. Send text or a post link instead.' }, 400);
        const buf = Buffer.from(await req.arrayBuffer());
        if (buf.length === 0) return json({ error: 'Binary media file payload is required.' }, 400);
        try {
          return json(await uploadPhotoToCloudflareR2(gid, buf,
            req.headers.get('content-type') || 'image/jpeg', kind === 'avatar' ? 'avatar' : 'item'));
        } catch (err) { return json({ error: errMsg(err, 'Cloudflare R2 upload failed.') }, 400); }
      }

      if (path === '/api/auth/pin' && method === 'POST') {
        const ok = await setGhostUserPin(gid, str(b.pin));
        return ok ? json({ ok: true }) : json({ error: 'PIN must be at least 4 characters.' }, 400);
      }
      if (path === '/api/profile/username' && method === 'POST') {
        try { return json({ user: await updateUserUsername(gid, str(b.username)) }); }
        catch (err) { return json({ error: errMsg(err, 'Failed to update username.') }, 400); }
      }
      if (path === '/api/profile/area' && method === 'POST') { try { return json({ user: await updateUserArea(gid, str(b.area)) }); } catch (err) { return json({ error: errMsg(err, 'Failed to update country.') }, 400); } }
      if (path === '/api/profile/name' && method === 'POST') { try { const user = await updateUserFullName(gid, str(b.full_name), authUserId); return json({ user }); } catch (err) { return json({ error: errMsg(err, 'Failed to update name.') }, 400); } }
      if (path === '/api/profile/avatar' && method === 'POST') {
        try { return json({ user: await updateUserAvatar(gid, typeof b.avatar_url === 'string' ? b.avatar_url : null) }); }
        catch (err) { return json({ error: errMsg(err, 'Failed to update profile avatar.') }, 400); }
      }
      if (path === '/api/profile/accept-terms' && method === 'POST') {
        try { return json({ user: await acceptUserTerms(gid, auth.authUserId) }); }
        catch (err) { return json({ error: errMsg(err, 'Failed to save Terms acceptance.') }, 400); }
      }
      if (path === '/api/profile/location' && method === 'POST') {
        try {
          const result: any = await updateUserLocation(gid, Number(b.latitude), Number(b.longitude));
          for (const mId of result.matchIds) await broadcastMatchSync(env, mId, 'match:updated');
          return json({ user: result.user });
        } catch (err) { return json({ error: errMsg(err, 'Failed to update location.') }, 400); }
      }

      if (path === '/api/me' && method === 'GET') {
        if (await isUserDeviceBanned(gid)) return json({ error: BANNED_DEVICE_MESSAGE }, 403);
        const user = await getUserProfile(gid, auth.authUserId);
        if (!user) return json({ error: 'SWAP user not found.' }, 404);
        const [myItems, followLists] = await Promise.all([getUserItems(gid), getFollowListsForUser(gid)]);
        return json({ user, myItems, followers: followLists.followers, following: followLists.following });
      }
      if (path === '/api/users/live' && method === 'GET') {
        try { return json({ users: await listLiveUsers(gid) }); }
        catch (err) { return json({ error: errMsg(err, 'Failed to fetch live SWAP users.') }, 400); }
      }
      if (seg[1] === 'users' && seg[2] === 'by-swap' && seg[3] && method === 'GET') {
        try {
          const profile = await getPublicProfileBySwapNumber(seg[3], gid);
          return profile ? json({ profile }) : json({ error: 'No trader found with that SWAP Number.' }, 404);
        } catch (err) { return json({ error: errMsg(err, 'Lookup failed.') }, 400); }
      }
      if (seg[1] === 'users' && seg[3] === 'follow' && (method === 'POST' || method === 'DELETE')) {
        try {
          const profile = method === 'POST'
            ? await followUserBySwapNumber(gid, seg[2]) : await unfollowUserBySwapNumber(gid, seg[2]);
          const [user, followLists] = await Promise.all([getUserProfile(gid), getFollowListsForUser(gid)]);
          return json({ profile, user, followers: followLists.followers, following: followLists.following });
        } catch (err) { return json({ error: errMsg(err, 'Could not update follow.') }, 400); }
      }
      if (path === '/api/deck' && method === 'GET') {
        const rawCat = url.searchParams.get('category') || 'All';
        const validCat = rawCat === 'All' || ITEM_CATEGORIES.includes(rawCat as ItemCategory)
          ? (rawCat as ItemCategory | 'All') : 'All';
        return json({ items: await getSwipeDeck(gid, validCat, (url.searchParams.get('q') || '').trim()) });
      }
      if (seg[1] === 'items' && seg[2] && !seg[3] && method === 'GET') {
        try {
          const item = await getItemByIdForViewer(gid, seg[2].trim());
          return item ? json({ item }) : json({ error: 'Item not found.' }, 404);
        } catch (err) { return json({ error: errMsg(err, 'Failed to load item.') }, 400); }
      }
      if (path === '/api/items' && method === 'POST') {
        try {
          const title = str(b.title), size = str(b.size), description = str(b.description), country = str(b.country);
          const category = b.category as ItemCategory, condition = b.condition as ItemCondition;
          const photo_urls = Array.isArray(b.photo_urls)
            ? b.photo_urls.filter((u: unknown): u is string => typeof u === 'string') : [];
          if (!title.trim() || !size.trim() || !description.trim() || !country.trim())
            return json({ error: 'All item fields are required.' }, 400);
          if (!ITEM_CATEGORIES.includes(category)) return json({ error: 'Invalid category.' }, 400);
          if (!ITEM_CONDITIONS.includes(condition)) return json({ error: 'Invalid condition.' }, 400);
          const item = await createItemPost(gid, { title, category, size, condition, description, photo_urls, country });
          return json({ item, user: await getUserProfile(gid) }, 201);
        } catch (err) { return json({ error: errMsg(err, 'Failed to post item.') }, 400); }
      }
      if (seg[1] === 'items' && seg[3] === 'hold' && method === 'PATCH') {
        if (typeof b.held !== 'boolean') return json({ error: 'held boolean is required.' }, 400);
        try { return json(await toggleItemHold(gid, seg[2].trim(), b.held)); }
        catch (err) {
          const m = errMsg(err, 'Could not update hold status.');
          return json({ error: m }, m === 'Unauthorized item access.' ? 403 : m === 'Item not found.' ? 404 : 400);
        }
      }
      if (seg[1] === 'items' && seg[3] === 'swap' && method === 'PATCH') {
        try { return json(await markItemAsSwapped(gid, seg[2].trim())); }
        catch (err) {
          const m = errMsg(err, 'Could not mark item as swapped.');
          return json({ error: m }, m === 'Unauthorized item access.' ? 403 : m === 'Item not found.' ? 404 : 400);
        }
      }
      if (seg[1] === 'items' && seg[2] && !seg[3] && method === 'DELETE') {
        try { return json({ ok: true, ...(await deleteUserItem(gid, seg[2].trim())) }); }
        catch (err) {
          const m = errMsg(err, 'Could not delete item.');
          return json({ error: m }, m === 'Unauthorized item access.' ? 403 : m === 'Item not found.' ? 404 : 400);
        }
      }
      if (path === '/api/swipes' && method === 'POST') {
        const targetItemId = str(b.target_item_id);
        const direction = b.direction === 'like' ? 'like' : b.direction === 'hate' ? 'hate' : null;
        if (!targetItemId || !direction) return json({ error: 'Invalid swipe request.' }, 400);
        try {
          const result: any = await recordSwipe(gid, targetItemId, direction,
            typeof b.offered_item_id === 'string' ? b.offered_item_id : null);
          if (result.matched && result.match) await broadcastMatchSync(env, result.match.id, 'match:created');
          return json(result);
        } catch (err) { return json({ error: errMsg(err, 'Swipe failed.') }, 400); }
      }
      if (path === '/api/likes' && method === 'GET') {
        try { return json(await getIncomingLikes(gid)); }
        catch (err) { return json({ error: errMsg(err, 'Failed to load likes.') }, 400); }
      }
      if (path === '/api/matches' && method === 'GET')
        return json({ matches: await listMatchesForUser(gid) });
      if (path === '/api/chats/direct' && method === 'POST') {
        try {
          const result: any = await createOrGetDirectChatMatch(gid, str(b.target_swap_number));
          if (result.created) await broadcastMatchSync(env, result.match.id, 'match:created');
          return json({ match: result.match });
        } catch (err) { return json({ error: errMsg(err, 'Could not open direct SWAP chat.') }, 400); }
      }
      if (seg[1] === 'matches' && seg[3] === 'read' && method === 'POST') {
        try { return json({ match: await markMatchAsRead(gid, seg[2]) }); }
        catch (err) { return json({ error: errMsg(err, 'Could not mark read.') }, 403); }
      }
      if (seg[1] === 'matches' && seg[3] === 'propose' && method === 'POST') {
        try {
          const match = await proposeSwapForMatch(gid, seg[2]);
          await broadcastMatchSync(env, seg[2], 'match:updated');
          return json({ match });
        } catch (err) { return json({ error: errMsg(err, 'Could not propose swap.') }, 400); }
      }
      if (seg[1] === 'matches' && seg[3] === 'messages' && method === 'GET') {
        try { return json({ messages: await getMessagesForMatch(gid, seg[2]) }); }
        catch (err) { return json({ error: errMsg(err, 'Cannot access chat.') }, 403); }
      }
      if (seg[1] === 'matches' && seg[3] === 'messages' && method === 'POST') {
        if (typeof b.image_url === 'string' && b.image_url.trim().length > 0)
          return json({ error: 'Pictures, videos, and files cannot be sent in chat. Use Send Post Link instead.' }, 400);
        try {
          const message = await sendMessageInMatch(gid, seg[2], str(b.body),
            typeof b.shared_item_id === 'string' ? b.shared_item_id : null);
          await broadcastMatchSync(env, seg[2], 'chat:message', message);
          return json({ message }, 201);
        } catch (err) { return json({ error: errMsg(err, 'Failed to send message.') }, 400); }
      }
      if (seg[1] === 'matches' && seg[3] === 'paystack' && seg[4] === 'init' && method === 'POST') {
        try { return json(await initSwapTollCheckout(gid, seg[2], auth.authUserId)); }
        catch (err) { return json({ error: errMsg(err, 'Could not initialize Paystack checkout.') }, 400); }
      }
      if (seg[1] === 'matches' && seg[3] === 'paystack' && seg[4] === 'verify' && method === 'POST') {
        try {
          const result: any = await completeSwapTollPayment(gid, seg[2],
            typeof b.reference === 'string' ? b.reference : undefined, { authUserId: auth.authUserId });
          await broadcastMatchSync(env, seg[2], 'match:updated');
          if (result.postedMessage) await broadcastMatchSync(env, seg[2], 'chat:message', result.postedMessage);
          return json({ match: result.match, tollMessage: result.tollMessage });
        } catch (err) { return json({ error: errMsg(err, 'Paystack verification failed.') }, 400); }
      }
      if (seg[1] === 'matches' && seg[3] === 'pay-protect' && method === 'POST') {
        try {
          const result = await paySwapProtectForMatch(gid, seg[2], auth.authUserId);
          await broadcastMatchSync(env, seg[2], 'match:updated');
          return json(result);
        } catch (err) { return json({ error: errMsg(err, 'SWAP payment failed.') }, 400); }
      }
      if (seg[1] === 'matches' && seg[3] === 'ship' && method === 'POST') {
        try {
          const match = await markShippedForMatch(gid, seg[2]);
          await broadcastMatchSync(env, seg[2], 'match:updated');
          return json({ match });
        } catch (err) { return json({ error: errMsg(err, 'Could not mark shipped.') }, 400); }
      }
      if (seg[1] === 'matches' && seg[3] === 'receive' && method === 'POST') {
        try {
          const match = await markReceivedForMatch(gid, seg[2]);
          await broadcastMatchSync(env, seg[2], 'match:updated');
          return json({ match });
        } catch (err) { return json({ error: errMsg(err, 'Could not confirm receipt.') }, 400); }
      }
      if (seg[1] === 'matches' && seg[3] === 'claim-timeout' && method === 'POST') {
        try {
          const match = await claimSevenDayTimeout(gid, seg[2]);
          await broadcastMatchSync(env, seg[2], 'match:updated');
          return json({ match });
        } catch (err) { return json({ error: errMsg(err, 'Timeout claim unavailable.') }, 400); }
      }
      if (seg[1] === 'matches' && seg[3] === 'dispute' && method === 'POST') {
        try {
          const match = await reportMatchDispute(gid, seg[2], str(b.reason));
          await broadcastMatchSync(env, seg[2], 'match:updated');
          return json({ match });
        } catch (err) { return json({ error: errMsg(err, 'Could not submit dispute.') }, 400); }
      }
      if (path === '/api/payments/status' && method === 'GET') {
        try { return json(await getUserPaymentStatus(gid, auth.authUserId)); }
        catch (err) { return json({ error: errMsg(err, 'Could not fetch payment status.') }, 400); }
      }
      if (path === '/api/vip/start-checkout' && method === 'POST') {
        const plan: VipPlan = b.plan === 'weekly' ? 'weekly' : 'monthly';
        return json(startVipCheckout(gid, plan));
      }
      if (path === '/api/vip/upgrade' && method === 'POST') {
        try {
          const plan: VipPlan = b.plan === 'weekly' ? 'weekly' : 'monthly';
          return json(await upgradeUserToVip(gid, {
            plan, checkoutToken: str(b.checkoutToken),
            reference: typeof b.reference === 'string' ? b.reference : undefined,
            authUserId: auth.authUserId,
          }));
        } catch (err) { return json({ error: errMsg(err, 'VIP upgrade failed.') }, 400); }
      }

      return json({ error: 'Not found.' }, 404);
    } catch (err) {
      console.error('Worker error:', err);
      return json({ error: errMsg(err, 'Server error.') }, 500);
    }
  },
};
