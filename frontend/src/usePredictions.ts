import { useCallback, useEffect, useState } from "react";
import type { Bucket } from "../../server/src/engine/predictions.js";
import type { Snapshot } from "./liveMatch.js";
import { api, useUser } from "./session.js";

export interface Prediction {
  loop: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
}

type OverId = Pick<Prediction, "loop" | "innings" | "over">;

export const sameOver = (a: OverId, b: OverId) =>
  a.loop === b.loop && a.innings === b.innings && a.over === b.over;

/** The over that can be predicted now. In the last over, it belongs to the next match. */
export function openOverId({ open, loop }: Snapshot): OverId | null {
  return open && {
    loop: open.nextMatch ? loop + 1 : loop, innings: open.innings, over: open.over,
  };
}

/** Changes each time an over ends, which is when the server has given out the points. */
export const lastOverKey = ({ lastOver }: Snapshot) =>
  lastOver && `${lastOver.loop}-${lastOver.innings}-${lastOver.over}`;

/** The fan's own predictions. Empty for a visitor. */
export function usePredictions(matchId: string, snapshot: Snapshot) {
  const userId = useUser()?.id;
  const [list, setList] = useState<Prediction[]>([]);
  const overKey = lastOverKey(snapshot);

  useEffect(() => {
    setList([]);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let current = true;
    api<{ predictions: Prediction[] }>(`/matches/${encodeURIComponent(matchId)}/predictions`)
      .then(({ predictions }) => current && setList(predictions))
      .catch(() => {}); // Tried again after the next over
    return () => {
      current = false;
    };
  }, [matchId, userId, overKey]);

  const place = useCallback(async (over: OverId, bucket: Bucket) => {
    const { prediction } = await api<{ prediction: Prediction }>(
      `/matches/${encodeURIComponent(matchId)}/predictions`,
      { innings: over.innings, over: over.over, bucket },
    );
    setList((all) => [prediction, ...all.filter((p) => !sameOver(p, prediction))]);
  }, [matchId]);

  const find = (over: OverId | null) => (over && list.find((p) => sameOver(p, over))) || null;
  return { find, place };
}

export type Predictions = ReturnType<typeof usePredictions>;