import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { usePricing } from "@/hooks/usePricing";
import { CANCELLATION_POLICY, NOT_CONFIRMED_REFUND } from "@/lib/cancellationPolicy";

const FaqSection = () => {
  const { pricing: p } = usePricing();
  const faqs = [
    {
      question: "Can we have alcohol at our event?",
      answer:
        "Yes. You can bring your own beer, wine or liquor. If alcohol is served, an OEV bartender serves it: $99/hour, 2-hour minimum, booked with your reservation. Optional Bar Setup is $99 flat. Food, vendors and decor are free to bring.",
    },
    {
      question: "Can I bring my own caterer?",
      answer: "Yes! Any licensed caterer is welcome. We have a prep kitchen available for your use.",
    },
    {
      question: "Is setup and teardown included?",
      answer: `Basic setup and teardown is your responsibility. However, we offer an optional $${p.setup_breakdown} flat rate service if you'd like assistance.`,
    },
    {
      question: "Are tablecloths available?",
      answer: `Yes, tablecloths are available for $${p.tablecloth_rental} each, plus a $${p.tablecloth_cleaning_fee} cleaning fee.`,
    },
    {
      question: "What about parking and load-in?",
      answer:
        "Free parking is available on-site with convenient load-in access for your equipment and supplies.",
    },
    {
      question: "What is your cancellation policy?",
      answer: `${CANCELLATION_POLICY} ${NOT_CONFIRMED_REFUND}`,
    },
  ];

  return (
    <section id="faq">
      <div className="wrap faq-wrap">
        <div className="shead">
          <h2 data-rv>Everything hosts ask us, answered.</h2>
        </div>
        <div data-rv>
          <Accordion type="single" collapsible className="faq-acc">
            {faqs.map((faq, index) => (
              <AccordionItem key={index} value={`item-${index}`}>
                <AccordionTrigger>{faq.question}</AccordionTrigger>
                <AccordionContent>{faq.answer}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </div>
    </section>
  );
};

export default FaqSection;
