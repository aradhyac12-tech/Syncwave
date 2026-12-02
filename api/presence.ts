/**
 * POST /api/presence: "I am here" for hosts and devices on the same network. See shared/rendezvous.ts. Presence only: no audio, no accounts, nothing kept beyond ~30 s.
 * GET /api/presence: setup check (which storage is in use and whether it works).
 */
import { handle, health, memoryStore, pickStore, type Req } from './_lib.js';

let picked: ReturnType<typeof pickStore> | undefined, spare: ReturnType<typeof memoryStore> | undefined;
export default async function handler(req: Req, res: { status(n: number): unknown; setHeader(k: string, v: string): void; send(b: string): void; end(): void }) {
  picked ??= pickStore(process.env); spare ??= memoryStore();
  const salt = process.env.PRESENCE_SALT ?? '';
  const out = req.method === 'GET' ? await health(req, picked, salt) : await handle(req, picked.store, salt, Date.now(), picked.kind === 'memory' ? undefined : spare);
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.status(out.status); if (out.body) res.send(out.body); else res.end();
}
