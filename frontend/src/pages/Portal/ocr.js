import { createWorker, OEM, PSM } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import englishModel from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';

export async function createCasScanner() {
  const langPath = new URL('.', new URL(englishModel, window.location.href)).href;
  let rejectInitialization;
  const initializationError = new Promise((_, reject) => { rejectInitialization = reject; });
  const worker = await Promise.race([initializationError, createWorker('eng', OEM.LSTM_ONLY, {
    workerPath, corePath, langPath, workerBlobURL: false, cacheMethod: 'none', errorHandler: rejectInitialization,
  })]);
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
  } catch (error) {
    await worker.terminate();
    throw error;
  }
  return {
    async read(canvas) {
      const { data: result } = await worker.recognize(canvas);
      return { text: result.text, confidence: Number.isFinite(result.confidence) ? result.confidence : null };
    },
    close: () => worker.terminate(),
  };
}

// Keep a small warm pool for the lifetime of the page. Targeted expansion passes can then reuse the loaded WASM
// runtime and language model instead of paying worker initialisation again. A rejected worker is evicted so the
// next request can recover cleanly.
const scannerPool = [];

export function getCasScanner(index = 0) {
  if (!scannerPool[index]) {
    scannerPool[index] = createCasScanner().catch((error) => {
      scannerPool[index] = null;
      throw error;
    });
  }
  return scannerPool[index];
}
