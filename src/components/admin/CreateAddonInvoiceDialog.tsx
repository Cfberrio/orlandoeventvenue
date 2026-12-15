import { useEffect, useState, useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Separator } from "@/components/ui/separator";
import { Loader2, Send } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { usePricing } from "@/hooks/usePricing";
import { TABLECLOTH_COLORS, type TableclothColor } from "@/lib/tableclothPrep";
import { BAR_SETUP_LABEL, bartenderHoursProblem, bartenderLineLabel, hoursBetween } from "@/lib/bookingPricing";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

const PACKAGE_LABELS: Record<string, string> = {
  none: "No Package",
  basic: "Basic Package",
  led: "LED Package",
  workshop: "Workshop Package",
};

const MAX_TABLECLOTHS = 10;
const MIN_PACKAGE_HOURS = 4;

interface CreateAddonInvoiceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bookingId: string;
  customerEmail: string;
  customerName: string;
  eventDate: string;
  reservationNumber: string;
  /** Reservation window: bartender hours must fall inside it. */
  bookingStartTime?: string | null;
  bookingEndTime?: string | null;
  /** The booking already has OEV bartender hours (priced in its total). */
  alcoholAlreadyBooked?: boolean;
  /** The booking already has Bar Setup (priced in its total). */
  barSetupAlreadyBooked?: boolean;
  onInvoiceCreated: () => void;
}

export default function CreateAddonInvoiceDialog({
  open,
  onOpenChange,
  bookingId,
  customerEmail,
  customerName,
  eventDate,
  reservationNumber,
  bookingStartTime = null,
  bookingEndTime = null,
  alcoholAlreadyBooked = false,
  barSetupAlreadyBooked = false,
  onInvoiceCreated,
}: CreateAddonInvoiceDialogProps) {
  const [selectedPackage, setSelectedPackage] = useState("none");
  const [packageStartTime, setPackageStartTime] = useState("");
  const [packageEndTime, setPackageEndTime] = useState("");
  const [setupBreakdown, setSetupBreakdown] = useState(false);
  const [tablecloths, setTablecloths] = useState(false);
  const [tableclothQuantity, setTableclothQuantity] = useState(1);
  // Staff set out what the guest picked; OEV stocks black and white (1dfqjx6x0p9).
  const [tableclothColor, setTableclothColor] = useState<TableclothColor | "">("");
  // 2026-12 bar policy (1dfqjx6yzpd): OEV bartender by the hour + Bar Setup.
  const [bartenderPicked, setBartender] = useState(false);
  const [bartenderStartTime, setBartenderStartTime] = useState("");
  const [bartenderEndTime, setBartenderEndTime] = useState("");
  const [barSetupPicked, setBarSetup] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { toast } = useToast();
  const { pricing: p } = usePricing();

  const PACKAGE_RATES: Record<string, number> = {
    none: 0,
    basic: p.package_basic,
    led: p.package_led,
    workshop: p.package_workshop,
  };
  const SETUP_BREAKDOWN_COST = p.setup_breakdown;
  const TABLECLOTH_UNIT_COST = p.tablecloth_rental;
  const TABLECLOTH_CLEANING_FEE = p.tablecloth_cleaning_fee;
  const PROCESSING_FEE_RATE = (p.processing_fee || 3.5) / 100;

  const packageHours = useMemo(() => {
    if (selectedPackage === "none" || !packageStartTime || !packageEndTime) return 0;
    const start = new Date(`2000-01-01T${packageStartTime}`);
    const end = new Date(`2000-01-01T${packageEndTime}`);
    const hours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
    return hours > 0 ? hours : 0;
  }, [selectedPackage, packageStartTime, packageEndTime]);

  const packageCost = useMemo(
    () => (PACKAGE_RATES[selectedPackage] || 0) * packageHours,
    [selectedPackage, packageHours, PACKAGE_RATES]
  );

  const optionalServicesCost = useMemo(() => {
    let cost = 0;
    if (setupBreakdown) cost += SETUP_BREAKDOWN_COST;
    if (tablecloths && tableclothQuantity > 0) {
      cost += tableclothQuantity * TABLECLOTH_UNIT_COST + TABLECLOTH_CLEANING_FEE;
    }
    return cost;
  }, [setupBreakdown, tablecloths, tableclothQuantity, SETUP_BREAKDOWN_COST, TABLECLOTH_UNIT_COST, TABLECLOTH_CLEANING_FEE]);

  // The server re-prices bartender hours and Bar Setup from the same live
  // price list and refuses a mismatch.
  // Never sell again what the booking total already includes.
  const bartender = bartenderPicked && !alcoholAlreadyBooked;
  const barSetup = barSetupPicked && !barSetupAlreadyBooked;
  const bartenderHours = bartender ? Math.max(0, hoursBetween(bartenderStartTime, bartenderEndTime)) : 0;
  const bartenderCost = Math.round(bartenderHours * p.bartender_rate * 100) / 100;
  const barSetupCost = barSetup ? p.bar_setup : 0;
  const barSubtotal = bartenderCost + barSetupCost;
  const bartenderProblem = bartender
    ? bartenderHoursProblem({
        alcoholServed: true,
        bartenderStartTime,
        bartenderEndTime,
        startTime: bookingStartTime,
        endTime: bookingEndTime,
      })
    : null;

  const totalAmount = packageCost + optionalServicesCost + barSubtotal;
  const processingFee = Math.round(totalAmount * PROCESSING_FEE_RATE * 100) / 100;
  const totalWithFee = totalAmount + processingFee;


  const validationError = useMemo(() => {
    if (selectedPackage === "none" && !setupBreakdown && !tablecloths && !bartender && !barSetup) {
      return "Select at least one package or service";
    }
    if (selectedPackage !== "none" && packageHours < MIN_PACKAGE_HOURS) {
      return `Package time must be at least ${MIN_PACKAGE_HOURS} hours`;
    }
    if (tablecloths && !tableclothColor) {
      return "Pick the tablecloth color (black or white)";
    }
    if (bartenderProblem) {
      return bartenderProblem.message;
    }
    if (totalAmount <= 0) {
      return "Total amount must be greater than $0";
    }
    return null;
  }, [selectedPackage, setupBreakdown, tablecloths, tableclothColor, bartender, barSetup, bartenderProblem, packageHours, totalAmount]);

  // check feature
  const check = useCheckFeature([
    { name: "selection", ok: selectedPackage !== "none" || setupBreakdown || tablecloths || bartender || barSetup, label: "package or service", message: "Please select at least one package or service." },
    { name: "packageTime", ok: selectedPackage === "none" || packageHours >= MIN_PACKAGE_HOURS, label: "package time", message: `Please choose package times covering at least ${MIN_PACKAGE_HOURS} hours.` },
    { name: "tableclothColor", ok: !tablecloths || !!tableclothColor, label: "tablecloth color", message: "Please choose a tablecloth color." },
    { name: "bartenderTime", ok: !bartenderProblem, label: "bartender time", message: bartenderProblem?.message ?? "Please choose valid bartender times." },
    { name: "total", ok: totalAmount > 0, label: "invoice total", message: "Please make sure the invoice total is greater than $0." },
  ]);

  useEffect(() => {
    if (open) check.reset();
  }, [open, check.reset]);

  const resetForm = () => {
    setSelectedPackage("none");
    setPackageStartTime("");
    setPackageEndTime("");
    setSetupBreakdown(false);
    setTablecloths(false);
    setTableclothQuantity(1);
    setTableclothColor("");
    setBartender(false);
    setBartenderStartTime("");
    setBartenderEndTime("");
    setBarSetup(false);
  };

  const handleSubmit = async () => {
    if (submitting) return;
    if (!check.run()) return;
    if (validationError) return;

    setSubmitting(true);

    try {
      const invoiceData = {
        booking_id: bookingId,
        package: selectedPackage,
        package_start_time: selectedPackage !== "none" ? packageStartTime : null,
        package_end_time: selectedPackage !== "none" ? packageEndTime : null,
        package_cost: packageCost,
        setup_breakdown: setupBreakdown,
        tablecloths,
        tablecloth_quantity: tablecloths ? tableclothQuantity : 0,
        tablecloth_color: tablecloths && tableclothColor ? tableclothColor : null,
        optional_services_cost: optionalServicesCost,
        // Per-guest bar packages are retired; the legacy columns stay empty.
        bar_package: "none",
        bar_package_label: null,
        bar_guest_count: null,
        bar_rate_per_guest: 0,
        bar_subtotal: 0,
        bartender_start_time: bartender ? bartenderStartTime : null,
        bartender_end_time: bartender ? bartenderEndTime : null,
        bartender_cost: bartender ? bartenderCost : 0,
        bar_setup: barSetup,
        bar_setup_cost: barSetupCost,
        total_amount: totalAmount,
        payment_status: "pending",
      };

      const { data: insertedInvoice, error: insertError } = await supabase
        .from("booking_addon_invoices" as any)
        .insert(invoiceData)
        .select("id")
        .single();

      if (insertError || !insertedInvoice) {
        console.error("Error creating addon invoice:", insertError);
        toast({ title: "Failed to create invoice", variant: "destructive" });
        return;
      }

      const invoiceId = (insertedInvoice as any).id;

      const { data: fnResult, error: fnError } = await supabase.functions.invoke(
        "create-addon-invoice",
        {
          body: {
            invoice_id: invoiceId,
            customer_email: customerEmail,
            customer_name: customerName,
            event_date: eventDate,
            reservation_number: reservationNumber,
          },
        }
      );

      if (fnError) {
        console.error("Error calling create-addon-invoice:", fnError);
        toast({
          title: "Invoice created but failed to generate payment link",
          variant: "destructive",
        });
      } else {
        toast({ title: "Invoice sent to client successfully" });
      }

      resetForm();
      onOpenChange(false);
      onInvoiceCreated();
    } catch (error) {
      console.error("Error creating addon invoice:", error);
      toast({ title: "Something went wrong", variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create Add-On Invoice</DialogTitle>
          <DialogDescription>
            Select additional packages or services for this booking. A payment link will be emailed to the client.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 mt-2">
          {/* Production Packages */}
          <CheckField check={check} name="selection" className="space-y-3">
            <Label className="text-base font-semibold">Production Packages</Label>
            <p className="text-sm text-muted-foreground">Charged per hour</p>
            <RadioGroup value={selectedPackage} onValueChange={setSelectedPackage} className="space-y-2">
              <div className="flex items-start space-x-3 border rounded-lg p-3 hover:bg-accent/50 transition-colors">
                <RadioGroupItem value="none" id="addon-none" className="mt-1" />
                <label htmlFor="addon-none" className="flex-1 cursor-pointer">
                  <div className="font-semibold text-sm">No Package</div>
                  <div className="text-xs text-muted-foreground">Services only</div>
                </label>
              </div>
              <div className="flex items-start space-x-3 border rounded-lg p-3 hover:bg-accent/50 transition-colors">
                <RadioGroupItem value="basic" id="addon-basic" className="mt-1" />
                <label htmlFor="addon-basic" className="flex-1 cursor-pointer">
                  <div className="font-semibold text-sm">Basic Package: ${p.package_basic}/hr</div>
                  <div className="text-xs text-muted-foreground">AV System, Microphones, Speakers, Projectors, Tech Assistant</div>
                </label>
              </div>
              <div className="flex items-start space-x-3 border rounded-lg p-3 hover:bg-accent/50 transition-colors">
                <RadioGroupItem value="led" id="addon-led" className="mt-1" />
                <label htmlFor="addon-led" className="flex-1 cursor-pointer">
                  <div className="font-semibold text-sm">LED Package: ${p.package_led}/hr</div>
                  <div className="text-xs text-muted-foreground">Basic + Stage LED Wall</div>
                </label>
              </div>
              <div className="flex items-start space-x-3 border rounded-lg p-3 hover:bg-accent/50 transition-colors">
                <RadioGroupItem value="workshop" id="addon-workshop" className="mt-1" />
                <label htmlFor="addon-workshop" className="flex-1 cursor-pointer">
                  <div className="font-semibold text-sm">Workshop Package: ${p.package_workshop}/hr</div>
                  <div className="text-xs text-muted-foreground">LED + Streaming Equipment + Streaming Tech</div>
                </label>
              </div>
            </RadioGroup>
          </CheckField>

          {/* Package Time Selection */}
          {selectedPackage !== "none" && (
            <CheckField check={check} name="packageTime" className="border rounded-lg p-4 bg-accent/20 space-y-3">
              <Label className="font-semibold text-sm">Package Time (min {MIN_PACKAGE_HOURS} hours)</Label>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label className="text-xs">Start Time</Label>
                  <Input
                    type="time"
                    value={packageStartTime}
                    onChange={(e) => setPackageStartTime(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">End Time</Label>
                  <Input
                    type="time"
                    value={packageEndTime}
                    onChange={(e) => setPackageEndTime(e.target.value)}
                  />
                </div>
              </div>
              {packageHours > 0 && (
                <p className="text-sm text-muted-foreground">
                  {packageHours} hours x ${PACKAGE_RATES[selectedPackage]}/hr = <strong>${packageCost.toFixed(2)}</strong>
                </p>
              )}
            </CheckField>
          )}

          {/* Optional Services */}
          <div className="space-y-3">
            <Label className="text-base font-semibold">Optional Services</Label>
            <p className="text-sm text-muted-foreground">Additional flat-rate services</p>

            <div className="flex items-start space-x-3 border rounded-lg p-3">
              <Checkbox
                id="addon-setup"
                checked={setupBreakdown}
                onCheckedChange={(checked) => setSetupBreakdown(checked as boolean)}
              />
              <label htmlFor="addon-setup" className="flex-1 cursor-pointer">
                <div className="font-semibold text-sm">Setup & Breakdown of Chairs/Tables: ${SETUP_BREAKDOWN_COST}</div>
                <div className="text-xs text-muted-foreground">We'll handle all furniture setup and breakdown</div>
              </label>
            </div>

            <div className="flex items-start space-x-3 border rounded-lg p-3">
              <Checkbox
                id="addon-tablecloths"
                checked={tablecloths}
                onCheckedChange={(checked) => setTablecloths(checked as boolean)}
              />
              <label htmlFor="addon-tablecloths" className="flex-1 cursor-pointer">
                <div className="font-semibold text-sm">Tablecloth Rental: ${TABLECLOTH_UNIT_COST} each + ${TABLECLOTH_CLEANING_FEE} cleaning fee</div>
                <div className="text-xs text-muted-foreground">Professional tablecloths (max {MAX_TABLECLOTHS})</div>
              </label>
            </div>

            {tablecloths && (
              <CheckField check={check} name="tableclothColor" className="ml-8 space-y-1">
                <Label className="text-xs">Number of Tablecloths</Label>
                <Input
                  type="number"
                  min={1}
                  max={MAX_TABLECLOTHS}
                  value={tableclothQuantity}
                  onChange={(e) => setTableclothQuantity(Math.min(MAX_TABLECLOTHS, Math.max(1, Number(e.target.value))))}
                  className="max-w-[120px]"
                />
                <Label className="text-xs block pt-2">Color</Label>
                <RadioGroup
                  value={tableclothColor}
                  onValueChange={(v) => setTableclothColor(v as TableclothColor)}
                  className="flex gap-4"
                >
                  {TABLECLOTH_COLORS.map((c) => (
                    <div key={c.value} className="flex items-center gap-2">
                      <RadioGroupItem value={c.value} id={`addon-tablecloth-${c.value}`} />
                      <Label htmlFor={`addon-tablecloth-${c.value}`} className="text-sm font-normal cursor-pointer">
                        {c.label}
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              </CheckField>
            )}
          </div>

          {/* Bar: OEV bartender by the hour + Bar Setup (2026-12 policy) */}
          <div className="space-y-3">
            <Label className="text-base font-semibold">Bar</Label>
            <p className="text-sm text-muted-foreground">
              OEV bartender ${p.bartender_rate}/hour, 2-hour minimum, inside the reservation. Bar Setup ${p.bar_setup} flat.
            </p>

            {/* A bartender or Bar Setup already on the booking is inside its
                total; selling it again here would charge it twice. */}
            <div className="flex items-start space-x-3 border rounded-lg p-3">
              <Checkbox
                id="addon-bartender"
                checked={bartender}
                disabled={alcoholAlreadyBooked}
                onCheckedChange={(checked) => setBartender(checked as boolean)}
              />
              <label htmlFor="addon-bartender" className={`flex-1 ${alcoholAlreadyBooked ? "opacity-60" : "cursor-pointer"}`}>
                <div className="font-semibold text-sm">OEV Bartender: ${p.bartender_rate}/hour</div>
                <div className="text-xs text-muted-foreground">
                  {alcoholAlreadyBooked
                    ? "This booking already has bartender hours. Change them with Edit services."
                    : "Required when alcohol is served. 2-hour minimum."}
                </div>
              </label>
            </div>

            {bartender && (
              <CheckField check={check} name="bartenderTime" className="border rounded-lg p-4 bg-accent/20 space-y-3">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label className="text-xs">Start Time</Label>
                    <Input type="time" value={bartenderStartTime} onChange={(e) => setBartenderStartTime(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">End Time</Label>
                    <Input type="time" value={bartenderEndTime} onChange={(e) => setBartenderEndTime(e.target.value)} />
                  </div>
                </div>
                {!bartenderProblem && bartenderCost > 0 && (
                    <p className="text-sm text-muted-foreground">
                      {bartenderHours} hours x ${p.bartender_rate}/hr = <strong>${bartenderCost.toFixed(2)}</strong>
                    </p>
                )}
              </CheckField>
            )}

            <div className="flex items-start space-x-3 border rounded-lg p-3">
              <Checkbox
                id="addon-bar-setup"
                checked={barSetup}
                disabled={barSetupAlreadyBooked}
                onCheckedChange={(checked) => setBarSetup(checked as boolean)}
              />
              <label htmlFor="addon-bar-setup" className={`flex-1 ${barSetupAlreadyBooked ? "opacity-60" : "cursor-pointer"}`}>
                <div className="font-semibold text-sm">Bar Setup: ${p.bar_setup} flat</div>
                <div className="text-xs text-muted-foreground">
                  {barSetupAlreadyBooked
                    ? "This booking already has Bar Setup. Change it with Edit services."
                    : "2 high-top cocktail tables, 1 tall serving table/bar, a cooler or drink tubs, and serving utensils. Drinks and ice are not included."}
                </div>
              </label>
            </div>
          </div>

          <Separator />

          {/* Pricing Summary */}
          <CheckField check={check} name="total" className="bg-accent/30 rounded-lg p-4 space-y-2">
            <h4 className="font-semibold">Invoice Summary</h4>
            <div className="space-y-1 text-sm">
              {packageCost > 0 && (
                <div className="flex justify-between">
                  <span>{PACKAGE_LABELS[selectedPackage]} ({packageHours}h)</span>
                  <span>${packageCost.toFixed(2)}</span>
                </div>
              )}
              {setupBreakdown && (
                <div className="flex justify-between">
                  <span>Setup & Breakdown</span>
                  <span>${SETUP_BREAKDOWN_COST.toFixed(2)}</span>
                </div>
              )}
              {tablecloths && tableclothQuantity > 0 && (
                <div className="flex justify-between">
                  <span>Tablecloths ({tableclothQuantity} x ${TABLECLOTH_UNIT_COST} + ${TABLECLOTH_CLEANING_FEE} cleaning)</span>
                  <span>${(tableclothQuantity * TABLECLOTH_UNIT_COST + TABLECLOTH_CLEANING_FEE).toFixed(2)}</span>
                </div>
              )}
              {bartenderCost > 0 && !bartenderProblem && (
                <div className="flex justify-between">
                  <span>{bartenderLineLabel(bartenderStartTime, bartenderEndTime, p.bartender_rate)}</span>
                  <span>${bartenderCost.toFixed(2)}</span>
                </div>
              )}
              {barSetupCost > 0 && (
                <div className="flex justify-between">
                  <span>{BAR_SETUP_LABEL}</span>
                  <span>${barSetupCost.toFixed(2)}</span>
                </div>
              )}
              <Separator className="my-2" />
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>Subtotal</span>
                <span>${totalAmount.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>Processing Fee ({(PROCESSING_FEE_RATE * 100).toFixed(2)}%)</span>
                <span>${processingFee.toFixed(2)}</span>
              </div>
              <div className="flex justify-between font-bold text-base">
                <span>Total (client pays)</span>
                <span>${totalWithFee.toFixed(2)}</span>
              </div>
            </div>
          </CheckField>

          <p className="text-xs text-muted-foreground text-center">
            A payment link will be sent to <strong>{customerEmail}</strong>
          </p>

          <CheckSummary check={check} />
          <Button
            onClick={handleSubmit}
            className="w-full"
            size="lg"
            disabled={submitting}
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Creating Invoice...
              </>
            ) : (
              <>
                <Send className="h-4 w-4 mr-2" />
                Send Invoice (${totalWithFee.toFixed(2)})
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
