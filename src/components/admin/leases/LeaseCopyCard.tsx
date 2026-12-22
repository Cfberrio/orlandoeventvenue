import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Loader2, RotateCcw, Type } from "lucide-react";
import { LANG_LABEL, type Lang } from "@/lib/leaseRequest";
import {
  COPY_FIELDS,
  LEASE_COPY_QUERY_KEY,
  applyLeaseCopy,
  defaultCopy,
  fetchLeaseCopy,
  type CopyRow,
} from "@/lib/leaseRequestCopy";

// Leases page: OEV edits the words lessees see on the request link and the
// Lessee Dashboard (2026-12-22). Saved texts live in lease_request_copy; a
// text equal to the default is stored as no row, so "Reset" brings back the
// wording in the code.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const LANGS: Lang[] = ["en", "es"];
const id = (key: string, lang: Lang) => `${key}|${lang}`;

export default function LeaseCopyCard() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const { data: rows = [], isLoading } = useQuery({ queryKey: LEASE_COPY_QUERY_KEY, queryFn: fetchLeaseCopy });
  const saved = useMemo(() => new Map(rows.map((r) => [id(r.key, r.lang), r.value])), [rows]);

  const current = (key: string, lang: Lang) => saved.get(id(key, lang)) ?? defaultCopy(key, lang);
  const value = (key: string, lang: Lang) => draft[id(key, lang)] ?? current(key, lang);

  const groups = useMemo(() => {
    const out: { group: string; fields: typeof COPY_FIELDS }[] = [];
    for (const f of COPY_FIELDS) {
      const g = out.find((x) => x.group === f.group);
      if (g) g.fields.push(f);
      else out.push({ group: f.group, fields: [f] });
    }
    return out;
  }, []);

  const startEditing = () => {
    setDraft({});
    setOpen(true);
  };

  const changed = Object.entries(draft).filter(([k, v]) => {
    const [key, lang] = k.split("|") as [string, Lang];
    return v !== current(key, lang);
  });

  const save = async () => {
    const upserts: CopyRow[] = [];
    const deletes: { key: string; lang: Lang }[] = [];
    for (const [k, raw] of changed) {
      const [key, lang] = k.split("|") as [string, Lang];
      const v = raw.trim();
      if (!v || v === defaultCopy(key, lang)) deletes.push({ key, lang });
      else upserts.push({ key, lang, value: v });
    }
    setSaving(true);
    if (upserts.length) {
      const { error } = await db
        .from("lease_request_copy")
        .upsert(upserts, { onConflict: "key,lang" });
      if (error) {
        setSaving(false);
        toast({ title: "Could not save", description: error.message, variant: "destructive" });
        return;
      }
    }
    for (const d of deletes) {
      const { error } = await db.from("lease_request_copy").delete().eq("key", d.key).eq("lang", d.lang);
      if (error) {
        setSaving(false);
        toast({ title: "Could not reset a text", description: error.message, variant: "destructive" });
        await queryClient.invalidateQueries({ queryKey: LEASE_COPY_QUERY_KEY });
        return;
      }
    }
    const fresh = await queryClient.fetchQuery({ queryKey: LEASE_COPY_QUERY_KEY, queryFn: fetchLeaseCopy });
    applyLeaseCopy(fresh);
    setSaving(false);
    setOpen(false);
    toast({
      title: `Saved ${changed.length} text${changed.length === 1 ? "" : "s"}`,
      description: "Lessees see it the next time they open the page.",
    });
  };

  return (
    <Card>
      <CardContent className="pt-5 flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="space-y-1">
          <div className="font-medium flex items-center gap-2">
            <Type className="h-4 w-4" /> Lessee page text
            {rows.length > 0 && <Badge variant="secondary">{rows.length} edited</Badge>}
          </div>
          <p className="text-muted-foreground">
            The words lessees see on the request link and the Lessee Dashboard, in English and Spanish.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={startEditing} disabled={isLoading}>
          Edit text
        </Button>
      </CardContent>

      <Dialog open={open} onOpenChange={(o) => !saving && setOpen(o)}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Lessee page text</DialogTitle>
            <DialogDescription>
              Change any text, then Save. Reset puts back the original wording. Changing a rule's text does not
              change the rule itself.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6">
            {groups.map(({ group, fields }) => (
              <section key={group} className="space-y-3">
                <h3 className="font-semibold text-sm border-b pb-1">{group}</h3>
                {fields.map((f) => {
                  const isEdited = LANGS.some((l) => value(f.key, l) !== defaultCopy(f.key, l));
                  return (
                    <div key={f.key} className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <Label className="text-sm">{f.label}</Label>
                        {isEdited && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            onClick={() =>
                              setDraft((d) => ({
                                ...d,
                                [id(f.key, "en")]: defaultCopy(f.key, "en"),
                                [id(f.key, "es")]: defaultCopy(f.key, "es"),
                              }))
                            }
                          >
                            <RotateCcw className="h-3 w-3 mr-1" /> Reset
                          </Button>
                        )}
                      </div>
                      {f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
                      <div className="grid gap-2 sm:grid-cols-2">
                        {LANGS.map((l) => {
                          const v = value(f.key, l);
                          const onChange = (e: { target: { value: string } }) =>
                            setDraft((d) => ({ ...d, [id(f.key, l)]: e.target.value }));
                          const label = LANG_LABEL[l];
                          return f.list || f.long ? (
                            <Textarea
                              key={l}
                              aria-label={`${f.label} (${label})`}
                              placeholder={label}
                              rows={f.list ? 4 : 2}
                              maxLength={2000}
                              value={v}
                              onChange={onChange}
                            />
                          ) : (
                            <Input
                              key={l}
                              aria-label={`${f.label} (${label})`}
                              placeholder={label}
                              maxLength={2000}
                              value={v}
                              onChange={onChange}
                            />
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </section>
            ))}
          </div>

          <DialogFooter className="sticky bottom-0 bg-background pt-3">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              Close
            </Button>
            <Button onClick={() => void save()} disabled={saving || changed.length === 0}>
              {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              Save{changed.length ? ` (${changed.length})` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
