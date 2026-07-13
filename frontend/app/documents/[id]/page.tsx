"use client";

import { useEffect, useState, use } from "react";
import axios from "axios";
import Link from "next/link";
import { ArrowLeft, FileText, Loader2, AlertCircle, CheckCircle, Activity } from "lucide-react";

interface SlideItem {
  id: number;
  document_id: number;
  page_index: number;
  image_url: string;
  explanation: string | null;
}

interface DocumentDetail {
  id: number;
  original_name: string;
  page_count: number;
  slides: SlideItem[];
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const API_BASE = API_URL.endsWith("/api") ? API_URL : `${API_URL}/api`;

// Concurrency cap when explaining many slides at once, to avoid API rate limits
const EXPLAIN_CONCURRENCY = 4;

export default function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const documentId = resolvedParams.id;

  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [count, setCount] = useState("10");
  const [explainingIds, setExplainingIds] = useState<Set<number>>(new Set());
  const [isExplainingAll, setIsExplainingAll] = useState(false);

  useEffect(() => {
    fetchDocument();
  }, [documentId]);

  const fetchDocument = async () => {
    try {
      const res = await axios.get(`${API_BASE}/documents/${documentId}`);
      setDoc(res.data);
      setCount(String(Math.min(res.data.page_count || 1, 10)));
    } catch (err) {
      console.error(err);
      setError("Failed to load document.");
    } finally {
      setLoading(false);
    }
  };

  const explainSlideRequest = async (slideId: number): Promise<boolean> => {
    setExplainingIds((prev) => new Set(prev).add(slideId));
    try {
      const res = await axios.post(`${API_BASE}/documents/${documentId}/slides/${slideId}/explain`);
      setDoc((prev) =>
        prev
          ? {
              ...prev,
              slides: prev.slides.map((s) =>
                s.id === slideId ? { ...s, explanation: res.data.explanation } : s
              ),
            }
          : prev
      );
      return true;
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.detail || `Failed to explain slide ${slideId}`);
      return false;
    } finally {
      setExplainingIds((prev) => {
        const next = new Set(prev);
        next.delete(slideId);
        return next;
      });
    }
  };

  const handleExplainSlide = (slideId: number) => {
    setError(null);
    void explainSlideRequest(slideId);
  };

  const handleExplainFirstN = async () => {
    if (!doc) return;
    const n = Number.parseInt(count, 10);
    if (!Number.isInteger(n) || n < 1) {
      setError("กรุณาระบุจำนวนหน้าอย่างน้อย 1");
      return;
    }

    const targetIds = doc.slides.slice(0, n).map((s) => s.id);
    if (targetIds.length === 0) return;

    setIsExplainingAll(true);
    setError(null);

    let failed = 0;
    let cursor = 0;
    const worker = async () => {
      while (cursor < targetIds.length) {
        const id = targetIds[cursor++];
        const ok = await explainSlideRequest(id);
        if (!ok) failed++;
      }
    };

    const poolSize = Math.min(EXPLAIN_CONCURRENCY, targetIds.length);
    await Promise.all(Array.from({ length: poolSize }, () => worker()));

    setIsExplainingAll(false);
    if (failed > 0) {
      setError(`${failed} สไลด์อธิบายไม่สำเร็จ — กดอธิบายซ้ำเฉพาะหน้าที่ค้างได้`);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-gray-500">
        <AlertCircle className="w-12 h-12 mb-4 text-gray-300" />
        <h2 className="text-xl font-semibold text-gray-700">Document Not Found</h2>
        <Link href="/documents" className="mt-4 text-indigo-600 hover:underline flex items-center gap-1">
          <ArrowLeft className="w-4 h-4" /> Back to Documents
        </Link>
      </div>
    );
  }

  const explainedCount = doc.slides.filter((s) => s.explanation).length;

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto p-8 flex flex-col gap-8">
      <div className="flex items-center gap-4">
        <Link
          href="/documents"
          aria-label="Back to documents"
          className="p-2 bg-white rounded-full border shadow-sm hover:bg-gray-50 transition-colors text-gray-600"
        >
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <h1 className="text-3xl font-bold text-gray-900 truncate" title={doc.original_name}>
          {doc.original_name}
        </h1>
      </div>

      {error && (
        <div className="bg-red-50 text-red-600 p-4 rounded-xl flex items-start gap-3 shadow-sm border border-red-100">
          <AlertCircle className="w-5 h-5 mt-0.5" />
          {error}
        </div>
      )}

      {/* Controls */}
      <div className="bg-white rounded-xl shadow-sm border p-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2 text-gray-800">
            <Activity className="w-5 h-5 text-gray-500" />
            อธิบายสไลด์ด้วย AI
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            เอกสารมี {doc.page_count} สไลด์ — อธิบายแล้ว {explainedCount}/{doc.page_count}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
          <label className="flex flex-col gap-1 text-sm text-gray-600">
            <span className="font-medium text-gray-700">อธิบายกี่หน้าแรก</span>
            <input
              type="number"
              min={1}
              max={doc.page_count}
              step={1}
              value={count}
              onChange={(e) => setCount(e.target.value)}
              className="w-32 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-indigo-500 focus:border-indigo-500 shadow-sm"
            />
          </label>
          <button
            onClick={handleExplainFirstN}
            disabled={isExplainingAll || explainingIds.size > 0}
            className="bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm font-medium shadow-sm hover:bg-indigo-700 disabled:opacity-50 flex items-center justify-center gap-2 transition-colors"
          >
            {isExplainingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <Activity className="w-4 h-4" />}
            {isExplainingAll
              ? `กำลังอธิบาย... (${explainedCount}/${doc.page_count})`
              : `อธิบาย ${count || 0} หน้าแรก`}
          </button>
        </div>
      </div>

      {/* Slides */}
      <div className="flex flex-col gap-6">
        {doc.slides.map((slide) => {
          const isThisExplaining = explainingIds.has(slide.id);
          const isDone = slide.explanation !== null;
          return (
            <div key={slide.id} className="bg-white rounded-xl shadow-sm border overflow-hidden grid grid-cols-1 lg:grid-cols-2">
              <div className="bg-gray-100 border-b lg:border-b-0 lg:border-r flex items-center justify-center p-4">
                <img
                  src={`${API_URL}${slide.image_url}`}
                  alt={`Slide ${slide.page_index + 1}`}
                  className="max-h-[480px] w-auto object-contain rounded-lg shadow-sm"
                />
              </div>

              <div className="p-6 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-gray-700 flex items-center gap-2">
                    {isDone ? (
                      <CheckCircle className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <FileText className="w-4 h-4 text-gray-400" />
                    )}
                    สไลด์ {slide.page_index + 1}
                  </span>
                  <button
                    onClick={() => handleExplainSlide(slide.id)}
                    disabled={isThisExplaining || isExplainingAll}
                    className="bg-white border border-indigo-300 text-indigo-700 px-3 py-1.5 rounded-lg text-xs font-medium hover:bg-indigo-50 disabled:opacity-50 flex items-center gap-1.5 transition-colors"
                  >
                    {isThisExplaining ? <Loader2 className="w-3 h-3 animate-spin" /> : <Activity className="w-3 h-3" />}
                    {isThisExplaining ? "กำลังอธิบาย..." : isDone ? "อธิบายใหม่" : "อธิบาย"}
                  </button>
                </div>

                <div className="bg-gray-50 rounded-lg border border-gray-100 p-4 text-sm text-gray-700 whitespace-pre-wrap leading-relaxed min-h-[120px]">
                  {isThisExplaining && !isDone
                    ? "กำลังให้ AI อธิบายสไลด์นี้..."
                    : slide.explanation || "ยังไม่มีคำอธิบาย — กดปุ่ม \"อธิบาย\""}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
}
