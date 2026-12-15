import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormDescription, FormMessage } from "@/components/ui/form";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { BookingFormData } from "@/pages/Book";
import { usePricing } from "@/hooks/usePricing";
import { bartenderHoursProblem, hoursBetween } from "@/lib/bookingPricing";
import { DAILY_END_TIME, DAILY_START_TIME } from "@/lib/dailyWindow";
import { Loader2 } from "lucide-react";
import { isServiceOffered, serviceDescription, serviceLabel } from "@/lib/serviceCatalog";
import ProductionSurveyForm from "@/components/booking/ProductionSurveyForm";
import { emptyProductionSurvey, isAcknowledged, normalizeProductionSurvey, type ProductionSurvey } from "@/lib/productionSurvey";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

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
  // Reservation window the bartender hours must fall inside (same rule the
  // server applies; daily bookings are stored as the full-day window).
  const rentalStart = data.bookingType === "daily" ? DAILY_START_TIME : data.startTime;
  const rentalEnd = data.bookingType === "daily" ? DAILY_END_TIME : data.endTime;
  // Live Workshop production survey (ClickUp 1dfqjx6y5d8): kept when the guest
  // goes back and forth; only saved on the booking if the package is workshop.
  const [survey, setSurvey] = useState<ProductionSurvey>(
    () => normalizeProductionSurvey(data.productionSurvey) ?? emptyProductionSurvey(),
  );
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
    tableclothQuantity: z.coerce.number().min(0),
    tableclothColor: z.enum(["", "white", "black"]),
    alcoholServed: z.boolean(),
    bartenderStartTime: z.string(),
    bartenderEndTime: z.string(),
    barSetup: z.boolean(),
  }).refine((d) => !d.tablecloths || d.tableclothQuantity <= 10, {
    message: "Maximum 10 tablecloths",
    path: ["tableclothQuantity"],
  }).refine((d) => !d.tablecloths || d.tableclothColor !== "", {
    message: "Choose white or black",
    path: ["tableclothColor"],
  }).superRefine((d, ctx) => {
    const problem = bartenderHoursProblem({
      alcoholServed: d.alcoholServed,
      bartenderStartTime: d.bartenderStartTime,
      bartenderEndTime: d.bartenderEndTime,
      startTime: rentalStart,
      endTime: rentalEnd,
    });
    if (problem) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: problem.message,
        path: [problem.code === "missing" && !d.bartenderStartTime ? "bartenderStartTime" : "bartenderEndTime"],
      });
    }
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
    shouldFocusError: false,
    defaultValues: {
      package: data.package || "none",
      packageStartTime: data.packageStartTime || "",
      packageEndTime: data.packageEndTime || "",
      setupBreakdown: data.setupBreakdown || false,
      tablecloths: data.tablecloths || false,
      tableclothQuantity: data.tableclothQuantity || 0,
      tableclothColor: data.tableclothColor || "",
      alcoholServed: data.alcoholServed || false,
      bartenderStartTime: data.bartenderStartTime || "",
      bartenderEndTime: data.bartenderEndTime || "",
      barSetup: data.barSetup || false,
    },
  });

  const tableclothsChecked = form.watch("tablecloths");
  const selectedPackage = form.watch("package");
  const alcoholServed = form.watch("alcoholServed");
  const bartenderStart = form.watch("bartenderStartTime");
  const bartenderEnd = form.watch("bartenderEndTime");
  const bartenderHours = Math.max(0, hoursBetween(bartenderStart, bartenderEnd));
  const offersBarSetup = isServiceOffered(catalog, "bar_setup");
  const values = form.watch();
  const parsed = formSchema.safeParse(values);
  const issueFor = (name: string) => !parsed.success && parsed.error.issues.some((issue) => issue.path[0] === name);
  const messageFor = (name: string) =>
    parsed.success ? undefined : parsed.error.issues.find((issue) => issue.path[0] === name)?.message;

  // check feature
  const check = useCheckFeature([
    { name: "packageStartTime", ok: selectedPackage === "none" || (!!values.packageStartTime && !issueFor("packageStartTime")), label: "package start time", message: "Please choose a package start time." },
    { name: "packageEndTime", ok: selectedPackage === "none" || (!!values.packageEndTime && !issueFor("packageEndTime")), label: "package end time", message: values.packageEndTime ? messageFor("packageEndTime") ?? "Please choose valid package hours." : "Please choose a package end time." },
    { name: "tableclothQuantity", ok: !tableclothsChecked || (Number(values.tableclothQuantity) >= 1 && Number(values.tableclothQuantity) <= 10), label: "tablecloth quantity", message: "Please enter between 1 and 10 tablecloths." },
    { name: "tableclothColor", ok: !tableclothsChecked || !issueFor("tableclothColor"), label: "tablecloth color", message: "Please choose a tablecloth color." },
    { name: "bartenderStartTime", ok: !alcoholServed || (!!bartenderStart && !issueFor("bartenderStartTime")), label: "bartender start time", message: messageFor("bartenderStartTime") ?? "Please choose a bartender start time." },
    { name: "bartenderEndTime", ok: !alcoholServed || (!!bartenderEnd && !issueFor("bartenderEndTime")), label: "bartender end time", message: messageFor("bartenderEndTime") ?? "Please choose a bartender end time." },
    { name: "surveyAcknowledgement", ok: selectedPackage !== "workshop" || isAcknowledged(survey), label: "production acknowledgement", message: "Please check this box to continue." },
  ]);

  const onSubmit = (values: z.infer<typeof formSchema>) => {
    const isWorkshop = values.package === "workshop";
    updateData({
      ...values,
      tableclothQuantity: values.tablecloths ? values.tableclothQuantity : 0,
      packageStartTime: values.package === "none" ? "" : values.packageStartTime,
      packageEndTime: values.package === "none" ? "" : values.packageEndTime,
      bartenderStartTime: values.alcoholServed ? values.bartenderStartTime : "",
      bartenderEndTime: values.alcoholServed ? values.bartenderEndTime : "",
      barSetup: offersBarSetup ? values.barSetup : false,
      productionSurvey: isWorkshop ? normalizeProductionSurvey(survey) ?? undefined : undefined,
    });
    onNext();
  };

  const handleProceed = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!check.run()) return;
    void form.handleSubmit(onSubmit)(e);
  };

  if (pricingLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <Form {...form}>
      <form noValidate onSubmit={handleProceed} className="space-y-8">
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
              <CheckField check={check} name="packageStartTime">
              <FormField
                control={form.control}
                name="packageStartTime"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Start Time</FormLabel>
                    <FormControl>
                      <Input type="time" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
              </CheckField>
              
              <CheckField check={check} name="packageEndTime">
              <FormField
                control={form.control}
                name="packageEndTime"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>End Time</FormLabel>
                    <FormControl>
                      <Input type="time" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
              </CheckField>
            </div>
          </div>
        )}

        {selectedPackage === "workshop" && (
          <ProductionSurveyForm
            value={survey}
            onChange={(patch) => {
              setSurvey((prev) => ({ ...prev, ...patch }));
            }}
            check={check}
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
            <CheckField check={check} name="tableclothQuantity" className="ml-9">
            <FormField
              control={form.control}
              name="tableclothQuantity"
              render={({ field }) => (
                <FormItem>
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
                </FormItem>
              )}
            />
            </CheckField>
          )}

          {offersTablecloths && tableclothsChecked && (
            <CheckField check={check} name="tableclothColor" className="ml-9">
            <FormField
              control={form.control}
              name="tableclothColor"
              render={({ field }) => (
                <FormItem>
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
                </FormItem>
              )}
            />
            </CheckField>
          )}

          {/* Bar (2026-12 policy, 1dfqjx6yzpd): bring your own drinks; an OEV
              bartender serves any alcohol, booked by the hour. */}
          <div className="pt-4 border-t mt-4 space-y-4">
            <FormField
              control={form.control}
              name="alcoholServed"
              render={({ field }) => (
                <FormItem className="flex flex-row items-start space-x-3 space-y-0 border rounded-lg p-4">
                  <FormControl>
                    <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                  </FormControl>
                  <div className="flex-1">
                    <FormLabel className="font-semibold cursor-pointer">
                      Will alcohol be served at your event?
                    </FormLabel>
                    <FormDescription>
                      Bring your own beer, wine or liquor. An OEV bartender must serve it: ${p.bartender_rate}/hour, 2-hour minimum.
                    </FormDescription>
                  </div>
                </FormItem>
              )}
            />

            {alcoholServed && (
              <div className="border rounded-lg p-4 bg-accent/20 space-y-4">
                <FormLabel className="font-semibold text-base">Bartender hours</FormLabel>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <CheckField check={check} name="bartenderStartTime">
                  <FormField
                    control={form.control}
                    name="bartenderStartTime"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Start Time</FormLabel>
                        <FormControl>
                          <Input type="time" {...field} />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                  </CheckField>
                  <CheckField check={check} name="bartenderEndTime">
                  <FormField
                    control={form.control}
                    name="bartenderEndTime"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>End Time</FormLabel>
                        <FormControl>
                          <Input type="time" {...field} />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                  </CheckField>
                </div>
                {bartenderHours > 0 && (
                  <div className="text-sm text-muted-foreground">
                    {bartenderHours} h × ${p.bartender_rate} ={" "}
                    <span className="text-foreground font-semibold">
                      ${(bartenderHours * p.bartender_rate).toFixed(2)}
                    </span>
                  </div>
                )}
              </div>
            )}

            {offersBarSetup && (
              <FormField
                control={form.control}
                name="barSetup"
                render={({ field }) => (
                  <FormItem className="flex flex-row items-start space-x-3 space-y-0 border rounded-lg p-4">
                    <FormControl>
                      <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                    </FormControl>
                    <div className="flex-1">
                      <FormLabel className="font-semibold cursor-pointer">
                        Bar Setup (${p.bar_setup} flat)
                      </FormLabel>
                      <FormDescription>
                        2 high-top cocktail tables, 1 tall serving table/bar, a cooler or drink tubs, and serving utensils. Drinks and ice are not included.
                      </FormDescription>
                    </div>
                  </FormItem>
                )}
              />
            )}
          </div>
        </div>

        <CheckSummary check={check} />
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
