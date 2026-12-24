import type { ChangeEvent } from "react";
import { Camera } from "lucide-react";
import { isAndroid } from "@/lib/mobile/platform";
import { cn } from "@/lib/utils";

// Android app only. Its web view opens a plain file picker for a photo field;
// iOS and mobile browsers already offer the camera there. `capture` makes
// Capacitor open the camera app.
export function TakePhotoButton({
  onChange,
  disabled,
  className,
}: {
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  className?: string;
}) {
  if (!isAndroid()) return null;
  return (
    <label
      className={cn(
        "inline-flex h-10 items-center justify-center gap-2 rounded-md border border-border px-3 text-sm",
        disabled ? "opacity-50" : "cursor-pointer",
        className,
      )}
    >
      <Camera className="h-5 w-5 text-muted-foreground" aria-hidden />
      Take photo
      <input type="file" accept="image/*" capture="environment" className="hidden" disabled={disabled} onChange={onChange} />
    </label>
  );
}
