import { HttpError } from "./http.ts";

/* The only call to the website backend: is this an active admin account? */
export const websiteLogin = (base: string) => async (user: string, password: string) => {
  const res = await fetch(new URL("/api/admin/login", base), {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: user, password }), signal: AbortSignal.timeout(8000)
  });
  if (res.status === 401) return null;
  if (res.status === 429) throw new HttpError(429, "Too many OC sign-in attempts. Please wait a few minutes and try again.", "too_many");
  if (!res.ok) throw new Error(`Website login check answered ${res.status}.`);
  const { user: u } = await res.json() as { user: { name: string; role: string } };
  return { name: u.name, role: u.role };
};
