import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { api } from "./session.js";
import { speak, useVoice } from "./useVoice.js";

interface Exchange {
  id: number;
  question: string;
  /** Null while waiting for the answer. */
  answer: string | null;
  failed?: boolean;
}

const SUGGESTIONS = [
  "Who is the top scorer?", "Who is the best bowler?", "How many sixes?",
  "What's the partnership?", "What was the biggest over?", "Who got out last?",
];

// Kept outside the component, so the answers are still there after visiting another screen.
let saved: Exchange[] = [];

export function Ask({ matchId }: { matchId: string }) {
  const [exchanges, setExchanges] = useState(saved);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const voice = useVoice({
    onWords: setText,
    onDone: (question) => void ask(question, true),
  });
  const waiting = exchanges.some((e) => e.answer === null);

  useEffect(() => {
    saved = exchanges;
    if (exchanges.length > 0) end.current?.scrollIntoView({ block: "end" });
  }, [exchanges]);

  /** A question that was spoken also gets a spoken answer. */
  async function ask(question: string, spoken = false) {
    if (!question.trim() || waiting) return;
    const id = Date.now();
    setText("");
    setExchanges((all) => [...all.slice(-19), { id, question, answer: null }]);
    const finish = (change: Partial<Exchange>) =>
      setExchanges((all) => all.map((e) => (e.id === id ? { ...e, ...change } : e)));
    try {
      const { answer } = await api<{ answer: string }>(
        `/matches/${encodeURIComponent(matchId)}/ask`, { question },
      );
      finish({ answer });
      if (spoken) speak(answer);
    } catch (err) {
      finish({ answer: (err as Error).message, failed: true });
    }
  }

  return (
    <div className="chat ask">
      <header>
        <h2>Ask the match</h2>
        <p className="quiet">Every answer comes from the balls bowled so far.</p>
      </header>
      <ol className="messages" aria-live="polite">
        {exchanges.map((e) => (
          <li key={e.id} className="exchange">
            <p className="bubble question">{e.question}</p>
            <p className="answer" data-failed={e.failed} role={e.failed ? "alert" : undefined}>
              {e.answer ?? <span className="quiet">Looking at the scorecard</span>}
            </p>
          </li>
        ))}
      </ol>
      <div ref={end} className="ask-end" />
      <div className="composer">
        {voice.error && <p className="form-error" role="alert">{voice.error}</p>}
        <div className="quick" role="group" aria-label="Example questions">
          {SUGGESTIONS.map((question) => (
            <button key={question} type="button" disabled={waiting} onClick={() => ask(question)}>
              {question}
            </button>
          ))}
        </div>
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void ask(text);
          }}
        >
          <label className="sr-only" htmlFor="question">Your question</label>
          <input
            id="question"
            value={text}
            maxLength={200}
            autoComplete="off"
            enterKeyHint="send"
            placeholder={voice.listening ? "Listening" : "Ask about this match"}
            onChange={(event) => setText(event.target.value)}
          />
          {voice.supported && (voice.listening || !text) ? (
            <button
              type="button"
              className="primary mic"
              aria-label={voice.listening ? "Stop listening" : "Ask with your voice"}
              data-listening={voice.listening}
              disabled={waiting}
              onClick={voice.listening ? voice.stop : voice.start}
            >
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                <path d={voice.listening ? "M7.5 7.5h9v9h-9z" : "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"} />
              </svg>
            </button>
          ) : (
            <button type="submit" className="primary" disabled={!text.trim() || waiting}>Ask</button>
          )}
        </form>
      </div>
    </div>
  );
}