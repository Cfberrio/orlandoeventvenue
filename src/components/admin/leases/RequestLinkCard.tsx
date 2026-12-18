import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { Copy, Link2, Loader2 } from "lucide-react";
import { hashSocialToken, newSocialToken } from "@/lib/leaseSocial";
import { requestLinkUrl } from "@/lib/leaseRequest";

// The one request link every lessee uses (ClickUp 1dfqjx70y2r + 1dfqjx70rt4).
// Only its SHA-256 is stored, so the link is shown once, right after it is made.

// The generated tables do not know these yet; same pattern as leaseTable().
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export default function RequestLinkCard() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [newLink, setNewLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const key = ["lease-general-link"];
  const { data: link, isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await db
        .from("lease_social_links")
        .select("id, created_at")
        .is("tenant_id", null)
        .eq("active", true)
        .maybeSingle();
      if (error) throw error;
      return data as { id: string; created_at: string } | null;
    },
  });

  const makeLink = async () => {
    if (link && !window.confirm("Make a new link? The current link stops working right away for every lessee.")) return;
    setBusy(true);
    try {
      const token = newSocialToken();
      const { error } = await db.rpc("rotate_general_lease_link", { p_token_hash: await hashSocialToken(token) });
      if (error) throw error;
      setNewLink(requestLinkUrl(token));
      await queryClient.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast({ title: "Could not make the link", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast({ title: "Copied" });
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Lessee request link</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          One link for every lessee, in English and Spanish. They pick who they are, then: closed that day, different
          hours, extra hours, or a social (only lessees allowed socials). Nothing changes on any calendar until you approve
          it in the lessee's Requests tab. Holiday and special hours under 30 days ahead come in marked short notice.
        </p>
        {isLoading ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : newLink ? (
          <div className="space-y-2">
            <p className="font-medium">Copy it now. For safety it is shown only once.</p>
            <div className="flex gap-2">
              <Input readOnly value={newLink} onFocus={(e) => e.currentTarget.select()} />
              <Button variant="outline" onClick={() => copy(newLink)} aria-label="Copy link">
                <Copy className="h-4 w-4" />
              </Button>
            </div>
          </div>
        ) : link ? (
          <p>
            Active since {new Date(link.created_at).toLocaleDateString("en-US")}. If it got lost or shared with the wrong
            person, make a new one: the old one stops working.
          </p>
        ) : (
          <p>No link yet.</p>
        )}
        <Button variant={link ? "outline" : "default"} size="sm" onClick={makeLink} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Link2 className="h-4 w-4 mr-2" />}
          {link ? "Make a new link" : "Make link"}
        </Button>
      </CardContent>
    </Card>
  );
}
