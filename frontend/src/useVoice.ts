import { useEffect, useRef, useState } from "react";

// The browser's own speech recognition. TypeScript has no types for it yet.
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: (event: {
    results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
  }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionClass = new () => Recognition;

const browser = window as unknown as {
  SpeechRecognition?: RecognitionClass;
  webkitSpeechRecognition?: RecognitionClass;
};
const SpeechRecognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;

const LANGUAGE = "en-IN";
const problems: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it for this site in your browser.",
  "service-not-allowed": "This browser doesn't allow voice questions. You can type instead.",
  "audio-capture": "No microphone was found.",
  "no-speech": "I didn't hear anything. Try again.",
  network: "Voice needs an internet connection.",
};

/** Turns speech into text. `onWords` gets the words so far, `onDone` the whole question. */
export function useVoice({ onWords, onDone }: {
  onWords: (text: string) => void;
  onDone: (text: string) => void;
}) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<Recognition | null>(null);

  useEffect(() => () => {
    current.current?.abort();
    window.speechSynthesis?.cancel();
  }, []);

  function start() {
    if (!SpeechRecognition || current.current) return;
    window.speechSynthesis?.cancel(); // Don't listen to our own answer.
    const recognition = new SpeechRecognition();
    let text = "";
    recognition.lang = LANGUAGE;
    recognition.interimResults = true;
    recognition.onresult = ({ results }) => {
      text = Array.from(results, (result) => result[0]?.transcript ?? "").join(" ").trim();
      onWords(text);
    };
    recognition.onerror = ({ error: code }) => {
      text = "";
      if (code !== "aborted") setError(problems[code] ?? "That didn't work. Try again, or type.");
    };
    recognition.onend = () => {
      current.current = null;
      setListening(false);
      if (text) onDone(text);
    };
    current.current = recognition;
    setError(null);
    setListening(true);
    recognition.start();
  }

  return {
    supported: SpeechRecognition !== undefined,
    listening,
    error,
    start,
    /** Ends the question early. The words so far are still used. */
    stop: () => current.current?.stop(),
  };
}

/** Reads an answer out loud. "161/9" is said as "161 for 9". */
export function speak(text: string): void {
  if (!window.speechSynthesis) return;
  const speech = new SpeechSynthesisUtterance(text.replace(/(\d+)\/(\d+)/g, "$1 for $2"));
  speech.lang = LANGUAGE;
  window.speechSynthesis.speak(speech);
}