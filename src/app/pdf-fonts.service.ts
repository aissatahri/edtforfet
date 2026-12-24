import { Injectable } from '@angular/core';
import jsPDF from 'jspdf';

// Fonts shipped in assets/fonts that contain the Arabic glyphs jsPDF needs
export const PDF_FONTS: Record<string, string> = {
  'Amiri': 'Amiri.ttf',
  'Noto Sans Arabic': 'NotoSansArabic2.ttf'
};
export const DEFAULT_PDF_FONT = 'Amiri';

@Injectable({
  providedIn: 'root'
})
export class PdfFontsService {
  private fontCache = new Map<string, string>(); // file name -> base64

  async loadFonts(doc: jsPDF, fontName: string): Promise<void> {
    const fileName = PDF_FONTS[fontName];
    try {
      let base64 = this.fontCache.get(fileName);
      if (!base64) {
        const response = await fetch(`/assets/fonts/${fileName}`);
        if (!response.ok) {
          throw new Error(`Échec du chargement de ${fontName}: ${response.status}`);
        }
        base64 = this.arrayBufferToBase64(await response.arrayBuffer());
        this.fontCache.set(fileName, base64);
      }

      // Add font to this specific jsPDF instance for all styles
      doc.addFileToVFS(fileName, base64);
      for (const style of ['normal', 'bold', 'italic', 'bolditalic']) {
        doc.addFont(fileName, fontName, style);
      }
    } catch (error) {
      console.error('❌ Erreur lors du chargement de la police:', error);
      // Fallback to helvetica if font fails to load
    }
  }

  private arrayBufferToBase64(buffer: ArrayBuffer): string {
    let binary = '';
    const bytes = new Uint8Array(buffer);
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  // Reset fonts cache (useful for testing)
  resetFonts(): void {
    this.fontCache.clear();
  }
}
