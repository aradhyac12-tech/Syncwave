/**
 * Presence function internals (Vercel serverless, no npm dependencies). Connection purposes only: it stores who is online per network for ~25 s.
 * Storage: Upstash Redis / Vercel KV over its REST API when configured (needed for reliability: serverless instances do not share memory),
 * otherwise an in-memory fallback that works on a single warm instance only and says so (`persistent: false`).
 */
import { createHash } from 'node:crypto';
import { parsePresence, toStored, publicView, mergeEntries, MAX_BODY, PRESENCE_TTL_MS, type StoredEntry, type PresenceOut } from '../src/shared/rendezvous.js';

export interface Store { persistent: boolean; get(key: string): Promise<string | null>; set(key: string, value: string, ttlS: number): Promise<void> }
export function memoryStore(): Store {
  const m = new Map<string, { v: string; exp: number }>();
  return { persistent: false, async get(k) { const e = m.get(k); if (!e || e.exp < Date.now()) { m.delete(k); return null; } return e.v; }, async set(k, v, ttl) { m.set(k, { v, exp: Date.now() + ttl * 1000 }); if (m.size > 5000) for (const [kk, e] of m) if (e.exp < Date.now()) m.delete(kk); } };
}
export function upstashStore(env: Record<string, string | undefined>, fetchFn: typeof fetch = fetch): Store | null {
  const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL, token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN; if (!url || !token) return null;
  const run = async (cmd: (string | number)[]) => { const r = await fetchFn(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(2500) }); if (!r.ok) throw new Error(`store ${r.status}`); return (await r.json()) as { result?: unknown }; };
  return { persistent: true, async get(k) { const j = await run(['GET', k]); return typeof j.result === 'string' ? j.result : null; }, async set(k, v, ttl) { await run(['SET', k, v, 'EX', ttl]); } };
}

/**
 * Supabase (Postgres) storage: used when SUPABASE_URL + SUPABASE_ANON_KEY (or SUPABASE_PUBLISHABLE_KEY) are set and no Redis is.
 * Needs `supabase/presence.sql` run once in the project: the table itself is closed to the key, only the two functions are callable.
 */
export function supabaseStore(env: Record<string, string | undefined>, fetchFn: typeof fetch = fetch): Store | null {
  const url = env.SUPABASE_URL?.trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, ''), key = (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY)?.trim(); if (!url || !key) return null;
  const rpc = async (fn: string, args: object) => {
    // Legacy anon keys are JWTs and also go in Authorization; the newer sb_publishable_ keys are sent as `apikey` only.
    const r = await fetchFn(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(2500) });
    if (!r.ok) throw new Error(`store ${r.status}`); const t = await r.text(); return t ? (JSON.parse(t) as unknown) : null;
  };
  return { persistent: true, async get(k) { const v = await rpc('sw_presence_get', { p_room: k }); return typeof v === 'string' ? v : null; }, async set(k, v, ttl) { await rpc('sw_presence_set', { p_room: k, p_data: v, p_ttl: ttl }); } };
}

export type StorageKind = 'upstash' | 'supabase' | 'memory';
export function pickStore(env: Record<string, string | undefined>, fetchFn: typeof fetch = fetch): { kind: StorageKind; store: Store } {
  const u = upstashStore(env, fetchFn); if (u) return { kind: 'upstash', store: u };
  const s = supabaseStore(env, fetchFn); if (s) return { kind: 'supabase', store: s };
  return { kind: 'memory', store: memoryStore() };
}

/**
 * GET /api/presence: a setup check that can be opened in any browser. `ready` is true only when shared storage answered a real read and write.
 * `network` is a short tag of the group this visitor falls into: the host phone and a receiver must show the same tag to find each other.
 */
export async function health(req: Req, picked: { kind: StorageKind; store: Store }, salt: string): Promise<Res> {
  let ready = false, error: string | undefined;
  if (picked.kind === 'memory') error = 'no shared storage configured';
  else try { const k = roomKey('health-check', salt); await picked.store.set(k, '[]', 5); ready = (await picked.store.get(k)) === '[]'; if (!ready) error = 'storage did not return what was written'; } catch (e) { error = e instanceof Error && /^store \d+$/.test(e.message) ? e.message : 'storage unreachable'; }
  const ip = clientIp(req.headers);
  return reply(200, { ok: true, storage: picked.kind, ready, ...(error ? { error } : {}), ...(ip ? { network: `${ip.includes(':') ? 'IPv6' : 'IPv4'} ${roomKey(ip, salt).slice(-6)}` } : {}) });
}

/** First hop of x-forwarded-for (Vercel sets it). IPv6 is reduced to its /64 so a phone's changing privacy addresses stay in one group. */
export function clientIp(h: Record<string, string | string[] | undefined>): string {
  const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const raw = (pick(h['x-forwarded-for']).split(',')[0] || pick(h['x-real-ip'])).trim();
  if (!raw.includes(':')) return raw.replace(/^::ffff:/i, '');
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(raw); if (v4) return v4[1];
  const [a, b = ''] = raw.split('::'), left = a ? a.split(':') : [], right = b ? b.split(':') : [], fill = raw.includes('::') ? Array(Math.max(0, 8 - left.length - right.length)).fill('0') : [];
  return [...left, ...fill, ...right].slice(0, 4).map((x) => x.toLowerCase().replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
export const roomKey = (ip: string, salt = '') => 'sw:rdv:' + createHash('sha256').update(salt + '|' + ip).digest('hex').slice(0, 32);

export interface Req { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown }
export interface Res { status: number; headers: Record<string, string>; body: string }
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = (status: number, o: unknown): Res => ({ status, headers: { ...CORS, 'Content-Type': 'application/json' }, body: JSON.stringify(o) });

export async function handle(req: Req, store: Store, salt: string, now = Date.now(), fallback?: Store): Promise<Res> {
  if (req.method === 'OPTIONS') return { status: 204, headers: CORS, body: '' };
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'method' });
  let raw = req.body; if (typeof raw === 'string') { if (raw.length > MAX_BODY) return reply(413, { ok: false, error: 'too-large' }); try { raw = JSON.parse(raw); } catch { return reply(400, { ok: false, error: 'bad-json' }); } }
  else if (raw && JSON.stringify(raw).length > MAX_BODY) return reply(413, { ok: false, error: 'too-large' });
  const p = parsePresence(raw); if (!p.ok) return reply(400, { ok: false, error: p.reason });
  const ip = clientIp(req.headers); if (!ip) return reply(400, { ok: false, error: 'no-ip' });
  const key = roomKey(ip, salt), incoming = p.v;
  const exchange = async (st: Store) => {
    const text = await st.get(key); let entries: StoredEntry[] = []; try { const j = text ? JSON.parse(text) : []; if (Array.isArray(j)) entries = j; } catch { /* corrupt: start over */ }
    entries = incoming.leave ? entries.filter((e) => e.id !== incoming.id) : mergeEntries(entries, toStored(incoming, now), now);
    entries = entries.filter((e) => now - e.at <= PRESENCE_TTL_MS);
    await st.set(key, JSON.stringify(entries), Math.ceil(PRESENCE_TTL_MS / 1000) + 5);
    const v = publicView(entries, now, incoming.id), out: PresenceOut = { ok: true, persistent: st.persistent, ...v };
    return reply(200, out);
  };
  try { return await exchange(store); } catch (e) { console.error('presence storage failed:', e instanceof Error ? e.message : 'unknown'); }
  // Shared storage is configured but broken (e.g. the SQL was never run): keep working on this instance and report persistent:false.
  if (fallback) try { return await exchange(fallback); } catch { /* fall through */ }
  return reply(503, { ok: false, error: 'store-unavailable' });
}
