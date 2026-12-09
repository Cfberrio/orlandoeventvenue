import { Badge } from "@/components/ui/badge";
import type { SignedState } from "@/lib/leases";

const LABEL: Record<SignedState, string> = {
  signed: "Signed",
  missing_copy: "Signed, copy not uploaded",
  unsigned: "Not signed",
  draft: "Draft, not sent",
};

const CLASS: Record<SignedState, string> = {
  signed: "bg-emerald-100 text-emerald-800 border-emerald-200",
  missing_copy: "bg-amber-100 text-amber-800 border-amber-200",
  unsigned: "bg-red-100 text-red-800 border-red-200",
  draft: "bg-slate-100 text-slate-700 border-slate-200",
};

export default function SignedBadge({ state }: { state: SignedState }) {
  return (
    <Badge variant="outline" className={CLASS[state]}>
      {LABEL[state]}
    </Badge>
  );
}
