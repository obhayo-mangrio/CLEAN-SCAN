
import React, { useRef, useState, useEffect, useCallback } from 'react';

interface CameraScannerProps {
  onCapture: (base64Image: string) => void;
  onClose: () => void;
}

const CameraScanner: React.FC<CameraScannerProps> = ({ onCapture, onClose }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);

  const startCamera = useCallback(async () => {
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 4096 }, height: { ideal: 2160 } },
        audio: false,
      });
      setStream(mediaStream);
      if (videoRef.current) videoRef.current.srcObject = mediaStream;
    } catch (err) {
      setError("Unable to access camera.");
    }
  }, []);

  useEffect(() => {
    startCamera();
    return () => stream?.getTracks().forEach(track => track.stop());
  }, [startCamera]);

  const captureFrame = () => {
    if (videoRef.current && canvasRef.current) {
      setIsCapturing(true);
      const video = videoRef.current;
      const canvas = canvasRef.current;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        setTimeout(() => {
          onCapture(dataUrl);
          setIsCapturing(false);
        }, 300);
      }
    }
  };

  return (
    <div className="fixed inset-0 bg-black z-[100] flex flex-col animate-fade-in">
      <div className="flex justify-between items-center p-6 text-white absolute top-0 left-0 right-0 z-20 bg-gradient-to-b from-black/70 to-transparent">
        <button onClick={onClose} className="w-10 h-10 flex items-center justify-center rounded-full bg-white/10 backdrop-blur-lg btn-active">
          <i className="fas fa-times"></i>
        </button>
        <div className="bg-emerald-600 px-4 py-1 rounded-full text-[10px] font-black tracking-widest uppercase shadow-lg shadow-emerald-500/30">Auto Mode</div>
        <div className="w-10"></div>
      </div>

      <div className="flex-1 relative overflow-hidden bg-gray-950 flex items-center justify-center">
        {error ? (
          <div className="text-white text-center p-6 animate-scale-in">
            <i className="fas fa-exclamation-triangle text-4xl text-emerald-500 mb-4"></i>
            <p className="font-bold mb-4">{error}</p>
            <button onClick={startCamera} className="bg-emerald-600 px-10 py-3 rounded-full font-black text-xs uppercase tracking-widest shadow-xl">Grant Access</button>
          </div>
        ) : (
          <video ref={videoRef} autoPlay playsInline className={`w-full h-full object-cover transition-opacity ${isCapturing ? 'opacity-30' : 'opacity-100'}`} />
        )}
        
        {/* Shutter Animation Overlay */}
        {isCapturing && <div className="absolute inset-0 bg-white z-30 animate-fade-in"></div>}
        
        {/* Document Border Guide */}
        <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-8">
           <div className="w-full h-full border-2 border-emerald-400/30 rounded-3xl relative shadow-[0_0_0_1000px_rgba(0,0,0,0.4)]">
             <div className="absolute -top-1 -left-1 w-8 h-8 border-t-4 border-l-4 border-emerald-400 rounded-tl-lg"></div>
             <div className="absolute -top-1 -right-1 w-8 h-8 border-t-4 border-r-4 border-emerald-400 rounded-tr-lg"></div>
             <div className="absolute -bottom-1 -left-1 w-8 h-8 border-b-4 border-l-4 border-emerald-400 rounded-bl-lg"></div>
             <div className="absolute -bottom-1 -right-1 w-8 h-8 border-b-4 border-r-4 border-emerald-400 rounded-br-lg"></div>
             
             {/* Scanline */}
             <div className="absolute top-0 left-0 right-0 h-1 bg-emerald-400/40 shadow-[0_0_20px_#34d399] animate-[scan_3s_infinite_linear]"></div>
           </div>
        </div>
      </div>

      <div className="p-10 bg-black flex justify-around items-center absolute bottom-0 left-0 right-0 z-20">
        <label className="flex flex-col items-center gap-1 text-white/50 cursor-pointer btn-active">
          <i className="fas fa-images text-xl"></i>
          <span className="text-[10px] font-black uppercase">Gallery</span>
        </label>

        <button 
          onClick={captureFrame}
          disabled={isCapturing}
          className="w-20 h-20 bg-white rounded-full flex items-center justify-center p-1 shadow-2xl active:scale-90 transition-all border-4 border-gray-900"
        >
          <div className="w-full h-full bg-white border-2 border-gray-400 rounded-full flex items-center justify-center">
            <div className="w-4 h-4 bg-emerald-600 rounded-full"></div>
          </div>
        </button>

        <div className="flex flex-col items-center gap-1 text-white/50 opacity-30">
          <i className="fas fa-bolt text-xl"></i>
          <span className="text-[10px] font-black uppercase">Flash</span>
        </div>
      </div>
      <canvas ref={canvasRef} className="hidden" />

      <style>{`
        @keyframes scan {
          0% { top: 0; opacity: 0; }
          10% { opacity: 1; }
          90% { opacity: 1; }
          100% { top: 100%; opacity: 0; }
        }
      `}</style>
    </div>
  );
};

export default CameraScanner;
