// Direct browser-to-browser connections (WebRTC). Two ways to meet: a short code, looked up through a PeerJS server
// (the free public one unless you name your own), or by sending each other two blocks of text, with no server at all.
// Once connected, everything goes straight between the players.
import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';

export interface Link {
  readonly name: string;
  /** Arrives, in order. */
  send(m: object): void;
  /** Big things, sent after everything before them. */
  blob(tag: string, b: Uint8Array): void;
  /** May get lost: for what is out of date a moment later anyway. */
  fast(b: Uint8Array): void;
  onMessage: (m: Record<string, unknown>) => void; onBlob: (tag: string, b: Uint8Array) => void; onFast: (b: Uint8Array) => void; onClose: () => void;
  close(): void;
}
const CHUNK = 16000, MAX_BLOB = 80 * 1024 * 1024, MAX_TEXT = 200_000;

/** Both ends open the same two channels by number, so nothing has to be announced. */
class RtcLink implements Link {
  readonly name: string; private pc: RTCPeerConnection; private sure: RTCDataChannel; private loose: RTCDataChannel; private closed = false; private queue: (string | ArrayBuffer)[] = []; private incoming: { tag: string; size: number; got: number; parts: Uint8Array[] } | null = null;
  onMessage: Link['onMessage'] = () => {}; onBlob: Link['onBlob'] = () => {}; onFast: Link['onFast'] = () => {}; onClose: Link['onClose'] = () => {}; onOpen: () => void = () => {};
  private extra: (() => void) | undefined;
  constructor(pc: RTCPeerConnection, name: string, extra?: () => void) {
    this.pc = pc; this.name = name; this.extra = extra;
    this.sure = pc.createDataChannel('ol', { negotiated: true, id: 100 }); this.loose = pc.createDataChannel('ol-fast', { negotiated: true, id: 101, ordered: false, maxRetransmits: 0 });
    for (const c of [this.sure, this.loose]) { c.binaryType = 'arraybuffer'; c.onclose = () => this.close(); c.onopen = () => { if (this.sure.readyState === 'open' && this.loose.readyState === 'open') { this.pump(); this.onOpen(); } }; }
    this.sure.bufferedAmountLowThreshold = 256 * 1024; this.sure.onbufferedamountlow = () => this.pump();
    this.sure.onmessage = (e) => { try { this.take(e.data); } catch (err) { console.warn('Bad message', err); } };
    this.loose.onmessage = (e) => { if (e.data instanceof ArrayBuffer && e.data.byteLength < 60000) this.onFast(new Uint8Array(e.data)); };
    pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.close(); });
  }
  get open() { return this.sure.readyState === 'open' && this.loose.readyState === 'open'; }
  private take(d: string | ArrayBuffer) {
    if (typeof d === 'string') {
      if (d.length > MAX_TEXT) return; const m = JSON.parse(d); if (!m || typeof m !== 'object') return;
      if (m.t === '#blob') { const size = Number(m.size); if (size > 0 && size <= MAX_BLOB) this.incoming = { tag: String(m.tag), size, got: 0, parts: [] }; return; } this.onMessage(m); return;
    }
    const b = this.incoming; if (!b) return; const p = new Uint8Array(d); b.parts.push(p); b.got += p.length; if (b.got < b.size) return;
    this.incoming = null; if (b.got !== b.size) return; const all = new Uint8Array(b.size); let o = 0; for (const q of b.parts) { all.set(q, o); o += q.length; } this.onBlob(b.tag, all);
  }
  private pump() { while (this.queue.length && this.sure.readyState === 'open' && this.sure.bufferedAmount < 1024 * 1024) this.sure.send(this.queue.shift() as string); }
  send(m: object) { this.queue.push(JSON.stringify(m)); this.pump(); }
  blob(tag: string, b: Uint8Array) { this.queue.push(JSON.stringify({ t: '#blob', tag, size: b.length })); for (let i = 0; i < b.length; i += CHUNK) this.queue.push(b.slice(i, i + CHUNK).buffer); this.pump(); }
  fast(b: Uint8Array) { if (this.loose.readyState === 'open' && this.loose.bufferedAmount < 128 * 1024) this.loose.send(b as unknown as ArrayBuffer); }
  close() { if (this.closed) return; this.closed = true; try { this.sure.close(); this.loose.close(); this.pc.close(); this.extra?.(); } catch { /* already gone */ } this.onClose(); }
}
const opened = (l: RtcLink, ms: number) => new Promise<Link>((ok, no) => { const t = setTimeout(() => { l.close(); no(new Error('No direct connection could be made between you. One of your networks may be blocking it.')); }, ms); l.onOpen = () => { clearTimeout(t); ok(l); }; if (l.open) l.onOpen(); });

// ---------------- with a code ----------------
interface PeerConn { peerConnection: RTCPeerConnection; open: boolean; on(e: string, f: (x: unknown) => void): void; close(): void; }
interface PeerLike { on(e: string, f: (x: never) => void): void; connect(id: string, o: object): PeerConn; destroy(): void; disconnected: boolean; destroyed: boolean; reconnect(): void; }
const LIB = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js', SRI = 'sha384-x0YgkOr/3UOZP2CRDxGW9e0Q+2Qjyr3uJrm4xU32Y7ZCNAo7Cc7bjhrZMi/dwczu';
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', PREFIX = 'openleague-v5-';
export const makeCode = () => [...crypto.getRandomValues(new Uint8Array(6))].map((v) => LETTERS[v % LETTERS.length]).join('');
export const cleanCode = (s: string) => { const m = /join=([^&\s]+)/i.exec(s); return (m ? m[1] : s).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12); };

/** Your own PeerJS server: "host:port/path", saved in this browser. */
export function brokerSetting(set?: string): string { try { if (set !== undefined) localStorage.setItem('openleague.broker', set.trim()); return localStorage.getItem('openleague.broker') ?? ''; } catch { return ''; } }
function brokerOptions(): object {
  const b = brokerSetting(); if (!b) return {}; const m = /^(https?:\/\/)?([^:/]+)(?::(\d+))?(\/.*)?$/.exec(b); if (!m) return {}; const local = /^(localhost|127\.|10\.|192\.168\.)/.test(m[2]), secure = m[1] ? m[1] === 'https://' : !local;
  return { host: m[2], port: Number(m[3] ?? (secure ? 443 : 9000)), path: m[4] ?? '/', secure };
}
let lib: Promise<new (id: string | undefined, o: object) => PeerLike> | null = null;
function loadPeer() {
  return (lib ??= new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = LIB; s.integrity = SRI; s.crossOrigin = 'anonymous';
    s.onload = () => ok((window as unknown as { Peer: new (id: string | undefined, o: object) => PeerLike }).Peer); s.onerror = () => { lib = null; no(new Error('The connection library could not be loaded. Check your internet connection.')); }; document.head.append(s);
  }));
}
const why = (e: { type?: string; message?: string }) => ({ 'peer-unavailable': 'No game with that code. Check it, and that your friend still has the game open.', network: 'Could not reach the server that looks up codes.', 'server-error': 'The server that looks up codes is having trouble.', 'browser-incompatible': 'This browser cannot make direct connections.', 'unavailable-id': 'That code is taken' })[e.type ?? ''] ?? `Connection problem: ${e.message ?? e.type}`;
const newPeer = async (id?: string) => {
  const Peer = await loadPeer(); return new Promise<PeerLike>((ok, no) => {
    const p = new Peer(id, { debug: 0, ...brokerOptions() }), t = setTimeout(() => { p.destroy(); no(new Error('Could not reach the server that looks up codes.')); }, 12000);
    p.on('open', () => { clearTimeout(t); ok(p); }); p.on('error', ((e: { type?: string }) => { clearTimeout(t); no(new Error(why(e))); }) as never);
  });
};
export interface Room { code: string; close(): void; }
/** Open a room. `joined` is called for everyone who connects. */
export async function openRoom(joined: (l: Link) => void, lost: (why: string) => void): Promise<Room> {
  const code = makeCode(), p = await newPeer(PREFIX + code); let over = false;
  p.on('connection', ((c: PeerConn) => { c.on('open', () => { opened(new RtcLink(c.peerConnection, 'code', () => c.close()), 15000).then(joined).catch(() => c.close()); }); }) as never);
  // the server is only needed for new people; players already here are not affected
  p.on('disconnected', (() => { if (!over && !p.destroyed) setTimeout(() => { if (!over && !p.destroyed && p.disconnected) p.reconnect(); }, 3000); }) as never);
  p.on('error', ((e: { type?: string }) => { if (!over && e.type !== 'webrtc' && e.type !== 'network') lost(why(e)); }) as never);
  return { code, close() { over = true; p.destroy(); } };
}
export async function joinRoom(code: string): Promise<Link> {
  const p = await newPeer(); return new Promise<Link>((ok, no) => {
    const c = p.connect(PREFIX + cleanCode(code), { reliable: true }), fail = (e: Error) => { clearTimeout(t); p.destroy(); no(e); }, t = setTimeout(() => fail(new Error('No direct connection could be made between you. One of your networks may be blocking it.')), 20000);
    p.on('error', ((e: { type?: string }) => fail(new Error(why(e)))) as never);
    c.on('open', () => { opened(new RtcLink(c.peerConnection, 'code', () => p.destroy()), 15000).then((l) => { clearTimeout(t); ok(l); }, fail); });
  });
}

// ---------------- with text ----------------
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
const b64 = (b: Uint8Array) => { let s = ''; for (const v of b) s += String.fromCharCode(v); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const pack = (kind: 'invite' | 'reply', sdp: string) => `OL-${kind}.${b64(deflateSync(strToU8(sdp), { level: 9 }))}`;
function unpack(kind: 'invite' | 'reply', text: string) {
  const m = /OL-(invite|reply)\.([\w-]+)/.exec(text.replace(/\s+/g, '')); if (!m) throw new Error(`That isn't ${kind === 'invite' ? 'an invite' : 'a reply'}. Copy the whole block of text.`);
  if (m[1] !== kind) throw new Error(kind === 'reply' ? "That's an invite. Paste the reply your friend sent back." : "That's a reply. Paste the invite from the person hosting."); if (m[2].length > 40000) throw new Error('That is far too long.');
  try { return strFromU8(inflateSync(unb64(m[2]))); } catch { throw new Error('Part of the text is missing. Copy the whole block.'); }
}
/** Wait until this side knows its own addresses (or 3 seconds). */
const gathered = (pc: RTCPeerConnection) => new Promise<void>((ok) => { if (pc.iceGatheringState === 'complete') { ok(); return; } const t = setTimeout(ok, 3000); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } }); });
/** Host: text to send, and what to do with the reply. One invite is good for one friend. */
export async function makeInvite(): Promise<{ text: string; accept(reply: string): Promise<Link>; cancel(): void }> {
  const pc = new RTCPeerConnection(ICE), l = new RtcLink(pc, 'text'); await pc.setLocalDescription(await pc.createOffer()); await gathered(pc);
  return { text: pack('invite', pc.localDescription!.sdp), cancel: () => l.close(), async accept(reply) { await pc.setRemoteDescription({ type: 'answer', sdp: unpack('reply', reply) }); return opened(l, 20000); } };
}
/** Guest: turn an invite into a reply to send back. `link` resolves once the host has pasted it. */
export async function answerInvite(invite: string): Promise<{ text: string; link: Promise<Link>; cancel(): void }> {
  const sdp = unpack('invite', invite), pc = new RTCPeerConnection(ICE), l = new RtcLink(pc, 'text'); await pc.setRemoteDescription({ type: 'offer', sdp }); await pc.setLocalDescription(await pc.createAnswer()); await gathered(pc);
  return { text: pack('reply', pc.localDescription!.sdp), link: opened(l, 10 * 60 * 1000), cancel: () => l.close() };
}
