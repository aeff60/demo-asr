"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import Link from "next/link";
import { FileText, Plus, Loader2, AlertCircle } from "lucide-react";

interface DocumentItem {
  id: number;
  original_name: string;
  page_count: number;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const API_BASE = API_URL.endsWith("/api") ? API_URL : `${API_URL}/api`;

export default function DocumentsPage() {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => {
    fetchDocuments();
  }, []);

  const fetchDocuments = async () => {
    try {
      const res = await axios.get(`${API_BASE}/documents`);
      setDocuments(res.data);
    } catch (err) {
      console.error(err);
      setError("Could not load documents. Is the backend running?");
    } finally {
      setLoading(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError("รองรับเฉพาะไฟล์ PDF เท่านั้น");
      e.target.value = "";
      return;
    }

    setIsUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await axios.post(`${API_BASE}/documents`, formData);
      setDocuments((prev) => [res.data, ...prev]);
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.detail || "Failed to upload PDF");
    } finally {
      setIsUploading(false);
      e.target.value = "";
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto p-8 flex flex-col gap-8">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Slide Documents</h1>
          <p className="text-gray-500 mt-1">อัปโหลดสไลด์ PDF แล้วให้ AI อธิบายแต่ละหน้า</p>
        </div>
        <label className="bg-indigo-600 text-white px-4 py-2 rounded-lg font-medium shadow-sm hover:bg-indigo-700 hover:shadow flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50">
          {isUploading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Plus className="w-5 h-5" />}
          {isUploading ? "Uploading..." : "Upload PDF"}
          <input
            type="file"
            accept="application/pdf,.pdf"
            onChange={handleUpload}
            disabled={isUploading}
            className="hidden"
          />
        </label>
      </div>

      {error && (
        <div className="bg-red-50 text-red-600 p-4 rounded-xl flex items-start gap-3 shadow-sm border border-red-100">
          <AlertCircle className="w-5 h-5 mt-0.5" />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {documents.length === 0 ? (
          <div className="col-span-full bg-white p-12 rounded-xl border border-dashed border-gray-300 text-center text-gray-500 flex flex-col items-center">
            <FileText className="w-12 h-12 text-gray-300 mb-4" />
            <h3 className="text-lg font-medium text-gray-900 mb-1">ยังไม่มีเอกสาร</h3>
            <p>อัปโหลดสไลด์ PDF ไฟล์แรกเพื่อเริ่มต้น</p>
          </div>
        ) : (
          documents.map((doc) => (
            <Link
              key={doc.id}
              href={`/documents/${doc.id}`}
              className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 hover:shadow-md hover:border-indigo-300 transition-all group flex flex-col h-full"
            >
              <div className="flex items-start gap-3 mb-3">
                <div className="bg-indigo-50 p-3 rounded-lg text-indigo-600 group-hover:bg-indigo-100 group-hover:text-indigo-700 transition-colors">
                  <FileText className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-lg font-semibold text-gray-900 group-hover:text-indigo-600 transition-colors line-clamp-2 break-all">
                    {doc.original_name}
                  </h3>
                </div>
              </div>
              <p className="text-gray-500 text-sm mt-auto pt-4 border-t border-gray-100">
                {doc.page_count} สไลด์
              </p>
            </Link>
          ))
        )}
      </div>
    </main>
  );
}
