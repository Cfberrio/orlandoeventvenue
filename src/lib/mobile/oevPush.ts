// The app's one push instance (OEV Ops). Navigation is wired by NativePush
// once the router is up; a tap that launched the app waits for it.
import { supabase } from "@/integrations/supabase/client";
import { createPush, type PushRpcClient } from "./push";
import { isAllowedNativePath } from "./nativeRoutes";

let navigator: ((path: string) => void) | null = null;
let pendingPath: string | null = null;

export const oevPush = createPush({
  client: supabase as unknown as PushRpcClient,
  isAllowedPath: isAllowedNativePath,
  navigate: (path) => {
    if (navigator) navigator(path);
    else pendingPath = path;
  },
});

export function setPushNavigator(fn: ((path: string) => void) | null): void {
  navigator = fn;
  if (fn && pendingPath) {
    const path = pendingPath;
    pendingPath = null;
    fn(path);
  }
}
