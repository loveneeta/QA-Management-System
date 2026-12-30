"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  Camera,
  RefreshCw,
  X,
  Check,
  ShieldCheck,
  AlertTriangle,
  RotateCcw,
  Sparkles,
  Layers,
  Lock
} from "lucide-react";

interface CameraEvidenceModalProps {
  isOpen: boolean;
  onClose: () => void;
  inspectionId: string;
  stage?: "inline" | "midline" | "final" | "raw_material" | "component" | "white_goods";
  orderNumber: string;
  sku: string;
  productName: string;
  companyName: string;
  companyWatermark: string;
  inspectionNumber: string;
  inspectorName: string;
  pieceNumber?: number | null;
  defectId?: string | null;
  defectCode?: string | null;
  reworkOrderId?: string | null;
  evidenceType?: "inspection_photo" | "defect_photo" | "rework_before" | "rework_after";
  onEvidenceUploaded: () => Promise<void>;
  showToast: (type: "success" | "error", text: string) => void;
}

export function CameraEvidenceModal({
  isOpen,
  onClose,
  inspectionId,
  stage = "inline",
  orderNumber,
  sku,
  productName,
  companyName,
  companyWatermark,
  inspectionNumber,
  inspectorName,
  pieceNumber = 1,
  defectId = null,
  defectCode = null,
  reworkOrderId = null,
  evidenceType = "inspection_photo",
  onEvidenceUploaded,
  showToast,
}: CameraEvidenceModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestRef = useRef(0);
  const [cameraActive, setCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Capture State
  const [capturedPreview, setCapturedPreview] = useState<{
    originalBase64: string;
    watermarkedBase64: string;
    capturedAt: string;
  } | null>(null);

  const [uploading, setUploading] = useState(false);
  const [photoCategories, setPhotoCategories] = useState<Array<{
    photo_code: string; label: string; guide_text: string; aspect_width: number; aspect_height: number; required: boolean;
  }>>([]);
  const [photoCategory, setPhotoCategory] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    fetch(`/api/qc/config?${new URLSearchParams({ inspectionId })}`, { signal: controller.signal })
      .then(async response => { if (!response.ok) throw new Error("Photo guidance is unavailable."); return response.json(); })
      .then(data => {
        const categories = data.photos || [];
        setPhotoCategories(categories);
        setPhotoCategory(categories.find((category:{photo_code:string})=>
          category.photo_code===(evidenceType==="defect_photo"?"detail":"front"))?.photo_code
          || categories[0]?.photo_code || "");
      })
      .catch(() => { if (!controller.signal.aborted) setCameraError("Photo guidance could not be loaded. Retry before capturing."); });
    return () => controller.abort();
  }, [isOpen, inspectionId, evidenceType]);

  const selectedCategory = photoCategories.find(category => category.photo_code === photoCategory);

  // Stop stale streams, including permission requests resolved after closing.
  const stopCamera = useCallback(() => {
    requestRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    const request = requestRef.current;
    setCameraActive(false);
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (request !== requestRef.current || !videoRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      if (request !== requestRef.current) return;
      setCameraActive(true);
      stream.getVideoTracks().forEach((track) => track.addEventListener("ended", () => {
        if (request !== requestRef.current) return;
        stopCamera();
        setCameraActive(false);
        setCameraError("Camera disconnected. Reconnect and retry.");
      }));
    } catch {
      if (request !== requestRef.current) return;
      stopCamera();
      setCameraActive(false);
      setCameraError("Camera unavailable. Check hardware and permissions, then retry. Evidence cannot be captured without a live camera.");
    }
  }, [facingMode, stopCamera]);

  useEffect(() => {
    if (isOpen) void startCamera();
    else {
      setCapturedPreview(null);
      setCameraActive(false);
    }
    return stopCamera;
  }, [isOpen, startCamera, stopCamera]);

  const toggleFacingMode = () => {
    setFacingMode((prev) => (prev === "environment" ? "user" : "environment"));
  };

  // Capture Photo
  const handleCapturePhoto = () => {
    if (photoCategories.length && !selectedCategory) {
      setCameraError("Choose the required photo view before capturing.");
      return;
    }
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !cameraActive || !video || video.readyState < 2 ||
        !video.videoWidth || !video.videoHeight ||
        !streamRef.current?.getVideoTracks().some((track) => track.readyState === "live" && track.enabled && !track.muted)) {
      setCameraError("No live camera frame available. Retry the camera before capturing evidence.");
      return;
    }

    const ratio = selectedCategory ? selectedCategory.aspect_width / selectedCategory.aspect_height : video.videoWidth / video.videoHeight;
    const width = 1280;
    const height = Math.max(1, Math.round(width / ratio));
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const capturedAt = new Date().toISOString();

    // 1. Draw Raw Camera Image Frame
    const sourceRatio = video.videoWidth / video.videoHeight;
    const cropWidth = sourceRatio > ratio ? video.videoHeight * ratio : video.videoWidth;
    const cropHeight = sourceRatio > ratio ? video.videoHeight : video.videoWidth / ratio;
    ctx.drawImage(video, (video.videoWidth - cropWidth) / 2, (video.videoHeight - cropHeight) / 2,
      cropWidth, cropHeight, 0, 0, width, height);

    // Original Raw Image Data
    const originalBase64 = canvas.toDataURL("image/jpeg", 0.92);

    // 2. Draw Burned-In Authoritative Watermark Overlay
    // Top Banner
    ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
    ctx.fillRect(0, 0, width, 54);

    ctx.fillStyle = "#38bdf8";
    ctx.font = "bold 16px sans-serif";
    ctx.fillText(`COMPANY: ${companyName.toUpperCase()}`, 18, 24);

    ctx.fillStyle = "#e2e8f0";
    ctx.font = "13px monospace";
    ctx.fillText(`WATERMARK: [${companyWatermark || "CONFIDENTIAL QA"}] | ORDER: ${orderNumber} | SKU: ${sku}`, 18, 44);

    // Bottom Banner
    ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
    ctx.fillRect(0, height - 72, width, 72);

    ctx.fillStyle = "#4ade80";
    ctx.font = "bold 14px monospace";
    const pieceTag = pieceNumber ? `PIECE #${pieceNumber}` : "INSPECTION SAMPLE";
    const defectTag = defectCode ? ` | DEFECT: ${defectCode}` : "";
    ctx.fillText(`${stage.toUpperCase()} QC | ${pieceTag}${defectTag}${photoCategory ? ` | VIEW: ${photoCategory}` : ""}`, 18, height - 46);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "12px monospace";
    ctx.fillText(
      `INSP: ${inspectionNumber} | INSPECTOR: ${inspectorName} | TIME: ${capturedAt}`,
      18,
      height - 24
    );

    ctx.fillStyle = "#f59e0b";
    ctx.font = "bold 11px monospace";
    ctx.fillText("SERVER WILL VERIFY AND WATERMARK", width - 300, height - 24);

    // Watermarked Image Data
    const watermarkedBase64 = canvas.toDataURL("image/jpeg", 0.92);

    setCapturedPreview({
      originalBase64,
      watermarkedBase64,
      capturedAt,
    });
  };

  // Retake Photo
  const handleRetake = () => {
    setCapturedPreview(null);
    if (!cameraActive) {
      startCamera();
    }
  };

  // Upload Evidence to Server
  const handleUploadEvidence = async () => {
    if (!capturedPreview) return;
    setUploading(true);

    try {
      const res = await fetch("/api/qc/evidence/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inspectionId,
          pieceNumber,
          defectId,
          reworkOrderId,
          evidenceType,
          photoCategory: photoCategory || undefined,
          originalImageBase64: capturedPreview.originalBase64,
          watermarkedImageBase64: capturedPreview.watermarkedBase64,
          fileName: `live_cam_${Date.now()}.jpg`,
          deviceCapturedAt: capturedPreview.capturedAt,
          cameraMetadata: {
            facingMode,
            resolution: `${canvasRef.current?.width || 1280}x${canvasRef.current?.height || 720}`,
            capturedByInspector: inspectorName,
          },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Failed to upload photographic evidence");
        return;
      }

      showToast(
        "success",
        `Evidence securely recorded. SHA-256: ${data.evidence.sha256_original.slice(0, 12)}...`
      );

      await onEvidenceUploaded();
      onClose();
    } catch {
      showToast("error", "Network failure uploading evidence");
    } finally {
      setUploading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl flex flex-col max-h-[95vh]">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between text-white">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white shadow">
              <Camera className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold tracking-tight">Evidence Photo Capture</h3>
              </div>
              <p className="text-xs text-slate-400">
                Piece #{pieceNumber} {defectCode ? `• Defect: ${defectCode}` : ""} • {productName} ({sku})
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

        {photoCategories.length > 0 && <div className="border-b border-slate-700 bg-slate-800 px-4 py-3 text-white">
          <label className="text-xs font-semibold">Photo view
            <select value={photoCategory} onChange={event => { setPhotoCategory(event.target.value); setCapturedPreview(null); }}
              className="ml-2 rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm">
              <option value="">Choose view</option>
              {photoCategories.map(category => <option key={category.photo_code} value={category.photo_code}>
                {category.label}{category.required ? " · required" : ""}</option>)}
            </select>
          </label>
          {selectedCategory && <p className="mt-2 text-xs text-slate-300">{selectedCategory.guide_text}</p>}
        </div>}
        {/* Viewfinder Canvas Area */}
        <div className="relative bg-black flex-1 min-h-[360px] flex items-center justify-center overflow-hidden select-none">
          {/* Hidden Canvas for Image Processing */}
          <canvas ref={canvasRef} className="hidden" />

          {capturedPreview ? (
            /* Captured Preview Mode */
            <div className="relative w-full h-full flex items-center justify-center bg-black">
              <img
                src={capturedPreview.watermarkedBase64}
                alt="Captured QC Evidence Preview"
                className="max-h-[500px] w-auto object-contain shadow-2xl"
                onContextMenu={(e) => e.preventDefault()}
              />
              <div className="absolute top-3 right-3 bg-black/70 backdrop-blur border border-emerald-500/40 text-emerald-300 text-[11px] font-mono px-2.5 py-1 rounded-full flex items-center gap-1.5 shadow">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>WATERMARK APPLIED</span>
              </div>
            </div>
          ) : (
            /* Live Camera Stream Mode */
            <div className="relative w-full h-full flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full max-h-[500px] object-contain ${!cameraActive ? "hidden" : ""}`}
              />

              {!cameraActive && (
                /* Camera unavailable state */
                <div className="w-full h-80 bg-gradient-to-br from-amber-950 via-slate-900 to-amber-900 flex flex-col items-center justify-center p-6 text-center">
                  <Camera className="w-12 h-12 text-amber-400 mb-3 animate-pulse" />
                  <span className="font-bold text-sm text-slate-200">
                    Camera not ready
                  </span>
                  <span className="text-xs text-slate-400 mt-1 max-w-md">
                    {cameraError || "Waiting for live camera access."}
                  </span>
                </div>
              )}

              {!cameraActive && cameraError && (
                <button type="button" onClick={() => void startCamera()} className="absolute bottom-4 rounded-lg bg-blue-600 px-4 py-2 text-white text-xs">Retry camera</button>
              )}
              {/* Viewfinder Crosshair Overlay */}
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                <div className="w-32 border-2 border-dashed border-white/50 rounded-xl relative"
                  style={{ aspectRatio: selectedCategory ? `${selectedCategory.aspect_width} / ${selectedCategory.aspect_height}` : "1 / 1" }}>
                  <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 bg-red-500/60 rounded-full" />
                </div>
              </div>

              {/* Live Non-Repudiation Watermark Preview Overlay */}
              <div className="absolute bottom-3 left-3 right-3 bg-slate-950/80 backdrop-blur border border-slate-700/80 rounded-lg p-2.5 pointer-events-none text-[11px] font-mono text-slate-300 space-y-0.5">
                <div className="flex items-center justify-between text-blue-400 font-bold">
                  <span>{companyName}</span>
                  <span className="text-amber-400">PIECE #{pieceNumber}</span>
                </div>
                <div className="text-slate-400">
                  ORDER: {orderNumber} | SKU: {sku}
                </div>
                <div className="text-emerald-400 text-[10px]">
                  DEVICE PREVIEW · SERVER VALIDATION OCCURS ON UPLOAD
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Action Toolbar */}
        <div className="p-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-slate-400 font-mono">
            <Lock className="w-3.5 h-3.5 text-emerald-400" />
            <span>Direct Camera Capture Only (Gallery Picker Disabled)</span>
          </div>

          <div className="flex items-center gap-3">
            {capturedPreview ? (
              <>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={handleRetake}
                  className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 transition"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Retake</span>
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={handleUploadEvidence}
                  className="px-5 py-2 rounded-lg bg-qa-navy hover:bg-black text-white text-xs font-bold flex items-center gap-1.5 transition"
                >
                  {uploading ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  <span>{uploading ? "Securing & Uploading..." : "Upload Secure Evidence"}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={toggleFacingMode}
                  className="p-2 rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800 transition"
                  title="Switch Camera (Front / Rear)"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleCapturePhoto}
                  disabled={!cameraActive}
                  className="px-6 py-2.5 rounded-full bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center gap-2 shadow-lg shadow-blue-900/40 transition"
                >
                  <Camera className="w-4 h-4" />
                  <span>Capture Photo</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
