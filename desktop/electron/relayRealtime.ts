import type { Clock } from "./gmailQuota.js";

/**
 * A tiny Supabase Realtime (Phoenix, protocol 1.0.0, JSON text frames) client. One socket carries the mailbox
 * channel (receive-only "changed" pings) and, on the same connection, the typing rooms for the open thread.
 * Written by hand so the app does not ship supabase-js. Join with a JWT, heartbeat, receive broadcasts,
 * refresh a JWT in band, report closes.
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
  /** Other mailbox broadcasts, including `notification-dismiss` from another device. */
  onBroadcast?(event: string, payload: unknown): void;
  /** Called once per connection, whatever the reason. */
  onClosed(info: CloseInfo): void;
};

/** A second private channel on the mailbox socket. Used for typing rooms. */
export type RealtimeRoom = {
  /** Topic without the `realtime:` prefix, for example `type:<room id>`. */
  topic: string;
  jwt: string;
  onJoined(): void;
  /** The server rejected or closed this room. The mailbox socket stays up. */
  onLeft(reason: string): void;
  onBroadcast(event: string, payload: unknown): void;
};

export const HEARTBEAT_MS = 25_000;

const AUTH_REASON = /jwt|token|unauthori[sz]ed|permission|expired|forbidden|not allowed/i;

type RoomState = RealtimeRoom & { joinRef: string; joined: boolean };

export class RealtimeChannel {
  private socket: SocketLike | null = null;
  private refCounter = 0;
  private joinRef = "";
  private pendingHeartbeat: string | null = null;
  private lastBeatAt: number | null = null;
  private joined = false;
  private opened = false;
  private closed = false;
  private jwt: string;
  private readonly rooms = new Map<string, RoomState>();

  constructor(private readonly options: RealtimeOptions) {
    this.jwt = options.jwt;
  }

  get isJoined(): boolean {
    return this.joined && !this.closed;
  }

  get lastHeartbeatAt(): number | null {
    return this.lastBeatAt;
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

  /**
   * Join another private channel on this socket. A room that fails does not close the mailbox channel.
   * Joining the mailbox topic itself is ignored.
   */
  joinRoom(room: RealtimeRoom): void {
    if (this.closed || room.topic === this.options.topic) return;
    const existing = this.rooms.get(room.topic);
    if (existing) {
      const tokenChanged = existing.jwt !== room.jwt;
      existing.jwt = room.jwt;
      existing.onJoined = room.onJoined;
      existing.onLeft = room.onLeft;
      existing.onBroadcast = room.onBroadcast;
      // A kept room (room-set diff) picks up a refreshed grant in band
      // instead of leaving and rejoining, which is what let a stale
      // phx_close kill the fresh join after a send changed the room set.
      if (tokenChanged && this.opened && !this.closed) {
        if (existing.joined) {
          this.send({
            topic: `realtime:${existing.topic}`,
            event: "access_token",
            payload: { access_token: existing.jwt },
            ref: this.nextRef(),
            join_ref: existing.joinRef,
          });
        } else if (existing.joinRef) {
          this.sendRoomJoin(existing);
        }
      }
      return;
    }
    const state: RoomState = { ...room, joinRef: "", joined: false };
    this.rooms.set(room.topic, state);
    if (this.opened) this.sendRoomJoin(state);
  }

  leaveRoom(topic: string): void {
    const room = this.rooms.get(topic);
    if (!room) return;
    this.rooms.delete(topic);
    if (!this.opened || !room.joinRef || this.closed || !this.socket) return;
    this.send({ topic: `realtime:${topic}`, event: "phx_leave", payload: {}, ref: this.nextRef(), join_ref: room.joinRef });
  }

  /** Broadcast on a room that has finished joining. `self: false`, so the sender does not hear it back. */
  broadcastRoom(topic: string, event: string, payload: Record<string, unknown>): void {
    const room = this.rooms.get(topic);
    if (!room?.joined || this.closed) return;
    this.send({
      topic: `realtime:${topic}`,
      event: "broadcast",
      payload: { type: "broadcast", event, payload },
      ref: this.nextRef(),
      join_ref: room.joinRef,
    });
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

  private joinPayload(jwt: string): Record<string, unknown> {
    return {
      config: { broadcast: { ack: false, self: false }, presence: { enabled: false }, postgres_changes: [], private: true },
      access_token: jwt,
    };
  }

  private join(): void {
    this.opened = true;
    this.joinRef = this.nextRef();
    this.send({
      topic: this.fullTopic,
      event: "phx_join",
      payload: this.joinPayload(this.jwt),
      ref: this.joinRef,
      join_ref: this.joinRef,
    });
    for (const room of this.rooms.values()) {
      if (!room.joinRef) this.sendRoomJoin(room);
    }
    void this.heartbeatLoop();
  }

  private sendRoomJoin(room: RoomState): void {
    room.joinRef = this.nextRef();
    room.joined = false;
    this.send({
      topic: `realtime:${room.topic}`,
      event: "phx_join",
      payload: this.joinPayload(room.jwt),
      ref: room.joinRef,
      join_ref: room.joinRef,
    });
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
    let message: { topic?: string; event?: string; payload?: any; ref?: string | null; join_ref?: string | null };
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    const { event, topic, payload, ref, join_ref: joinRef } = message;
    if (topic === "phoenix" && event === "phx_reply") {
      if (ref && ref === this.pendingHeartbeat) {
        this.pendingHeartbeat = null;
        this.lastBeatAt = this.options.clock.now();
      }
      return;
    }
    if (topic && topic !== this.fullTopic) {
      this.receiveRoom(topic, event, payload, ref, joinRef);
      return;
    }
    if (topic !== this.fullTopic) return;
    switch (event) {
      case "phx_reply":
        if (ref !== this.joinRef) return;
        if (payload?.status === "ok") {
          this.joined = true;
          this.lastBeatAt = this.options.clock.now();
          this.options.onJoined();
        } else {
          const reason = replyReason(payload);
          this.finish({ kind: AUTH_REASON.test(reason) ? "auth" : "network", message: `join rejected: ${reason}` });
        }
        return;
      case "broadcast": {
        if (!this.joined) return;
        const inner = payload as { event?: unknown; payload?: { historyId?: unknown } } | undefined;
        if (typeof inner?.event === "string" && inner.event !== "changed") {
          this.options.onBroadcast?.(inner.event, inner.payload);
          return;
        }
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

  /** A failed typing room must not tear down the mailbox socket. */
  private receiveRoom(
    fullTopic: string,
    event: string | undefined,
    payload: any,
    ref: string | null | undefined,
    joinRef?: string | null,
  ): void {
    const topic = fullTopic.startsWith("realtime:") ? fullTopic.slice("realtime:".length) : fullTopic;
    const room = this.rooms.get(topic);
    if (!room) return;
    if (event === "phx_reply") {
      if (ref !== room.joinRef) return;
      if (payload?.status === "ok") {
        room.joined = true;
        room.onJoined();
      } else {
        this.rooms.delete(topic);
        room.onLeft(replyReason(payload));
      }
      return;
    }
    if (event === "broadcast") {
      if (!room.joined) return;
      const inner = payload as { event?: unknown; payload?: unknown } | undefined;
      if (typeof inner?.event !== "string") return;
      room.onBroadcast(inner.event, inner.payload);
      return;
    }
    if (event === "phx_error" || event === "phx_close" || (event === "system" && payload?.status === "error")) {
      // A close/error for a previous join of this topic (leave + rejoin
      // raced the server's phx_close) must not tear down the current join.
      // Frames without a join_ref keep the old behavior.
      if (joinRef && room.joinRef && joinRef !== room.joinRef) return;
      this.rooms.delete(topic);
      room.onLeft(event === "system" ? replyReason(payload) : event);
    }
  }

  private finish(info: CloseInfo): void {
    if (this.closed) return;
    this.closed = true;
    this.joined = false;
    this.rooms.clear();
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
  if (typeof payload?.message === "string") return payload.message;
  return "unknown";
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
