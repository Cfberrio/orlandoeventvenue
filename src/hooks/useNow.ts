import { useEffect, useState } from "react";

/**
 * The current time, refreshed every `intervalMs`. Pages that classify events
 * by time (Upcoming → Done when an event ends) re-render on their own, so a
 * phone left open during an event flips to Done without a reload.
 */
export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
