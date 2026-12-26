/* What this person already rated and sent. Kept apart from the rating screens, which load only when opened. */
import { useEffect, useState } from "react";
import { get } from "./api.ts";

interface Mine { rated: { item: string; stars: number; comment: string | null; anonymous: boolean }[]; closing: boolean }

export function useMine() {
  const [m, setM] = useState<Mine | undefined>();
  useEffect(() => { let on = true; get<Mine>("/feedback/mine").then((r) => on && setM(r)).catch(() => on && setM({ rated: [], closing: false })); return () => { on = false; }; }, []);
  return [m, setM] as const;
}
