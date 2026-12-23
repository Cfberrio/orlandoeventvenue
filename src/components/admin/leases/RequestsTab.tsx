import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import HoursRequestsSection, { type ChargePrefill } from "@/components/admin/leases/HoursRequestsSection";
import SocialsTab from "@/components/admin/leases/SocialsTab";
import LesseeAccessCard from "@/components/admin/leases/LesseeAccessCard";
import type { LeaseTenant } from "@/lib/leases";

// Requests tab of a lessee (ClickUp 1dfqjx70y2r + 1dfqjx70rt4): holiday /
// special hours and socials sent through the lessee request link, waiting for
// Luis. The link itself lives on the Leases page.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export default function RequestsTab({
  tenant,
  onAddCharge,
  onTenantChanged,
}: {
  tenant: LeaseTenant;
  onAddCharge: (prefill: ChargePrefill) => void;
  onTenantChanged: () => Promise<void> | void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);

  // An older private link made only for this lessee (D&R's /social/ link).
  const oldLinkKey = ["lease-tenant-link", tenant.id];
  const { data: oldLink } = useQuery({
    queryKey: oldLinkKey,
    queryFn: async () => {
      const { data, error } = await db
        .from("lease_social_links")
        .select("id, created_at")
        .eq("tenant_id", tenant.id)
        .eq("active", true)
        .maybeSingle();
      if (error) throw error;
      return data as { id: string; created_at: string } | null;
    },
  });

  const toggleSocials = async (on: boolean) => {
    setSaving(true);
    const { error } = await db.from("lease_tenants").update({ allows_socials: on }).eq("id", tenant.id);
    setSaving(false);
    if (error) {
      toast({ title: "Could not save", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: on ? "Event requests on" : "Event requests off" });
    await onTenantChanged();
  };

  const turnOffOldLink = async () => {
    if (!oldLink) return;
    if (!window.confirm("Turn off this lessee's old private link? They use the general request link from then on.")) return;
    const { error } = await db
      .from("lease_social_links")
      .update({ active: false, revoked_at: new Date().toISOString() })
      .eq("id", oldLink.id);
    if (error) {
      toast({ title: "Could not turn it off", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Old link turned off" });
    await queryClient.invalidateQueries({ queryKey: oldLinkKey });
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-5 space-y-3 text-sm">
          <p className="text-muted-foreground">
            Requests come through the OEV Lessee Dashboard (below) or the lessee request link on the Leases page. A pending request changes nothing on any
            calendar. Approve or decline here; the lessee gets an email either way. Google Calendar (staff, GHL) and
            Peerspace still get updated by hand after an approval.
          </p>
          <div className="flex items-center gap-3">
            <Switch
              id="allows-socials"
              checked={!!tenant.allows_socials}
              disabled={saving}
              onCheckedChange={(v) => void toggleSocials(v)}
            />
            <Label htmlFor="allows-socials">This lessee can request events</Label>
          </div>
          {oldLink && (
            <div className="flex flex-wrap items-center gap-3">
              <span>
                Their old private link (made {new Date(oldLink.created_at).toLocaleDateString("en-US")}) still works.
              </span>
              <Button size="sm" variant="outline" onClick={turnOffOldLink}>
                Turn it off
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <LesseeAccessCard tenantId={tenant.id} />
      <HoursRequestsSection tenantId={tenant.id} onAddCharge={onAddCharge} />
      <SocialsTab tenantId={tenant.id} onAddCharge={onAddCharge} />
    </div>
  );
}
