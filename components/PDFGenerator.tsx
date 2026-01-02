
import { Document, PDFOptions } from '../types';

declare const jspdf: any;

const QUALITY_MAP: Record<string, number> = {
  best: 1.0,
  good: 0.7,
  small: 0.4,
};

export const generatePDF = async (doc: Document, options: PDFOptions = { quality: 'good', format: 'JPEG' }) => {
  const { jsPDF } = jspdf;
  const pdf = new jsPDF();

  for (let i = 0; i < doc.pages.length; i++) {
    const page = doc.pages[i];
    let imgData = page.enhancedImage || page.originalImage;
    
    if (i > 0) pdf.addPage();
    
    const img = new Image();
    img.src = imgData;
    
    await new Promise((resolve) => {
      img.onload = () => {
        const pageWidth = pdf.internal.pageSize.getWidth();
        const pageHeight = pdf.internal.pageSize.getHeight();
        const ratio = Math.min(pageWidth / img.width, pageHeight / img.height);
        const w = img.width * ratio;
        const h = img.height * ratio;
        const x = (pageWidth - w) / 2;
        const y = (pageHeight - h) / 2;

        // If JPEG, we can apply compression. PNG is lossless and ignores quality setting usually in this context.
        // We use a canvas to re-encode the image if quality/format differs from original base64 if needed, 
        // but jsPDF addImage handles compression parameter for JPEG.
        const compression = options.format === 'JPEG' ? QUALITY_MAP[options.quality] : undefined;
        
        pdf.addImage(
          imgData, 
          options.format, 
          x, 
          y, 
          w, 
          h, 
          undefined, 
          options.format === 'JPEG' ? 'FAST' : undefined,
          0 // rotation
        );
        resolve(true);
      };
    });
  }

  pdf.save(`${doc.title || 'Gemini_Scan'}.pdf`);
};
