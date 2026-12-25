export const DEFAULT_GIFT_LANGUAGE = "sr-Latn";

const DEFAULT_TITLE = "A moment just for you";
const DEFAULT_TERMS = "Please quote your voucher code when booking.";

const translations = {
  "sr-Latn": {
    locale: "sr-Latn-RS",
    language: "Jezik",
    envelopeTitle: "Stigao ti je poklon",
    open: "Otvori poklon",
    close: "Zatvori poklon",
    opening: "Otvaramo poklon…",
    unavailable: "Ovaj link za poklon više nije dostupan.",
    openError: "Poklon trenutno ne može da se otvori. Pokušaj ponovo.",
    kicker: "Poklon vaučer",
    description: "Otvori svoj poklon iz Rei Thailand Massage salona.",
    recipient: "Prima",
    sender: "Šalje",
    fallbackTitle: "Tvoj poklon",
    defaultTitle: "Trenutak samo za tebe",
    defaultTerms: "Navedi kod vaučera pri zakazivanju.",
    treatmentFallback: "Poklon tretman",
    remaining: "Preostali iznos",
    original: "Prvobitni iznos",
    duration: (minutes) => `${minutes} min`,
    voucherCode: "Kod vaučera",
    validUntil: "Važi do",
    noExpiry: "Bez roka važenja",
    book: "Zakaži tretman",
    whatsappTitle: "Otvori WhatsApp",
    whatsappMessage: "Zdravo, želim da zakažem tretman.",
    download: "Preuzmi PDF",
    downloading: "Pripremamo PDF…",
    downloadError: "PDF trenutno ne može da se preuzme. Pokušaj ponovo.",
    pdfBuildError: "PDF vaučera nije mogao da se napravi.",
  },
  en: {
    locale: "en-GB",
    language: "Language",
    envelopeTitle: "A gift for you",
    open: "Open gift",
    close: "Close gift",
    opening: "Opening your gift…",
    unavailable: "This gift link is no longer available.",
    openError: "We couldn’t open your gift right now. Please try again.",
    kicker: "Gift voucher",
    description: "Open your gift from Rei Thailand Massage.",
    recipient: "To",
    sender: "From",
    fallbackTitle: "Your gift",
    defaultTitle: DEFAULT_TITLE,
    defaultTerms: DEFAULT_TERMS,
    treatmentFallback: "Gift treatment",
    remaining: "Remaining balance",
    original: "Original value",
    duration: (minutes) => `${minutes} min`,
    voucherCode: "Voucher code",
    validUntil: "Valid until",
    noExpiry: "No expiry date",
    book: "Book a treatment",
    whatsappTitle: "Open WhatsApp",
    whatsappMessage: "Hello, I’d like to book a treatment.",
    download: "Download PDF",
    downloading: "Preparing your PDF…",
    downloadError: "We couldn’t download the PDF right now. Please try again.",
    pdfBuildError: "The voucher PDF could not be created.",
  },
  ru: {
    locale: "ru-RU",
    language: "Язык",
    envelopeTitle: "Для вас подарок",
    open: "Открыть подарок",
    close: "Закрыть подарок",
    opening: "Открываем подарок…",
    unavailable: "Ссылка на подарок больше не действует.",
    openError: "Не удалось открыть подарок. Попробуйте ещё раз.",
    kicker: "Подарочный сертификат",
    description: "Откройте свой подарок от Rei Thailand Massage.",
    recipient: "Получатель",
    sender: "Отправитель",
    fallbackTitle: "Ваш подарок",
    defaultTitle: "Момент только для вас",
    defaultTerms: "При записи укажите код сертификата.",
    treatmentFallback: "Подарочная процедура",
    remaining: "Остаток",
    original: "Первоначальная сумма",
    duration: (minutes) => `${minutes} мин`,
    voucherCode: "Код сертификата",
    validUntil: "Действует до",
    noExpiry: "Без срока действия",
    book: "Записаться на процедуру",
    whatsappTitle: "Открыть WhatsApp",
    whatsappMessage: "Здравствуйте! Хочу записаться на процедуру.",
    download: "Скачать PDF",
    downloading: "Готовим PDF…",
    downloadError: "Не удалось скачать PDF. Попробуйте ещё раз.",
    pdfBuildError: "Не удалось создать PDF сертификата.",
  },
};

export function giftCopy(language) {
  return Object.hasOwn(translations, language)
    ? translations[language]
    : translations[DEFAULT_GIFT_LANGUAGE];
}

export function giftDesignText(design, language) {
  const copy = giftCopy(language),
    title = typeof design?.title === "string" ? design.title : "",
    terms = typeof design?.terms === "string" ? design.terms : "";
  return {
    title:
      title === DEFAULT_TITLE ? copy.defaultTitle : title || copy.fallbackTitle,
    terms: terms === DEFAULT_TERMS ? copy.defaultTerms : terms,
  };
}

export function formatGiftAmount(cents, language) {
  if (!Number.isSafeInteger(cents)) return "";
  const decimals = cents % 100 === 0 ? 0 : 2;
  return new Intl.NumberFormat(giftCopy(language).locale, {
    style: "currency",
    currency: "RSD",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(cents / 100);
}

export function formatGiftDate(expiresOn, language) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)) return "";
  const date = new Date(`${expiresOn}T00:00:00Z`);
  if (
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== expiresOn
  )
    return "";
  return new Intl.DateTimeFormat(giftCopy(language).locale, {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(date);
}
