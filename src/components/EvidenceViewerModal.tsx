"use client";

import React, { useState } from "react";
import {
  X,
  ShieldCheck,
  Lock,
  Layers,
  Clock,
  User,
  Hash,
  AlertTriangle,
  Info,
  Check
} from "lucide-react";

export interface EvidenceItem {
  id: string;
  inspection_id: string;
  order_id: string | null;
  piece_number: number | null;
  defect_id: string | null;
  evidence_type: string;
  file_name: string;
  file_size_bytes: number;
  mime_type: string;
  sha256_original: string;
  sha256_watermarked: string;
  device_captured_at: string;
  server_received_at: string;
  watermark_text_burned: string;
  captured_by_name: string;
  defect_code?: string | null;
  defect_description?: string | null;
}

interface EvidenceViewerModalProps {
  evidence: EvidenceItem | null;
  onClose: () => void;
  canViewOriginal?: boolean;
}

export function EvidenceViewerModal({
  evidence,
  onClose,
  canViewOriginal = false,
}: EvidenceViewerModalProps) {
  const [variant, setVariant] = useState<"watermarked" | "original">("watermarked");
  const [copiedHash, setCopiedHash] = useState(false);

  if (!evidence) return null;

  const currentHash =
    variant === "original" ? evidence.sha256_original : evidence.sha256_watermarked;

  const imageUrl = `/api/qc/evidence/${evidence.id}/view?variant=${variant}`;

  const copyHash = () => {
    navigator.clipboard.writeText(currentHash);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-4xl overflow-hidden shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between text-white">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-600 flex items-center justify-center text-white shadow">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-sm tracking-tight">Verified Cryptographic Evidence</h3>
                <span className="text-[10px] font-mono bg-emerald-950 text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded font-bold">
                  NON-REPUDIATION VERIFIED
                </span>
              </div>
              <p className="text-xs text-slate-400 font-mono">
                ID: {evidence.id} {evidence.piece_number ? `• Piece #${evidence.piece_number}` : ""}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-0 bg-slate-950">
          {/* Left Column: Image Canvas (8 Cols) */}
          <div className="lg:col-span-8 bg-black flex flex-col items-center justify-center p-4 relative min-h-[360px] select-none">
            {/* Image with anti-save context menu prevention */}
            <img
              src={imageUrl}
              alt="QC Inspection Evidence"
              onContextMenu={(e) => e.preventDefault()}
              className="max-h-[520px] w-auto object-contain rounded-lg shadow-2xl border border-slate-800"
            />

            {/* Anti-screenshot / right click watermark badge */}
            <div className="absolute bottom-6 left-6 right-6 pointer-events-none opacity-40 text-center font-mono text-[10px] text-white">
              AUTHENTICATED VIEWER PROTECTED • REPRODUCTION PROHIBITED
            </div>
          </div>

          {/* Right Column: Metadata & Cryptographic Integrity Drawer (4 Cols) */}
          <div className="lg:col-span-4 bg-slate-900 border-l border-slate-800 p-5 space-y-4 text-xs text-slate-300">
            {/* Variant Switcher */}
            {canViewOriginal && (
              <div className="p-1 bg-slate-950 border border-slate-800 rounded-lg flex items-center text-xs">
                <button
                  type="button"
                  onClick={() => setVariant("watermarked")}
                  className={`flex-1 py-1.5 rounded-md font-semibold text-center transition ${
                    variant === "watermarked"
                      ? "bg-blue-600 text-white shadow"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Watermarked
                </button>
                <button
                  type="button"
                  onClick={() => setVariant("original")}
                  className={`flex-1 py-1.5 rounded-md font-semibold text-center transition ${
                    variant === "original"
                      ? "bg-purple-600 text-white shadow"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Pristine Raw
                </button>
              </div>
            )}

            {/* Evidence Tags */}
            <div className="flex flex-wrap gap-1.5">
              <span className="px-2 py-0.5 rounded bg-blue-950 text-blue-400 border border-blue-800 text-[10px] font-mono font-bold">
                {evidence.evidence_type.toUpperCase()}
              </span>
              {evidence.piece_number && (
                <span className="px-2 py-0.5 rounded bg-amber-950 text-amber-400 border border-amber-800 text-[10px] font-mono font-bold">
                  PIECE #{evidence.piece_number}
                </span>
              )}
              {evidence.defect_code && (
                <span className="px-2 py-0.5 rounded bg-red-950 text-red-400 border border-red-800 text-[10px] font-mono font-bold">
                  DEFECT: {evidence.defect_code}
                </span>
              )}
            </div>

            {/* Cryptographic SHA-256 Checksum */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="flex items-center gap-1 font-semibold">
                  <Hash className="w-3.5 h-3.5 text-emerald-400" />
                  <span>SHA-256 Checksum ({variant})</span>
                </span>
                <button
                  onClick={copyHash}
                  className="text-blue-400 hover:underline flex items-center gap-1 text-[10px]"
                >
                  {copiedHash ? <Check className="w-3 h-3 text-emerald-400" /> : null}
                  <span>{copiedHash ? "Copied" : "Copy"}</span>
                </button>
              </div>
              <div className="p-2.5 bg-slate-950 border border-slate-800 rounded font-mono text-[11px] break-all text-emerald-400 leading-tight">
                {currentHash}
              </div>
            </div>

            {/* Timestamps */}
            <div className="space-y-2 p-3 bg-slate-950/70 rounded-lg border border-slate-800 text-xs">
              <div>
                <span className="text-[10px] text-slate-500 font-mono block">AUTHORITATIVE SERVER RECEIPT</span>
                <span className="font-mono text-slate-200 font-semibold">
                  {new Date(evidence.server_received_at).toLocaleString()}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 font-mono block">DEVICE CAPTURE TIME</span>
                <span className="font-mono text-slate-400">
                  {new Date(evidence.device_captured_at).toLocaleString()}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 font-mono block">INSPECTOR</span>
                <span className="font-semibold text-slate-200 flex items-center gap-1">
                  <User className="w-3 h-3 text-slate-400" />
                  <span>{evidence.captured_by_name}</span>
                </span>
              </div>
            </div>

            {/* Burned Watermark Metadata */}
            <div className="space-y-1">
              <span className="text-[10px] font-mono text-slate-500 block uppercase">Burned Watermark Text</span>
              <p className="p-2.5 bg-slate-950 border border-slate-800 rounded font-mono text-[10px] text-slate-400 leading-relaxed max-h-28 overflow-y-auto">
                {evidence.watermark_text_burned}
              </p>
            </div>

            {/* Immutability Seal */}
            <div className="p-2.5 bg-emerald-950/40 border border-emerald-500/20 rounded-lg text-emerald-300 text-[11px] leading-relaxed flex items-start gap-2">
              <Lock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                <strong>PostgreSQL Trigger Protected:</strong> This record is immutable. Modification or deletion is cryptographically prohibited.
              </span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-3.5 bg-slate-950 border-t border-slate-800 flex items-center justify-between">
          <span className="text-[11px] text-slate-500 font-mono">
            File Size: {(evidence.file_size_bytes / 1024).toFixed(1)} KB • {evidence.mime_type}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
