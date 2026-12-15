import type { GameRecord } from '../engine/record';
import type { Action } from '../engine/types';

export const ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

export type Message =
  | { t: 'hello'; name: string }
  | { t: 'start'; record: GameRecord; guests: number[] }
  | { t: 'act'; i: number; a: Action; c: string };

/** Chrome caps a data-channel message at 256 KiB, and a game record with its snapshot can exceed that. */
const CHUNK = 16000;

function supported() {
  if (typeof RTCPeerConnection === 'undefined' || typeof CompressionStream === 'undefined' || typeof DecompressionStream === 'undefined')
    throw new Error('This browser cannot play online: it needs WebRTC and compression streams (a current Chrome, Edge, Firefox or Safari).');
}

async function pack(desc: RTCSessionDescription): Promise<string> {
  const json = JSON.stringify({ type: desc.type, sdp: desc.sdp });
  const bytes = new Uint8Array(await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function decode(code: string): Promise<RTCSessionDescriptionInit> {
  const bin = atob(code.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'));
  const text = await new Response(new Blob([Uint8Array.from(bin, (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate'))).text();
  return JSON.parse(text) as RTCSessionDescriptionInit;
}

async function unpack(code: string, type: 'offer' | 'answer'): Promise<RTCSessionDescriptionInit> {
  const desc = await decode(code).catch(() => null);
  if (desc?.type === type && typeof desc.sdp === 'string') return { type, sdp: desc.sdp };
  throw new Error(type === 'offer' ? "That doesn't look like an invite code from the host." : "That doesn't look like an answer code from the guest.");
}

/** A blocked or slow STUN server can hold ICE gathering open for a long time, so the code goes out with the candidates found within 4 s. */
function gathered(pc: RTCPeerConnection): Promise<void> {
  return new Promise((done) => {
    if (pc.iceGatheringState === 'complete') return done();
    pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && done());
    window.setTimeout(done, 4000);
  });
}

export class Link {
  private pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  private dc: RTCDataChannel | null = null;
  private buf = '';
  private closed = false;
  onOpen = () => {};
  onMessage = (_m: Message) => {};
  onClose = () => {};

  private constructor() {
    this.pc.addEventListener('connectionstatechange', () => this.pc.connectionState === 'failed' && this.lost());
  }

  static async host(): Promise<{ link: Link; code: string }> {
    supported();
    const link = new Link();
    link.wire(link.pc.createDataChannel('hexmoor'));
    await link.pc.setLocalDescription(await link.pc.createOffer());
    await gathered(link.pc);
    return { link, code: await pack(link.pc.localDescription!) };
  }

  static async join(offer: string): Promise<{ link: Link; code: string }> {
    supported();
    const desc = await unpack(offer, 'offer');
    const link = new Link();
    link.pc.addEventListener('datachannel', (e) => link.wire(e.channel));
    try {
      await link.pc.setRemoteDescription(desc);
      await link.pc.setLocalDescription(await link.pc.createAnswer());
      await gathered(link.pc);
      return { link, code: await pack(link.pc.localDescription!) };
    } catch (e) {
      link.close();
      throw e;
    }
  }

  async accept(answer: string) {
    await this.pc.setRemoteDescription(await unpack(answer, 'answer'));
  }

  send(m: Message) {
    if (this.dc?.readyState !== 'open') return;
    const s = JSON.stringify(m);
    for (let i = 0; i < s.length; i += CHUNK) this.dc.send((i + CHUNK < s.length ? '+' : '.') + s.slice(i, i + CHUNK));
  }

  close() {
    this.closed = true;
    this.dc?.close();
    this.pc.close();
  }

  private wire(dc: RTCDataChannel) {
    this.dc = dc;
    dc.addEventListener('open', () => this.onOpen());
    dc.addEventListener('close', () => this.lost());
    dc.addEventListener('message', (e) => {
      const frame = String(e.data);
      this.buf += frame.slice(1);
      if (frame[0] !== '.') return;
      const text = this.buf;
      this.buf = '';
      try {
        this.onMessage(JSON.parse(text) as Message);
      } catch (err) {
        console.error(err);
      }
    });
  }

  private lost() {
    if (this.closed) return;
    this.closed = true;
    this.onClose();
  }
}
