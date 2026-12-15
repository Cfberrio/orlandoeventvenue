import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import {
  ArrowDown,
  ArrowUp,
  Film,
  Image as ImageIcon,
  Lightbulb,
  Link2,
  Music,
  Paperclip,
  Presentation,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  formatBytes,
  isValidLink,
  KIND_META,
  MAX_FILES_PER_MOMENT,
  type MomentKind,
  type ScheduleMoment,
} from "@/lib/productionSchedule";
import { uploadProductionFile } from "./uploadProductionFile";
import { CheckField, type CheckFeature } from "@/lib/check-feature";

export const KIND_ICONS: Record<MomentKind, typeof Film> = {
  video: Film,
  slides: Presentation,
  image: ImageIcon,
  music: Music,
  lighting: Lightbulb,
  other: Sparkles,
};

const KIND_ORDER: MomentKind[] = ["video", "slides", "image", "music", "lighting", "other"];

interface Uploading {
  id: string;
  name: string;
  progress: number;
  error?: string;
}

interface Props {
  index: number;
  total: number;
  moment: ScheduleMoment;
  token: string;
  disabled: boolean;
  /** Functional update, applied to the latest version of this moment. */
  onChange: (fn: (current: ScheduleMoment) => ScheduleMoment) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  onUploadingChange: (busy: boolean) => void;
  check: CheckFeature;
}

export default function MomentCard({ index, total, moment, token, disabled, onChange, onMove, onRemove, onUploadingChange, check }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<Uploading[]>([]);
  const [showLink, setShowLink] = useState(!!moment.link);
  const [dragOver, setDragOver] = useState(false);
  const latest = useRef(moment);
  latest.current = moment;

  const meta = KIND_META[moment.kind];
  const showsMedia = moment.kind !== "lighting";
  const linkInvalid = !!moment.link && !isValidLink(moment.link);

  const set = (patch: Partial<ScheduleMoment>) => onChange((m) => ({ ...m, ...patch }));

  const handleFiles = async (list: FileList | File[]) => {
    const files = Array.from(list);
    const room = MAX_FILES_PER_MOMENT - latest.current.files.length;
    const batch = files.slice(0, Math.max(0, room));
    if (batch.length === 0) return;
    onUploadingChange(true);
    await Promise.all(
      batch.map(async (file) => {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        setUploads((u) => [...u, { id, name: file.name, progress: 0 }]);
        try {
          const ref = await uploadProductionFile(token, file, (p) =>
            setUploads((u) => u.map((x) => (x.id === id ? { ...x, progress: p } : x))),
          );
          onChange((m) => ({ ...m, files: [...m.files, ref] }));
          setUploads((u) => u.filter((x) => x.id !== id));
        } catch (e) {
          const message = e instanceof Error ? e.message : "The upload failed.";
          setUploads((u) => u.map((x) => (x.id === id ? { ...x, error: message } : x)));
        }
      }),
    );
    onUploadingChange(false);
  };

  return (
    <div className="rounded-2xl border bg-card shadow-sm">
      {/* Header */}
      <div className="flex items-center gap-3 border-b px-4 py-3 sm:px-5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
          {index + 1}
        </span>
        <p className="min-w-0 flex-1 truncate font-semibold">
          {moment.title.trim() || <span className="text-muted-foreground font-normal">New moment</span>}
        </p>
        {!disabled && (
          <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => onMove(-1)} disabled={index === 0} aria-label="Move up">
              <ArrowUp className="h-4 w-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => onMove(1)} disabled={index === total - 1} aria-label="Move down">
              <ArrowDown className="h-4 w-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" onClick={onRemove} aria-label="Remove moment">
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        )}
      </div>

      <div className="space-y-5 px-4 py-4 sm:px-5">
        {/* Kind */}
        <div className="space-y-2">
          <Label>What is it?</Label>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {KIND_ORDER.map((k) => {
              const Icon = KIND_ICONS[k];
              const active = moment.kind === k;
              return (
                <button
                  key={k}
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    // Lighting has no link field: a broken link would block the form with nothing to fix.
                    set(k === "lighting" && moment.link && !isValidLink(moment.link) ? { kind: k, link: "" } : { kind: k })
                  }
                  aria-pressed={active}
                  className={cn(
                    "flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-xs font-medium transition-colors",
                    active ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted",
                    disabled && "cursor-not-allowed opacity-70",
                  )}
                >
                  <Icon className="h-5 w-5" />
                  {KIND_META[k].label}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">{meta.hint}</p>
        </div>

        {/* Description */}
        <CheckField check={check} name={`moment-${moment.id}-title`} className="space-y-2">
          <Label htmlFor={`title-${moment.id}`}>Description</Label>
          <Input
            id={`title-${moment.id}`}
            value={moment.title}
            onChange={(e) => set({ title: e.target.value })}
            placeholder={meta.placeholder}
            maxLength={200}
            disabled={disabled}
          />
        </CheckField>

        {/* When */}
        <div className="space-y-2">
          <Label>When?</Label>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">Starts</span>
              <Input type="time" value={moment.start_time ?? ""} onChange={(e) => set({ start_time: e.target.value || null })} disabled={disabled} />
            </div>
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">Ends (optional)</span>
              <Input type="time" value={moment.end_time ?? ""} onChange={(e) => set({ end_time: e.target.value || null })} disabled={disabled} />
            </div>
            <div className="col-span-2 space-y-1 sm:col-span-1">
              <span className="text-xs text-muted-foreground">Duration in min (optional)</span>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={1440}
                value={moment.duration_min ?? ""}
                onChange={(e) => {
                  const n = e.target.value === "" ? null : Math.max(0, Math.min(1440, Math.round(Number(e.target.value))));
                  set({ duration_min: Number.isFinite(n as number) ? n : null });
                }}
                disabled={disabled}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">No exact time? Leave it empty and explain the cue below, like "right after the welcome speech".</p>
        </div>

        {/* Media */}
        {showsMedia && (
          <div className="space-y-2">
            <Label>Your file or link</Label>
            {!disabled && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  if (e.dataTransfer.files?.length) void handleFiles(e.dataTransfer.files);
                }}
                className={cn(
                  "flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors",
                  dragOver ? "border-primary bg-primary/5" : "border-muted-foreground/25",
                )}
              >
                <Upload className="h-6 w-6 text-muted-foreground" />
                <p className="text-sm">
                  Drag a file here or{" "}
                  <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={() => fileInput.current?.click()}>
                    choose one
                  </button>
                </p>
                <p className="text-xs text-muted-foreground">MP4 · MOV · PDF · PPTX · PNG · JPG · MP3 · WAV — up to 2 GB each, 16:9 looks best</p>
                <p className="text-xs text-muted-foreground">We delete your files automatically after the event.</p>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  className="hidden"
                  accept="video/*,image/*,audio/*,.pdf,.ppt,.pptx"
                  onChange={(e) => {
                    if (e.target.files?.length) void handleFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </div>
            )}

            {(moment.files.length > 0 || uploads.length > 0) && (
              <ul className="space-y-2">
                {moment.files.map((f) => (
                  <li key={f.path} className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-sm">
                    <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(f.size)}</span>
                    {!disabled && (
                      <button
                        type="button"
                        className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                        onClick={() => onChange((m) => ({ ...m, files: m.files.filter((x) => x.path !== f.path) }))}
                        aria-label={`Remove ${f.name}`}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </li>
                ))}
                {uploads.map((u) => (
                  <li key={u.id} className="space-y-1.5 rounded-lg border px-3 py-2 text-sm">
                    <div className="flex items-center gap-2">
                      <Upload className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{u.name}</span>
                      {u.error ? (
                        <button
                          type="button"
                          className="rounded p-1 text-muted-foreground hover:text-foreground"
                          onClick={() => setUploads((x) => x.filter((y) => y.id !== u.id))}
                          aria-label="Dismiss"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      ) : (
                        <span className="text-xs text-muted-foreground">{Math.round(u.progress * 100)}%</span>
                      )}
                    </div>
                    {u.error ? <p className="text-xs text-destructive">{u.error}</p> : <Progress value={u.progress * 100} className="h-1.5" />}
                  </li>
                ))}
              </ul>
            )}

            {showLink || moment.link ? (
              <CheckField check={check} name={`moment-${moment.id}-link`} className="space-y-1">
                <div className="relative">
                  <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="pl-9"
                    value={moment.link ?? ""}
                    onChange={(e) => set({ link: e.target.value || null })}
                    placeholder="https://youtube.com/… or a Google Drive / Dropbox link"
                    disabled={disabled}
                    aria-invalid={linkInvalid}
                  />
                </div>
                {linkInvalid && <p className="text-xs text-destructive">The link must start with http:// or https://</p>}
                <p className="text-xs text-muted-foreground">Google Drive or Dropbox? Set sharing to "Anyone with the link".</p>
              </CheckField>
            ) : (
              !disabled && (
                <button type="button" onClick={() => setShowLink(true)} className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
                  <Link2 className="h-4 w-4" /> Paste a YouTube or Drive link instead
                </button>
              )
            )}
          </div>
        )}

        {/* Notes */}
        <div className="space-y-2">
          <Label htmlFor={`notes-${moment.id}`}>Instructions for the technician (optional)</Label>
          <Textarea
            id={`notes-${moment.id}`}
            value={moment.notes}
            onChange={(e) => set({ notes: e.target.value })}
            placeholder={
              moment.kind === "music"
                ? "Song list, clean versions only, volume…"
                : "Start/stop cue, loop it, volume, play after a specific moment…"
            }
            rows={3}
            maxLength={4000}
            disabled={disabled}
          />
        </div>
      </div>
    </div>
  );
}
