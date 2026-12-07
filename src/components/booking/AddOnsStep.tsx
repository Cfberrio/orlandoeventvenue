import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormDescription, FormMessage } from "@/components/ui/form";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { BookingFormData } from "@/pages/Book";
import { usePricing } from "@/hooks/usePricing";
import { useBarPackages, calcBarSubtotal, getBarLabel, getBarRate, BarPackageKey } from "@/hooks/useBarPackages";
import { Loader2 } from "lucide-react";
import { isServiceOffered, serviceDescription, serviceLabel } from "@/lib/serviceCatalog";
import ProductionSurveyForm from "@/components/booking/ProductionSurveyForm";
import { emptyProductionSurvey, isAcknowledged, normalizeProductionSurvey, type ProductionSurvey } from "@/lib/productionSurvey";

interface AddOnsStepProps {
  data: Partial<BookingFormData>;
  updateData: (data: Partial<BookingFormData>) => void;
  onNext: () => void;
  onBack: () => void;
}

const AddOnsStep = ({ data, updateData, onNext, onBack }: AddOnsStepProps) => {
  const { pricing: p, items: catalog, isLoading: pricingLoading } = usePricing();
  // E-2: labels, descriptions and on/off come from the admin Pricing page.
  const PACKAGE_OPTIONS = (["basic", "led", "workshop"] as const)
    .filter((k) => isServiceOffered(catalog, `package_${k}`))
    .map((k) => ({
      key: k,
      label: serviceLabel(catalog, `package_${k}`),
      description: serviceDescription(catalog, `package_${k}`),
      rate: k === "basic" ? p.package_basic : k === "led" ? p.package_led : p.package_workshop,
    }));
  const offersSetup = isServiceOffered(catalog, "setup_breakdown");
  const offersTablecloths = isServiceOffered(catalog, "tablecloth_rental");
  const { packages: barPackages, isLoading: barLoading } = useBarPackages();
  // Live Workshop production survey (ClickUp 1dfqjx6y5d8): kept when the guest
  // goes back and forth; only saved on the booking if the package is workshop.
  const [survey, setSurvey] = useState<ProductionSurvey>(
    () => normalizeProductionSurvey(data.productionSurvey) ?? emptyProductionSurvey(),
  );
  const [surveyAckError, setSurveyAckError] = useState(false);
  // Get booking time constraints
  const getTimeConstraints = () => {
    if (data.bookingType === "daily") {
      return { minHours: 4, maxHours: 12 };
    }
    // For hourly, max is the rental duration
    if (data.startTime && data.endTime) {
      const start = new Date(`2000-01-01T${data.startTime}`);
      const end = new Date(`2000-01-01T${data.endTime}`);
      const hours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
      return { minHours: 4, maxHours: hours, rentalStart: data.startTime, rentalEnd: data.endTime };
    }
    return { minHours: 4, maxHours: 12 };
  };

  const constraints = getTimeConstraints();

  const formSchema = z.object({
    package: z.enum(["none", "basic", "led", "workshop"]),
    packageStartTime: z.string(),
    packageEndTime: z.string(),
    setupBreakdown: z.boolean(),
    tablecloths: z.boolean(),
    tableclothQuantity: z.coerce.number().min(0).max(10, "Maximum 10 tablecloths"),
    tableclothColor: z.enum(["", "white", "black"]),
    barPackage: z.enum(["none", "house_beer_wine", "essential_bar", "signature_bar", "bespoke_bar"]),
    barGuestCount: z.coerce.number().nullable().optional(),
  }).refine((d) => !d.tablecloths || d.tableclothColor !== "", {
    message: "Choose white or black",
    path: ["tableclothColor"],
  }).refine((d) => {
    if (d.barPackage === "none") return true;
    return d.barGuestCount != null && d.barGuestCount > 0;
  }, {
    message: "Guest count is required for bar service",
    path: ["barGuestCount"],
  }).refine((data) => {
    if (data.package === "none") return true;
    if (!data.packageStartTime || !data.packageEndTime) return false;
    
    const start = new Date(`2000-01-01T${data.packageStartTime}`);
    const end = new Date(`2000-01-01T${data.packageEndTime}`);
    const hours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
    
    return hours >= 4;
  }, {
    message: "Package time must be at least 4 hours",
    path: ["packageEndTime"],
  }).refine((data) => {
    if (data.package === "none") return true;
    if (!data.packageStartTime || !data.packageEndTime) return false;
    
    const start = new Date(`2000-01-01T${data.packageStartTime}`);
    const end = new Date(`2000-01-01T${data.packageEndTime}`);
    const hours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
    
    return hours <= constraints.maxHours;
  }, {
    message: `Package time cannot exceed ${constraints.maxHours} hours`,
    path: ["packageEndTime"],
  });

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      package: data.package || "none",
      packageStartTime: data.packageStartTime || "",
      packageEndTime: data.packageEndTime || "",
      setupBreakdown: data.setupBreakdown || false,
      tablecloths: data.tablecloths || false,
      tableclothQuantity: data.tableclothQuantity || 0,
      tableclothColor: data.tableclothColor || "",
      barPackage: data.barPackage || "none",
      barGuestCount: data.barGuestCount ?? data.numberOfGuests ?? null,
    },
  });

  const tableclothsChecked = form.watch("tablecloths");
  const selectedPackage = form.watch("package");
  const selectedBarPackage = form.watch("barPackage") as BarPackageKey;
  const barGuestCount = form.watch("barGuestCount");

  // Auto-sync bar guest count with main numberOfGuests if user hasn't manually changed it
  // (i.e. it currently equals the previous main guest count or is empty)
  useEffect(() => {
    if (selectedBarPackage === "none") return;
    const current = form.getValues("barGuestCount");
    if (current == null || current === 0) {
      form.setValue("barGuestCount", data.numberOfGuests ?? null);
    }
  }, [selectedBarPackage, data.numberOfGuests, form]);

  const barRate = useMemo(
    () => getBarRate(barPackages, selectedBarPackage),
    [barPackages, selectedBarPackage]
  );
  const barSubtotal = useMemo(
    () => calcBarSubtotal(barRate, Number(barGuestCount) || 0),
    [barRate, barGuestCount]
  );

  const onSubmit = (values: z.infer<typeof formSchema>) => {
    const isWorkshop = values.package === "workshop";
    if (isWorkshop && !isAcknowledged(survey)) {
      setSurveyAckError(true);
      document.getElementById("production-survey-ack")?.scrollIntoView({ behavior: "smooth", block: "center" });
      document.getElementById("ps-ack")?.focus({ preventScroll: true });
      return;
    }
    const isBarNone = values.barPackage === "none";
    const rate = isBarNone ? 0 : getBarRate(barPackages, values.barPackage as BarPackageKey);
    const guests = isBarNone ? null : Number(values.barGuestCount) || 0;
    const subtotal = isBarNone ? 0 : calcBarSubtotal(rate, guests || 0);

    updateData({
      ...values,
      packageStartTime: values.package === "none" ? "" : values.packageStartTime,
      packageEndTime: values.package === "none" ? "" : values.packageEndTime,
      barPackage: values.barPackage,
      barGuestCount: guests,
      barRatePerGuest: rate,
      barSubtotal: subtotal,
      productionSurvey: isWorkshop ? normalizeProductionSurvey(survey) ?? undefined : undefined,
    });
    onNext();
  };

  if (pricingLoading || barLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8">
        <div>
          <h2 className="text-2xl font-bold mb-4">Add-Ons & Packages</h2>
          <p className="text-muted-foreground mb-6">
            Enhance your event with optional packages and services
          </p>
        </div>

        <FormField
          control={form.control}
          name="package"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-lg font-semibold">Production Packages</FormLabel>
              <FormDescription className="mb-4">
                Select one package (charged per hour)
              </FormDescription>
              <FormControl>
                <RadioGroup
                  onValueChange={field.onChange}
                  defaultValue={field.value}
                  className="space-y-3"
                >
                  <div className="flex items-start space-x-3 border rounded-lg p-4 hover:bg-accent/50 transition-colors">
                    <RadioGroupItem value="none" id="none" className="mt-1" />
                    <label htmlFor="none" className="flex-1 cursor-pointer">
                      <div className="font-semibold">No Package</div>
                      <div className="text-sm text-muted-foreground">Just the venue space</div>
                    </label>
                  </div>

                  {PACKAGE_OPTIONS.map((opt) => (
                    <div key={opt.key} className="flex items-start space-x-3 border rounded-lg p-4 hover:bg-accent/50 transition-colors">
                      <RadioGroupItem value={opt.key} id={opt.key} className="mt-1" />
                      <label htmlFor={opt.key} className="flex-1 cursor-pointer">
                        <div className="font-semibold">{opt.label}: ${opt.rate}/hr</div>
                        {opt.description && (
                          <div className="text-sm text-muted-foreground mt-1">{opt.description}</div>
                        )}
                      </label>
                    </div>
                  ))}
                </RadioGroup>
              </FormControl>
            </FormItem>
          )}
        />

        {selectedPackage !== "none" && (
          <div className="border rounded-lg p-4 bg-accent/20 space-y-4">
            <div>
              <FormLabel className="font-semibold text-base">Package Time</FormLabel>
              <FormDescription>
                {data.bookingType === "daily" 
                  ? "Select start and end time for the package (min 4 hours, max 12 hours)"
                  : `Select start and end time within your rental period (min 4 hours, max ${constraints.maxHours} hours)`
                }
              </FormDescription>
            </div>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="packageStartTime"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Start Time</FormLabel>
                    <FormControl>
                      <Input type="time" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              
              <FormField
                control={form.control}
                name="packageEndTime"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>End Time</FormLabel>
                    <FormControl>
                      <Input type="time" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </div>
        )}

        {selectedPackage === "workshop" && (
          <ProductionSurveyForm
            value={survey}
            onChange={(patch) => {
              setSurvey((prev) => ({ ...prev, ...patch }));
              if (patch.acknowledgedAt) setSurveyAckError(false);
            }}
            ackError={surveyAckError}
          />
        )}

        <div className="space-y-4">
          <FormLabel className="text-lg font-semibold">Optional Services</FormLabel>
          <FormDescription className="mb-4">
            Additional flat-rate services
          </FormDescription>

          {offersSetup && (
          <FormField
            control={form.control}
            name="setupBreakdown"
            render={({ field }) => (
              <FormItem className="flex flex-row items-start space-x-3 space-y-0 border rounded-lg p-4">
                <FormControl>
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
                <div className="flex-1">
                  <FormLabel className="font-semibold cursor-pointer">
                    {serviceLabel(catalog, "setup_breakdown")}: ${p.setup_breakdown}
                  </FormLabel>
                  <FormDescription>
                    {serviceDescription(catalog, "setup_breakdown")}
                  </FormDescription>
                </div>
              </FormItem>
            )}
          />
          )}

          {offersTablecloths && (
          <FormField
            control={form.control}
            name="tablecloths"
            render={({ field }) => (
              <FormItem className="flex flex-row items-start space-x-3 space-y-0 border rounded-lg p-4">
                <FormControl>
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
                <div className="flex-1">
                  <FormLabel className="font-semibold cursor-pointer">
                    {serviceLabel(catalog, "tablecloth_rental")}: ${p.tablecloth_rental} each + ${p.tablecloth_cleaning_fee} cleaning fee
                  </FormLabel>
                  <FormDescription>
                    {serviceDescription(catalog, "tablecloth_rental")}
                  </FormDescription>
                </div>
              </FormItem>
            )}
          />
          )}

          {offersTablecloths && tableclothsChecked && (
            <FormField
              control={form.control}
              name="tableclothQuantity"
              render={({ field }) => (
                <FormItem className="ml-9">
                  <FormLabel>Number of Tablecloths (max 10)</FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      min={1}
                      max={10}
                      placeholder="Enter quantity"
                      className="max-w-xs"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {offersTablecloths && tableclothsChecked && (
            <FormField
              control={form.control}
              name="tableclothColor"
              render={({ field }) => (
                <FormItem className="ml-9">
                  <FormLabel>Tablecloth color</FormLabel>
                  <FormControl>
                    <RadioGroup value={field.value} onValueChange={field.onChange} className="flex gap-6">
                      {(["white", "black"] as const).map((c) => (
                        <FormItem key={c} className="flex items-center space-x-2 space-y-0">
                          <FormControl>
                            <RadioGroupItem value={c} />
                          </FormControl>
                          <FormLabel className="font-normal cursor-pointer capitalize">{c}</FormLabel>
                        </FormItem>
                      ))}
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {/* Bar Service */}
          <div className="pt-4 border-t mt-4">
            <FormLabel className="text-base font-semibold">Bar Service</FormLabel>
            <FormDescription className="mb-4">
              Choose a bar package and confirm your guest count. We coordinate the vendor and handle the bar service logistics.
            </FormDescription>

            <FormField
              control={form.control}
              name="barPackage"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-sm font-medium">
                    Would you like to add bar service to your event?
                  </FormLabel>
                  <FormControl>
                    <RadioGroup
                      onValueChange={field.onChange}
                      value={field.value}
                      className="space-y-3 mt-2"
                    >
                      <div className="flex items-start space-x-3 border rounded-lg p-4 hover:bg-accent/50 transition-colors">
                        <RadioGroupItem value="none" id="bar-none" className="mt-1" />
                        <label htmlFor="bar-none" className="flex-1 cursor-pointer">
                          <div className="font-semibold">No bar service</div>
                          <div className="text-sm text-muted-foreground">No bar service for this event</div>
                        </label>
                      </div>
                      {barPackages.map((bp) => (
                        <div
                          key={bp.key}
                          className="flex items-start space-x-3 border rounded-lg p-4 hover:bg-accent/50 transition-colors"
                        >
                          <RadioGroupItem value={bp.key} id={`bar-${bp.key}`} className="mt-1" />
                          <label htmlFor={`bar-${bp.key}`} className="flex-1 cursor-pointer">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold">
                                {bp.label}: ${bp.ratePerGuest.toFixed(2)}/guest
                              </span>
                              {bp.badge && (
                                <Badge className="bg-primary text-primary-foreground">{bp.badge}</Badge>
                              )}
                            </div>
                          </label>
                        </div>
                      ))}
                    </RadioGroup>
                  </FormControl>
                </FormItem>
              )}
            />

            {selectedBarPackage !== "none" && (
              <div className="mt-4 space-y-4 border rounded-lg p-4 bg-accent/20">
                <FormField
                  control={form.control}
                  name="barGuestCount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Guest count for bar service</FormLabel>
                      <FormDescription>
                        This should match the number of guests receiving bar service.
                      </FormDescription>
                      <FormControl>
                        <Input
                          type="number"
                          min={1}
                          max={90}
                          className="max-w-xs"
                          value={field.value ?? ""}
                          onChange={(e) =>
                            field.onChange(e.target.value === "" ? null : Number(e.target.value))
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="text-sm bg-background border rounded-md p-3">
                  <div className="font-semibold mb-1">Bar Service Subtotal</div>
                  <div className="text-muted-foreground">
                    {Number(barGuestCount) || 0} × ${barRate.toFixed(2)}/guest ={" "}
                    <span className="text-foreground font-semibold">
                      ${barSubtotal.toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-between pt-4">
          <Button type="button" variant="outline" onClick={onBack}>
            Back
          </Button>
          <Button type="submit" size="lg">
            Continue to Summary
          </Button>
        </div>
      </form>
    </Form>
  );
};

export default AddOnsStep;
