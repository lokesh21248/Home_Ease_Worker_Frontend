import { BASE_API_URL } from '../api/endpoints';
import { apiClient, isJwtToken } from '../api/client';

// Candidate WebSocket URLs for resilient real-time STOMP connection
const getCandidateWebSocketUrls = (): string[] => {
  const candidates: string[] = [];

  // 1. Env configured tracking ws url if present
  if (process.env.EXPO_PUBLIC_TRACKING_WS_URL) {
    const envUrl = process.env.EXPO_PUBLIC_TRACKING_WS_URL.trim();
    if (envUrl && !candidates.includes(envUrl)) {
      candidates.push(envUrl);
    }
  }

  // 2. Derive standard /ws endpoint from BASE_API_URL
  try {
    const url = new URL(BASE_API_URL);
    const wsProto = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const standardEndpoint = `${wsProto}//${url.host}/ws`;

    if (!candidates.includes(standardEndpoint)) {
      candidates.push(standardEndpoint);
    }
  } catch {
    // Do not fall back to an unrelated hardcoded IP when BASE_API_URL is unparseable.
  }

  return candidates;
};

type JobRequestListener = (payload: any) => void;
type CatalogUpdateListener = (payload: any) => void;
type ReconnectListener = () => void;
type AuthFailureListener = (message: string) => void;

class WebSocketService {
  private socket: WebSocket | null = null;
  private isConnectedState: boolean = false;
  private hasEstablishedSession: boolean = false;
  private isExplicitDisconnect: boolean = false;
  private reconnectTimeout: any = null;
  private heartbeatInterval: any = null;
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 15;
  private endpointIndex: number = 0;
  private listeners: Set<JobRequestListener> = new Set();
  private catalogListeners: Set<CatalogUpdateListener> = new Set();
  private reconnectListeners: Set<ReconnectListener> = new Set();
  private authFailureListeners: Set<AuthFailureListener> = new Set();
  private currentUserId: string | null = null;
  private currentWorkerId: string | null = null;
  private subscribedDestinations: Set<string> = new Set();
  private lastIncomingAt: number = 0;
  private isConnectingOrAuthBlocked: boolean = false;
  private recentEventTimestamps: Map<string, number> = new Map();

  /**
   * Connect to backend STOMP WebSocket broker with auto endpoint fallback
   */
  connect(userId: string, workerId?: string): void {
    if (!userId) return;

    const switchingUser = this.currentUserId !== null && this.currentUserId !== userId;
    if (switchingUser) {
      this.disconnect();
    }

    this.isExplicitDisconnect = false;
    this.isConnectingOrAuthBlocked = false;
    this.currentUserId = userId;
    if (workerId) {
      this.currentWorkerId = workerId;
    } else if (switchingUser) {
      this.currentWorkerId = null;
    }

    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      // If already connected for this user, subscribe only to any new topics not yet subscribed
      if (this.isConnectedState) {
        this.subscribeToChannels();
      }
      return;
    }

    const token = apiClient.getAuthToken();
    if (!token || !isJwtToken(token)) {
      console.warn('[WebSocketService] Missing or invalid JWT; skipping STOMP connect until re-authenticated.');
      return;
    }

    const candidates = getCandidateWebSocketUrls();
    if (candidates.length === 0) {
      console.warn('[WebSocketService] No valid WebSocket URL configured; relying on REST polling.');
      return;
    }
    const wsUrl = candidates[this.endpointIndex % candidates.length];
    console.log(`[WebSocketService] Connecting to: ${wsUrl} (candidate ${(this.endpointIndex % candidates.length) + 1}/${candidates.length})`);

    try {
      this.subscribedDestinations.clear();
      const socket = new WebSocket(wsUrl);
      this.socket = socket;

      socket.onopen = () => {
        if (this.socket !== socket) return;
        console.log('[WebSocketService] Socket connection opened. Sending STOMP CONNECT frame.');
        const freshToken = apiClient.getAuthToken();
        const connectHeaders: Record<string, string> = {
          'accept-version': '1.2,1.1,1.0',
          'heart-beat': '10000,10000',
        };
        if (freshToken && isJwtToken(freshToken)) {
          connectHeaders['Authorization'] = `Bearer ${freshToken.trim()}`;
        }
        this.sendFrame('CONNECT', connectHeaders);
      };

      socket.onmessage = (event) => {
        if (this.socket !== socket) return;
        this.lastIncomingAt = Date.now();
        this.handleIncomingData(event.data);
      };

      socket.onerror = () => {
        if (this.socket !== socket) return;
        console.warn('[WebSocketService] Socket connection error.');
      };

      socket.onclose = (event) => {
        // Ignore late async close events from superseded sockets (e.g. account switch).
        if (this.socket !== socket) return;
        console.log(`[WebSocketService] Socket closed. Code: ${event.code}, Reason: ${event.reason}`);
        this.socket = null;
        this.isConnectedState = false;
        this.subscribedDestinations.clear();
        this.cleanupHeartbeat();
        if (this.isExplicitDisconnect || !this.currentUserId || this.isConnectingOrAuthBlocked) {
          return;
        }
        this.endpointIndex++;
        this.scheduleReconnect();
      };
    } catch (e: any) {
      console.warn('[WebSocketService] Connection initiation failed:', e?.message);
      this.endpointIndex++;
      this.scheduleReconnect();
    }
  }

  /**
   * Disconnect and clear all active reconnect timers
   */
  disconnect(): void {
    this.isExplicitDisconnect = true;
    this.isConnectingOrAuthBlocked = false;
    this.isConnectedState = false;
    this.hasEstablishedSession = false;
    this.currentUserId = null;
    this.currentWorkerId = null;
    this.subscribedDestinations.clear();
    this.recentEventTimestamps.clear();
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.cleanupHeartbeat();
    const activeSocket = this.socket;
    this.socket = null;
    if (activeSocket) {
      try {
        if (activeSocket.readyState === WebSocket.OPEN) {
          let frame = 'DISCONNECT\n\n\0';
          activeSocket.send(frame);
        }
        activeSocket.close();
      } catch { }
    }
    this.reconnectAttempts = 0;
  }

  /**
   * Register a listener for new order dispatch pushes
   */
  onNewJobRequest(listener: JobRequestListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onServiceCatalogUpdate(listener: CatalogUpdateListener): () => void {
    this.catalogListeners.add(listener);
    return () => {
      this.catalogListeners.delete(listener);
    };
  }

  /**
   * Fires when a STOMP session is re-established after a disconnect so callers can recover missed events via REST.
   */
  onReconnect(listener: ReconnectListener): () => void {
    this.reconnectListeners.add(listener);
    return () => {
      this.reconnectListeners.delete(listener);
    };
  }

  /**
   * Fires when the broker rejects a CONNECT/SUBSCRIBE frame due to authentication or authorization errors.
   */
  onAuthFailure(listener: AuthFailureListener): () => void {
    this.authFailureListeners.add(listener);
    return () => {
      this.authFailureListeners.delete(listener);
    };
  }

  isConnected(): boolean {
    return this.isConnectedState && this.socket?.readyState === WebSocket.OPEN;
  }

  private shouldSkipDuplicateMessage(payload: any): boolean {
    const id = payload?.bookingId || payload?.id;
    if (!id) return false;

    const eventType = payload?.type || payload?.status || 'MSG';
    const key = `${id}:${eventType}`;
    const now = Date.now();

    // Prune expired keys (> 60s)
    for (const [k, ts] of this.recentEventTimestamps.entries()) {
      if (now - ts > 60_000) {
        this.recentEventTimestamps.delete(k);
      }
    }

    const lastSeen = this.recentEventTimestamps.get(key);
    if (lastSeen !== undefined && now - lastSeen < 15_000) {
      return true;
    }
    this.recentEventTimestamps.set(key, now);
    return false;
  }

  private handleIncomingData(data: any): void {
    if (typeof data !== 'string') return;

    // Handle newline heartbeats
    if (data === '\n' || data === '\r\n') {
      return;
    }

    const frames = this.parseStompFrames(data);
    for (const frame of frames) {
      if (frame.command === 'CONNECTED') {
        const wasReconnect = this.hasEstablishedSession;
        console.log(`[WebSocketService] STOMP session established${wasReconnect ? ' (reconnected)' : ''}!`);
        this.isConnectedState = true;
        this.hasEstablishedSession = true;
        this.reconnectAttempts = 0;
        this.startHeartbeat();
        this.subscribeToChannels();
        if (wasReconnect) {
          this.reconnectListeners.forEach((cb) => {
            try { cb(); } catch (err) { console.warn('[WebSocketService] Error executing reconnect listener:', err); }
          });
        }
      } else if (frame.command === 'ERROR') {
        const errMsg = String(frame.headers['message'] || frame.body || 'STOMP broker error').trim();
        console.warn('[WebSocketService] STOMP ERROR frame:', errMsg.slice(0, 200));
        if (/401|403|unauthoriz|verified sign-in|token|partner updates|forbidden/i.test(errMsg)) {
          const currentToken = apiClient.getAuthToken();
          if (!this.isConnectedState || !currentToken || !isJwtToken(currentToken)) {
            this.isConnectingOrAuthBlocked = true;
          }
          this.authFailureListeners.forEach((cb) => {
            try { cb(errMsg); } catch {}
          });
        }
      } else if (frame.command === 'MESSAGE') {
        try {
          const bodyJson = JSON.parse(frame.body);
          const dest = String(frame.headers['destination'] || '');
          if (dest.includes('/topic/services') || dest.includes('/topic/catalog')) {
            this.catalogListeners.forEach((cb) => {
              try { cb(bodyJson); } catch {}
            });
            continue;
          }
          if (this.shouldSkipDuplicateMessage(bodyJson)) {
            continue;
          }
          console.log('[WebSocketService] Incoming message:', {
            destination: dest,
            bookingId: bodyJson?.bookingId ?? bodyJson?.id ?? null,
            type: bodyJson?.type ?? null,
            status: bodyJson?.status ?? null,
          });
          this.notifyListeners(bodyJson);
        } catch {
          console.warn('[WebSocketService] Received non-JSON STOMP message frame.');
        }
      }
    }
  }

  private subscribeIfNeeded(id: string, destination: string): boolean {
    if (this.subscribedDestinations.has(destination)) return false;
    this.subscribedDestinations.add(destination);
    this.sendFrame('SUBSCRIBE', {
      id,
      destination,
      ack: 'auto',
    });
    return true;
  }

  private subscribeToChannels(): void {
    if (!this.isConnectedState || !this.socket) return;

    // Subscribe to userId topic
    if (this.currentUserId) {
      const userDest = `/topic/worker/${this.currentUserId}/requests`;
      const userStreamDest = `/topic/worker/${this.currentUserId}/stream`;
      const subA = this.subscribeIfNeeded('sub-user-req', userDest);
      const subB = this.subscribeIfNeeded('sub-user-stream', userStreamDest);
      if (subA || subB) {
        console.log('[WebSocketService] Subscribed to:', userDest, userStreamDest);
      }
    }

    // Subscribe to workerId topic
    if (this.currentWorkerId && this.currentWorkerId !== this.currentUserId) {
      const workerDest = `/topic/worker/${this.currentWorkerId}/requests`;
      const workerStreamDest = `/topic/worker/${this.currentWorkerId}/stream`;
      const subA = this.subscribeIfNeeded('sub-worker-req', workerDest);
      const subB = this.subscribeIfNeeded('sub-worker-stream', workerStreamDest);
      if (subA || subB) {
        console.log('[WebSocketService] Subscribed to:', workerDest, workerStreamDest);
      }
    }

    this.subscribeIfNeeded('sub-services-upd', '/topic/services/updates');
    this.subscribeIfNeeded('sub-catalog-upd', '/topic/catalog/updates');
  }

  private notifyListeners(payload: any): void {
    this.listeners.forEach((listener) => {
      try {
        listener(payload);
      } catch (err) {
        console.warn('[WebSocketService] Error executing listener callback:', err);
      }
    });
  }

  private sendFrame(command: string, headers: Record<string, string>, body: string = ''): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;

    let frame = `${command}\n`;
    for (const [key, value] of Object.entries(headers)) {
      frame += `${key}:${value}\n`;
    }
    frame += `\n${body}\0`;
    this.socket.send(frame);
  }

  private parseStompFrames(raw: string): Array<{ command: string; headers: Record<string, string>; body: string }> {
    const frames: Array<{ command: string; headers: Record<string, string>; body: string }> = [];
    const parts = raw.split('\0');

    for (const part of parts) {
      const trimmed = part.replace(/^[\r\n]+/, '').trim();
      if (!trimmed) continue;

      const lines = trimmed.split(/\r?\n/);
      const command = lines[0]?.trim();
      if (!command) continue;

      const headers: Record<string, string> = {};
      let bodyIndex = -1;

      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (line === '') {
          bodyIndex = i + 1;
          break;
        }
        const colonPos = line.indexOf(':');
        if (colonPos !== -1) {
          const key = line.substring(0, colonPos).trim();
          const value = line.substring(colonPos + 1).trim();
          headers[key] = value;
        }
      }

      const body = bodyIndex !== -1 ? lines.slice(bodyIndex).join('\n') : '';
      frames.push({ command, headers, body });
    }
    return frames;
  }

  private startHeartbeat(): void {
    this.cleanupHeartbeat();
    this.lastIncomingAt = Date.now();
    this.heartbeatInterval = setInterval(() => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        if (this.lastIncomingAt > 0 && Date.now() - this.lastIncomingAt > 35_000) {
          console.warn('[WebSocketService] Server heartbeat silence >35s; forcing socket reconnect.');
          try {
            this.socket.close();
          } catch {}
          return;
        }
        try {
          this.socket.send('\n'); // Standard STOMP ping
        } catch { }
      }
    }, 10000);
  }

  private cleanupHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimeout || this.isConnectingOrAuthBlocked) return;
    if (this.reconnectAttempts < this.maxReconnectAttempts) {
      this.reconnectAttempts++;
    }
    const baseDelay = Math.min(1500 * Math.pow(1.4, this.reconnectAttempts), 15000);
    const jitter = baseDelay * (0.85 + Math.random() * 0.3);
    const delay = Math.min(Math.round(jitter), 15000);
    console.log(`[WebSocketService] Reconnecting in ${delay}ms (Attempt ${this.reconnectAttempts})`);

    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      if (this.currentUserId && !this.isConnectingOrAuthBlocked) {
        this.connect(this.currentUserId, this.currentWorkerId || undefined);
      }
    }, delay);
  }
}

export const webSocketService = new WebSocketService();
