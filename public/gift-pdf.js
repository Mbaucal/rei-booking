const width = 595;
const height = 842;
const scale = 2;
const inset = 66;
const green = "#214c3b";
const gold = "#ae8a4e";
const ivory = "#fffaf0";
const serif = "Georgia, 'Times New Roman', serif";
const sans = "Arial, sans-serif";
const currencyWithDecimals = new Intl.NumberFormat("sr-Latn-RS", {
  style: "currency",
  currency: "RSD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const currencyWhole = new Intl.NumberFormat("sr-Latn-RS", {
  style: "currency",
  currency: "RSD",
  maximumFractionDigits: 0,
});
const date = new Intl.DateTimeFormat("sr-Latn-RS", {
  dateStyle: "long",
  timeZone: "UTC",
});
const graphemes =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("sr-Latn-RS", { granularity: "grapheme" })
    : null;

export function formatGiftAmount(cents) {
  if (!Number.isSafeInteger(cents)) return "";
  return (cents % 100 === 0 ? currencyWhole : currencyWithDecimals).format(
    cents / 100,
  );
}

export const formatGiftDate = (expiresOn) =>
  expiresOn ? date.format(new Date(`${expiresOn}T00:00:00Z`)) : "";

function loadLogo() {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = "/logo.png";
  });
}

function wrapText(context, value) {
  const available = width - 2 * inset;
  const fits = (text) => context.measureText(text).width <= available;
  const lines = [];
  for (const paragraph of value.normalize("NFC").split(/\r\n?|\n/u)) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/u).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (fits(candidate)) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      if (fits(word)) {
        line = word;
        continue;
      }
      const letters = graphemes
        ? Array.from(graphemes.segment(word), ({ segment }) => segment)
        : word;
      for (const character of letters) {
        if (line && !fits(line + character)) {
          lines.push(line);
          line = "";
        }
        line += character;
      }
    }
    if (line || lines.at(-1)) lines.push(line);
  }
  return lines;
}

function canvasImage(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob?.type === "image/jpeg" && blob.size) resolve(blob);
        else reject(new Error("PDF vaučera nije mogao da se napravi."));
      },
      "image/jpeg",
      0.94,
    );
  });
}

async function drawGift(gift) {
  const logo = await loadLogo();
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("PDF vaučera nije mogao da se napravi.");
  context.scale(scale, scale);
  context.textAlign = "center";
  context.textBaseline = "top";

  const design = gift.design;
  const money = formatGiftAmount(gift.priceCents);
  const expiry = formatGiftDate(gift.expiresOn);
  const isAmount = gift.kind === "amount";
  const partial =
    isAmount &&
    Number.isSafeInteger(gift.remainingCents) &&
    gift.remainingCents > 0 &&
    gift.remainingCents < gift.priceCents;
  const entitlement = isAmount
    ? partial
      ? formatGiftAmount(gift.remainingCents)
      : money
    : gift.serviceName || "Poklon tretman";
  const details = [
    gift.duration ? `${gift.duration} minuta` : "",
    !isAmount && design.showPrice === true ? money : "",
    partial ? `Prvobitni iznos ${money}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const sections = [
    [design.title || "Tvoj poklon", `36px ${serif}`, 44, 16],
    [
      gift.recipientName && `Prima ${gift.recipientName}`,
      `17px ${sans}`,
      23,
      20,
    ],
    [partial ? "Preostali iznos" : "", `14px ${sans}`, 19, 4],
    [entitlement, `bold 30px ${serif}`, 37, details ? 5 : 22],
    [details, `16px ${sans}`, 21, 22],
    ["Kod vaučera", `bold 13px ${sans}`, 17, 5],
    [gift.code, "bold 22px monospace", 28, 5],
    [expiry ? `Važi do ${expiry}` : "Bez roka važenja", `14px ${sans}`, 20, 24],
    [gift.message, `18px ${serif}`, 25, 14],
    [gift.senderName && `Šalje ${gift.senderName}`, `17px ${sans}`, 23, 20],
    [design.terms, `14px ${sans}`, 20, 0],
  ];

  function startPage(first) {
    context.fillStyle = ivory;
    context.fillRect(0, 0, width, height);
    context.lineWidth = 1;
    context.strokeStyle = gold;
    context.strokeRect(28, 28, width - 56, height - 56);
    context.fillStyle = green;
    context.fillRect(28, 28, width - 56, 8);
    if (first && logo) {
      const logoWidth = 168;
      const logoHeight = (logo.naturalHeight * logoWidth) / logo.naturalWidth;
      context.drawImage(
        logo,
        (width - logoWidth) / 2,
        62,
        logoWidth,
        logoHeight,
      );
    } else {
      context.font = `bold 22px ${serif}`;
      context.fillText("Rei Thailand Massage", width / 2, 63);
    }
    context.font = `bold 12px ${sans}`;
    context.fillText(
      first ? "Poklon vaučer" : gift.code,
      width / 2,
      first ? 163 : 100,
    );
    return first ? 198 : 139;
  }

  const pages = [];
  let y = startPage(true);
  for (const [value, font, lineHeight, gap] of sections) {
    if (!value) continue;
    context.font = font;
    for (const line of wrapText(context, value)) {
      if (y + lineHeight > height - 61) {
        pages.push(await canvasImage(canvas));
        y = startPage(false);
        context.font = font;
      }
      context.fillText(line, width / 2, y);
      y += lineHeight;
    }
    y += gap;
  }
  pages.push(await canvasImage(canvas));
  canvas.width = canvas.height = 0;
  return pages;
}

function pdfDocument(pages) {
  // Raster pages use the browser fonts for Unicode and require no PDF fonts.
  // The image stream is untouched. Cross-reference positions count PDF bytes.
  const encoder = new TextEncoder();
  const parts = [];
  const offsets = [0];
  let position = 0;
  function append(value) {
    const part = typeof value === "string" ? encoder.encode(value) : value;
    parts.push(part);
    position += part.size ?? part.byteLength;
  }
  function object(id, ...content) {
    offsets[id] = position;
    append(`${id} 0 obj\n`);
    for (const part of content) append(part);
    append("\nendobj\n");
  }

  append("%PDF-1.4\n%âãÏÓ\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  const kids = pages.map((_, index) => `${3 + 3 * index} 0 R`).join(" ");
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`);
  for (const [index, page] of pages.entries()) {
    const id = 3 + 3 * index;
    const draw = `q\n${width} 0 0 ${height} 0 0 cm\n/Gift Do\nQ\n`;
    object(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Gift ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`,
    );
    object(
      id + 1,
      `<< /Type /XObject /Subtype /Image /Width ${width * scale} /Height ${height * scale} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.size} >>\nstream\n`,
      page,
      "\nendstream",
    );
    object(id + 2, `<< /Length ${draw.length} >>\nstream\n${draw}endstream`);
  }
  const xref = position;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) {
    append(`${String(offset).padStart(10, "0")} 00000 n \n`);
  }
  append(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  );
  return new Blob(parts, { type: "application/pdf" });
}

export async function downloadGiftPDF(gift) {
  const url = URL.createObjectURL(pdfDocument(await drawGift(gift)));
  const link = document.createElement("a");
  const code = gift.code.replace(/[^a-z0-9-]/giu, "-");
  link.href = url;
  link.download = `rei-gift-voucher-${code}.pdf`;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Safari may start reading the object URL after the click returns.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
