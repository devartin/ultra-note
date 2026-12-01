/**
 * Google account commands (§9.19, §11.3 "Google and calendars"): client config, connect (simulated installed-app
 * OAuth with PKCE — the browser preview never contacts Google), incremental scopes and disconnect / revoke, with
 * Rust's rules: an empty client secret keeps the saved one of the same client, and a disconnect that keeps the
 * calendar events leaves a `kept` record (listed in `kept`, not `accounts`) whose events stay in Calendar.
 */
import { BackendError } from '../../errors';
import type { GoogleFeature } from '../../types';
import type { MockHandlers } from '../ctx';
import { G, gLog, requireOnline, SCOPES, toAccount, type AccountRecord } from '@/features/integrations/mock/googleStore';
import { SAMPLE_CALENDARS } from '@/features/integrations/mock/sampleCalendar';

/** Rust `client_id`: something before `.apps.googleusercontent.com`, letters, digits, `-`, `.`, `_`, ≤ 256. */
const CLIENT_RE = /^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/;

export const handlers: MockHandlers = {
  google_status: (_req, ctx) => {
    const all = G.accounts(ctx)
      .all()
      .sort((a, b) => a.connectedAt - b.connectedAt);
    return {
      clientConfigured: !!G.client(ctx).get('client'),
      accounts: all.filter((a) => !a.kept).map(toAccount),
      kept: all.filter((a) => a.kept).map((a) => ({ accountId: a.id, email: a.email })),
    };
  },

  google_set_client: (req, ctx) => {
    const clientId = (req.clientId ?? '').trim();
    if (clientId.length > 256 || !CLIENT_RE.test(clientId)) throw new BackendError('INVALID', 'That isn’t a Google client ID. It ends in .apps.googleusercontent.com.', { field: 'clientId' });
    if ((req.clientSecret ?? '').length > 256) throw new BackendError('INVALID', 'must be at most 256 characters', { field: 'clientSecret' });
    const secret = (req.clientSecret ?? '').trim();
    // Rust `save_client`: no secret keeps the saved one of the same client; none at all is refused.
    const saved = G.client(ctx).get('client');
    if (!secret && !(saved && saved.clientId === clientId && saved.hasSecret)) {
      const message = saved && saved.clientId !== clientId ? 'Paste this client’s secret too. The saved secret belongs to the client you used before.' : 'Paste the client secret too. Google shows it next to the client ID.';
      throw new BackendError('INVALID', message, { field: 'clientSecret' });
    }
    G.client(ctx).put({ id: 'client', clientId, hasSecret: true, updatedAt: ctx.clock.now() });
  },

  google_connect: async (req, ctx) => {
    if (!G.client(ctx).get('client')) throw new BackendError('INVALID', 'Add your Google client ID first.', { field: 'feature' });
    const feature = req.feature as GoogleFeature;
    if (!SCOPES[feature]) throw new BackendError('INVALID', 'Unknown Google feature', { field: 'feature' });
    // The simulated sign-in is always the same Google identity, so a kept record is taken over (Rust matches the
    // OpenID subject) and its saved events sync on.
    const existing = req.accountId ? G.accounts(ctx).get(req.accountId) : G.accounts(ctx).find((a) => !!a.kept);
    if (req.accountId && !existing) throw new BackendError('NOT_FOUND', 'That Google account isn’t connected any more.');
    ctx.progress(0, 2, 'Waiting for you to finish in your browser');
    requireOnline(ctx);
    await ctx.sleep(1400, ctx.signal);
    ctx.checkCancelled();
    gLog(ctx, 'POST', 'oauth2.googleapis.com', '/token', 200, 1320);
    ctx.progress(1, 2, 'Saving');
    const now = ctx.clock.now();
    const scopes = [...new Set([...(existing?.scopes ?? SCOPES.label), ...SCOPES[feature], ...SCOPES.label])];
    let acct: AccountRecord;
    if (existing) {
      acct = G.accounts(ctx).update(existing.id, (a) => {
        a.scopes = scopes;
        a.status = 'ok';
        delete a.kept;
      });
    } else {
      const n = G.accounts(ctx).size;
      acct = G.accounts(ctx).insert({ id: ctx.id(), email: n ? `alex.${n + 1}@example.com` : 'alex.rivera@example.com', scopes, connectedAt: now, status: 'ok', testing: false });
    }
    if (feature === 'calendar' && !G.calendars(ctx).find((c) => c.accountId === acct.id)) {
      gLog(ctx, 'GET', 'www.googleapis.com', '/calendar/v3/users/me/calendarList', 200, 2840);
      for (const c of SAMPLE_CALENDARS) G.calendars(ctx).insert({ ...c, id: `${acct.id}:${c.calId}`, accountId: acct.id });
      G.sync(ctx).put({ id: acct.id, calendarIds: SAMPLE_CALENDARS.filter((c) => c.selected).map((c) => c.calId), intervalMin: 5 });
    }
    ctx.progress(2, 2, 'Connected');
    return toAccount(acct);
  },

  google_disconnect: (req, ctx) => {
    const acct = G.accounts(ctx).get(req.accountId);
    if (!acct) throw new BackendError('NOT_FOUND', 'That Google account isn’t connected any more.');
    if (req.revoke && !acct.kept) {
      // Rust revokes best effort: offline, the account is still removed from this device.
      if (!ctx.isOffline()) gLog(ctx, 'POST', 'oauth2.googleapis.com', '/revoke', 200, 0);
    }
    // Rust `disconnect_local`: keep the events (and what Calendar needs to show them) unless asked, or nothing to keep.
    const hasEvents = !!G.events(ctx).find((e) => e.accountId === acct.id);
    if (req.deleteCache || acct.kept || !hasEvents) {
      G.accounts(ctx).delete(acct.id);
      G.sync(ctx).delete(acct.id);
      G.calendars(ctx).deleteWhere((c) => c.accountId === acct.id);
      G.events(ctx).deleteWhere((e) => e.accountId === acct.id);
    } else {
      G.accounts(ctx).update(acct.id, (a) => {
        a.kept = true;
        a.scopes = [];
        a.status = 'reauth_required';
      });
    }
    ctx.emit('sync:status', { provider: 'google', state: 'idle' });
  },
};
