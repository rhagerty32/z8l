import type { Clock } from "./gmailQuota.js";

/**
 * A tiny Supabase Realtime (Phoenix, protocol 1.0.0, JSON text frames) client for exactly one private
 * Broadcast channel. Written by hand so the app does not ship supabase-js for one WebSocket. Only the parts
 * z8l needs: join with a JWT, heartbeat, receive "changed" pings, refresh the JWT in band, report closes.
 */

export type SocketLike = {
  send(data: string): void;
  close(): void;
  onopen: ((event?: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event?: unknown) => void) | null;
  onerror: ((event?: unknown) => void) | null;
};

export type CloseKind =
  /** The server rejected the JWT or the RLS check: register again for a fresh token. */
  | "auth"
  /** Socket dropped, server error, missed heartbeats: reconnect. */
  | "network"
  /** We closed it. */
  | "local";

export type CloseInfo = { kind: CloseKind; message: string };

export type RealtimeOptions = {
  url: string;
  anonKey: string;
  /** Topic without the `realtime:` prefix, for example `gmail:<channel id>`. */
  topic: string;
  jwt: string;
  clock: Clock;
  createSocket(url: string): SocketLike;
  onJoined(): void;
  /** A "changed" ping. `historyId` is validated as a decimal string. */
  onChanged(historyId: string): void;
  /** Called once per connection, whatever the reason. */
  onClosed(info: CloseInfo): void;
};

export const HEARTBEAT_MS = 25_000;

const AUTH_REASON = /jwt|token|unauthori[sz]ed|permission|expired|forbidden|not allowed/i;

export class RealtimeChannel {
  private socket: SocketLike | null = null;
  private refCounter = 0;
  private joinRef = "";
  private pendingHeartbeat: string | null = null;
  private joined = false;
  private closed = false;
  private jwt: string;

  constructor(private readonly options: RealtimeOptions) {
    this.jwt = options.jwt;
  }

  get isJoined(): boolean {
    return this.joined && !this.closed;
  }

  connect(): void {
    const url = `${this.options.url}?apikey=${encodeURIComponent(this.options.anonKey)}&vsn=1.0.0`;
    let socket: SocketLike;
    try {
      socket = this.options.createSocket(url);
    } catch (error) {
      this.finish({ kind: "network", message: `could not open the socket: ${describe(error)}` });
      return;
    }
    this.socket = socket;
    socket.onopen = () => this.join();
    socket.onmessage = (event) => this.receive(event.data);
    socket.onerror = () => this.finish({ kind: "network", message: "socket error" });
    socket.onclose = () => this.finish({ kind: "network", message: "socket closed" });
  }

  /** Swap in a fresh JWT without rejoining. There is no reply on success. */
  updateToken(jwt: string): void {
    this.jwt = jwt;
    if (!this.isJoined) return;
    this.send({ topic: this.fullTopic, event: "access_token", payload: { access_token: jwt }, ref: this.nextRef(), join_ref: this.joinRef });
  }

  close(): void {
    this.finish({ kind: "local", message: "closed" });
  }

  private get fullTopic(): string {
    return `realtime:${this.options.topic}`;
  }

  private nextRef(): string {
    this.refCounter += 1;
    return String(this.refCounter);
  }

  private send(message: Record<string, unknown>): void {
    try {
      this.socket?.send(JSON.stringify(message));
    } catch {
      this.finish({ kind: "network", message: "send failed" });
    }
  }

  private join(): void {
    this.joinRef = this.nextRef();
    this.send({
      topic: this.fullTopic,
      event: "phx_join",
      payload: {
        config: { broadcast: { ack: false, self: false }, presence: { enabled: false }, postgres_changes: [], private: true },
        access_token: this.jwt,
      },
      ref: this.joinRef,
      join_ref: this.joinRef,
    });
    void this.heartbeatLoop();
  }

  private async heartbeatLoop(): Promise<void> {
    const socket = this.socket;
    while (!this.closed && this.socket === socket) {
      await this.options.clock.sleep(HEARTBEAT_MS);
      if (this.closed || this.socket !== socket) return;
      if (this.pendingHeartbeat !== null) {
        this.finish({ kind: "network", message: "heartbeat not answered" });
        return;
      }
      const ref = this.nextRef();
      this.pendingHeartbeat = ref;
      this.send({ topic: "phoenix", event: "heartbeat", payload: {}, ref });
    }
  }

  private receive(raw: unknown): void {
    if (this.closed || typeof raw !== "string") return;
    let message: { topic?: string; event?: string; payload?: any; ref?: string | null };
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    const { event, topic, payload, ref } = message;
    if (topic === "phoenix" && event === "phx_reply") {
      if (ref && ref === this.pendingHeartbeat) this.pendingHeartbeat = null;
      return;
    }
    if (topic !== this.fullTopic) return;
    switch (event) {
      case "phx_reply":
        if (ref !== this.joinRef) return;
        if (payload?.status === "ok") {
          this.joined = true;
          this.options.onJoined();
        } else {
          const reason = replyReason(payload);
          this.finish({ kind: AUTH_REASON.test(reason) ? "auth" : "network", message: `join rejected: ${reason}` });
        }
        return;
      case "broadcast": {
        if (!this.joined) return;
        const inner = payload as { event?: unknown; payload?: { historyId?: unknown } } | undefined;
        if (inner?.event !== "changed") return;
        const historyId = inner.payload?.historyId;
        if (typeof historyId === "string" && /^\d{1,20}$/.test(historyId)) this.options.onChanged(historyId);
        else if (typeof historyId === "number" && Number.isSafeInteger(historyId) && historyId >= 0) this.options.onChanged(String(historyId));
        return;
      }
      case "system": {
        if (payload?.status === "error") {
          const reason = String(payload?.message ?? payload?.extension ?? "system error");
          this.finish({ kind: AUTH_REASON.test(reason) ? "auth" : "network", message: `server: ${reason}` });
        }
        return;
      }
      case "phx_error":
        this.finish({ kind: "network", message: "channel error" });
        return;
      case "phx_close":
        this.finish({ kind: "network", message: "channel closed by server" });
        return;
      default:
    }
  }

  private finish(info: CloseInfo): void {
    if (this.closed) return;
    this.closed = true;
    this.joined = false;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      try {
        socket.close();
      } catch {
        /* already closed */
      }
    }
    this.options.onClosed(info);
  }
}

function replyReason(payload: any): string {
  const response = payload?.response;
  if (typeof response === "string") return response;
  if (typeof response?.reason === "string") return response.reason;
  if (typeof response?.error === "string") return response.error;
  return "unknown";
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
