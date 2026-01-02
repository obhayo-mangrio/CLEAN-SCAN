
import { GoogleGenAI, Type } from "@google/genai";
import { OCRResult } from "../types";

const getAI = () => new GoogleGenAI({ apiKey: process.env.API_KEY || '' });

export const processDocumentAI = async (base64Images: string[]): Promise<OCRResult> => {
  const ai = getAI();
  const model = "gemini-3-flash-preview";

  const imageParts = base64Images.map(base64Image => ({
    inlineData: {
      mimeType: "image/jpeg",
      data: base64Image.split(',')[1] || base64Image,
    },
  }));

  const prompt = "Act as a professional document scanner. These images are sequential pages of a single document. " +
    "1. Extract all text (OCR) for EACH page individually. " +
    "2. Suggest a concise file title based on the entire document content. " +
    "3. Provide a one-sentence summary of the whole document. " +
    "Return strictly valid JSON corresponding to the schema.";

  try {
    const response = await ai.models.generateContent({
      model,
      contents: { parts: [...imageParts, { text: prompt }] },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            pages: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  text: { type: Type.STRING, description: "Full extracted OCR text for this specific page" }
                },
                required: ["text"]
              }
            },
            suggestedTitle: { type: Type.STRING, description: "A filename friendly title for the document" },
            summary: { type: Type.STRING, description: "Short summary of the document" }
          },
          required: ["pages", "suggestedTitle", "summary"]
        }
      }
    });

    return JSON.parse(response.text || '{}') as OCRResult;
  } catch (error) {
    console.error("Gemini AI Batch Processing Error:", error);
    throw error;
  }
};

export interface BoundingBox {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export const detectDocumentBoundingBox = async (base64Image: string): Promise<BoundingBox> => {
  const ai = getAI();
  const model = "gemini-3-flash-preview";

  const imagePart = {
    inlineData: {
      mimeType: "image/jpeg",
      data: base64Image.split(',')[1] || base64Image,
    },
  };

  const prompt = "Identify the main document in this image. Return its normalized bounding box coordinates [ymin, xmin, ymax, xmax] as a JSON object. Coordinates should be 0-1000.";

  try {
    const response = await ai.models.generateContent({
      model,
      contents: { parts: [imagePart, { text: prompt }] },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            ymin: { type: Type.NUMBER },
            xmin: { type: Type.NUMBER },
            ymax: { type: Type.NUMBER },
            xmax: { type: Type.NUMBER }
          },
          required: ["ymin", "xmin", "ymax", "xmax"]
        }
      }
    });

    return JSON.parse(response.text || '{}') as BoundingBox;
  } catch (error) {
    console.error("Gemini AI Detection Error:", error);
    throw error;
  }
};

export interface OrientationResult {
  rotationDegrees: number; // 0, 90, 180, 270
}

export const detectOrientation = async (base64Image: string): Promise<OrientationResult> => {
  const ai = getAI();
  const model = "gemini-3-flash-preview";

  const imagePart = {
    inlineData: {
      mimeType: "image/jpeg",
      data: base64Image.split(',')[1] || base64Image,
    },
  };

  const prompt = "Determine the orientation of this document. If the text is not upright, specify how many degrees CLOCKWISE the image needs to be rotated to be upright. Return ONLY 0, 90, 180, or 270 as a JSON object.";

  try {
    const response = await ai.models.generateContent({
      model,
      contents: { parts: [imagePart, { text: prompt }] },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            rotationDegrees: { type: Type.NUMBER, description: "Degrees clockwise to rotate (0, 90, 180, or 270)" }
          },
          required: ["rotationDegrees"]
        }
      }
    });

    return JSON.parse(response.text || '{"rotationDegrees": 0}') as OrientationResult;
  } catch (error) {
    console.error("Gemini AI Orientation Detection Error:", error);
    return { rotationDegrees: 0 };
  }
};

export interface EnhancementValues {
  brightness: number;
  contrast: number;
  saturation: number;
}

export const getMagicEnhancementValues = async (base64Image: string): Promise<EnhancementValues> => {
  const ai = getAI();
  const model = "gemini-3-flash-preview";

  const imagePart = {
    inlineData: {
      mimeType: "image/jpeg",
      data: base64Image.split(',')[1] || base64Image,
    },
  };

  const prompt = "Analyze this document image. Suggest optimal brightness, contrast, and saturation values to maximize legibility (0.5 to 2.0 range, where 1.0 is neutral). Return JSON.";

  try {
    const response = await ai.models.generateContent({
      model,
      contents: { parts: [imagePart, { text: prompt }] },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            brightness: { type: Type.NUMBER },
            contrast: { type: Type.NUMBER },
            saturation: { type: Type.NUMBER }
          },
          required: ["brightness", "contrast", "saturation"]
        }
      }
    });

    return JSON.parse(response.text || '{}') as EnhancementValues;
  } catch (error) {
    console.error("Gemini AI Enhancement Error:", error);
    return { brightness: 1.1, contrast: 1.2, saturation: 0.8 }; // Fallback
  }
};
