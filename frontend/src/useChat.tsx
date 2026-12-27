import { useCallback, useEffect, useRef, useState } from "react";
import type { LiveMatch } from "./liveMatch.js";
import { api } from "./session.js";

export interface ChatMessage {
  type: "chat";
  id: number;
  userId: string;
  name: string;
  text: string;
  at: string;
}

const KEEP = 200;

/** Adds messages in order. The same message can arrive twice, from the reply and the feed. */
function merge(current: ChatMessage[], added: ChatMessage[]): ChatMessage[] {
  const byId = new Map([...current, ...added].map((message) => [message.id, message]));
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-KEEP);
}

/** The chat of one match. Loads what was missed each time the connection comes back. */
export function useChat(live: LiveMatch, matchId: string, connected: boolean) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const lastId = useRef(0);
  const path = `/matches/${encodeURIComponent(matchId)}/chat`;

  const add = useCallback((added: ChatMessage[]) => {
    for (const { id } of added) lastId.current = Math.max(lastId.current, id);
    if (added.length > 0) setMessages((current) => merge(current, added));
  }, []);

  useEffect(() => live.onChat((message) => add([message])), [live, add]);

  useEffect(() => {
    if (!connected) return;
    api<{ messages: ChatMessage[] }>(`${path}?after=${lastId.current}`)
      .then((data) => {
        add(data.messages);
        setLoaded(true);
      })
      .catch(() => {}); // Tried again on the next connection
  }, [connected, path, add]);

  const send = useCallback(async (text: string) => {
    add([(await api<{ message: ChatMessage }>(path, { text })).message]);
  }, [path, add]);

  return { messages, loaded, send };
}

export type Chat = ReturnType<typeof useChat>;