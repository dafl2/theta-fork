import { defineMessages } from "../core";

/** Calendar column headers, Monday first: long (sm and up) and short. */
const DAYS_DA = ["Man", "Tir", "Ons", "Tor", "Fre", "Lør", "Søn"];
const DAYS_SHORT_DA = ["Ma", "Ti", "On", "To", "Fr", "Lø", "Sø"];
const DAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAYS_SHORT_EN = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const DAYS_KL = ["Ata", "Mar", "Pin", "Sis", "Tal", "Arf", "Sap"];
const DAYS_SHORT_KL = ["At", "Ma", "Pi", "Si", "Ta", "Ar", "Sa"];

/** `AddToCalendarButton` and `CalendarView`. */
export default defineMessages({
  da: {
    addToCalendar: "Tilføj til kalender",
    previousMonth: "Forrige måned",
    nextMonth: "Næste måned",
    today: "I dag",
    /** 0 = Monday. */
    dayNames: () => DAYS_DA,
    dayNamesShort: () => DAYS_SHORT_DA,
    more: (n: number) => `+${n} mere`,
    loadingEvents: "Indlæser begivenheder...",
    /** "12. september" */
    dayAndMonth: (day: number, month: string) => `${day}. ${month}`,
    noEventsThisDay: "Ingen begivenheder denne dag.",
    public: "Offentlig",
  },
  en: {
    addToCalendar: "Add to calendar",
    previousMonth: "Previous month",
    nextMonth: "Next month",
    today: "Today",
    dayNames: () => DAYS_EN,
    dayNamesShort: () => DAYS_SHORT_EN,
    more: (n) => `+${n} more`,
    loadingEvents: "Loading events...",
    dayAndMonth: (day, month) => `${day} ${month}`,
    noEventsThisDay: "No events on this day.",
    public: "Public",
  },
  kl: {
    addToCalendar: "Ullorsiutinut ilanngukkiuk",
    previousMonth: "Qaammatip siuliani",
    nextMonth: "Qaammatip tulliani",
    today: "Ullumi",
    dayNames: () => DAYS_KL,
    dayNamesShort: () => DAYS_SHORT_KL,
    more: (n) => `+${n} allat`,
    loadingEvents: "Pisussat aaneqarput...",
    dayAndMonth: (day, month) => `${day}. ${month}`,
    noEventsThisDay: "Ullumi tassani pisussaqanngilaq.",
    public: "Tamanut ammasoq",
  },
});
