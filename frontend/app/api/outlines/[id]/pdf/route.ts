import { NextResponse } from "next/server";
import puppeteer from "puppeteer";
import { renderOutlineHtml, type OutlineContent } from "@/app/outlines/outlineHtml";

// Puppeteer needs the Node.js runtime (not Edge).
export const runtime = "nodejs";
// Always render fresh — never cache the generated PDF.
export const dynamic = "force-dynamic";

// This route runs server-side inside the frontend container, so it must reach
// the backend via its Docker service name — not NEXT_PUBLIC_API_URL, which
// points at localhost (the browser's view, i.e. the host port mapping).
const API_URL =
  process.env.INTERNAL_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  "http://localhost:8000";
const API_BASE = API_URL.endsWith("/api") ? API_URL : `${API_URL}/api`;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  // Fetch the outline document from the FastAPI backend
  const res = await fetch(`${API_BASE}/outlines/${id}`, { cache: "no-store" });
  if (!res.ok) {
    return NextResponse.json({ error: "Outline not found" }, { status: 404 });
  }
  const data = await res.json();
  const content = data.content as OutlineContent;
  const html = renderOutlineHtml(content);
  const safeTitle = String(data.title || "outline").replace(/[^\w.\- ]+/g, "_");

  const browser = await puppeteer.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });
  try {
    const page = await browser.newPage();
    // Load the self-contained HTML, then wait for the Thai web font to finish
    // loading so the PDF renders the glyphs correctly.
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });

    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%; font-size:9px; color:#9ca3af; text-align:center; padding:4px 0;">
        <span class="pageNumber"></span> / <span class="totalPages"></span>
      </div>`,
      margin: { top: "16mm", bottom: "16mm", left: "14mm", right: "14mm" },
    });

    return new NextResponse(Buffer.from(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${safeTitle}.pdf"`,
      },
    });
  } finally {
    await browser.close();
  }
}
