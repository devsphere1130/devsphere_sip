import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runExtractionBenchmark } from './extractionBenchmark.js';

const base = fileURLToPath(new URL('./corpus/', import.meta.url));
const sourceCorpus = JSON.parse(await readFile(resolve(base, 'source_documents.json'), 'utf8'));
const groundTruth = JSON.parse(await readFile(resolve(base, 'ground_truth.json'), 'utf8'));
const report = runExtractionBenchmark(sourceCorpus, groundTruth);
const json = JSON.stringify(report, null, 2) + '\n';

if (process.argv.includes('--write')) {
  const output = resolve(process.cwd(), '../docs/phase5-synthetic-benchmark-results.json');
  await writeFile(output, json, 'utf8');
  process.stdout.write(`Wrote synthetic-only benchmark results to ${output}\n`);
} else {
  process.stdout.write(json);
}
