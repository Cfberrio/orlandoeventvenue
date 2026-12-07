import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  NOTES_MAX_LENGTH,
  OTHER_MAX_LENGTH,
  SURVEY_ACK_TEXT,
  SURVEY_QUESTIONS,
  isStreaming,
  type ProductionSurvey,
  type SurveyQuestion,
} from "@/lib/productionSurvey";

/**
 * Live Workshop production survey, shown in the Add-Ons step only when the
 * client picks the workshop package (ClickUp 1dfqjx6y5d8). Multiple choice;
 * free text only for "Other" and Q12. Only the price acknowledgement is
 * required: blank answers are flagged to the producer, who follows up.
 */
export default function ProductionSurveyForm({
  value,
  onChange,
  ackError,
}: {
  value: ProductionSurvey;
  /** Receives only the changed fields; the parent merges them (functional update, no stale state). */
  onChange: (patch: Partial<ProductionSurvey>) => void;
  ackError: boolean;
}) {
  const set = (patch: Partial<ProductionSurvey>) => onChange(patch);

  const renderQuestion = (q: SurveyQuestion) => {
    if (q.key === "platform" && !isStreaming(value)) return null;
    const id = `ps-${q.key}`;
    return (
      <fieldset key={q.key} className="space-y-2" data-testid={id}>
        <legend className="font-medium">
          {q.number}. {q.label.en}
        </legend>

        {q.kind === "choice" && q.options && (
          <RadioGroup
            value={(value[q.key] as string) || ""}
            onValueChange={(v) => set({ [q.key]: v } as Partial<ProductionSurvey>)}
            className="flex flex-wrap gap-x-5 gap-y-2"
          >
            {q.options.map((o) => (
              <div key={o.value} className="flex items-center gap-2">
                <RadioGroupItem value={o.value} id={`${id}-${o.value}`} />
                <Label htmlFor={`${id}-${o.value}`} className="font-normal cursor-pointer">
                  {o.label.en}
                </Label>
              </div>
            ))}
          </RadioGroup>
        )}

        {q.otherKey && value[q.key] === q.otherValue && (
          <Input
            aria-label={`${q.label.en} (other)`}
            placeholder="Please specify"
            maxLength={OTHER_MAX_LENGTH}
            className="max-w-sm"
            value={value[q.otherKey]}
            onChange={(e) => set({ [q.otherKey!]: e.target.value } as Partial<ProductionSurvey>)}
          />
        )}

        {q.kind === "time" && (
          <Input
            id={id}
            type="time"
            aria-label={q.label.en}
            className="max-w-[10rem]"
            value={value.startTime}
            onChange={(e) => set({ startTime: e.target.value })}
          />
        )}

        {q.kind === "text" && (
          <Textarea
            id={id}
            aria-label={q.label.en}
            rows={3}
            maxLength={NOTES_MAX_LENGTH}
            value={value.notes}
            onChange={(e) => set({ notes: e.target.value })}
          />
        )}

        {q.help && <p className="text-sm text-muted-foreground">{q.help.en}</p>}
      </fieldset>
    );
  };

  return (
    <section
      className="border rounded-lg p-4 md:p-5 bg-accent/20 space-y-5"
      aria-labelledby="production-survey-title"
      data-testid="production-survey-form"
    >
      <div>
        <h3 id="production-survey-title" className="text-lg font-semibold">
          Live Workshop: production questions
        </h3>
        <p className="text-sm text-muted-foreground">
          A few quick questions so our producer can plan your recording or stream. It takes about a minute.
        </p>
      </div>

      {SURVEY_QUESTIONS.map(renderQuestion)}

      <div
        id="production-survey-ack"
        className={`flex items-start gap-3 rounded-md border p-3 ${ackError ? "border-destructive" : ""}`}
      >
        <Checkbox
          id="ps-ack"
          checked={!!value.acknowledgedAt}
          onCheckedChange={(c) => set({ acknowledgedAt: c === true ? new Date().toISOString() : null })}
          aria-invalid={ackError}
          aria-describedby={ackError ? "ps-ack-error" : undefined}
          className="mt-0.5"
        />
        <div>
          <Label htmlFor="ps-ack" className="cursor-pointer leading-snug">
            {SURVEY_ACK_TEXT}
          </Label>
          {ackError && (
            <p id="ps-ack-error" role="alert" className="mt-1 text-sm text-destructive">
              Please check this box to continue.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
