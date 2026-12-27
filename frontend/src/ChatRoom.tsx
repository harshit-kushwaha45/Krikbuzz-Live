import type { FormEvent } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { describe, kindOf } from "./ballText.js";
import type { LiveBall } from "./liveMatch.js";
import { SignIn } from "./SignIn.js";
import { useUser } from "./session.js";
import type { Chat, ChatMessage } from "./useChat.js";

const QUICK = ["What a shot!", "Howzat!", "Come on!", "\u{1f525}\u{1f525}\u{1f525}"];
const MAX_LENGTH = 300;

type Item =
  | { kind: "message"; at: string; message: ChatMessage; follows: boolean }
  | { kind: "moment"; at: string; ball: LiveBall };

/** Mixes the big moments of the match into the conversation, in time order. */
function timeline(messages: ChatMessage[], balls: LiveBall[]): Item[] {
  const since = messages[0]?.at ?? "";
  const items: Item[] = [
    ...messages.map((message): Item => ({
      kind: "message", at: message.at, message, follows: false,
    })),
    ...balls
      .filter((ball) => ball.at >= since && ["wicket", "four", "six"].includes(kindOf(ball)))
      .map((ball): Item => ({ kind: "moment", at: ball.at, ball })),
  ];
  items.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  // Without messages, a few moments are enough.
  const shown = messages.length === 0 ? items.slice(-4) : items;
  return shown.map((item, i) => {
    const before = shown[i - 1];
    return item.kind === "message" && before?.kind === "message"
      ? { ...item, follows: before.message.userId === item.message.userId }
      : item;
  });
}

const timeOf = (at: string) =>
  new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function ChatRoom({ chat, balls }: { chat: Chat; balls: LiveBall[] }) {
  const user = useUser();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const atBottom = useRef(true);
  const items = timeline(chat.messages, balls);

  // Follow the conversation, unless the fan has scrolled up to read.
  useLayoutEffect(() => {
    const onScroll = () => {
      const { scrollHeight } = document.documentElement;
      atBottom.current = window.innerHeight + window.scrollY > scrollHeight - 120;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useLayoutEffect(() => {
    if (atBottom.current) window.scrollTo(0, document.documentElement.scrollHeight);
  }, [items.length]);

  async function send(message: string, typed: boolean) {
    if (!message.trim() || busy) return;
    if (!user) return setSigningIn(true);
    setBusy(true);
    setError(null);
    atBottom.current = true;
    try {
      await chat.send(message);
      if (typed) setText("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat">
      {items.length === 0 && (
        <p className="quiet">
          {chat.loaded ? "Nobody has said anything yet. Start the conversation." : "Getting the chat"}
        </p>
      )}
      <ol className="messages" aria-label="Fan chat">
        {items.map((item) => item.kind === "moment" ? (
          <li key={`ball-${item.ball.seq}`} className="chat-moment" data-kind={kindOf(item.ball)}>
            <strong>{describe(item.ball)}</strong> {item.ball.scoreRuns}/{item.ball.scoreWickets}
          </li>
        ) : (
          <li
            key={item.message.id}
            className="message-row"
            data-mine={item.message.userId === user?.id}
            data-follows={item.follows}
          >
            {!item.follows && (
              <p className="message-by">
                <strong>{item.message.userId === user?.id ? "You" : item.message.name}</strong>
                <time dateTime={item.at}>{timeOf(item.at)}</time>
              </p>
            )}
            <p className="bubble">{item.message.text}</p>
          </li>
        ))}
      </ol>

      <div className="composer">
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="quick" role="group" aria-label="Quick messages">
          {QUICK.map((quick) => (
            <button key={quick} type="button" disabled={busy} onClick={() => send(quick, false)}>
              {quick}
            </button>
          ))}
        </div>
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void send(text, true);
          }}
        >
          <label className="sr-only" htmlFor="chat-text">Message</label>
          <input
            id="chat-text"
            value={text}
            maxLength={MAX_LENGTH}
            autoComplete="off"
            enterKeyHint="send"
            placeholder={user ? "Say something" : "Join the chat"}
            onChange={(event) => setText(event.target.value)}
          />
          <button type="submit" className="primary" disabled={!text.trim() || busy}>Send</button>
        </form>
      </div>
      {signingIn && <SignIn onClose={() => setSigningIn(false)} />}
    </div>
  );
}