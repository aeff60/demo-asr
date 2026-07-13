// Shared outline document types + a self-contained HTML renderer.
// The same renderer is used by the PDF route handler (puppeteer) and can back an
// on-screen print preview, so the exported PDF matches what the editor produces.

export interface OutlineSection {
  id: string;
  heading: string;
  type: "paragraphs" | "bullets";
  body?: string[];
  items?: string[];
}

export interface ScheduleRow {
  time: string;
  topic: string;
  bullets: string[];
  isBreak?: boolean;
}

export interface ScheduleDay {
  label: string;
  rows: ScheduleRow[];
}

export interface OutlineBank {
  name: string;
  account: string;
  accountName: string;
  type: string;
  branch: string;
}

export interface OutlineFooter {
  paymentConditions: string[];
  company: string;
  bank: OutlineBank;
}

export interface OutlineHeader {
  courseTitle: string;
  instructor: string;
}

export interface OutlineContent {
  header: OutlineHeader;
  sections: OutlineSection[];
  schedule: { days: ScheduleDay[] };
  footer: OutlineFooter;
}

function esc(value: string | undefined | null): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSection(section: OutlineSection): string {
  const heading = `<h2 class="section-heading">${esc(section.heading)}</h2>`;
  if (section.type === "paragraphs") {
    const paras = (section.body ?? [])
      .filter((p) => p && p.trim())
      .map((p) => `<p>${esc(p)}</p>`)
      .join("");
    return `<section>${heading}${paras}</section>`;
  }
  const items = (section.items ?? [])
    .filter((i) => i && i.trim())
    .map((i) => `<li>${esc(i)}</li>`)
    .join("");
  return `<section>${heading}<ul>${items}</ul></section>`;
}

function renderScheduleDay(day: ScheduleDay): string {
  const rows = (day.rows ?? [])
    .map((row) => {
      const bullets = (row.bullets ?? [])
        .filter((b) => b && b.trim())
        .map((b) => `<li>${esc(b)}</li>`)
        .join("");
      const topicCell = row.isBreak
        ? `<span class="break">${esc(row.topic)}</span>`
        : `<div class="topic">${esc(row.topic)}</div>${
            bullets ? `<ul class="row-bullets">${bullets}</ul>` : ""
          }`;
      return `<tr class="${row.isBreak ? "break-row" : ""}">
        <td class="time-cell">${esc(row.time)}</td>
        <td class="topic-cell">${topicCell}</td>
      </tr>`;
    })
    .join("");

  return `
    <div class="schedule-day">
      <h3 class="day-label">${esc(day.label)}</h3>
      <table class="schedule">
        <thead>
          <tr><th class="time-head">เวลา</th><th class="topic-head">หัวข้อ/กิจกรรม</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function renderFooter(footer: OutlineFooter): string {
  const conditions = (footer.paymentConditions ?? [])
    .filter((c) => c && c.trim())
    .map((c) => `<p>${esc(c)}</p>`)
    .join("");
  const bank = footer.bank ?? ({} as OutlineBank);
  return `
    <section class="payment">
      <h2 class="payment-heading">เงื่อนไขการชำระเงิน (Payment Conditions)</h2>
      <div class="payment-body">
        ${conditions}
        <p class="company">${esc(footer.company)}</p>
      </div>
      <div class="bank">
        <div class="bank-title">${esc(bank.name)}</div>
        <p>เลขที่ ${esc(bank.account)}</p>
        <p>ชื่อบัญชี ${esc(bank.accountName)}</p>
        <p>ประเภท ${esc(bank.type)}</p>
        <p>สาขา ${esc(bank.branch)}</p>
      </div>
    </section>`;
}

export function renderOutlineHtml(content: OutlineContent): string {
  const header = content.header ?? ({} as OutlineHeader);
  const sections = (content.sections ?? []).map(renderSection).join("");
  const days = (content.schedule?.days ?? []).map(renderScheduleDay).join("");
  const footer = content.footer ? renderFooter(content.footer) : "";

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Thai:wght@400;600;700&display=swap" rel="stylesheet" />
<style>
  * { box-sizing: border-box; }
  body {
    font-family: 'Noto Sans Thai', sans-serif;
    color: #1f2937;
    background: #ffffff;
    font-size: 14px;
    line-height: 1.6;
    margin: 0;
    padding: 0;
  }
  .page { padding: 8px 4px; }
  h1.course-title {
    font-size: 26px;
    font-weight: 700;
    color: #4f46e5;
    margin: 0 0 4px;
  }
  .instructor-top { color: #6b7280; margin: 0 0 20px; }
  h2.section-heading {
    font-size: 18px;
    font-weight: 700;
    color: #111827;
    border-left: 4px solid #4f46e5;
    padding-left: 10px;
    margin: 22px 0 10px;
  }
  section p { margin: 0 0 8px; }
  ul { margin: 6px 0; padding-left: 22px; }
  li { margin: 3px 0; }
  .schedule-day { margin-top: 14px; page-break-inside: avoid; }
  .day-label { font-size: 15px; font-weight: 700; margin: 14px 0 6px; }
  table.schedule {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  table.schedule th, table.schedule td {
    border: 1px solid #111827;
    padding: 7px 9px;
    vertical-align: top;
  }
  table.schedule thead th {
    background: #111827;
    color: #ffffff;
    text-align: center;
    font-weight: 600;
  }
  .time-head, .time-cell { width: 22%; white-space: nowrap; text-align: center; }
  .topic .topic { }
  td.topic-cell .topic { font-weight: 600; }
  ul.row-bullets { margin: 4px 0 0; padding-left: 18px; }
  ul.row-bullets li { font-weight: 400; }
  tr.break-row td { background: #f3f4f6; }
  tr.break-row .break { font-style: italic; color: #4b5563; }
  .payment { margin-top: 28px; page-break-inside: avoid; }
  .payment-heading {
    background: #ffc000;
    color: #1f2937;
    text-align: center;
    font-size: 16px;
    font-weight: 700;
    padding: 8px;
    margin: 0;
    border: 1px solid #111827;
  }
  .payment-body {
    border: 1px solid #111827;
    border-top: none;
    padding: 12px;
  }
  .payment-body p { margin: 0 0 8px; }
  .payment-body .company { margin-top: 4px; }
  .bank {
    border: 1px solid #111827;
    border-top: none;
    padding: 12px;
  }
  .bank-title { font-weight: 700; margin-bottom: 4px; }
  .bank p { margin: 0; }
</style>
</head>
<body>
  <div class="page">
    <h1 class="course-title">${esc(header.courseTitle)}</h1>
    <p class="instructor-top">ดำเนินการสอนโดย ${esc(header.instructor)}</p>
    ${sections}
    <section>
      <h2 class="section-heading">ตารางการเข้าร่วมอบรม</h2>
      ${days}
    </section>
    ${footer}
  </div>
</body>
</html>`;
}
