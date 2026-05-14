import { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';
import { useToast } from '@/components/ui/toast';

// STUN handles ~70% of public-internet WebRTC calls (standard NATs).
// TURN is the fallback when STUN can't punch through (mobile carriers with
// symmetric NAT, restrictive corporate firewalls). Open Relay is a free
// public TURN service — fine for demos, no SLA. Swap for self-hosted
// Coturn or Twilio for production.
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'turn:openrelay.metered.ca:80',  username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
];

function buildWsUrl(bookingId: string): string {
  const token = localStorage.getItem('hiresphere_token') ?? '';
  // When hosted on Amplify, window.location.host is the Amplify domain which
  // can't proxy WebSocket. Use VITE_API_URL (the CloudFront HTTPS URL) so the
  // WS always goes to the EC2 backend regardless of which host serves the UI.
  // http → ws, https → wss.
  const apiBase = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '');
  const wsBase = apiBase
    ? apiBase.replace(/^http/, 'ws')
    : `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}`;
  return `${wsBase}/api/bookings/signaling?bookingId=${encodeURIComponent(bookingId)}&token=${encodeURIComponent(token)}`;
}

type SessionStatus = 'joining' | 'waiting' | 'connected' | 'ended' | 'error';

export default function LiveSession() {
  const { bookingId } = useParams<{ bookingId: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  // Use a ref for role so WS callbacks always see the current value
  const roleRef = useRef<'host' | 'guest' | null>(null);
  // Buffer ICE candidates that arrive before setRemoteDescription
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);

  const [role, setRole] = useState<'host' | 'guest' | null>(null);
  const [status, setStatus] = useState<SessionStatus>('joining');
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);

  const cleanup = useCallback(() => {
    wsRef.current?.close(1000, 'cleanup');
    wsRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    pendingCandidatesRef.current = [];
  }, []);

  const sendSignal = useCallback((type: string, data: unknown) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type, data: JSON.stringify(data) }));
    }
  }, []);

  // Create RTCPeerConnection — does NOT create an offer (that happens on peer-joined)
  const createPeerConnection = useCallback((stream: MediaStream): RTCPeerConnection => {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pcRef.current = pc;

    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    pc.onicecandidate = (e) => {
      if (e.candidate) sendSignal('candidate', e.candidate);
    };

    pc.ontrack = (e) => {
      if (remoteVideoRef.current && e.streams[0]) {
        remoteVideoRef.current.srcObject = e.streams[0];
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') setStatus('connected');
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') setStatus('ended');
    };

    return pc;
  }, [sendSignal]);

  // Called when the other peer joins — host creates the offer at this point
  const startOffer = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc) return;
    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
      await pc.setLocalDescription(offer);
      sendSignal('offer', offer);
      setStatus('waiting');
    } catch (err) {
      console.error('[WebRTC] failed to create offer', err);
    }
  }, [sendSignal]);

  const handleSignal = useCallback(async (type: string, data: string) => {
    const pc = pcRef.current;
    if (!pc) return;
    try {
      const parsed = JSON.parse(data) as RTCSessionDescriptionInit | RTCIceCandidateInit;
      if (type === 'offer') {
        await pc.setRemoteDescription(new RTCSessionDescription(parsed as RTCSessionDescriptionInit));
        // Flush any candidates that arrived before the remote description
        for (const c of pendingCandidatesRef.current) {
          await pc.addIceCandidate(new RTCIceCandidate(c));
        }
        pendingCandidatesRef.current = [];
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal('answer', answer);
        setStatus('waiting');
      } else if (type === 'answer') {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(parsed as RTCSessionDescriptionInit));
          // Flush any candidates that arrived before the remote description
          for (const c of pendingCandidatesRef.current) {
            await pc.addIceCandidate(new RTCIceCandidate(c));
          }
          pendingCandidatesRef.current = [];
        }
      } else if (type === 'candidate') {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(parsed as RTCIceCandidateInit));
        } else {
          // Remote description not set yet — buffer the candidate
          pendingCandidatesRef.current.push(parsed as RTCIceCandidateInit);
        }
      }
    } catch (err) {
      console.warn('[WebRTC] signal error type=' + type, err);
    }
  }, [sendSignal]);

  useEffect(() => {
    if (!bookingId) return;
    let mounted = true;

    const init = async () => {
      try {
        // 1. Get local media
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (!mounted) { stream.getTracks().forEach((t) => t.stop()); return; }
        localStreamRef.current = stream;
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;

        // 2. Connect to WebSocket signaling
        const ws = new WebSocket(buildWsUrl(bookingId));
        wsRef.current = ws;

        ws.onmessage = (event: MessageEvent<string>) => {
          if (!mounted) return;
          try {
            const msg = JSON.parse(event.data) as {
              type: string;
              role?: 'host' | 'guest';
              data?: string;
            };

            if (msg.type === 'joined') {
              // Server assigned our role — set up peer connection and wait
              const sessionRole = msg.role!;
              roleRef.current = sessionRole;
              setRole(sessionRole);
              createPeerConnection(stream);
              setStatus('waiting');

            } else if (msg.type === 'peer-joined') {
              // Other peer connected — host creates the offer now (guest is ready)
              if (roleRef.current === 'host') void startOffer();

            } else if (msg.type === 'peer-left' || msg.type === 'ended') {
              setStatus('ended');

            } else if (msg.type === 'offer' || msg.type === 'answer' || msg.type === 'candidate') {
              void handleSignal(msg.type, msg.data ?? '{}');
            }
          } catch {
            // ignore malformed messages
          }
        };

        ws.onerror = (e) => {
          console.error('[LiveSession] WebSocket error', e);
          if (mounted) setStatus('error');
        };
        ws.onclose = (e) => {
          console.warn('[LiveSession] WebSocket closed', { code: e.code, reason: e.reason });
          if (mounted && e.code !== 1000) {
            // If we never left 'joining', this was a connection failure — show error screen
            setStatus((prev) => prev === 'joining' ? 'error' : 'ended');
          }
        };

      } catch (err) {
        console.error('[LiveSession] init error', err);
        if (mounted) setStatus('error');
      }
    };

    void init();
    return () => { mounted = false; cleanup(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingId]);

  const toggleMic = () => {
    localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !micOn; });
    setMicOn((v) => !v);
  };

  const toggleCam = () => {
    localStreamRef.current?.getVideoTracks().forEach((t) => { t.enabled = !camOn; });
    setCamOn((v) => !v);
  };

  const endSession = () => {
    wsRef.current?.send(JSON.stringify({ type: 'ended' }));
    cleanup();
    setStatus('ended');
    toast('Session ended.', 'success');
    navigate('/bookings');
  };

  if (status === 'error') {
    return (
      <div className="max-w-[700px] mx-auto py-12 px-6">
        <Alert variant="destructive">
          Could not access camera/microphone or connect to session. Check media permissions and try again.
        </Alert>
        <Button className="mt-4" onClick={() => navigate('/bookings')}>Back to Bookings</Button>
      </div>
    );
  }

  if (status === 'ended') {
    return (
      <div className="max-w-[700px] mx-auto py-12 px-6 text-center">
        <div className="text-5xl mb-4">👋</div>
        <h2 className="text-xl font-bold mb-2">Session Ended</h2>
        <p className="text-slate-500 mb-6">The live interview session has ended.</p>
        <Button onClick={() => navigate('/bookings')}>Back to Bookings</Button>
      </div>
    );
  }

  const statusLabel =
    status === 'connected' ? 'Live Session' :
    status === 'joining'   ? 'Joining...' :
    role === 'host'        ? 'Waiting for participant...' :
                             'Connecting...';

  return (
    <div className="flex flex-col h-screen bg-slate-900">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-3 bg-slate-800 border-b border-slate-700">
        <div className="text-white font-bold text-sm flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${status === 'connected' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400 animate-pulse'}`} />
          {statusLabel}
        </div>
        <div className="text-slate-400 text-xs">Booking: {bookingId?.slice(0, 8)}…</div>
      </div>

      {/* Video area */}
      <div className="flex-1 flex items-center justify-center gap-4 p-4 overflow-hidden relative">
        {/* Remote video */}
        <div className="relative flex-1 max-w-[700px] aspect-video bg-slate-800 rounded-2xl overflow-hidden border border-slate-700">
          <video ref={remoteVideoRef} autoPlay playsInline className="w-full h-full object-cover" />
          {status !== 'connected' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400">
              <div className="w-8 h-8 border-[2.5px] border-slate-600 border-t-indigo-400 rounded-full animate-spin mb-3" />
              <span className="text-sm">
                {role === 'host' ? 'Waiting for the other participant to join…' : 'Connecting to host…'}
              </span>
            </div>
          )}
        </div>

        {/* Local video — picture-in-picture */}
        <div className="absolute bottom-20 right-6 w-[180px] aspect-video bg-slate-700 rounded-xl overflow-hidden border-2 border-slate-600 shadow-lg">
          <video ref={localVideoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
          {!camOn && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-800 text-slate-400 text-xs">Cam off</div>
          )}
        </div>
      </div>

      {/* Controls */}
      <div className="flex items-center justify-center gap-4 py-4 bg-slate-800 border-t border-slate-700">
        <button
          onClick={toggleMic}
          className={`w-12 h-12 rounded-full flex items-center justify-center text-lg transition-colors ${micOn ? 'bg-slate-600 hover:bg-slate-500 text-white' : 'bg-red-600 hover:bg-red-500 text-white'}`}
          title={micOn ? 'Mute mic' : 'Unmute mic'}
        >{micOn ? '🎙️' : '🔇'}</button>
        <button
          onClick={toggleCam}
          className={`w-12 h-12 rounded-full flex items-center justify-center text-lg transition-colors ${camOn ? 'bg-slate-600 hover:bg-slate-500 text-white' : 'bg-red-600 hover:bg-red-500 text-white'}`}
          title={camOn ? 'Turn off camera' : 'Turn on camera'}
        >{camOn ? '📷' : '🚫'}</button>
        <button
          onClick={endSession}
          className="w-14 h-12 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center text-lg transition-colors"
          title="End call"
        >📵</button>
      </div>
    </div>
  );
}
