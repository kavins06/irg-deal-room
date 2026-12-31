// Draws the finished agreement. Text arrives already merged, so the page, the PDF and the stored digest agree.
import { readFileSync } from "node:fs";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const W = 612, H = 792, M = 64, ink = rgb(0.1, 0.1, 0.11), quiet = rgb(0.38, 0.4, 0.43);
export async function agreementPDF({ title, terms, recipient, irg, footer }) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const body = await pdf.embedFont(readFileSync("/usr/src/app/font/times.ttf"), { subset: true });
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const script = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  pdf.setTitle(title);
  let page, y;
  const next = () => { page = pdf.addPage([W, H]); y = H - M; };
  const need = (h) => { if (y - h < M + 14) next(); };
  const plain = (s) => /^[\x20-\x7e\xa1-\xff\u2018\u2019\u201c\u201d\u2013\u2014]*$/.test(s);
  const lines = (text, font, size, width) => {
    const out = [];
    for (const para of text.split("\n")) {
      let line = "";
      for (let word of para.split(" ")) {
        while (font.widthOfTextAtSize(word, size) > width) {
          let n = word.length;
          while (font.widthOfTextAtSize(word.slice(0, n), size) > width) n--;
          if (line) out.push(line), (line = "");
          out.push(word.slice(0, n));
          word = word.slice(n);
        }
        const wider = line ? line + " " + word : word;
        if (font.widthOfTextAtSize(wider, size) > width) out.push(line), (line = word);
        else line = wider;
      }
      out.push(line);
    }
    return out;
  };
  const write = (text, { font = body, size = 10.5, gap = 8, x = M, width = W - 2 * M, color = ink, keep = 0 } = {}) => {
    const rows = lines(text, font, size, width);
    need(Math.min(rows.length, 2) * size * 1.4 + keep);
    for (const row of rows) {
      need(size * 1.4);
      y -= size * 1.4;
      page.drawText(row, { x, y, size, font, color });
    }
    y -= gap;
  };
  next();
  write(title, { font: plain(title) ? bold : body, size: 16, gap: 14 });
  for (const block of terms.split(/\n{2,}/))
    /^\d+\. [^\n]{1,95}$/.test(block)
      ? write(block, { font: plain(block) ? bold : body, size: 11.5, gap: 4, keep: 34 })
      : write(block);

  const party = async (who, x, top) => {
    const width = (W - 2 * M - 28) / 2;
    let at = top;
    const row = (text, font, size, color = ink) => {
      for (const part of lines(text, font, size, width)) {
        at -= size * 1.4;
        page.drawText(part, { x, y: at, size, font, color });
      }
    };
    row(who.party, plain(who.party) ? bold : body, 11);
    at -= 58;
    if (who.image) {
      const png = await pdf.embedPng(who.image);
      const fit = png.scaleToFit(width, 44);
      page.drawImage(png, { x, y: at + 3, ...fit });
    } else {
      const font = plain(who.name) ? script : body;
      const size = Math.min(22, (22 * width) / font.widthOfTextAtSize(who.name, 22));
      page.drawText(who.name, { x, y: at + 8, size, font, color: ink });
    }
    page.drawLine({ start: { x, y: at }, end: { x: x + width, y: at }, thickness: 0.7, color: ink });
    for (const [label, value] of who.rows) if (value) row(label + ": " + value, body, 9.5, label === "Note" ? quiet : ink);
    return at;
  };
  // Both signature blocks stay together on one page.
  need(290);
  y -= 6;
  write("Signatures", { font: bold, size: 11.5, gap: 6 });
  const top = y;
  const ends = [];
  if (irg) ends.push(await party(irg, M, top));
  ends.push(await party(recipient, irg ? M + (W - 2 * M + 28) / 2 : M, top));
  y = Math.min(...ends);
  const all = pdf.getPages();
  all.forEach((p, n) => {
    p.drawText(`${footer}`, { x: M, y: 34, size: 8, font: body, color: quiet });
    const of = `Page ${n + 1} of ${all.length}`;
    p.drawText(of, { x: W - M - body.widthOfTextAtSize(of, 8), y: 34, size: 8, font: body, color: quiet });
  });
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}
