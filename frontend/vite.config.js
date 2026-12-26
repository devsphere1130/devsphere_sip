import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command, mode }) => {
  // The API address is baked in at build time; without it the live site would call localhost.
  if (command === 'build' && !loadEnv(mode, process.cwd(), 'VITE_').VITE_API_BASE_URL) {
    throw new Error('Set VITE_API_BASE_URL before building, e.g. https://your-api.vercel.app/api');
  }

  return {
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
  };
});
