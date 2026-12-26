/* Locket: a small square picture for accepted friends. Rules and shapes shared by the app and the API. */
export const LOCKET_CAPTION = 40, LOCKET_MAX_TO = 20, LOCKET_PER_HOUR = 12, LOCKET_TOTAL = 40, LOCKET_IMAGE_BYTES = 60_000, LOCKET_THUMB_BYTES = 8_000;
/* GET /locket  ->  LocketBoard.  PUT /locket/:id { to, caption, image, thumb }.  POST|DELETE /locket/friends/:person.  GET /locket/with/:person -> LocketItem[]. */
export type FriendState = "friends" | "sent" | "asked";
export interface LocketItem { id: string; at: number; caption: string; mine: boolean; seen: boolean }
export interface LocketFriend { id: string; name: string; committee: string; state: FriendState; latest: LocketItem | null }
export interface LocketBoard { friends: LocketFriend[]; unseen: number }
export const friendPair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);
