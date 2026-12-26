/* The gate decision. The scanner runs it offline and the server runs it again when the record arrives. */
import type { Checkpoint, Verdict } from "./types.ts";

export function judge(cp: Checkpoint, person: { expected: boolean; doneAt: number | null } | null, now: number): Verdict {
  if (!person) return "unknown";
  if (person.doneAt !== null) return "repeat";
  if (!person.expected) return "wrong";
  return cp.lateAt !== null && now > cp.lateAt ? "late" : "ok";
}
export const PASS_PREFIX = "IL27P.";
export const HELLO_PREFIX = "IL27H.";
/* How the server lists a pass (sha in api/src/platform/auth.ts). The phone must build exactly the same text. */
export const passHash = async (value: string): Promise<string> => {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return btoa(String.fromCharCode(...d)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};
/* Value inside a scanned code, or null when it is another kind of code. */
export const codeValue = (raw: string, prefix: string): string | null =>
  raw.startsWith(prefix) && /^[\w-]{20,64}$/.test(raw.slice(prefix.length)) ? raw.slice(prefix.length) : null;
