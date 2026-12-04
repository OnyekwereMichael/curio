import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './superbase';

/**
 * Voice chat for a game room: peer-to-peer audio over WebRTC, one connection per pair of players (a full mesh).
 * Audio never touches our servers. Supabase Realtime is used only to swap the connection handshakes (signalling) and to
 * know who is in voice (presence). Everything here is opt-in: nothing starts until the player taps "Join voice", and
 * a failure in voice can never affect the game itself.
 *
 * Networks: STUN servers (free, public) cover most home/Wi-Fi connections. Some mobile networks block direct
 * connections, and for those a TURN relay is needed. Set VITE_TURN_URL / VITE_TURN_USERNAME / VITE_TURN_CREDENTIAL to enable one.
 */

const STUN: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];

function iceServers(): RTCIceServer[] {
  const env = import.meta.env as Record<string, string | undefined>;
  if (env.VITE_TURN_URL) {
    return [...STUN, { urls: env.VITE_TURN_URL.split(','), username: env.VITE_TURN_USERNAME, credential: env.VITE_TURN_CREDENTIAL }];
  }
  // The old free public relay (openrelay.metered.ca) no longer exists: its DNS now points at a dead address, so it was
  // useless. Relay servers now come from the get-turn-credentials edge function (see loadRelays).
  return STUN;
}

/** Fetches relay (TURN) servers from our edge function; cached for the session. Falls back to STUN-only. */
let relayCache: Promise<RTCIceServer[]> | null = null;
function loadRelays(): Promise<RTCIceServer[]> {
  if (!relayCache) {
    relayCache = supabase.functions
      .invoke('get-turn-credentials')
      .then(({ data, error }) => {
        const list = (data as { iceServers?: RTCIceServer | RTCIceServer[] } | null)?.iceServers;
        if (error || !list) throw error ?? new Error('no ice servers');
        return Array.isArray(list) ? list : [list];
      })
      .catch((e) => {
        console.warn('[voice] no TURN relay available', e);
        relayCache = null;
        return [] as RTCIceServer[];
      });
  }
  return relayCache;
}

type Signal =
  | { from: string; to: string; kind: 'offer' | 'answer'; sdp: RTCSessionDescriptionInit }
  | { from: string; to: string; kind: 'ice'; candidate: RTCIceCandidateInit }
  | { from: string; to: string; kind: 'redial' };

interface Peer {
  pc: RTCPeerConnection;
  pendingIce: RTCIceCandidateInit[];
  audio: HTMLAudioElement;
  stopMeter?: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

export interface VoiceSnapshot {
  joined: boolean;
  /** Mic is open (only meaningful once joined). */
  micOn: boolean;
  /** The player joined without a microphone (blocked or missing): they can hear but not speak. */
  listenOnly: boolean;
  joining: boolean;
  error: string | null;
  /** Everyone currently in voice (including me). */
  inVoice: string[];
  /** Players whose audio is connected to me right now. */
  connected: string[];
  speaking: string[];
  debug: string[];
}

const EMPTY: VoiceSnapshot = { joined: false, micOn: false, listenOnly: false, joining: false, error: null, inVoice: [], connected: [], speaking: [], debug: [] };

export class FofVoice {
  private channel: RealtimeChannel | null = null;
  private stream: MediaStream | null = null;
  private peers = new Map<string, Peer>();
  private audioCtx: AudioContext | null = null;
  private speakingSet = new Set<string>();
  private meters = new Map<string, () => boolean>();
  private meterTimer: ReturnType<typeof setInterval> | null = null;
  private snap: VoiceSnapshot = EMPTY;
  private gen = 0; // bumps on every join/leave so late async callbacks can tell they are stale

  private roomId: string;
  private userId: string;
  private onChange: (s: VoiceSnapshot) => void;

  constructor(roomId: string, userId: string, onChange: (s: VoiceSnapshot) => void) {
    this.roomId = roomId;
    this.userId = userId;
    this.onChange = onChange;
  }

  private set(patch: Partial<VoiceSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.onChange(this.snap);
  }

  private publishPeers() {
    const connected = [...this.peers.entries()]
      .filter(([, p]) => p.pc.connectionState === 'connected' || p.pc.iceConnectionState === 'connected' || p.pc.iceConnectionState === 'completed')
      .map(([id]) => id);
    this.set({ connected });
  }

  /** Short rolling log, shown on screen with ?voicedebug=1 so connection problems can be diagnosed on phones. */
  private log(msg: string) {
    console.info('[voice]', msg);
    this.set({ debug: [...this.snap.debug, msg].slice(-14) });
  }

  private pool: HTMLAudioElement[] = [];
  private relays: RTCIceServer[] = [];

  private unlockAudio() {
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor && !this.audioCtx) this.audioCtx = new Ctor();
      if (this.audioCtx) void this.audioCtx.resume().catch(() => {});
    } catch {
      // ignore
    }
    const silent = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
    while (this.pool.length < 8) {
      const a = new Audio();
      a.setAttribute('playsinline', 'true');
      a.style.display = 'none';
      document.body.appendChild(a);
      a.src = silent;
      void a.play().catch(() => {});
      this.pool.push(a);
    }
  }

  /** Joins the voice chat. Asks for the microphone; if that is refused, joins as a listener. */
  async join(): Promise<void> {
    if (this.snap.joined || this.snap.joining) return;
    const gen = ++this.gen;
    this.set({ joining: true, error: null });

    // iOS/Safari only allows sound that was unlocked INSIDE the tap. So, before any await, unlock the audio engine and
    // a small pool of <audio> elements; remote players' audio is later played through these already-unlocked elements.
    this.unlockAudio();
    const relaysReady = loadRelays().then((r) => {
      this.relays = r;
      this.log(r.length ? 'relay ready' : 'NO relay (cross-network may fail)');
    });

    let listenOnly = false;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      listenOnly = true; // permission denied / no microphone: still let them hear everyone
    }
    if (gen !== this.gen) {
      this.stopStream();
      return;
    }

    try {
      if (this.audioCtx?.state === 'suspended') void this.audioCtx.resume();
      if (this.stream && this.audioCtx) this.addMeter(this.userId, this.stream, true);

      const channel = supabase.channel(`fof-voice:${this.roomId}`, { config: { presence: { key: this.userId }, broadcast: { self: false } } });
      this.channel = channel;
      channel
        .on('broadcast', { event: 'sig' }, ({ payload }) => void this.onSignal(payload as Signal))
        .on('broadcast', { event: 'hostmute' }, ({ payload }) => this.onHostMute(payload as { from: string; to: string | 'all' }))
        .on('presence', { event: 'sync' }, () => this.syncPresence())
        .on('presence', { event: 'leave' }, ({ key }) => this.dropPeer(String(key)));

      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('timeout')), 10000);
        channel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            clearTimeout(t);
            resolve();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            clearTimeout(t);
            reject(new Error(status));
          }
        });
      });
      if (gen !== this.gen) return;
      await relaysReady; // have relay servers before the first call is made
      if (gen !== this.gen) return;
      await channel.track({ at: Date.now() });
      this.meterTimer = setInterval(() => this.pollMeters(), 150);
      this.set({ joined: true, joining: false, micOn: !!this.stream, listenOnly });
      this.syncPresence();
    } catch (e) {
      console.warn('voice join failed', e);
      this.leave();
      this.set({ error: 'Could not connect voice chat. Check your connection and try again.' });
    }
  }

  /** The room host (set by the page). Only mute orders that come from the host are obeyed. */
  hostId: string | null = null;

  private onHostMute(p: { from: string; to: string | 'all' }) {
    if (!p || !this.hostId || p.from !== this.hostId || p.from === this.userId) return;
    if (p.to !== 'all' && p.to !== this.userId) return;
    if (!this.stream || !this.snap.micOn) return;
    this.setMic(false);
    this.set({ error: 'The host muted your microphone.' });
  }

  /** Host only: mute one player's microphone, or everyone's. They can unmute themselves again. */
  muteOthers(to: string | 'all') {
    if (this.userId !== this.hostId) return;
    void this.channel?.send({ type: 'broadcast', event: 'hostmute', payload: { from: this.userId, to } });
  }

  setMic(on: boolean) {
    if (!this.stream) return;
    this.stream.getAudioTracks().forEach((t) => (t.enabled = on));
    this.set({ micOn: on });
  }

  leave() {
    this.gen++;
    if (this.meterTimer) clearInterval(this.meterTimer);
    this.meterTimer = null;
    for (const id of [...this.peers.keys()]) this.dropPeer(id);
    this.meters.clear();
    this.speakingSet.clear();
    if (this.channel) {
      void this.channel.untrack();
      void supabase.removeChannel(this.channel);
      this.channel = null;
    }
    this.stopStream();
    for (const a of this.pool) {
      a.pause();
      a.srcObject = null;
      a.remove();
    }
    this.pool = [];
    void this.audioCtx?.close().catch(() => {});
    this.audioCtx = null;
    this.snap = EMPTY;
    this.onChange(this.snap);
  }

  // ───────── who is in voice, and who calls whom ─────────
  private syncPresence() {
    if (!this.channel) return;
    const ids = Object.keys(this.channel.presenceState());
    this.set({ inVoice: ids });
    for (const id of ids) {
      // Exactly one side of each pair makes the offer (the smaller id), so the two never collide.
      if (id !== this.userId && !this.peers.has(id) && this.userId < id) void this.call(id);
    }
    for (const id of [...this.peers.keys()]) if (!ids.includes(id)) this.dropPeer(id);
  }

  private createPeer(peerId: string): Peer {
    const pc = new RTCPeerConnection({ iceServers: [...iceServers(), ...this.relays] });
    let audio = this.pool.pop();
    if (!audio) {
      audio = new Audio();
      audio.setAttribute('playsinline', 'true');
      audio.style.display = 'none';
      document.body.appendChild(audio);
    }
    audio.autoplay = true;
    audio.removeAttribute('src');
    this.log(`peer ${peerId.slice(0, 4)} created`);
    const peer: Peer = { pc, pendingIce: [], audio };
    this.peers.set(peerId, peer);

    const mic = this.stream?.getAudioTracks()[0];
    if (mic && this.stream) pc.addTrack(mic, this.stream);
    else pc.addTransceiver('audio', { direction: 'recvonly' });

    pc.onicecandidate = (e) => {
      if (e.candidate) this.send({ from: this.userId, to: peerId, kind: 'ice', candidate: e.candidate.toJSON() });
    };
    pc.oniceconnectionstatechange = () => {
      this.log(`ice ${peerId.slice(0, 4)}: ${pc.iceConnectionState}`);
      this.publishPeers();
    };
    pc.ontrack = (e) => {
      this.log(`got audio from ${peerId.slice(0, 4)}`);
      const remote = e.streams[0] ?? new MediaStream([e.track]);
      audio.srcObject = remote;
      this.playAudio(audio);
      // Skip the "who is talking" meter for remote audio on iOS: routing remote streams through WebAudio there can mute playback.
      const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (this.audioCtx && !ios) this.addMeter(peerId, remote, false);
    };
    pc.onconnectionstatechange = () => {
      this.log(`conn ${peerId.slice(0, 4)}: ${pc.connectionState}`);
      this.publishPeers();
      if (pc.connectionState === 'connected') {
        if (peer.timer) clearTimeout(peer.timer);
        peer.timer = undefined;
        this.playAudio(audio);
      } else if (pc.connectionState === 'failed') {
        this.retryPeer(peerId, pc);
      } else if (pc.connectionState === 'disconnected') {
        if (peer.timer) clearTimeout(peer.timer);
        peer.timer = setTimeout(() => this.retryPeer(peerId, pc), 4000);
      }
    };
    // Never stay stuck on "connecting": if nothing connects in 15s, start over.
    peer.timer = setTimeout(() => this.retryPeer(peerId, pc), 15000);
    return peer;
  }

  /** Tears down a stuck/failed connection and redials (the smaller id dials; the other asks it to). */
  private retryPeer(peerId: string, pc: RTCPeerConnection) {
    const cur = this.peers.get(peerId);
    if (!cur || cur.pc !== pc || pc.connectionState === 'connected' || !this.channel) return;
    const inPresence = Object.keys(this.channel.presenceState()).includes(peerId);
    this.dropPeer(peerId);
    if (!inPresence) return;
    if (this.userId < peerId) void this.call(peerId);
    else this.send({ from: this.userId, to: peerId, kind: 'redial' });
  }

  /** Plays a remote stream; if the browser blocks autoplay, retries on the next tap/click. */
  private playAudio(audio: HTMLAudioElement) {
    if (this.audioCtx?.state === 'suspended') void this.audioCtx.resume().catch(() => {});
    audio.play().then(() => this.log('audio playing'), (err) => {
      this.log(`audio blocked: ${err?.name ?? 'error'} (tap the screen)`);
      const retry = () => {
        if (this.audioCtx?.state === 'suspended') void this.audioCtx.resume().catch(() => {});
        void audio.play().catch(() => {});
      };
      // iOS counts click/touchend (not pointerdown) as a gesture that may start sound.
      for (const ev of ['click', 'touchend', 'keydown']) document.addEventListener(ev, retry, { once: true });
    });
  }

  private async call(peerId: string) {
    const peer = this.createPeer(peerId);
    try {
      const offer = await peer.pc.createOffer();
      await peer.pc.setLocalDescription(offer);
      this.send({ from: this.userId, to: peerId, kind: 'offer', sdp: offer });
    } catch (e) {
      console.warn('voice offer failed', e);
      this.dropPeer(peerId);
    }
  }

  private async onSignal(sig: Signal) {
    if (!sig || sig.to !== this.userId || sig.from === this.userId) return;
    if (sig.kind !== 'ice') this.log(`got ${sig.kind} from ${sig.from.slice(0, 4)}`);
    try {
      if (sig.kind === 'redial') {
        if (this.userId < sig.from) {
          this.dropPeer(sig.from);
          await this.call(sig.from);
        }
      } else if (sig.kind === 'offer') {
        this.dropPeer(sig.from); // a fresh offer replaces any stale connection
        const peer = this.createPeer(sig.from);
        await peer.pc.setRemoteDescription(sig.sdp);
        await this.flushIce(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        this.send({ from: this.userId, to: sig.from, kind: 'answer', sdp: answer });
      } else if (sig.kind === 'answer') {
        const peer = this.peers.get(sig.from);
        if (!peer || peer.pc.signalingState !== 'have-local-offer') return;
        await peer.pc.setRemoteDescription(sig.sdp);
        await this.flushIce(peer);
      } else if (sig.kind === 'ice') {
        const peer = this.peers.get(sig.from);
        if (!peer) return;
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(sig.candidate);
        else peer.pendingIce.push(sig.candidate); // arrived before the offer/answer: hold it
      }
    } catch (e) {
      console.warn('voice signal failed', e);
    }
  }

  private async flushIce(peer: Peer) {
    for (const c of peer.pendingIce.splice(0)) await peer.pc.addIceCandidate(c).catch(() => {});
  }

  private send(sig: Signal) {
    if (sig.kind !== 'ice') this.log(`sent ${sig.kind} to ${sig.to.slice(0, 4)}`);
    void this.channel?.send({ type: 'broadcast', event: 'sig', payload: sig });
  }

  private dropPeer(id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    this.meters.delete(id);
    this.speakingSet.delete(id);
    if (peer.timer) clearTimeout(peer.timer);
    peer.pc.onconnectionstatechange = null;
    peer.pc.close();
    peer.audio.srcObject = null;
    this.pool.push(peer.audio); // keep the unlocked element for the next player
    this.publishPeers();
  }

  private stopStream() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  // ───────── "who is talking" indicator ─────────
  private addMeter(id: string, stream: MediaStream, isMe: boolean) {
    if (!this.audioCtx) return;
    try {
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 512;
      this.audioCtx.createMediaStreamSource(stream).connect(analyser); // analyser is not connected to the speakers: no echo
      const data = new Uint8Array(analyser.fftSize);
      this.meters.set(id, () => {
        if (isMe && !this.snap.micOn) return false;
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
        return peak > 10;
      });
    } catch {
      // metering is cosmetic; never let it break audio
    }
  }

  private pollMeters() {
    let changed = false;
    for (const [id, isLoud] of this.meters) {
      const loud = isLoud();
      if (loud !== this.speakingSet.has(id)) {
        if (loud) this.speakingSet.add(id);
        else this.speakingSet.delete(id);
        changed = true;
      }
    }
    if (changed) this.set({ speaking: [...this.speakingSet] });
  }
}

/** React wrapper: one voice session per room, cleaned up when the page closes. */
export function useFofVoice(roomId: string | null, userId: string | undefined, hostId?: string | null) {
  const [state, setState] = useState<VoiceSnapshot>(EMPTY);
  const voice = useRef<FofVoice | null>(null);

  useEffect(() => {
    if (!roomId || !userId) return;
    const v = new FofVoice(roomId, userId, setState);
    voice.current = v;
    return () => {
      v.leave();
      voice.current = null;
    };
  }, [roomId, userId]);

  useEffect(() => {
    if (voice.current) voice.current.hostId = hostId ?? null;
  }, [hostId, roomId, userId]);

  const muteOthers = useCallback((to: string | 'all') => voice.current?.muteOthers(to), []);
  const join = useCallback(() => void voice.current?.join(), []);
  const leave = useCallback(() => voice.current?.leave(), []);
  const setMic = useCallback((on: boolean) => voice.current?.setMic(on), []);
  return { voice: state, join, leave, setMic, muteOthers };
}
