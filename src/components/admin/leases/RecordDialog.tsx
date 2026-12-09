import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Loader2 } from "lucide-react";

/**
 * One form for every record on the Leases page (tenant, lease, signer,
 * contact, charge, open item). Values go back as typed: "" becomes null,
 * numbers are parsed, checkboxes are booleans.
 */
export type FieldType = "text" | "textarea" | "number" | "date" | "select" | "switch" | "email";

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: { value: string; label: string }[];
  placeholder?: string;
  hint?: string;
  step?: string;
  /** Half-width column on wide screens. */
  half?: boolean;
}

export type RecordValues = Record<string, string | number | boolean | null>;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  fields: FieldDef[];
  initial: RecordValues;
  submitLabel?: string;
  onSubmit: (values: RecordValues) => Promise<void>;
}

function toInput(value: RecordValues[string], type: FieldType): string | boolean {
  if (type === "switch") return value === true;
  if (value === null || value === undefined) return "";
  if (type === "date") return String(value).slice(0, 10);
  return String(value);
}

export default function RecordDialog({ open, onOpenChange, title, fields, initial, submitLabel, onSubmit }: Props) {
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const next: Record<string, string | boolean> = {};
    for (const f of fields) next[f.key] = toInput(initial[f.key] ?? null, f.type);
    setValues(next);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = (key: string, value: string | boolean) => setValues((v) => ({ ...v, [key]: value }));

  const handleSubmit = async () => {
    const out: RecordValues = {};
    for (const f of fields) {
      const raw = values[f.key];
      if (f.type === "switch") {
        out[f.key] = raw === true;
        continue;
      }
      const text = typeof raw === "string" ? raw.trim() : "";
      if (!text) {
        if (f.required) {
          setError(`${f.label} is required`);
          return;
        }
        out[f.key] = null;
        continue;
      }
      if (f.type === "number") {
        const n = Number(text);
        if (!Number.isFinite(n) || n < 0) {
          setError(`${f.label} must be a number, 0 or more`);
          return;
        }
        out[f.key] = n;
      } else if (f.type === "email") {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) {
          setError(`${f.label} is not an email address`);
          return;
        }
        out[f.key] = text.toLowerCase();
      } else {
        out[f.key] = text;
      }
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(out);
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[620px] max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-2">
          {fields.map((f) => {
            const id = `rec-${f.key}`;
            const value = values[f.key];
            return (
              <div key={f.key} className={f.half ? "space-y-1.5" : "space-y-1.5 sm:col-span-2"}>
                {f.type === "switch" ? (
                  <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                    <Label htmlFor={id} className="cursor-pointer">
                      {f.label}
                    </Label>
                    <Switch id={id} checked={value === true} onCheckedChange={(c) => set(f.key, c)} disabled={saving} />
                  </div>
                ) : (
                  <>
                    <Label htmlFor={id}>
                      {f.label}
                      {f.required ? " *" : ""}
                    </Label>
                    {f.type === "textarea" ? (
                      <Textarea
                        id={id}
                        rows={3}
                        value={String(value ?? "")}
                        placeholder={f.placeholder}
                        onChange={(e) => set(f.key, e.target.value)}
                        disabled={saving}
                      />
                    ) : f.type === "select" ? (
                      <select
                        id={id}
                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                        value={String(value ?? "")}
                        onChange={(e) => set(f.key, e.target.value)}
                        disabled={saving}
                      >
                        {!f.required && <option value="">—</option>}
                        {f.options?.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Input
                        id={id}
                        type={f.type === "number" ? "number" : f.type === "date" ? "date" : f.type === "email" ? "email" : "text"}
                        step={f.type === "number" ? f.step ?? "0.01" : undefined}
                        min={f.type === "number" ? "0" : undefined}
                        value={String(value ?? "")}
                        placeholder={f.placeholder}
                        onChange={(e) => set(f.key, e.target.value)}
                        disabled={saving}
                      />
                    )}
                  </>
                )}
                {f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
              </div>
            );
          })}
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {submitLabel ?? "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
