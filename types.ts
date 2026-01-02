
export interface ScannedPage {
  id: string;
  originalImage: string; // Base64
  enhancedImage?: string; // Base64
  ocrText?: string;
  status: 'raw' | 'processing' | 'ready';
}

export interface Document {
  id: string;
  title: string;
  pages: ScannedPage[];
  createdAt: number;
  aiSuggestedTitle?: string;
}

export interface PageOCR {
  text: string;
}

export interface OCRResult {
  pages: PageOCR[];
  suggestedTitle: string;
  summary: string;
}

export type PDFQuality = 'best' | 'good' | 'small';
export type PDFFormat = 'JPEG' | 'PNG';

export interface PDFOptions {
  quality: PDFQuality;
  format: PDFFormat;
}
