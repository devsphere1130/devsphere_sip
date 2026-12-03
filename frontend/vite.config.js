import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  optimizeDeps: { include: ['pdfjs-dist', 'tesseract.js'] },
  build: {
    rollupOptions: {
      output: {
        // The OCR worker requests the model by its language filename.
        assetFileNames: (asset) => (asset.name === 'eng.traineddata.gz' || asset.names?.includes('eng.traineddata.gz'))
          ? 'assets/ocr-eng-v1/eng.traineddata.gz'
          : 'assets/[name]-[hash][extname]',
      },
    },
  },
});
