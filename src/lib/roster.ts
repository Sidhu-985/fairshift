import type { Category, Conflict, Judge, Team } from "./types";

const judge = (id: string, name: string, role: string, expertise: Category[], status: Judge["status"] = "active"): Judge => ({
  id, name, role, expertise, status, leavesAtSlot: null, fromSlot: 1,
});

/** Fictional people and projects. */
export const JUDGES: Judge[] = [
  judge("anjali", "Anjali Rao", "Product lead", ["health", "campus"]),
  judge("rahul", "Rahul Verma", "Embedded engineer", ["farming", "energy"]),
  judge("priya-n", "Priya Nair", "Data scientist", ["health", "farming"]),
  judge("priya-m", "Priya Menon", "UX researcher", ["campus", "health"]),
  judge("karthik", "Karthik Iyer", "Startup mentor", ["energy", "campus"]),
  judge("neha", "Neha Kulkarni", "Professor, ECE", ["energy", "farming"]),
  judge("arun", "Arun Thomas", "Backend engineer", ["campus", "energy"]),
  judge("farah", "Farah Khan", "Agritech founder", ["farming", "health"]),
  judge("meera", "Meera Joshi", "Assistant professor", ["health", "energy"], "reserve"),
  judge("joseph", "Joseph Mathew", "Alumni engineer", ["farming", "campus"], "reserve"),
];

const names: [string, Category][] = [
  ["PulsePatch", "health"], ["CropWhisper", "farming"], ["HostelHive", "campus"], ["SunShare", "energy"],
  ["MediQueue", "health"], ["MandiMeter", "farming"], ["LostLoop", "campus"], ["WattWatch", "energy"],
  ["VoiceVitals", "health"], ["PestLens", "farming"], ["MessMate", "campus"], ["GridGuard", "energy"],
  ["SilverSteps", "health"], ["AquaRow", "farming"], ["SeatSense", "campus"], ["BioBrick", "energy"],
  ["DoseBuddy", "health"], ["SoilStory", "farming"], ["LabLedger", "campus"], ["HeatHarvest", "energy"],
  ["SignSpeak", "health"], ["CattleCare", "farming"], ["RideCircle", "campus"], ["PedalPower", "energy"],
];
export const TEAMS: Team[] = names.map(([name, category], i) => ({
  id: `t${i + 1}`, number: i + 1, name, category, table: `${"ABCD"[Math.floor(i / 6)]}${(i % 6) + 1}`,
}));

export const CONFLICTS: Conflict[] = [
  { judgeId: "neha", teamId: "t8", reason: "Project guide" },
  { judgeId: "neha", teamId: "t12", reason: "Project guide" },
  { judgeId: "arun", teamId: "t3", reason: "Sibling on the team" },
  { judgeId: "farah", teamId: "t6", reason: "Advises the team" },
  { judgeId: "priya-m", teamId: "t11", reason: "Former student" },
  { judgeId: "meera", teamId: "t5", reason: "Project guide" },
];
