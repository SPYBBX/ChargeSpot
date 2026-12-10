// Writes PDF files: text, lines, rectangles and simple shapes. The website needs no library for this, because a PDF
// with the built-in Helvetica font is a short text format. Positions are in points (1/72 inch) from the top left.
export const A4 = { width: 595, height: 842 };

// Width of the characters 32 to 126 in 1/1000 of the font size (from Adobe's font files), to align text to the right.
const DIGITS = Array(10).fill(556);
const WIDTHS = {
  F1: [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, ...DIGITS, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944,
    667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584],
  F2: [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, ...DIGITS, 333, 333, 584, 584, 584, 611,
    975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944,
    667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
    611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584],
};

// Helvetica knows the letters of Western Europe. These signs have another number in a PDF than in JavaScript.
const SIGNS = { "–": 150, "—": 151, "‘": 145, "’": 146, "“": 147, "”": 148, "•": 149, "…": 133, "€": 128 };
const code = (char) => {
  const n = SIGNS[char] ?? char.codePointAt(0);
  return (n >= 32 && n < 127) || (n >= 160 && n < 256) || SIGNS[char] ? n : null;
};

/** False when a name has letters that Helvetica cannot print, for example Arabic. */
export const canPrint = (text) => [...String(text)].every((char) => code(char) !== null);

const encode = (text) => [...String(text)].map((char) => String.fromCharCode(code(char) ?? 63)).join("");
const escape = (text) => encode(text).replace(/[\\()]/g, "\\$&");
const num = (n) => String(Number(n.toFixed(2)));
const color = (hex) => [1, 3, 5].map((i) => num(parseInt(hex.slice(i, i + 2), 16) / 255)).join(" ");

export class Pdf {
  constructor({ title, created }) {
    this.info = { title, created };
    this.pages = [];
    this.addPage();
  }

  addPage() {
    this.page = [];
    this.pages.push(this.page);
  }

  width(text, size, bold = false) {
    const widths = WIDTHS[bold ? "F2" : "F1"];
    return [...encode(text)].reduce((sum, char) => sum + (widths[char.charCodeAt(0) - 32] ?? 556), 0) * size / 1000;
  }

  /** y is the line on which the letters stand. align: "left", "right" or "center" of x. */
  text(x, y, text, { size = 10, bold = false, fill = "#111111", align = "left" } = {}) {
    const shift = { left: 0, right: 1, center: .5 }[align] * this.width(text, size, bold);
    this.page.push(`BT ${color(fill)} rg /${bold ? "F2" : "F1"} ${num(size)} Tf ${num(x - shift)} ${num(A4.height - y)} Td (${escape(text)}) Tj ET`);
  }

  rect(x, y, width, height, fill) {
    this.page.push(`${color(fill)} rg ${num(x)} ${num(A4.height - y - height)} ${num(width)} ${num(height)} re f`);
  }

  line(x1, y1, x2, y2, stroke, thickness = .5) {
    this.page.push(`${color(stroke)} RG ${num(thickness)} w ${num(x1)} ${num(A4.height - y1)} m ${num(x2)} ${num(A4.height - y2)} l S`);
  }

  /** A filled shape with straight sides. */
  shape(points, fill) {
    const [first, ...rest] = points.map(([x, y]) => `${num(x)} ${num(A4.height - y)}`);
    this.page.push(`${color(fill)} rg ${first} m ${rest.map((p) => `${p} l`).join(" ")} h f`);
  }

  toBytes() {
    // object 1 is the catalog, 2 the list of pages, 3 and 4 the fonts, 5 the title; then two objects for each page
    const pageId = (i) => 6 + 2 * i;
    const font = (name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R /Lang (en) /ViewerPreferences << /DisplayDocTitle true >> >>",
      `<< /Type /Pages /Count ${this.pages.length} /Kids [${this.pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] >>`,
      font("Helvetica"), font("Helvetica-Bold"),
      `<< /Title (${escape(this.info.title)}) /Creator (ChargeSpot) /CreationDate (D:${this.info.created}+03'00') >>`,
      ...this.pages.flatMap((page, i) => {
        const content = page.join("\n");
        return [
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Contents ${pageId(i) + 1} 0 R ` +
            "/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>",
          `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
        ];
      }),
    ];
    let file = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
    const places = objects.map((object, i) => {
      const at = file.length;
      file += `${i + 1} 0 obj\n${object}\nendobj\n`;
      return at;
    });
    const table = file.length;
    file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}` +
      `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${table}\n%%EOF\n`;
    return Uint8Array.from(file, (char) => char.charCodeAt(0)); // every character is one byte
  }
}
