/* One JSON line per error. Error messages can quote what a person typed, so only the type, the database code and code positions are written. */
export function logError(event: string, e: unknown, extra: Record<string, unknown> = {}) {
  const err = (e ?? {}) as { name?: unknown; code?: unknown; stack?: unknown };
  const where = typeof err.stack === "string" ? err.stack.split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 4).map((l) => l.trim()) : [];
  console.error(JSON.stringify({
    level: "error", event, ...extra,
    error: typeof err.name === "string" ? err.name : "Error",
    ...(typeof err.code === "string" || typeof err.code === "number" ? { code: err.code } : {}),
    where
  }));
}
