import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { ChatMessage } from "../chat/store.js";
import { chatEvents } from "../chat/store.js";
import type { Summary } from "../commentary/summary.js";
import type { LateLine } from "../commentary/writer.js";
import { matchEvents } from "../matches/runner.js";
import type { BallMessage } from "../matches/store.js";
import { ballsSince, findMatch, sinceSchema } from "../matches/store.js";
import { fanJoined, fanLeft } from "./audience.js";

const PING_MS = 30_000;
/** A client this far behind is dropped. It reconnects and asks for what it missed. */
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;

interface Client {
  socket: WebSocket;
  /** The last ball sent. Each client moves forward from here, one ball at a time. */
  seq: number;
  /** True while missed balls are being read from the database. */
  catchingUp: boolean;
  alive: boolean;
}

interface Room {
  latestSeq: number;
  clients: Set<Client>;
}

/**
 * Sends every ball to every fan of a match, in order and without gaps. Also sends chat
 * messages, late commentary and innings summaries, which need no order.
 */
export class LiveHub {
  private readonly sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    perMessageDeflate: false,
  });
  private readonly rooms = new Map<string, Room>();
  private readonly pingTimer = setInterval(() => this.ping(), PING_MS);

  constructor(private readonly server: Server) {
    server.on("upgrade", this.onUpgrade);
    matchEvents.on("ball", this.onBall);
    matchEvents.on("commentary", this.onCommentary);
    matchEvents.on("summary", this.onSummary);
    chatEvents.on("message", this.onChat);
  }

  async close(): Promise<void> {
    clearInterval(this.pingTimer);
    this.server.off("upgrade", this.onUpgrade);
    matchEvents.off("ball", this.onBall);
    matchEvents.off("commentary", this.onCommentary);
    matchEvents.off("summary", this.onSummary);
    chatEvents.off("message", this.onChat);
    const open = [...this.sockets.clients];
    const closed = open.map((socket) => new Promise((resolve) => socket.once("close", resolve)));
    for (const socket of open) socket.close(1012, "Server restarting");
    const timer = setTimeout(() => open.forEach((socket) => socket.terminate()), 1000);
    await Promise.all(closed);
    clearTimeout(timer);
  }

  private readonly onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const ignore = () => {};
    socket.on("error", ignore);
    this.connect(req, socket, head)
      .catch((err) => {
        console.error("WebSocket connection failed.", err);
        reject(socket, 500, "Internal Server Error");
      })
      .finally(() => socket.off("error", ignore));
  };

  /** /ws?matchId=demo&since=120. Without "since", only new balls are sent. */
  private async connect(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") return reject(socket, 404, "Not Found");
    const matchId = url.searchParams.get("matchId");
    const since = sinceSchema.optional().safeParse(url.searchParams.get("since") ?? undefined);
    if (!matchId || matchId.includes("\0") || !since.success) {
      return reject(socket, 400, "Bad Request");
    }
    const match = await findMatch(matchId);
    if (!match) return reject(socket, 404, "Not Found");

    this.sockets.handleUpgrade(req, socket, head, (ws) => {
      const client: Client = {
        socket: ws,
        // A "since" from the future would hide every ball until the match got there.
        seq: Math.min(since.data ?? match.lastSeq, match.lastSeq),
        catchingUp: false,
        alive: true,
      };
      const room = this.rooms.get(matchId) ?? { latestSeq: 0, clients: new Set() };
      this.rooms.set(matchId, room);
      room.latestSeq = Math.max(room.latestSeq, match.lastSeq);
      room.clients.add(client);
      fanJoined(matchId);

      ws.on("pong", () => (client.alive = true));
      ws.on("error", () => ws.terminate());
      ws.on("close", () => {
        room.clients.delete(client);
        fanLeft(matchId);
        if (room.clients.size === 0 && this.rooms.get(matchId) === room) this.rooms.delete(matchId);
      });
      void this.catchUp(matchId, room, client);
    });
  }

  private readonly onBall = (ball: BallMessage): void => {
    const room = this.rooms.get(ball.matchId);
    if (!room) return;
    room.latestSeq = Math.max(room.latestSeq, ball.seq);
    const text = JSON.stringify(ball); // Once, however many fans are watching
    for (const client of room.clients) {
      if (client.catchingUp || ball.seq <= client.seq) continue;
      if (ball.seq === client.seq + 1) this.send(client, ball.seq, text);
      else void this.catchUp(ball.matchId, room, client); // This client has missed a ball
    }
  };

  private readonly onChat = (message: ChatMessage): void => {
    this.sendToAll(message.matchId, message);
  };

  private readonly onCommentary = (matchId: string, lines: LateLine[]): void => {
    this.sendToAll(matchId, { type: "commentary", lines });
  };

  private readonly onSummary = (summary: Summary): void => {
    this.sendToAll(summary.matchId, summary);
  };

  /** These have no replay here. A page that reconnects asks the API for what it missed. */
  private sendToAll(matchId: string, message: object): void {
    const text = JSON.stringify(message);
    for (const { socket } of this.rooms.get(matchId)?.clients ?? []) {
      if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < MAX_BUFFERED_BYTES) {
        socket.send(text);
      }
    }
  }

  /**
   * Sends stored balls until the client has everything. Live balls are held back while
   * this runs, and are picked up by the next read, so the order can never be wrong.
   */
  private async catchUp(matchId: string, room: Room, client: Client): Promise<void> {
    client.catchingUp = true;
    try {
      while (client.socket.readyState === WebSocket.OPEN && client.seq < room.latestSeq) {
        const latestSeq = room.latestSeq;
        const balls = await ballsSince(matchId, client.seq);
        for (const ball of balls) this.send(client, ball.seq, JSON.stringify(ball));
        if (balls.length === 0 && room.latestSeq === latestSeq) break;
      }
    } catch (err) {
      console.error(`Match ${matchId}: replay failed.`, err);
      client.socket.close(1011, "Replay failed"); // The client reconnects and tries again.
    } finally {
      client.catchingUp = false;
    }
  }

  private send(client: Client, seq: number, text: string): void {
    if (client.socket.readyState !== WebSocket.OPEN) return;
    if (client.socket.bufferedAmount > MAX_BUFFERED_BYTES) return client.socket.terminate();
    client.socket.send(text);
    client.seq = seq;
  }

  /** Drops connections that died without saying so, such as a phone that lost signal. */
  private ping(): void {
    for (const { clients } of this.rooms.values()) {
      for (const client of clients) {
        if (!client.alive) {
          client.socket.terminate();
          continue;
        }
        client.alive = false;
        client.socket.ping();
      }
    }
  }
}

function reject(socket: Duplex, status: number, reason: string): void {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}