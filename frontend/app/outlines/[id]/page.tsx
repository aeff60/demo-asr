"use client";

import { useEffect, useState, use } from "react";
import axios from "axios";
import Link from "next/link";
import {
  ArrowLeft,
  Loader2,
  AlertCircle,
  Save,
  FileDown,
  Sparkles,
  Plus,
  Trash2,
  CheckCircle,
} from "lucide-react";
import type {
  OutlineContent,
  OutlineSection,
  ScheduleDay,
  ScheduleRow,
} from "../outlineHtml";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const API_BASE = API_URL.endsWith("/api") ? API_URL : `${API_URL}/api`;

// Standard single-day slots used when adding a new day (mirrors the backend default).
function defaultDayRows(): ScheduleRow[] {
  return [
    { time: "09:00 - 09:45", topic: "", bullets: [], isBreak: false },
    { time: "09:45 - 10:30", topic: "", bullets: [], isBreak: false },
    { time: "10:30 - 10:45", topic: "พักเบรคช่วงเช้า", bullets: [], isBreak: true },
    { time: "10:45 - 12:00", topic: "", bullets: [], isBreak: false },
    { time: "12:00 - 13:00", topic: "พักรับประทานอาหารกลางวัน", bullets: [], isBreak: true },
    { time: "13:00 - 14:00", topic: "", bullets: [], isBreak: false },
    { time: "14:00 - 14:45", topic: "", bullets: [], isBreak: false },
    { time: "14:45 - 15:00", topic: "พักเบรคช่วงบ่าย", bullets: [], isBreak: true },
    { time: "15:00 - 15:50", topic: "", bullets: [], isBreak: false },
    { time: "15:50 - 16:00", topic: "การสรุปและถามตอบ", bullets: [], isBreak: false },
  ];
}

const inputCls =
  "w-full border border-gray-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500 p-2 text-sm";

export default function OutlineEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);

  const [title, setTitle] = useState("");
  const [content, setContent] = useState<OutlineContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [aiTopic, setAiTopic] = useState("");
  const [aiInstructions, setAiInstructions] = useState("");
  const [aiDays, setAiDays] = useState(1);
  const [aiLoading, setAiLoading] = useState(false);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const load = async () => {
    try {
      const res = await axios.get(`${API_BASE}/outlines/${id}`);
      setTitle(res.data.title);
      setContent(res.data.content);
      setAiTopic(res.data.title);
      setAiDays(res.data.content?.schedule?.days?.length || 1);
    } catch (err) {
      console.error(err);
      setError("Failed to load outline.");
    } finally {
      setLoading(false);
    }
  };

  // Immutable update helper
  const update = (fn: (draft: OutlineContent) => void) => {
    setContent((prev) => {
      if (!prev) return prev;
      const next = JSON.parse(JSON.stringify(prev)) as OutlineContent;
      fn(next);
      return next;
    });
    setSaved(false);
  };

  const handleSave = async () => {
    if (!content) return;
    setSaving(true);
    setError(null);
    try {
      await axios.put(`${API_BASE}/outlines/${id}`, { title, content });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      console.error(err);
      setError("Failed to save outline.");
    } finally {
      setSaving(false);
    }
  };

  const handleAiFill = async () => {
    if (!aiTopic.trim()) return;
    setAiLoading(true);
    setError(null);
    try {
      const res = await axios.post(`${API_BASE}/outlines/${id}/ai-fill`, {
        topic: aiTopic.trim(),
        days: Math.max(1, aiDays),
        instructions: aiInstructions.trim() || null,
      });
      setTitle(res.data.title);
      setContent(res.data.content);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.detail || "AI fill failed.");
    } finally {
      setAiLoading(false);
    }
  };

  const handleExportPdf = async () => {
    if (!content) return;
    setExporting(true);
    setError(null);
    try {
      // Save first so the PDF reflects the latest edits
      await axios.put(`${API_BASE}/outlines/${id}`, { title, content });
      const res = await fetch(`/api/outlines/${id}/pdf`);
      if (!res.ok) throw new Error("PDF generation failed");
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${title || "outline"}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      setError("Failed to export PDF.");
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (!content) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-gray-500">
        <AlertCircle className="w-12 h-12 mb-4 text-gray-300" />
        <h2 className="text-xl font-semibold text-gray-700">Outline Not Found</h2>
        <Link href="/outlines" className="mt-4 text-indigo-600 hover:underline flex items-center gap-1">
          <ArrowLeft className="w-4 h-4" /> Back to Outlines
        </Link>
      </div>
    );
  }

  return (
    <main className="flex-1 max-w-5xl w-full mx-auto p-8 flex flex-col gap-6">
      {/* Top bar */}
      <div className="flex items-center gap-4 border-b pb-4">
        <Link href="/outlines" className="p-2 bg-white rounded-full border shadow-sm hover:bg-gray-50 text-gray-600">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 flex-1 truncate">{title}</h1>
        <button
          onClick={handleSave}
          disabled={saving}
          className="bg-white border text-gray-700 px-4 py-2 rounded-lg font-medium shadow-sm hover:bg-gray-50 disabled:opacity-50 flex items-center gap-2"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : saved ? <CheckCircle className="w-4 h-4 text-emerald-600" /> : <Save className="w-4 h-4" />}
          {saved ? "Saved" : "Save"}
        </button>
        <button
          onClick={handleExportPdf}
          disabled={exporting}
          className="bg-indigo-600 text-white px-4 py-2 rounded-lg font-medium shadow-sm hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2"
        >
          {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
          Export PDF
        </button>
      </div>

      {error && (
        <div className="bg-red-50 text-red-600 p-4 rounded-xl flex items-start gap-3 border border-red-100">
          <AlertCircle className="w-5 h-5 mt-0.5" />
          {error}
        </div>
      )}

      {/* AI assist */}
      <div className="bg-gradient-to-br from-indigo-50 to-purple-50 border border-indigo-100 rounded-xl p-5">
        <h2 className="text-lg font-semibold flex items-center gap-2 text-indigo-800 mb-3">
          <Sparkles className="w-5 h-5" /> AI Assist — auto-fill the outline
        </h2>
        <div className="flex flex-col gap-3">
          <input
            type="text"
            value={aiTopic}
            onChange={(e) => setAiTopic(e.target.value)}
            placeholder="หัวข้อหลักสูตร เช่น Python for Data Analytics"
            className={inputCls}
          />
          <textarea
            value={aiInstructions}
            onChange={(e) => setAiInstructions(e.target.value)}
            placeholder="คำแนะนำเพิ่มเติม (ไม่บังคับ) เช่น กลุ่มเป้าหมาย ระดับความยาก เนื้อหาที่ต้องเน้น"
            rows={2}
            className={inputCls}
          />
          <div className="flex items-center gap-3">
            <label className="text-sm text-gray-600">จำนวนวัน</label>
            <input
              type="number"
              min={1}
              max={10}
              value={aiDays}
              onChange={(e) => setAiDays(parseInt(e.target.value) || 1)}
              className="w-20 border border-gray-300 rounded-md p-2 text-sm"
            />
            <button
              onClick={handleAiFill}
              disabled={aiLoading || !aiTopic.trim()}
              className="ml-auto bg-indigo-600 text-white px-5 py-2 rounded-lg font-medium shadow-sm hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2"
            >
              {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {aiLoading ? "Generating..." : "Generate with AI"}
            </button>
          </div>
          <p className="text-xs text-indigo-700/70">
            AI จะกรอกหัวข้อ เนื้อหา และตารางอบรมให้ โดยคงหัว/ท้ายเอกสาร (แบรนด์ &amp; เงื่อนไขชำระเงิน) ไว้ตามเดิม
          </p>
        </div>
      </div>

      {/* Header block */}
      <Card title="หัวเอกสาร (Header)">
        <Field label="ชื่อหลักสูตร">
          <input
            type="text"
            value={content.header.courseTitle}
            onChange={(e) => {
              const v = e.target.value;
              setTitle(v);
              update((d) => { d.header.courseTitle = v; });
            }}
            className={inputCls}
          />
        </Field>
        <Field label="ดำเนินการสอนโดย">
          <input
            type="text"
            value={content.header.instructor}
            onChange={(e) => update((d) => { d.header.instructor = e.target.value; })}
            className={inputCls}
          />
        </Field>
      </Card>

      {/* Content sections */}
      {content.sections.map((section, si) => (
        <SectionEditor
          key={section.id}
          section={section}
          onChangeHeading={(v) => update((d) => { d.sections[si].heading = v; })}
          onChangeLine={(li, v) =>
            update((d) => {
              const s = d.sections[si];
              if (s.type === "paragraphs") (s.body ??= [])[li] = v;
              else (s.items ??= [])[li] = v;
            })
          }
          onAddLine={() =>
            update((d) => {
              const s = d.sections[si];
              if (s.type === "paragraphs") (s.body ??= []).push("");
              else (s.items ??= []).push("");
            })
          }
          onRemoveLine={(li) =>
            update((d) => {
              const s = d.sections[si];
              if (s.type === "paragraphs") s.body?.splice(li, 1);
              else s.items?.splice(li, 1);
            })
          }
        />
      ))}

      {/* Schedule */}
      <Card
        title="ตารางการเข้าร่วมอบรม"
        action={
          <button
            onClick={() =>
              update((d) => {
                const n = d.schedule.days.length + 1;
                d.schedule.days.push({ label: `วันที่ ${n} (09.00 - 16.00 น.)`, rows: defaultDayRows() });
              })
            }
            className="text-sm text-indigo-600 hover:text-indigo-800 font-medium flex items-center gap-1"
          >
            <Plus className="w-4 h-4" /> เพิ่มวัน
          </button>
        }
      >
        {content.schedule.days.map((day, di) => (
          <DayEditor
            key={di}
            day={day}
            canRemove={content.schedule.days.length > 1}
            onChangeLabel={(v) => update((d) => { d.schedule.days[di].label = v; })}
            onRemoveDay={() => update((d) => { d.schedule.days.splice(di, 1); })}
            onChangeRow={(ri, patch) => update((d) => { Object.assign(d.schedule.days[di].rows[ri], patch); })}
            onChangeRowBullet={(ri, bi, v) =>
              update((d) => { (d.schedule.days[di].rows[ri].bullets ??= [])[bi] = v; })
            }
            onAddRowBullet={(ri) =>
              update((d) => { (d.schedule.days[di].rows[ri].bullets ??= []).push(""); })
            }
            onRemoveRowBullet={(ri, bi) =>
              update((d) => { d.schedule.days[di].rows[ri].bullets?.splice(bi, 1); })
            }
            onAddRow={() =>
              update((d) => { d.schedule.days[di].rows.push({ time: "", topic: "", bullets: [], isBreak: false }); })
            }
            onRemoveRow={(ri) => update((d) => { d.schedule.days[di].rows.splice(ri, 1); })}
          />
        ))}
      </Card>

      {/* Footer block */}
      <Card title="ท้ายเอกสาร (เงื่อนไขการชำระเงิน)">
        <Field label="เงื่อนไขการชำระเงิน">
          {content.footer.paymentConditions.map((c, ci) => (
            <div key={ci} className="flex gap-2 mb-2">
              <textarea
                value={c}
                onChange={(e) => update((d) => { d.footer.paymentConditions[ci] = e.target.value; })}
                rows={2}
                className={inputCls}
              />
              <RemoveBtn onClick={() => update((d) => { d.footer.paymentConditions.splice(ci, 1); })} />
            </div>
          ))}
          <AddBtn label="เพิ่มเงื่อนไข" onClick={() => update((d) => { d.footer.paymentConditions.push(""); })} />
        </Field>
        <Field label="ข้อมูลบริษัท (สำหรับหัก ณ ที่จ่าย)">
          <textarea
            value={content.footer.company}
            onChange={(e) => update((d) => { d.footer.company = e.target.value; })}
            rows={2}
            className={inputCls}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="ธนาคาร"><input className={inputCls} value={content.footer.bank.name} onChange={(e) => update((d) => { d.footer.bank.name = e.target.value; })} /></Field>
          <Field label="เลขที่บัญชี"><input className={inputCls} value={content.footer.bank.account} onChange={(e) => update((d) => { d.footer.bank.account = e.target.value; })} /></Field>
          <Field label="ชื่อบัญชี"><input className={inputCls} value={content.footer.bank.accountName} onChange={(e) => update((d) => { d.footer.bank.accountName = e.target.value; })} /></Field>
          <Field label="ประเภท"><input className={inputCls} value={content.footer.bank.type} onChange={(e) => update((d) => { d.footer.bank.type = e.target.value; })} /></Field>
          <Field label="สาขา"><input className={inputCls} value={content.footer.bank.branch} onChange={(e) => update((d) => { d.footer.bank.branch = e.target.value; })} /></Field>
        </div>
      </Card>
    </main>
  );
}

/* ── Small presentational helpers ─────────────────────────────────────────── */

function Card({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-gray-200 rounded-xl shadow-sm p-5">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-semibold text-gray-800">{title}</h2>
        {action}
      </div>
      <div className="flex flex-col gap-3">{children}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-600 mb-1">{label}</label>
      {children}
    </div>
  );
}

function RemoveBtn({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="text-gray-400 hover:text-red-600 p-1 shrink-0" title="Remove">
      <Trash2 className="w-4 h-4" />
    </button>
  );
}

function AddBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="text-sm text-indigo-600 hover:text-indigo-800 font-medium flex items-center gap-1">
      <Plus className="w-4 h-4" /> {label}
    </button>
  );
}

function SectionEditor({
  section,
  onChangeHeading,
  onChangeLine,
  onAddLine,
  onRemoveLine,
}: {
  section: OutlineSection;
  onChangeHeading: (v: string) => void;
  onChangeLine: (li: number, v: string) => void;
  onAddLine: () => void;
  onRemoveLine: (li: number) => void;
}) {
  const lines = section.type === "paragraphs" ? section.body ?? [] : section.items ?? [];
  const isPara = section.type === "paragraphs";
  return (
    <div className="bg-white border border-gray-200 rounded-xl shadow-sm p-5">
      <input
        type="text"
        value={section.heading}
        onChange={(e) => onChangeHeading(e.target.value)}
        className="text-lg font-semibold text-gray-800 border-l-4 border-indigo-500 pl-3 w-full focus:outline-none mb-3"
      />
      <div className="flex flex-col gap-2">
        {lines.map((line, li) => (
          <div key={li} className="flex gap-2 items-start">
            {!isPara && <span className="text-indigo-400 mt-2.5">•</span>}
            <textarea
              value={line}
              onChange={(e) => onChangeLine(li, e.target.value)}
              rows={isPara ? 2 : 1}
              className={inputCls}
            />
            <RemoveBtn onClick={() => onRemoveLine(li)} />
          </div>
        ))}
        <AddBtn label={isPara ? "เพิ่มย่อหน้า" : "เพิ่มหัวข้อย่อย"} onClick={onAddLine} />
      </div>
    </div>
  );
}

function DayEditor({
  day,
  canRemove,
  onChangeLabel,
  onRemoveDay,
  onChangeRow,
  onChangeRowBullet,
  onAddRowBullet,
  onRemoveRowBullet,
  onAddRow,
  onRemoveRow,
}: {
  day: ScheduleDay;
  canRemove: boolean;
  onChangeLabel: (v: string) => void;
  onRemoveDay: () => void;
  onChangeRow: (ri: number, patch: Partial<ScheduleRow>) => void;
  onChangeRowBullet: (ri: number, bi: number, v: string) => void;
  onAddRowBullet: (ri: number) => void;
  onRemoveRowBullet: (ri: number, bi: number) => void;
  onAddRow: () => void;
  onRemoveRow: (ri: number) => void;
}) {
  return (
    <div className="border border-gray-200 rounded-lg p-4 bg-gray-50/50">
      <div className="flex items-center gap-2 mb-3">
        <input
          type="text"
          value={day.label}
          onChange={(e) => onChangeLabel(e.target.value)}
          className="font-semibold text-gray-700 bg-transparent border-b border-gray-300 flex-1 focus:outline-none focus:border-indigo-500 py-1"
        />
        {canRemove && (
          <button onClick={onRemoveDay} className="text-gray-400 hover:text-red-600 text-sm flex items-center gap-1">
            <Trash2 className="w-4 h-4" /> ลบวัน
          </button>
        )}
      </div>
      <div className="flex flex-col gap-3">
        {day.rows.map((row, ri) => (
          <div key={ri} className={`flex gap-3 rounded-md p-2 ${row.isBreak ? "bg-amber-50" : "bg-white border border-gray-100"}`}>
            <input
              type="text"
              value={row.time}
              onChange={(e) => onChangeRow(ri, { time: e.target.value })}
              className="w-28 shrink-0 border border-gray-300 rounded-md p-2 text-sm text-center h-fit"
            />
            <div className="flex-1 flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={row.topic}
                  onChange={(e) => onChangeRow(ri, { topic: e.target.value })}
                  placeholder="หัวข้อ/กิจกรรม"
                  className="flex-1 border border-gray-300 rounded-md p-2 text-sm font-medium"
                />
                <label className="text-xs text-gray-500 flex items-center gap-1 shrink-0">
                  <input
                    type="checkbox"
                    checked={!!row.isBreak}
                    onChange={(e) => onChangeRow(ri, { isBreak: e.target.checked })}
                  />
                  พัก
                </label>
              </div>
              {!row.isBreak && (
                <div className="pl-4 flex flex-col gap-1">
                  {(row.bullets ?? []).map((b, bi) => (
                    <div key={bi} className="flex gap-2 items-center">
                      <span className="text-indigo-400">•</span>
                      <input
                        type="text"
                        value={b}
                        onChange={(e) => onChangeRowBullet(ri, bi, e.target.value)}
                        className="flex-1 border border-gray-200 rounded-md p-1.5 text-sm"
                      />
                      <RemoveBtn onClick={() => onRemoveRowBullet(ri, bi)} />
                    </div>
                  ))}
                  <button onClick={() => onAddRowBullet(ri)} className="text-xs text-indigo-600 hover:text-indigo-800 flex items-center gap-1 w-fit">
                    <Plus className="w-3 h-3" /> หัวข้อย่อย
                  </button>
                </div>
              )}
            </div>
            <RemoveBtn onClick={() => onRemoveRow(ri)} />
          </div>
        ))}
        <AddBtn label="เพิ่มแถว" onClick={onAddRow} />
      </div>
    </div>
  );
}
