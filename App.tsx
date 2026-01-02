
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import CameraScanner from './components/CameraScanner';
import { Document, ScannedPage, OCRResult, PDFOptions, PDFQuality, PDFFormat } from './types';
import { processDocumentAI, detectDocumentBoundingBox, getMagicEnhancementValues, detectOrientation, BoundingBox } from './services/geminiService';
import { generatePDF } from './components/PDFGenerator';

interface AdjustmentState {
  brightness: number;
  contrast: number;
  saturation: number;
}

const App: React.FC = () => {
  const [documents, setDocuments] = useState<Document[]>([]);
  const [currentDoc, setCurrentDoc] = useState<Document | null>(null);
  const [view, setView] = useState<'home' | 'scanner' | 'editor' | 'preview'>('home');
  const [isProcessing, setIsProcessing] = useState(false);
  const [croppingPageId, setCroppingPageId] = useState<string | null>(null);
  const [rotatingPageId, setRotatingPageId] = useState<string | null>(null);
  const [adjustingPageId, setAdjustingPageId] = useState<string | null>(null);
  const [isBatchAdjusting, setIsBatchAdjusting] = useState(false);
  const [tempAdjustments, setTempAdjustments] = useState<AdjustmentState>({ brightness: 1, contrast: 1, saturation: 1 });
  const [isMagicEnhancing, setIsMagicEnhancing] = useState(false);
  const [lastUsedCrop, setLastUsedCrop] = useState<BoundingBox | null>(null);
  
  // Track the very first title given to the document for "restore" functionality
  const [originalCaptureTitle, setOriginalCaptureTitle] = useState<string>('');
  
  // Selection States
  const [selectedEditorPageIds, setSelectedEditorPageIds] = useState<Set<string>>(new Set());
  const [selectedPreviewPageIds, setSelectedPreviewPageIds] = useState<Set<string>>(new Set());
  
  // UI States
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'name'>('date');
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('theme') === 'dark');

  const [pdfOptions, setPdfOptions] = useState<PDFOptions>({
    quality: 'good',
    format: 'JPEG'
  });

  // Theme Sync
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [darkMode]);

  // Persistent storage
  useEffect(() => {
    const saved = localStorage.getItem('gemini_scans');
    if (saved) setDocuments(JSON.parse(saved));
  }, []);

  const saveToStorage = (docs: Document[]) => {
    localStorage.setItem('gemini_scans', JSON.stringify(docs));
  };

  const filteredAndSortedDocuments = useMemo(() => {
    return documents
      .filter(doc => doc.title.toLowerCase().includes(searchQuery.toLowerCase()))
      .sort((a, b) => {
        if (sortBy === 'date') return b.createdAt - a.createdAt;
        return a.title.localeCompare(b.title);
      });
  }, [documents, searchQuery, sortBy]);

  const handleStartNewScan = () => {
    const defaultTitle = `Scan ${new Date().toLocaleDateString()}`;
    const newDoc: Document = {
      id: Date.now().toString(),
      title: defaultTitle,
      pages: [],
      createdAt: Date.now(),
    };
    setCurrentDoc(newDoc);
    setOriginalCaptureTitle(defaultTitle);
    setSelectedEditorPageIds(new Set());
    setView('scanner');
  };

  const handleCapture = (base64Image: string) => {
    if (!currentDoc) return;
    const newPageId = Date.now().toString();
    const newPage: ScannedPage = {
      id: newPageId,
      originalImage: base64Image,
      status: 'raw'
    };
    setCurrentDoc({ ...currentDoc, pages: [...currentDoc.pages, newPage] });
    setSelectedEditorPageIds(prev => new Set(prev).add(newPageId));
    setView('editor');
  };

  const handleBatchImport = (images: string[]) => {
    const defaultTitle = `Imported ${new Date().toLocaleDateString()}`;
    const newPages = images.map((img, idx) => ({
      id: (Date.now() + idx).toString(),
      originalImage: img,
      status: 'raw' as const
    }));
    const newDoc: Document = {
      id: Date.now().toString(),
      title: defaultTitle,
      pages: newPages,
      createdAt: Date.now(),
    };
    setCurrentDoc(newDoc);
    setOriginalCaptureTitle(defaultTitle);
    setSelectedEditorPageIds(new Set(newPages.map(p => p.id)));
    setView('editor');
  };

  const handleTitleChange = (newTitle: string) => {
    if (!currentDoc) return;
    const updatedDoc = { ...currentDoc, title: newTitle };
    setCurrentDoc(updatedDoc);
    if (documents.some(d => d.id === updatedDoc.id)) {
      setDocuments(prev => {
        const next = prev.map(d => d.id === updatedDoc.id ? updatedDoc : d);
        saveToStorage(next);
        return next;
      });
    }
  };

  const cropImageWithBox = async (base64: string, box: BoundingBox): Promise<string> => {
    const img = new Image();
    img.src = base64;
    await new Promise(r => img.onload = r);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return base64;
    
    const x = (box.xmin / 1000) * img.width;
    const y = (box.ymin / 1000) * img.height;
    const w = ((box.xmax - box.xmin) / 1000) * img.width;
    const h = ((box.ymax - box.ymin) / 1000) * img.height;
    
    canvas.width = w; canvas.height = h;
    ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.9);
  };

  const handleAutoCrop = async (pageId: string) => {
    if (!currentDoc) return;
    const page = currentDoc.pages.find(p => p.id === pageId);
    if (!page) return;
    setCroppingPageId(pageId);
    try {
      const box = await detectDocumentBoundingBox(page.originalImage);
      const croppedBase64 = await cropImageWithBox(page.originalImage, box);
      const updated = currentDoc.pages.map(p => p.id === pageId ? { ...p, originalImage: croppedBase64 } : p);
      setCurrentDoc({ ...currentDoc, pages: updated });
      setLastUsedCrop(box);
    } catch (err) { alert("Auto-crop failed."); } finally { setCroppingPageId(null); }
  };

  const handleBatchCrop = async () => {
    if (!currentDoc || !lastUsedCrop || selectedEditorPageIds.size === 0) return;
    setIsProcessing(true);
    try {
      const targetIds = Array.from(selectedEditorPageIds);
      const updatedPages = await Promise.all(currentDoc.pages.map(async (p) => {
        if (targetIds.includes(p.id)) {
          const croppedBase64 = await cropImageWithBox(p.originalImage, lastUsedCrop);
          return { ...p, originalImage: croppedBase64 };
        }
        return p;
      }));
      setCurrentDoc({ ...currentDoc, pages: updatedPages });
    } catch (err) {
      alert("Batch crop failed.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleAutoRotate = async (pageId: string) => {
    if (!currentDoc) return;
    const page = currentDoc.pages.find(p => p.id === pageId);
    if (!page) return;
    setRotatingPageId(pageId);
    try {
      const { rotationDegrees } = await detectOrientation(page.originalImage);
      if (rotationDegrees === 0) return;
      const img = new Image();
      img.src = page.originalImage;
      await new Promise(r => img.onload = r);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      if (rotationDegrees === 90 || rotationDegrees === 270) { canvas.width = img.height; canvas.height = img.width; }
      else { canvas.width = img.width; canvas.height = img.height; }
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rotationDegrees * Math.PI) / 180);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      const updated = currentDoc.pages.map(p => p.id === pageId ? { ...p, originalImage: canvas.toDataURL('image/jpeg', 0.9) } : p);
      setCurrentDoc({ ...currentDoc, pages: updated });
    } finally { setRotatingPageId(null); }
  };

  const applyFiltersToImage = async (base64: string, adjustments: AdjustmentState): Promise<string> => {
    const img = new Image();
    img.src = base64;
    await new Promise(r => img.onload = r);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return base64;
    canvas.width = img.width;
    canvas.height = img.height;
    ctx.filter = `brightness(${adjustments.brightness}) contrast(${adjustments.contrast}) saturate(${adjustments.saturation})`;
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.9);
  };

  const handleApplyAdjustments = async () => {
    if (!currentDoc) return;
    setIsProcessing(true);
    try {
      if (isBatchAdjusting) {
        const targetIds = Array.from(selectedEditorPageIds);
        const updatedPages = await Promise.all(currentDoc.pages.map(async (p) => {
          if (targetIds.includes(p.id)) {
            const newImg = await applyFiltersToImage(p.originalImage, tempAdjustments);
            return { ...p, originalImage: newImg };
          }
          return p;
        }));
        setCurrentDoc({ ...currentDoc, pages: updatedPages });
        setIsBatchAdjusting(false);
      } else if (adjustingPageId) {
        const page = currentDoc.pages.find(p => p.id === adjustingPageId);
        if (page) {
          const newImg = await applyFiltersToImage(page.originalImage, tempAdjustments);
          const updatedPages = currentDoc.pages.map(p => p.id === adjustingPageId ? { ...p, originalImage: newImg } : p);
          setCurrentDoc({ ...currentDoc, pages: updatedPages });
          setAdjustingPageId(null);
        }
      }
    } catch (err) {
      alert("Failed to apply adjustments.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleProcessAI = async () => {
    if (!currentDoc || currentDoc.pages.length === 0) return;
    const targetIds = selectedEditorPageIds.size > 0 
      ? Array.from(selectedEditorPageIds) 
      : currentDoc.pages.map(p => p.id);
    const targetPages = currentDoc.pages.filter(p => targetIds.includes(p.id));
    
    setIsProcessing(true);
    try {
      const result: OCRResult = await processDocumentAI(targetPages.map(p => p.originalImage));
      const updatedPages = currentDoc.pages.map(p => {
        const targetIdx = targetPages.findIndex(tp => tp.id === p.id);
        if (targetIdx !== -1) {
          return { 
            ...p, 
            ocrText: result.pages[targetIdx]?.text || "", 
            status: 'ready' as const 
          };
        }
        return p;
      });

      const finalizedDoc: Document = { 
        ...currentDoc, 
        title: result.suggestedTitle || currentDoc.title, 
        aiSuggestedTitle: result.suggestedTitle,
        pages: updatedPages 
      };

      setCurrentDoc(finalizedDoc);
      setSelectedPreviewPageIds(new Set(finalizedDoc.pages.map(p => p.id)));
      setDocuments(prev => {
        const next = [finalizedDoc, ...prev.filter(d => d.id !== finalizedDoc.id)];
        saveToStorage(next);
        return next;
      });
      setView('preview');
    } catch (err) { 
      alert("AI analysis failed."); 
    } finally { 
      setIsProcessing(false); 
    }
  };

  const handleDownloadPage = (page: ScannedPage, customTitle?: string) => {
    const link = window.document.createElement('a');
    link.href = page.originalImage;
    const format = pdfOptions.format.toLowerCase();
    link.download = `${customTitle || 'page'}_${page.id}.${format}`;
    link.click();
  };

  const handleBatchDownloadImages = () => {
    if (!currentDoc) return;
    const selected = currentDoc.pages.filter(p => selectedPreviewPageIds.has(p.id));
    if (selected.length === 0) return;
    
    // Trigger sequential downloads with a slight delay to avoid browser blocking
    selected.forEach((page, index) => {
      setTimeout(() => {
        handleDownloadPage(page, `${currentDoc.title}_${index + 1}`);
      }, index * 200);
    });
  };

  const handleOpenAdjust = (pageId: string) => {
    setAdjustingPageId(pageId);
    setIsBatchAdjusting(false);
    setTempAdjustments({ brightness: 1, contrast: 1, saturation: 1 });
  };

  const handleOpenBatchAdjust = () => {
    if (selectedEditorPageIds.size === 0) {
      alert("Please select pages to batch adjust.");
      return;
    }
    setIsBatchAdjusting(true);
    setAdjustingPageId(null);
    setTempAdjustments({ brightness: 1, contrast: 1, saturation: 1 });
  };

  const handleMagicEnhance = async () => {
    const targetPageId = isBatchAdjusting ? Array.from(selectedEditorPageIds)[0] : adjustingPageId;
    if (!targetPageId || !currentDoc) return;
    const page = currentDoc.pages.find(p => p.id === targetPageId);
    if (!page) return;
    
    setIsMagicEnhancing(true);
    try {
      const values = await getMagicEnhancementValues(page.originalImage);
      setTempAdjustments(values);
    } catch (err) {
      alert("Magic enhancement failed.");
    } finally {
      setIsMagicEnhancing(false);
    }
  };

  const handleDownload = async (doc: Document) => {
    const selectedPages = doc.pages.filter(p => selectedPreviewPageIds.has(p.id));
    if (selectedPages.length === 0) {
      alert("Please select at least one page to export.");
      return;
    }
    const docToExport = { ...doc, pages: selectedPages };
    await generatePDF(docToExport, pdfOptions);
  };

  const toggleEditorSelection = (id: string) => {
    setSelectedEditorPageIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const togglePreviewSelection = (id: string) => {
    setSelectedPreviewPageIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const clearAllHistory = () => {
    if (confirm("Are you sure you want to delete all scans permanently?")) {
      setDocuments([]);
      saveToStorage([]);
    }
  };

  return (
    <div className={`min-h-screen flex flex-col max-w-2xl mx-auto shadow-2xl transition-colors duration-300 ${darkMode ? 'dark bg-gray-900' : 'bg-gray-50'}`}>
      <header className="bg-emerald-600 text-white p-6 sticky top-0 z-40 shadow-lg flex-shrink-0">
        <div className="flex justify-between items-center">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-black tracking-tighter flex items-center gap-2 animate-fade-in">
              <i className="fas fa-scanner"></i>
              G-SCAN
            </h1>
          </div>
          <div className="flex gap-4 items-center">
            <button 
              onClick={() => setDarkMode(!darkMode)}
              className="w-10 h-10 flex items-center justify-center rounded-full bg-emerald-700/50 hover:bg-emerald-500 transition-colors btn-active"
            >
              <i className={`fas ${darkMode ? 'fa-sun' : 'fa-moon'}`}></i>
            </button>
            {view === 'home' && documents.length > 0 && (
              <button onClick={clearAllHistory} title="Clear All History" className="text-emerald-100 hover:text-white transition-colors">
                <i className="fas fa-trash-sweep text-xl"></i>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 p-4 pb-44 overflow-y-auto scrollbar-hide">
        {view === 'home' && (
          <div className="space-y-6 animate-slide-up">
            <div className="flex flex-col gap-3">
              <div className="relative group">
                <i className="fas fa-search absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 group-focus-within:text-emerald-500 transition-colors"></i>
                <input 
                  type="text" 
                  placeholder="Search your documents..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-12 pr-4 py-3 bg-white dark:bg-gray-800 border-2 border-transparent focus:border-emerald-500 rounded-2xl shadow-sm outline-none transition-all dark:text-white"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Sort by:</span>
                <button onClick={() => setSortBy('date')} className={`px-3 py-1 rounded-full text-xs font-bold transition-all ${sortBy === 'date' ? 'bg-emerald-600 text-white' : 'bg-gray-200 dark:bg-gray-700 text-gray-500'}`}>Newest</button>
                <button onClick={() => setSortBy('name')} className={`px-3 py-1 rounded-full text-xs font-bold transition-all ${sortBy === 'name' ? 'bg-emerald-600 text-white' : 'bg-gray-200 dark:bg-gray-700 text-gray-500'}`}>A-Z</button>
              </div>
            </div>

            <div className="bg-emerald-50 dark:bg-emerald-900/20 p-6 rounded-3xl border-2 border-dashed border-emerald-200 dark:border-emerald-800 flex flex-col items-center gap-4 hover-lift shadow-sm">
              <div className="w-16 h-16 bg-emerald-100 dark:bg-emerald-800/50 rounded-full flex items-center justify-center text-emerald-600 animate-pulse-soft">
                <i className="fas fa-file-pdf text-2xl"></i>
              </div>
              <div className="text-center">
                <h2 className="text-xl font-bold dark:text-emerald-100">Ready to Scan?</h2>
                <p className="text-emerald-700 dark:text-emerald-400 text-sm opacity-80">Capture photos and convert to searchable PDF instantly.</p>
              </div>
              <button onClick={handleStartNewScan} className="w-full bg-emerald-600 text-white font-bold py-4 rounded-2xl shadow-lg hover:bg-emerald-700 active:scale-95 transition-all btn-active">CREATE NEW SCAN</button>
            </div>

            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-gray-400 uppercase text-xs tracking-wider animate-fade-in stagger-1">Scan History</h3>
                {documents.length > 0 && (
                  <button 
                    onClick={clearAllHistory}
                    className="text-[10px] font-black text-red-500/70 hover:text-red-500 uppercase tracking-widest flex items-center gap-2 btn-active"
                  >
                    <i className="fas fa-trash-alt"></i> CLEAR ALL
                  </button>
                )}
              </div>
              {filteredAndSortedDocuments.length === 0 ? (
                <div className="text-center py-20 text-gray-400 animate-fade-in">
                  <div className="relative inline-block mb-4">
                    <i className="fas fa-box-open text-6xl opacity-10"></i>
                    <i className="fas fa-search absolute -bottom-2 -right-2 text-2xl opacity-40 text-emerald-500"></i>
                  </div>
                  <p className="text-sm">No documents found.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3">
                  {filteredAndSortedDocuments.map((doc, idx) => (
                    <div key={doc.id} className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 flex items-center gap-4 hover:border-emerald-300 dark:hover:border-emerald-700 group transition-all animate-slide-up stagger-1">
                      <div className="w-14 h-14 bg-gray-100 dark:bg-gray-700 rounded-xl overflow-hidden flex-shrink-0 border dark:border-gray-600">
                        {doc.pages[0] && <img src={doc.pages[0].originalImage} className="w-full h-full object-cover" alt="thumb" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="font-bold text-gray-800 dark:text-gray-100 truncate">{doc.title}</h4>
                        <p className="text-[10px] text-gray-400 font-bold uppercase">{doc.pages.length} Pages • {new Date(doc.createdAt).toLocaleDateString()}</p>
                      </div>
                      <div className="flex gap-1">
                        <button onClick={() => { setCurrentDoc(doc); setSelectedPreviewPageIds(new Set(doc.pages.map(p => p.id))); setOriginalCaptureTitle(doc.title); setView('preview'); }} className="w-10 h-10 flex items-center justify-center text-emerald-600 bg-emerald-50 dark:bg-emerald-900/40 rounded-full btn-active"><i className="fas fa-eye"></i></button>
                        <button onClick={() => { if (confirm("Delete this scan?")) { setDocuments(prev => { const next = prev.filter(d => d.id !== doc.id); saveToStorage(next); return next; }); } }} className="w-10 h-10 flex items-center justify-center text-red-400 bg-red-50 dark:bg-red-900/20 rounded-full btn-active"><i className="fas fa-trash-alt"></i></button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {view === 'editor' && currentDoc && (
          <div className="space-y-6 animate-fade-in pb-20">
            <div className="flex justify-between items-center">
              <button onClick={() => setView('home')} className="text-emerald-600 font-bold flex items-center gap-2 btn-active"><i className="fas fa-chevron-left"></i> Home</button>
              <h2 className="font-bold dark:text-white">Fine-tune Scan</h2>
              <div className="flex gap-3">
                <button onClick={() => setSelectedEditorPageIds(new Set(currentDoc.pages.map(p => p.id)))} className="text-[10px] font-black text-emerald-600 uppercase tracking-widest hover:underline">All</button>
                <button onClick={() => setSelectedEditorPageIds(new Set())} className="text-[10px] font-black text-gray-400 uppercase tracking-widest hover:underline">None</button>
              </div>
            </div>

            <div className="bg-white dark:bg-gray-800 p-4 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm space-y-2 animate-slide-up">
              <label className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">Document Name</label>
              <input type="text" value={currentDoc.title} onChange={(e) => handleTitleChange(e.target.value)} className="w-full text-xl font-bold bg-transparent outline-none dark:text-white focus:text-emerald-500 transition-colors" />
            </div>

            <div className="grid grid-cols-2 gap-4 animate-slide-up stagger-1">
              {currentDoc.pages.map((page, idx) => (
                <div key={page.id} className="relative aspect-[3/4] bg-white dark:bg-gray-800 rounded-2xl shadow-lg border-2 border-transparent hover:border-emerald-500 transition-all overflow-hidden group">
                  <img src={page.originalImage} className="w-full h-full object-contain" alt="Page" />
                  <div onClick={() => toggleEditorSelection(page.id)} className={`absolute inset-0 cursor-pointer transition-colors duration-200 ${selectedEditorPageIds.has(page.id) ? 'bg-emerald-500/10 border-4 border-emerald-500' : 'bg-transparent'}`}>
                     <div className={`absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center border-2 transition-all ${selectedEditorPageIds.has(page.id) ? 'bg-emerald-500 border-emerald-500' : 'bg-black/30 border-white/50'}`}>
                        {selectedEditorPageIds.has(page.id) && <i className="fas fa-check text-white text-[10px]"></i>}
                     </div>
                  </div>
                  <div className="absolute top-2 left-2 bg-black/60 backdrop-blur-md text-white text-[10px] px-2 py-1 rounded-full font-black z-10">{idx + 1}</div>
                  {(croppingPageId === page.id || rotatingPageId === page.id) && (
                    <div className="absolute inset-0 bg-emerald-500/30 backdrop-blur-sm flex items-center justify-center z-20 animate-fade-in"><i className={`fas ${croppingPageId === page.id ? 'fa-crop-alt' : 'fa-sync fa-spin'} text-white text-3xl`}></i></div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/60 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex justify-between items-center pointer-events-none z-10">
                    <div className="flex gap-1 pointer-events-auto">
                      <button onClick={(e) => { e.stopPropagation(); handleAutoCrop(page.id); }} className="w-8 h-8 bg-emerald-500 text-white rounded-full flex items-center justify-center btn-active"><i className="fas fa-crop text-xs"></i></button>
                      <button onClick={(e) => { e.stopPropagation(); handleAutoRotate(page.id); }} className="w-8 h-8 bg-blue-500 text-white rounded-full flex items-center justify-center btn-active"><i className="fas fa-sync text-xs"></i></button>
                      <button onClick={(e) => { e.stopPropagation(); handleOpenAdjust(page.id); }} className="w-8 h-8 bg-indigo-500 text-white rounded-full flex items-center justify-center btn-active"><i className="fas fa-sliders-h text-xs"></i></button>
                    </div>
                    <button onClick={(e) => { e.stopPropagation(); setCurrentDoc({ ...currentDoc, pages: currentDoc.pages.filter(p => p.id !== page.id) }); }} className="w-8 h-8 bg-red-500 text-white rounded-full flex items-center justify-center btn-active pointer-events-auto"><i className="fas fa-trash-alt text-xs"></i></button>
                  </div>
                </div>
              ))}
              <button onClick={() => setView('scanner')} className="aspect-[3/4] border-2 border-dashed border-gray-300 dark:border-gray-700 rounded-2xl flex flex-col items-center justify-center gap-2 text-gray-400 hover:text-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-900/10 transition-all btn-active">
                <i className="fas fa-plus-circle text-3xl"></i>
                <span className="text-sm font-black uppercase tracking-widest">Add Page</span>
              </button>
            </div>

            <div className="fixed bottom-0 left-0 right-0 p-6 bg-white/95 dark:bg-gray-900/95 backdrop-blur-xl border-t dark:border-gray-800 flex flex-col gap-3 max-w-2xl mx-auto z-50 animate-slide-up shadow-[0_-20px_50px_rgba(0,0,0,0.1)]">
              <div className="flex justify-between items-center px-1 overflow-x-auto scrollbar-hide gap-4">
                 <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest whitespace-nowrap">
                   {selectedEditorPageIds.size > 0 ? `${selectedEditorPageIds.size} SELECTED` : `${currentDoc.pages.length} PAGES TOTAL`}
                 </span>
                 {selectedEditorPageIds.size > 0 && (
                   <div className="flex gap-4">
                     {lastUsedCrop && (
                       <button onClick={handleBatchCrop} className="text-[10px] font-black text-blue-500 uppercase tracking-widest flex items-center gap-2 whitespace-nowrap transition-colors hover:text-blue-600"><i className="fas fa-crop"></i> REPEAT CROP</button>
                     )}
                     <button onClick={handleOpenBatchAdjust} className="text-[10px] font-black text-indigo-600 uppercase tracking-widest flex items-center gap-2 whitespace-nowrap transition-colors hover:text-indigo-700"><i className="fas fa-wand-magic"></i> BATCH ADJUST</button>
                   </div>
                 )}
              </div>
              <button onClick={handleProcessAI} disabled={isProcessing || currentDoc.pages.length === 0} className={`w-full bg-emerald-600 text-white font-bold py-4 rounded-2xl shadow-xl disabled:opacity-50 btn-active flex items-center justify-center gap-3 transition-all ${isProcessing ? 'animate-pulse' : ''}`}>
                {isProcessing ? <i className="fas fa-circle-notch fa-spin"></i> : <i className="fas fa-wand-magic-sparkles"></i>}
                {isProcessing ? "AI ANALYZING..." : selectedEditorPageIds.size > 0 ? `PROCESS ${selectedEditorPageIds.size} SELECTED` : "PROCESS ALL & FINISH"}
              </button>
            </div>
          </div>
        )}

        {view === 'preview' && currentDoc && (
          <div className="space-y-6 animate-slide-up">
             <div className="bg-white dark:bg-gray-800 p-6 rounded-3xl shadow-xl border border-emerald-100 dark:border-emerald-900/30 space-y-6">
                <div className="flex justify-between items-start gap-4">
                  <div className="flex-1 space-y-3">
                    <div className="space-y-1">
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block">Export Filename</label>
                      <input 
                        type="text" 
                        value={currentDoc.title}
                        onChange={(e) => handleTitleChange(e.target.value)}
                        className="w-full text-2xl font-black text-gray-800 dark:text-white leading-tight bg-transparent outline-none border-b-2 border-emerald-500/20 focus:border-emerald-500 transition-all placeholder:text-gray-300"
                        placeholder="Enter document title..."
                      />
                    </div>
                    
                    <div className="flex flex-wrap gap-2 pt-1">
                       {currentDoc.aiSuggestedTitle && currentDoc.aiSuggestedTitle !== currentDoc.title && (
                        <button 
                          onClick={() => handleTitleChange(currentDoc.aiSuggestedTitle!)}
                          className="flex items-center gap-2 text-[10px] font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-900/30 px-3 py-2 rounded-full border border-emerald-100 dark:border-emerald-800/50 btn-active"
                        >
                          <i className="fas fa-wand-sparkles text-[9px]"></i>
                          AI SUGGESTION
                        </button>
                      )}
                      
                      {originalCaptureTitle && originalCaptureTitle !== currentDoc.title && (
                        <button 
                          onClick={() => handleTitleChange(originalCaptureTitle)}
                          className="flex items-center gap-2 text-[10px] font-bold text-gray-500 bg-gray-50 dark:bg-gray-700/50 px-3 py-2 rounded-full border border-gray-100 dark:border-gray-600/30 btn-active"
                        >
                          <i className="fas fa-undo text-[9px]"></i>
                          RESTORE ORIGINAL
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="bg-emerald-100 dark:bg-emerald-900/40 p-3 rounded-2xl text-emerald-600 animate-scale-in flex-shrink-0">
                    <i className="fas fa-file-export text-xl"></i>
                  </div>
                </div>
                
                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <h4 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">Select Pages for Export</h4>
                    <button onClick={() => setSelectedPreviewPageIds(new Set(currentDoc.pages.map(p => p.id)))} className="text-[10px] text-emerald-500 font-black">SELECT ALL</button>
                  </div>
                  <div className="flex gap-4 overflow-x-auto pb-4 scrollbar-hide">
                    {currentDoc.pages.map((page, idx) => (
                      <div key={page.id} className="relative flex-shrink-0 group">
                        <button onClick={() => togglePreviewSelection(page.id)} className={`w-20 h-28 rounded-2xl border-4 transition-all overflow-hidden ${selectedPreviewPageIds.has(page.id) ? 'border-emerald-500 scale-105' : 'border-gray-100 dark:border-gray-700 opacity-50'}`}>
                          <img src={page.originalImage} className="w-full h-full object-cover" alt="p" />
                          <div className={`absolute inset-0 flex items-center justify-center transition-opacity ${selectedPreviewPageIds.has(page.id) ? 'opacity-100' : 'opacity-0'}`}><i className="fas fa-check-circle text-emerald-600 bg-white rounded-full"></i></div>
                        </button>
                        <button onClick={() => handleDownloadPage(page)} className="absolute -bottom-2 -right-2 w-8 h-8 bg-emerald-500 text-white rounded-full shadow-lg flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all btn-active"><i className="fas fa-download text-xs"></i></button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 animate-slide-up stagger-1">
                   <div className="p-4 bg-gray-50 dark:bg-gray-700/50 rounded-2xl border border-gray-100 dark:border-gray-700">
                     <label className="text-[10px] font-black text-gray-400 uppercase block mb-2">Quality Settings</label>
                     <select value={pdfOptions.quality} onChange={(e) => setPdfOptions({...pdfOptions, quality: e.target.value as PDFQuality})} className="w-full bg-transparent font-bold text-xs dark:text-white outline-none">
                       <option value="best">Ultra HD</option>
                       <option value="good">Standard</option>
                       <option value="small">Low Memory</option>
                     </select>
                   </div>
                   <div className="p-4 bg-gray-50 dark:bg-gray-700/50 rounded-2xl border border-gray-100 dark:border-gray-700">
                     <label className="text-[10px] font-black text-gray-400 uppercase block mb-2">Image Format</label>
                     <select value={pdfOptions.format} onChange={(e) => setPdfOptions({...pdfOptions, format: e.target.value as PDFFormat})} className="w-full bg-transparent font-bold text-xs dark:text-white outline-none">
                       <option value="JPEG">JPEG (Compressed)</option>
                       <option value="PNG">PNG (Lossless)</option>
                     </select>
                   </div>
                </div>

                <div className="flex flex-col gap-3 pt-4">
                  <button 
                    onClick={() => handleDownload(currentDoc)} 
                    disabled={selectedPreviewPageIds.size === 0} 
                    className="w-full bg-emerald-600 text-white font-black py-5 rounded-2xl flex items-center justify-center gap-3 shadow-emerald-500/20 shadow-2xl btn-active disabled:opacity-50"
                  >
                    <i className="fas fa-file-pdf"></i>
                    EXPORT {selectedPreviewPageIds.size} PAGES AS PDF
                  </button>
                  <button 
                    onClick={handleBatchDownloadImages} 
                    disabled={selectedPreviewPageIds.size === 0}
                    className="w-full bg-indigo-600 text-white font-black py-4 rounded-2xl flex items-center justify-center gap-3 shadow-indigo-500/20 shadow-xl btn-active disabled:opacity-50"
                  >
                    <i className="fas fa-images"></i>
                    SAVE AS INDIVIDUAL IMAGES
                  </button>
                  <button onClick={() => setView('home')} className="w-full py-4 text-gray-500 font-black text-xs uppercase tracking-widest btn-active">BACK TO HISTORY</button>
                </div>
             </div>
          </div>
        )}
      </main>

      {(adjustingPageId || isBatchAdjusting) && (
        <div className="fixed inset-0 bg-black/95 z-[100] flex flex-col p-4 animate-fade-in">
          <div className="flex justify-between items-center mb-6">
            <button onClick={() => { setAdjustingPageId(null); setIsBatchAdjusting(false); }} className="text-white btn-active p-2"><i className="fas fa-times text-xl"></i></button>
            <h3 className="text-white font-black uppercase tracking-widest">{isBatchAdjusting ? `Batch Adjust (${selectedEditorPageIds.size})` : 'Enhancement'}</h3>
            <button onClick={handleApplyAdjustments} className="bg-emerald-600 text-white px-8 py-2 rounded-full font-bold btn-active">DONE</button>
          </div>
          <div className="flex-1 flex items-center justify-center rounded-3xl overflow-hidden bg-gray-900 border border-gray-800">
            {(() => {
              const previewPageId = isBatchAdjusting ? Array.from(selectedEditorPageIds)[0] : adjustingPageId;
              const page = currentDoc?.pages.find(p => p.id === previewPageId);
              return page ? (
                <img 
                  src={page.originalImage} 
                  className="max-w-full max-h-full object-contain"
                  style={{ filter: `brightness(${tempAdjustments.brightness}) contrast(${tempAdjustments.contrast}) saturate(${tempAdjustments.saturation})` }}
                  alt="Preview"
                />
              ) : null;
            })()}
            {isMagicEnhancing && <div className="absolute inset-0 bg-emerald-500/10 backdrop-blur-sm flex items-center justify-center"><i className="fas fa-sparkles text-4xl text-emerald-400 animate-bounce"></i></div>}
          </div>
          <div className="mt-6 space-y-6 animate-slide-up">
            <div className="flex justify-center">
              <button onClick={handleMagicEnhance} className="bg-emerald-600 text-white px-8 py-3 rounded-full font-bold shadow-xl flex items-center gap-2 btn-active"><i className="fas fa-wand-sparkles"></i> {isBatchAdjusting ? 'AI BATCH MAGIC' : 'AI MAGIC ENHANCE'}</button>
            </div>
            <div className="grid grid-cols-1 gap-4 bg-gray-800/50 p-6 rounded-3xl backdrop-blur-xl">
              {['brightness', 'contrast', 'saturation'].map(key => (
                <div key={key} className="space-y-2">
                  <div className="flex justify-between text-[10px] font-black text-gray-400 uppercase tracking-widest">
                    <span>{key}</span>
                    <span className="text-emerald-500">{Math.round(tempAdjustments[key as keyof AdjustmentState] * 100)}%</span>
                  </div>
                  <input type="range" min="0" max="2" step="0.05" value={tempAdjustments[key as keyof AdjustmentState]} onChange={(e) => setTempAdjustments({...tempAdjustments, [key]: parseFloat(e.target.value)})} className="w-full accent-emerald-500 h-1 bg-gray-700 rounded-full appearance-none outline-none" />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {view === 'scanner' && (
        <CameraScanner 
          onCapture={handleCapture}
          onClose={() => setView(currentDoc?.pages.length ? 'editor' : 'home')}
        />
      )}

      {view === 'home' && (
        <div className="fixed bottom-10 left-1/2 -translate-x-1/2 flex items-center gap-4 bg-white/90 dark:bg-gray-800/90 backdrop-blur-xl rounded-full shadow-2xl p-3 z-30 animate-slide-up">
          <label className="w-14 h-14 flex items-center justify-center bg-gray-100 dark:bg-gray-700 rounded-full text-emerald-600 transition-all hover:bg-emerald-500 hover:text-white btn-active cursor-pointer">
            <i className="fas fa-images text-xl"></i>
            <input 
              type="file" multiple accept="image/*" className="hidden" 
              onChange={(e) => {
                const fileList = e.target.files;
                if (!fileList) return;
                const files = Array.from(fileList);
                const promises = files.map((file: File) => new Promise<string>(resolve => {
                  const r = new FileReader(); 
                  r.onload = (ev) => resolve(ev.target?.result as string); 
                  r.readAsDataURL(file);
                }));
                Promise.all(promises).then(handleBatchImport);
              }}
            />
          </label>
          <button onClick={handleStartNewScan} className="flex items-center gap-3 bg-emerald-600 text-white px-10 h-14 rounded-full font-black shadow-emerald-500/40 shadow-xl btn-active">
            <i className="fas fa-camera text-xl"></i>
            SCAN
          </button>
        </div>
      )}
    </div>
  );
};

export default App;
