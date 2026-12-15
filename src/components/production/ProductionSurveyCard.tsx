import { useState } from "react";
import { format, parseISO } from "date-fns";
import { AlertTriangle, CheckCircle2, Clapperboard, XCircle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useToast } from "@/hooks/use-toast";
import { useSetProductionReview } from "@/hooks/useStaffData";
import { errorText } from "@/lib/staffPortal";
import {
  REVIEW_REASON_MAX,
  REVIEW_COST_MAX,
  SURVEY_QUESTIONS,
  answerText,
  blankQuestions,
  reviewError,
  surveyFlags,
  type ProductionDecision,
  type ProductionReview,
  type ProductionSurvey,
  type SurveyLang,
} from "@/lib/productionSurvey";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

const T = {
  title: { en: "Live Workshop production survey", es: "Cuestionario de producción (Live Workshop)" },
  flagsTitle: { en: "Check these first", es: "Revisar primero" },
  noFlags: { en: "Nothing flagged.", es: "Sin alertas." },
  acknowledged: {
    en: "Client acknowledged the final production price is confirmed by the producer",
    es: "El cliente aceptó que el precio final de producción lo confirma el productor",
  },
  notAcknowledged: { en: "Client did not acknowledge the price note", es: "El cliente no aceptó la nota de precio" },
  reviewTitle: { en: "Producer answer", es: "Respuesta del productor" },
  pending: { en: "Waiting for the producer", es: "Pendiente de respuesta" },
  canDo: { en: "Can do", es: "Se puede" },
  cannotDo: { en: "Can't do", es: "No se puede" },
  costPerHour: { en: "Cost per hour (USD)", es: "Costo por hora (USD)" },
  reason: { en: "Why not", es: "Por qué no" },
  notes: { en: "Notes for the office (optional)", es: "Notas para la oficina (opcional)" },
  save: { en: "Save answer", es: "Guardar respuesta" },
  change: { en: "Change answer", es: "Cambiar respuesta" },
  cancel: { en: "Cancel", es: "Cancelar" },
  saved: { en: "Answer saved", es: "Respuesta guardada" },
  notSaved: { en: "Not saved", es: "No se guardó" },
  by: { en: "by", es: "por" },
  contact: {
    en: "If something is unclear, call or message the client through GHL.",
    es: "Si algo no está claro, llame o escriba al cliente por GHL.",
  },
} as const;

const tr = (k: keyof typeof T, lang: SurveyLang) => T[k][lang];

function when(iso: string): string {
  try {
    return format(parseISO(iso), "MMM d, h:mm a");
  } catch {
    return iso;
  }
}

export function ReviewSummary({ review, lang }: { review: ProductionReview; lang: SurveyLang }) {
  const ok = review.decision === "can_do";
  return (
    <div className={`rounded-md border p-3 text-sm ${ok ? "border-green-300 bg-green-50" : "border-red-300 bg-red-50"}`}>
      <div className="flex items-center gap-2 font-semibold">
        {ok ? <CheckCircle2 className="h-4 w-4 text-green-700" /> : <XCircle className="h-4 w-4 text-red-700" />}
        <span>
          {ok ? tr("canDo", lang) : tr("cannotDo", lang)}
          {ok && review.cost_per_hour != null && ` · $${review.cost_per_hour.toFixed(2)}/${lang === "es" ? "hora" : "hr"}`}
        </span>
      </div>
      {review.reason && <p className="mt-1 whitespace-pre-wrap">{review.reason}</p>}
      {review.reviewed_at && (
        <p className="mt-1 text-xs text-muted-foreground">
          {when(review.reviewed_at)}
          {review.reviewed_by ? ` ${tr("by", lang)} ${review.reviewed_by}` : ""}
        </p>
      )}
    </div>
  );
}

function ReviewForm({
  bookingId,
  lang,
  initial,
  onDone,
}: {
  bookingId: string;
  lang: SurveyLang;
  initial: ProductionReview | null;
  onDone: () => void;
}) {
  const [decision, setDecision] = useState<ProductionDecision | "">(initial?.decision ?? "");
  const [cost, setCost] = useState(initial?.cost_per_hour != null ? String(initial.cost_per_hour) : "");
  const [reason, setReason] = useState(initial?.reason ?? "");
  const setReview = useSetProductionReview();
  const { toast } = useToast();

  // check feature
  const check = useCheckFeature([
    {
      name: "decision",
      ok: decision === "can_do" || decision === "cannot_do",
      label: tr("reviewTitle", lang),
      message: lang === "es" ? "Elija si se puede o no se puede." : "Please choose can do or can't do.",
    },
    {
      name: "cost",
      ok: decision !== "can_do" || (!!cost.trim() && Number.isFinite(Number(cost)) && Number(cost) >= 0 && Number(cost) <= REVIEW_COST_MAX),
      label: tr("costPerHour", lang),
      message: lang === "es" ? `Escriba un costo entre 0 y ${REVIEW_COST_MAX}.` : `Please enter a cost from 0 to ${REVIEW_COST_MAX}.`,
    },
    {
      name: "reason",
      ok: decision !== "cannot_do" || !!reason.trim(),
      label: tr("reason", lang),
      message: lang === "es" ? "Escriba por qué no se puede." : "Please say why it can't be done.",
    },
  ]);

  const submit = async () => {
    if (setReview.isPending) return;
    if (!check.run()) return;
    const problem = reviewError({ decision, reason, costPerHour: cost }, lang);
    if (problem) return;
    try {
      await setReview.mutateAsync({
        bookingId,
        decision: decision as ProductionDecision,
        reason,
        costPerHour: decision === "can_do" ? Number(cost) : null,
      });
      toast({ title: tr("saved", lang) });
      onDone();
    } catch (e) {
      toast({ title: tr("notSaved", lang), description: errorText(e), variant: "destructive" });
    }
  };

  return (
    <div className="space-y-3 rounded-md border p-3">
      <CheckField check={check} name="decision">
      <RadioGroup
        value={decision}
        onValueChange={(v) => setDecision(v as ProductionDecision)}
        className="flex flex-wrap gap-4"
        aria-label={tr("reviewTitle", lang)}
      >
        <div className="flex items-center gap-2">
          <RadioGroupItem value="can_do" id={`pr-can-${bookingId}`} />
          <Label htmlFor={`pr-can-${bookingId}`}>{tr("canDo", lang)}</Label>
        </div>
        <div className="flex items-center gap-2">
          <RadioGroupItem value="cannot_do" id={`pr-cannot-${bookingId}`} />
          <Label htmlFor={`pr-cannot-${bookingId}`}>{tr("cannotDo", lang)}</Label>
        </div>
      </RadioGroup>
      </CheckField>

      {decision === "can_do" && (
        <CheckField check={check} name="cost" className="space-y-1">
          <Label htmlFor={`pr-cost-${bookingId}`}>{tr("costPerHour", lang)}</Label>
          <Input
            id={`pr-cost-${bookingId}`}
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            className="max-w-[12rem]"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
          />
        </CheckField>
      )}

      {decision !== "" && (
        <CheckField check={check} name="reason" className="space-y-1">
          <Label htmlFor={`pr-reason-${bookingId}`}>
            {decision === "cannot_do" ? tr("reason", lang) : tr("notes", lang)}
          </Label>
          <Textarea
            id={`pr-reason-${bookingId}`}
            rows={3}
            maxLength={REVIEW_REASON_MAX}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </CheckField>
      )}

      <CheckSummary check={check} lang={lang} />
      <div className="flex gap-2">
        <Button type="button" onClick={submit} disabled={setReview.isPending}>
          {tr("save", lang)}
        </Button>
        {initial && (
          <Button type="button" variant="outline" onClick={onDone} disabled={setReview.isPending}>
            {tr("cancel", lang)}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * The client's Live Workshop answers with the risky ones flagged on top, and
 * the producer's answer (can do + cost per hour / can't do + why).
 * Staff portal: Spanish. Admin BookingDetail: English. ClickUp 1dfqjx6y5d8.
 */
export default function ProductionSurveyCard({
  bookingId,
  survey,
  review,
  canReview,
  showReview,
  lang,
}: {
  bookingId: string;
  survey: ProductionSurvey;
  review: ProductionReview | null;
  /** Show the answer form (Production assignee or admin). */
  canReview: boolean;
  /** Show the producer section at all (it carries a price). */
  showReview: boolean;
  lang: SurveyLang;
}) {
  const [editing, setEditing] = useState(false);
  const flags = surveyFlags(survey, lang);
  const blanks = new Set(blankQuestions(survey).map((q) => q.key));

  return (
    <Card className="border-l-4 border-l-fuchsia-500 bg-fuchsia-500/5" data-testid="production-survey-card">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Clapperboard className="h-5 w-5 text-fuchsia-600" />
          <span>{tr("title", lang)}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <p className="text-sm font-semibold mb-2">{tr("flagsTitle", lang)}</p>
          {flags.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("noFlags", lang)}</p>
          ) : (
            <ul className="space-y-1.5" data-testid="production-survey-flags">
              {flags.map((f) => (
                <li
                  key={f.code}
                  className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>{f.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <dl className="divide-y rounded-md border bg-background text-sm">
          {SURVEY_QUESTIONS.map((q) => (
            <div key={q.key} className="grid gap-1 px-3 py-2 sm:grid-cols-[1fr_1fr] sm:gap-4">
              <dt className="text-muted-foreground">
                {q.number}. {q.label[lang]}
              </dt>
              <dd className={`whitespace-pre-wrap ${blanks.has(q.key) ? "text-amber-700 italic" : "font-medium"}`}>
                {answerText(survey, q, lang)}
              </dd>
            </div>
          ))}
        </dl>

        <Badge
          variant="outline"
          className={`whitespace-normal text-left ${survey.acknowledgedAt ? "border-green-300 bg-green-50 text-green-800" : "border-red-300 bg-red-50 text-red-800"}`}
        >
          {survey.acknowledgedAt ? tr("acknowledged", lang) : tr("notAcknowledged", lang)}
        </Badge>

        {showReview && (
          <div className="space-y-2 border-t pt-4">
            <p className="text-sm font-semibold">{tr("reviewTitle", lang)}</p>
            {review && !editing && <ReviewSummary review={review} lang={lang} />}
            {!review && !canReview && (
              <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900">
                {tr("pending", lang)}
              </Badge>
            )}
            {canReview && (!review || editing) && (
              <ReviewForm bookingId={bookingId} lang={lang} initial={review} onDone={() => setEditing(false)} />
            )}
            {canReview && review && !editing && (
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
                {tr("change", lang)}
              </Button>
            )}
            <p className="text-xs text-muted-foreground">{tr("contact", lang)}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
