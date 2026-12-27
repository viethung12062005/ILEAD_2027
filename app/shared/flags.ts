/* Feature flag definitions: known names, safe defaults and remove-by dates. Database stores only overrides. */
export const FLAG_LEVELS = ["off", "oc", "groups", "on"] as const;
export type FlagLevel = (typeof FLAG_LEVELS)[number];

export const FLAG_NAMES = ["weave", "hello", "live", "lanterns", "feedback", "merch", "photos", "chat", "connect", "play"] as const;
export type FlagName = (typeof FLAG_NAMES)[number];

export interface FlagDef {
  name: FlagName;
  defaultLevel: FlagLevel;
  removeBy: string;
  description: string;
}

export const FLAGS: Record<FlagName, FlagDef> = {
  weave: { name: "weave", defaultLevel: "on", removeBy: "2027-02-15", description: "My Weave notes and commitments" },
  hello: { name: "hello", defaultLevel: "on", removeBy: "2027-02-15", description: "Hello code scan to meet people" },
  live: { name: "live", defaultLevel: "on", removeBy: "2027-02-15", description: "Live hall polls and questions" },
  lanterns: { name: "lanterns", defaultLevel: "on", removeBy: "2027-02-15", description: "Live lanterns moment" },
  feedback: { name: "feedback", defaultLevel: "on", removeBy: "2027-02-15", description: "Daily feedback form" },
  merch: { name: "merch", defaultLevel: "on", removeBy: "2027-02-15", description: "Merchandise details" },
  photos: { name: "photos", defaultLevel: "on", removeBy: "2027-02-15", description: "Moments: photos everybody shares" },
  chat: { name: "chat", defaultLevel: "on", removeBy: "2027-02-15", description: "Chat of a room and of a tribe" },
  connect: { name: "connect", defaultLevel: "on", removeBy: "2027-02-15", description: "Cards and people to meet" },
  play: { name: "play", defaultLevel: "on", removeBy: "2027-02-15", description: "Badges, missions of the day and the committee board" }
};

export const isFlagName = (v: string): v is FlagName => (FLAG_NAMES as readonly string[]).includes(v);
export const isFlagLevel = (v: string): v is FlagLevel => (FLAG_LEVELS as readonly string[]).includes(v);

export function defaultFlags(): Record<FlagName, boolean> {
  const out = {} as Record<FlagName, boolean>;
  for (const name of FLAG_NAMES) out[name] = FLAGS[name].defaultLevel === "on";
  return out;
}
