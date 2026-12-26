// Fictional players in batting order. The last six in each team bowl.
const squads: Record<string, string[]> = {
  "Mumbai Monsoons": [
    "Aarav Velkar", "Nihal Tambde", "Kabir Sonavle", "Ishan Morvekar", "Devansh Pirola",
    "Rudra Kelsane", "Omkar Jadhwani", "Tanish Bhorkar", "Yash Mirande", "Sarthak Gonde",
    "Farhan Ulde",
  ],
  "Delhi Thunder": [
    "Vihaan Tanwal", "Armaan Khetri", "Lakshay Dabral", "Pranav Suhag", "Ritvik Malhan",
    "Zaid Quraini", "Kunal Behrot", "Harshil Negwal", "Gurtej Sandhar", "Mayank Rautel",
    "Imran Safdari",
  ],
  "Kolkata Comets": [
    "Sourik Lahari", "Anirban Ghoshal", "Rehan Mollick", "Debjit Paulik", "Arko Senapat",
    "Tuhin Barmani", "Neel Chakladar", "Subho Maitrak", "Ayan Dastir", "Wasim Laskari",
    "Pratik Haldor",
  ],
  "Chennai Breakers": [
    "Karthik Varadan", "Surya Elango", "Naveen Pandiraj", "Ashwath Murugesh", "Dinesh Kovilan",
    "Vetri Selvamani", "Joel Rajkumaran", "Hari Thangavel", "Bala Muthiah", "Sanjay Arivoli",
    "Prakash Nadaran",
  ],
};

export function squad(team: string): string[] {
  const players = squads[team];
  if (!players) throw new Error(`No squad for team "${team}".`);
  return players;
}

export const bowlersOf = (team: string): string[] => squad(team).slice(-6);