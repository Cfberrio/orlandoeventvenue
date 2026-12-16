import { supabase } from "@/integrations/supabase/client";

/** Database functions the public booking flow may call. The generated types
 * don't know them yet. */
type PublicRpcName = "get_public_booked_slots" | "create_public_booking" | "get_booking_confirmation";

type UntypedRpc = (
  fn: string,
  args?: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

export async function publicRpc<T>(
  fn: PublicRpcName,
  args?: Record<string, unknown>,
): Promise<{ data: T | null; error: { message: string } | null }> {
  // Called on the client, never detached: an unbound rpc loses `this` and throws.
  const { data, error } = await (supabase as unknown as { rpc: UntypedRpc }).rpc(fn, args);
  return { data: (data ?? null) as T | null, error };
}
