import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";

/**
 * Drops every cached query when a different account signs in on the same page
 * load, so nothing the previous account saw is shown to the next one. Most
 * query keys do not carry the user id.
 */
export function AccountCacheReset() {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id;
  const lastUserId = useRef<string>();

  useEffect(() => {
    if (!userId) return;
    if (lastUserId.current && lastUserId.current !== userId) queryClient.clear();
    lastUserId.current = userId;
  }, [userId, queryClient]);

  return null;
}
