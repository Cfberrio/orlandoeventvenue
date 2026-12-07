import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import ProductionSurveyCard from "@/components/production/ProductionSurveyCard";
import { normalizeProductionSurvey, normalizeReview } from "@/lib/productionSurvey";

// Generated types predate 20261207120000 (booking_production_reviews).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export function useProductionReview(bookingId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["production-review", bookingId],
    queryFn: async () => {
      const { data, error } = await db
        .from("booking_production_reviews")
        .select("decision, reason, cost_per_hour, reviewed_at, reviewed_by_name")
        .eq("booking_id", bookingId)
        .maybeSingle();
      if (error) throw error;
      return data ? normalizeReview({ ...data, reviewed_by: data.reviewed_by_name }) : null;
    },
    enabled: !!bookingId && enabled,
  });
}

/**
 * Admin BookingDetail: the Live Workshop survey with flags and the producer's
 * answer. The office can record the answer for the producer (e.g. Pablo
 * replied on WhatsApp); the RPC accepts admins. ClickUp 1dfqjx6y5d8.
 */
export default function AdminProductionSurveyCard({
  bookingId,
  productionSurvey,
}: {
  bookingId: string;
  productionSurvey: unknown;
}) {
  const survey = normalizeProductionSurvey(productionSurvey);
  const { data: review = null } = useProductionReview(bookingId, !!survey);
  if (!survey) return null;
  return (
    <ProductionSurveyCard
      bookingId={bookingId}
      survey={survey}
      review={review}
      canReview
      showReview
      lang="en"
    />
  );
}
