// Event pages (SEO 1dfqjx6yvnb): one page per search people type in Google.
// Shared by the live route and the build-time HTML (src/prerender), so a reader
// without JavaScript gets the same title, H1 and copy.
//
// No prices in this file. They change in the admin Pricing page, so the live
// page reads them from the database (EventPageView).

export interface EventPage {
  path: string;
  title: string;
  description: string;
  /** Footer and cross links. */
  label: string;
  /** H1, two lines: the search first, the promise after it. */
  h1: [string, string];
  intro: string;
  photo: { src: string; alt: string };
  reasonsTitle: string;
  reasons: { title: string; body: string }[];
  includedTitle: string;
  included: string[];
  bring: string[];
  /** Hours of rental in the price example. */
  exampleHours: number;
  exampleLabel: string;
  /** Adds the A/V packages to the price section. */
  showAv: boolean;
  faqs: { q: string; a: string }[];
}

export const EVENT_PAGES: readonly EventPage[] = [
  {
    path: "/birthday-party-venue-orlando",
    title: "Birthday Party Venue Orlando: Bring Your Own Food & Drinks",
    description:
      "Birthday party venue in Orlando near Downtown for up to 90 guests. Bring your own caterer, cake and drinks. Tables, chairs and free parking included.",
    label: "Birthday parties",
    h1: ["Birthday party venue in Orlando:", "bring your own everything."],
    intro:
      "Your food, your cake, your playlist. You get the whole room for up to 90 guests, with tables, chairs and free parking included.",
    photo: { src: "/venue/birthday.webp", alt: "Open floor of Orlando Event Venue seen from the stage" },
    reasonsTitle: "Why birthdays work here.",
    reasons: [
      {
        title: "No food package to buy",
        body: "Pick any licensed caterer, or bring food that is ready to serve. The prep kitchen is there to stage and reheat.",
      },
      {
        title: "Your own drinks",
        body: "Bring your beer, wine or liquor. An OEV bartender serves it, so you can stay with your guests.",
      },
      {
        title: "Late parties are fine",
        body: "The venue is open 24/7. Book the hours you need, or take the full day and decorate without rushing.",
      },
    ],
    includedTitle: "What to pack for the party.",
    included: ["10 tables and 90 chairs", "Prep kitchen", "Two bathrooms", "Wi-Fi", "Free parking", "Standard cleaning"],
    bring: ["Food and cake", "Plates, cups and utensils", "Tablecloths", "Ice and drinks", "Decorations", "Extra trash bags"],
    exampleHours: 5,
    exampleLabel: "A 5-hour birthday party",
    showAv: false,
    faqs: [
      {
        q: "Can I decorate the room?",
        a: "Yes, and it costs nothing extra. Skip glitter, confetti, rice and sparklers, and ask us first about candles or any open flame.",
      },
      {
        q: "Can we dance?",
        a: "Yes. For a party, set the tables to the sides and keep the middle of the floor open.",
      },
      {
        q: "Do you have a sound system?",
        a: "Yes, as an add-on. The Basic A/V Package comes with speakers, microphones and a tech assistant.",
      },
      {
        q: "Does setup time count?",
        a: "Yes. Add the time you need to decorate and clean up to your hours. If you want a relaxed setup, the full day usually makes more sense.",
      },
    ],
  },
  {
    path: "/meeting-space-orlando",
    title: "Meeting Space Orlando With Stage, LED Wall & Free Parking",
    description:
      "Meeting space in Orlando near Downtown for up to 90 people. Stage, LED wall and streaming packages, free parking, any caterer. Rent by the hour or the day.",
    label: "Meetings and workshops",
    h1: ["Meeting space in Orlando", "with the tech on site."],
    intro:
      "Corporate meetings, workshops and trainings for up to 90 people, near Downtown. Add the A/V package you need and a tech comes with it.",
    photo: { src: "/venue/meeting.webp", alt: "Stage and LED wall at Orlando Event Venue" },
    reasonsTitle: "Why teams book this room.",
    reasons: [
      {
        title: "A tech, not a manual",
        body: "Every A/V package includes a tech assistant, so nobody on your team spends the first 20 minutes fixing a projector.",
      },
      {
        title: "Lunch from anyone",
        body: "No in-house menu to order from. Any licensed caterer can deliver and set up in the prep kitchen.",
      },
      {
        title: "Nobody pays to park",
        body: "Free parking in the plaza, at 3847 E Colonial Dr, with load-in access for your equipment.",
      },
    ],
    includedTitle: "Ready for your agenda.",
    included: ["90 chairs and 10 tables", "Stage", "Wi-Fi", "Prep kitchen", "Two bathrooms", "Free parking"],
    bring: ["Laptop and slides", "Name tags and handouts", "Caterer or packed lunch", "Coffee and water", "Signs", "A host at the door"],
    exampleHours: 4,
    exampleLabel: "A 4-hour meeting",
    showAv: true,
    faqs: [
      {
        q: "How can the room be set up?",
        a: "Rows facing the stage for a workshop or presentation, or a U shape for a discussion. You can arrange it yourself or add our setup service.",
      },
      {
        q: "Can we stream or record the session?",
        a: "Yes. The Workshop/Streaming Package covers live streaming, recording and virtual conferencing, with a streaming tech.",
      },
      {
        q: "Can we book a few hours on a weekday?",
        a: "Yes. Hourly rentals start at 4 hours, any day. Check your date on the booking page.",
      },
      {
        q: "Can we see the room first?",
        a: "Yes. Walk it online with the 3D tour, or schedule a free visit.",
      },
    ],
  },
  {
    path: "/baby-shower-venue-orlando",
    title: "Baby Shower Venue Orlando: Decorate It Your Way",
    description:
      "Baby shower venue in Orlando for up to 90 guests. Bring your own food, decor and cake. Tables, chairs, prep kitchen and free parking included in the rental.",
    label: "Baby showers",
    h1: ["Baby shower venue in Orlando:", "decorate it your way."],
    intro:
      "A clean, neutral room that takes any theme. Bring the decor, the food and the cake, and we have the tables, chairs and kitchen ready.",
    photo: { src: "/venue/baby-shower.webp", alt: "Neutral walls and wood floor at Orlando Event Venue" },
    reasonsTitle: "Why hosts pick it for showers.",
    reasons: [
      {
        title: "Neutral walls, any theme",
        body: "Beige walls, wood floor and a low stage that works for the backdrop, the gifts or the dessert table.",
      },
      {
        title: "Family can cook ahead",
        body: "Bring homemade food ready to serve and warm it in the prep kitchen, or hire any licensed caterer.",
      },
      {
        title: "Easy for grandparents",
        body: "Free parking in the plaza and 90 chairs, so nobody circles the block or stands through the games.",
      },
    ],
    includedTitle: "Plan the shower.",
    included: ["10 tables and 90 chairs", "Prep kitchen", "Stage for gifts or photos", "Two bathrooms", "Wi-Fi", "Free parking"],
    bring: ["Backdrop and balloons", "Cake and desserts", "Tablecloths", "Plates and utensils", "Games and prizes", "Bags for the gifts"],
    exampleHours: 4,
    exampleLabel: "A 4-hour baby shower",
    showAv: false,
    faqs: [
      {
        q: "How early can we come in to decorate?",
        a: "As early as your booking starts. Add an hour or two to your rental for balloons and backdrops, or take the full day.",
      },
      {
        q: "Can my decorator or planner come in?",
        a: "Yes. Outside vendors are welcome at no extra charge. Just no glitter, confetti or rice.",
      },
      {
        q: "Do you rent tablecloths?",
        a: "Yes. You can add them when you book, or bring your own.",
      },
      {
        q: "Can I see the space before I book?",
        a: "Yes. Walk it online with the 3D tour, or schedule a free visit.",
      },
    ],
  },
];

export function findEventPage(path: string): EventPage | null {
  const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return EVENT_PAGES.find((p) => p.path === clean) ?? null;
}
