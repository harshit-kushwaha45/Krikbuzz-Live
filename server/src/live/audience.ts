// How many fans this server has on each match. AI commentary is written only while
// somebody is watching, because free AI requests are limited.

const fans = new Map<string, number>();

export function fanJoined(matchId: string): void {
  fans.set(matchId, (fans.get(matchId) ?? 0) + 1);
}

export function fanLeft(matchId: string): void {
  const left = (fans.get(matchId) ?? 1) - 1;
  if (left > 0) fans.set(matchId, left);
  else fans.delete(matchId);
}

export const hasAudience = (matchId: string) => fans.has(matchId);