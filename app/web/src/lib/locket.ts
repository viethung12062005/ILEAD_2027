/* Locket on this phone: the board of friends is one small answer, asked when the screen opens and when the app comes back. A picture waits in the outbox until there is signal. */
import { useSyncExternalStore } from "react";
import type { Peer } from "../../../shared/chat.ts";
import { friendPair, type LocketBoard, type LocketFriend, type LocketItem } from "../../../shared/locket.ts";
import { get, now, send } from "./api.ts";
import { atSignOut, flag, message, queue, toast } from "./store.ts";

const empty: LocketBoard & { loaded: boolean } = { friends: [], unseen: 0, loaded: false };
let state = empty, at = 0, pending: Promise<void> | null = null;
const listeners = new Set<() => void>();
const set = (b: Partial<typeof empty>) => { state = { ...state, ...b }; listeners.forEach((l) => l()); };
export const useLocket = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);
export const locketUrl = (id: string, size: "thumb" | "image") => `/api/app/locket/${id}/${size}`;

/* Calls that overlap share one answer, and a screen that opens again within 20 seconds uses what it has. */
export function loadLocket(force = false): Promise<void> {
  if (pending) return pending;
  if (!force && state.loaded && Date.now() - at < 20_000) return Promise.resolve();
  return pending = get<LocketBoard>("/locket").then((b) => { at = Date.now(); set({ ...b, loaded: true }); }, () => undefined).finally(() => { pending = null; });
}
export const ask = async (p: Peer | LocketFriend): Promise<boolean> => {
  try { await send("POST", `/locket/friends/${encodeURIComponent(p.id)}`); } catch (e) { toast(message(e), true); return false; }
  void loadLocket(true); return true;
};
export const unfriend = async (p: Pick<Peer, "id">): Promise<boolean> => {
  try { await send("DELETE", `/locket/friends/${encodeURIComponent(p.id)}`); } catch (e) { toast(message(e), true); return false; }
  set({ friends: state.friends.filter((f) => f.id !== p.id) }); return true;
};
export const history = (person: string) => get<LocketItem[]>(`/locket/with/${encodeURIComponent(person)}`);
export const seen = (id: string) => { void send("POST", `/locket/${id}/seen`).catch(() => undefined); };
export const remove = async (id: string): Promise<boolean> => { try { await send("DELETE", `/locket/${id}`); return true; } catch (e) { toast(message(e), true); return false; } };
/* The same id on every retry, so a bad network never sends twice. */
export function sendLocket(to: string[], caption: string, p: { image: string; thumb: string }) {
  const id = crypto.randomUUID();
  queue({ key: `locket:${id}`, method: "PUT", path: `/locket/${id}`, body: { to, caption, ...p }, label: "Your Locket" }, true);
}
export const locketOn = () => flag("photos");
export { friendPair, now };
atSignOut.push(async () => { state = empty; at = 0; listeners.forEach((l) => l()); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && state.loaded) void loadLocket(); });
