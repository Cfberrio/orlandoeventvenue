import { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import Navigation from "@/components/Navigation";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { usePricing } from "@/hooks/usePricing";
import BookingTypeStep from "@/components/booking/BookingTypeStep";
import GuestsEventStep from "@/components/booking/GuestsEventStep";
import AddOnsStep from "@/components/booking/AddOnsStep";
import SummaryStep from "@/components/booking/SummaryStep";
import ContactPoliciesStep from "@/components/booking/ContactPoliciesStep";
import PaymentStep from "@/components/booking/PaymentStep";
import { PhotoBackdrop } from "@/components/PhotoBand";
import { canJumpToStep } from "@/lib/bookSteps";
import type { ProductionSurvey } from "@/lib/productionSurvey";
import {
  trackAddonsSelected,
  trackBookLandingViewed,
  trackBookingTypeSelected,
  trackContactInfoCompleted,
  trackEventDetailsCompleted,
  trackSummaryViewed,
} from "@/lib/tracking/funnel";

export interface BookingFormData {
  // Step 1
  bookingType: "hourly" | "daily";
  date: Date | undefined;
  startTime: string;
  endTime: string;
  
  // Step 2
  numberOfGuests: number;
  eventType: string;
  eventTypeOther?: string;
  notes?: string;
  
  // Step 3
  package: "none" | "basic" | "led" | "workshop";
  packageStartTime: string;
  packageEndTime: string;
  setupBreakdown: boolean;
  tablecloths: boolean;
  tableclothQuantity: number;
  /** Price does not depend on it; staff set out this color (1dfqjx6x0p9). */
  tableclothColor: "" | "white" | "black";
  // Bar (Step 3, 2026-12 policy 1dfqjx6yzpd): guests bring their own drinks;
  // if alcohol is served an OEV bartender is booked by the hour.
  alcoholServed: boolean;
  bartenderStartTime: string;
  bartenderEndTime: string;
  barSetup: boolean;
  /** Live Workshop only (ClickUp 1dfqjx6y5d8); saved to bookings.production_survey. */
  productionSurvey?: ProductionSurvey;
  
  // Step 4 (calculated)
  pricing: {
    baseRental: number;
    cleaningFee: number;
    packageCost: number;
    optionalServices: number;
    /** OEV bartender hours × rate (0 when no alcohol is served). */
    bartenderCost?: number;
    barSetupCost?: number;
    discount?: number;
    discountCode?: string;
    /** e.g. "$100 off base rental" */
    discountDescription?: string;
    processingFee: number;
    total: number;
    deposit: number;
    balance: number;
  };
  
  // Step 5
  fullName: string;
  email: string;
  phone: string;
  company?: string;
  agreeToRules: boolean;
  agreeToSms: boolean;
  initials: string;
  signerName: string;
  signature: string;
  signatureDate: string;
  // Object paths in the private driver-licenses bucket
  licenseFrontPath: string;
  licenseBackPath: string;

  // Step 6
  paymentStatus: "pending" | "paid";
}

const Book = () => {
  const [searchParams] = useSearchParams();
  const [currentStep, setCurrentStep] = useState(1);
  const { isError: pricingUnavailable, refetch: refetchPricing } = usePricing();
  const [formData, setFormData] = useState<Partial<BookingFormData>>({
    bookingType: "hourly",
    numberOfGuests: 1,
    eventType: "",
    package: "none",
    packageStartTime: "",
    packageEndTime: "",
    setupBreakdown: false,
    tablecloths: false,
    tableclothQuantity: 0,
    tableclothColor: "",
    alcoholServed: false,
    bartenderStartTime: "",
    bartenderEndTime: "",
    barSetup: false,
    agreeToRules: false,
    agreeToSms: false,
  });

  const totalSteps = 6;
  const progress = (currentStep / totalSteps) * 100;

  // Pre-select booking type from URL parameter
  useEffect(() => {
    const typeParam = searchParams.get("type");
    if (typeParam === "hourly" || typeParam === "daily") {
      setFormData(prev => ({ ...prev, bookingType: typeParam }));
    }
  }, [searchParams]);

  // Top of the booking funnel. Fired once per mount, not per step, so it is a
  // clean denominator for the conversion rate in v_booking_funnel_daily.
  useEffect(() => {
    trackBookLandingViewed(searchParams.get("type"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateFormData = useCallback((data: Partial<BookingFormData>) => {
    setFormData((prev) => ({ ...prev, ...data }));
  }, []);

  const goToStep = (step: number) => {
    setCurrentStep(step);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Funnel milestone for the step the guest is LEAVING. Firing on advance
  // rather than on render means a back-navigation to re-read a step does not
  // re-count it, and a step the guest abandoned never counts at all.
  // Steps 1-5 only: step 6 (Payment) owns its own events, because only it
  // knows the booking id and the amount actually charged.
  const emitStepCompleted = (step: number) => {
    switch (step) {
      case 1:
        if (formData.bookingType) {
          trackBookingTypeSelected(formData.bookingType, formData.pricing?.total ?? null);
        }
        break;
      case 2:
        trackEventDetailsCompleted({
          eventType: formData.eventType ?? null,
          guests: formData.numberOfGuests ?? null,
          eventDate: formData.date ? format(formData.date, "yyyy-MM-dd") : null,
        });
        break;
      case 3:
        trackAddonsSelected({
          package: formData.package ?? null,
          setup_breakdown: formData.setupBreakdown ?? false,
          tablecloths: formData.tablecloths ?? false,
          alcohol_served: formData.alcoholServed ?? false,
          bar_setup: formData.barSetup ?? false,
        });
        break;
      case 4:
        trackSummaryViewed(formData.pricing?.total ?? null);
        break;
      case 5:
        trackContactInfoCompleted(formData.email ?? null);
        break;
    }
  };

  const nextStep = () => {
    if (currentStep < totalSteps) {
      emitStepCompleted(currentStep);
      goToStep(currentStep + 1);
    }
  };

  const previousStep = () => {
    if (currentStep > 1) {
      goToStep(currentStep - 1);
    }
  };

  const stepTitles = [
    "Booking Type",
    "Guests & Event",
    "Add-Ons",
    "Summary & Pricing",
    "Contact & Policies",
    "Payment",
  ];

  return (
    <div className="min-h-screen photo-page">
      <PhotoBackdrop photo="a" variant="page" />
      <Navigation />
      
      <div className="container mx-auto px-4 py-12 md:py-20">
        <div className="max-w-4xl mx-auto">
          {/* Header */}
          <div className="text-center mb-8">
            <h1 className="text-4xl md:text-5xl font-bold mb-4">
              Book Your Event
            </h1>
            <p className="text-lg text-muted-foreground">
              Step {currentStep} of {totalSteps}: {stepTitles[currentStep - 1]}
            </p>
          </div>

          {/* Progress Bar */}
          <div className="mb-8">
            <Progress value={progress} className="h-3" />
            <div className="flex justify-between mt-2 text-sm text-muted-foreground">
              {stepTitles.map((title, index) => {
                const step = index + 1;
                // UI2-15: the labels used to jump to any step with no validation
                // (step 6 with nothing filled showed "Pay $0.00"). Only steps
                // already completed can be revisited.
                const reachable = canJumpToStep(step, currentStep);
                return (
                  <button
                    key={index}
                    type="button"
                    onClick={() => reachable && goToStep(step)}
                    disabled={!reachable}
                    aria-current={currentStep === step ? "step" : undefined}
                    className={`-my-2 px-0.5 py-2 text-xs md:text-sm transition-colors disabled:cursor-default ${
                      reachable ? "hover:text-foreground underline-offset-2 hover:underline" : ""
                    } ${currentStep === step ? "text-primary font-semibold" : ""} ${
                      currentStep > step ? "text-foreground" : ""
                    }`}
                  >
                    {step}. {title}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step Content */}
          <Card className="p-6 md:p-8">
            {pricingUnavailable ? (
              <div className="text-center space-y-4 py-8" role="alert">
                <h2 className="text-xl font-semibold">We couldn't load our current prices</h2>
                <p className="text-muted-foreground">
                  Please check your connection and try again. Nothing has been charged.
                </p>
                <Button onClick={() => refetchPricing()}>Try again</Button>
              </div>
            ) : (
            <>
            {currentStep === 1 && (
              <BookingTypeStep
                data={formData}
                updateData={updateFormData}
                onNext={nextStep}
              />
            )}
            {currentStep === 2 && (
              <GuestsEventStep
                data={formData}
                updateData={updateFormData}
                onNext={nextStep}
                onBack={previousStep}
              />
            )}
            {currentStep === 3 && (
              <AddOnsStep
                data={formData}
                updateData={updateFormData}
                onNext={nextStep}
                onBack={previousStep}
              />
            )}
            {currentStep === 4 && (
              <SummaryStep
                data={formData}
                updateData={updateFormData}
                onNext={nextStep}
                onBack={previousStep}
                goToStep={goToStep}
              />
            )}
            {currentStep === 5 && (
              <ContactPoliciesStep
                data={formData}
                updateData={updateFormData}
                onNext={nextStep}
                onBack={previousStep}
              />
            )}
            {currentStep === 6 && (
              <PaymentStep
                data={formData}
                updateData={updateFormData}
                onBack={previousStep}
              />
            )}
            </>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
};

export default Book;
