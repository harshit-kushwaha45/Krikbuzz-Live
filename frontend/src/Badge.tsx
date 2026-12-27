const initials = (team: string) => team.split(" ").map((word) => word[0]).join("").slice(0, 3);

/** A small team shirt. Hoops or sleeve bands tell the two sides apart, so no extra colour is needed. */
export function Badge({ team, away, quiet = false }: {
  team: string;
  away: boolean;
  quiet?: boolean;
}) {
  return (
    <svg className="badge" data-quiet={quiet} viewBox="0 0 44 40" width="44" height="40" aria-hidden="true">
      <path className="shirt" d="M15 3 4 8 1 18l8 3v16h26V21l8-3L40 8 29 3c-2 5-12 5-14 0z" />
      <path className="trim" d={away ? "M9 28h26M9 32.5h26" : "M4.5 15.5l8 3M39.5 15.5l-8 3"} />
      <text x="22" y="23" textAnchor="middle">{initials(team)}</text>
    </svg>
  );
}