#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCliProgram } from './program.js';

export { createCliProgram, locateWebDistDir, resolveNodeByQuery } from './program.js';
export {
  formatAblationOutput,
  formatAbstractionOutput,
  formatAnalyzeOutput,
  formatBenchmarkSummaryOutput,
  formatCyclesOutput,
  formatImpactOutput,
  formatIncrementalIndexOutput,
  formatIndexOutput,
  formatRetrievalQueryOutput,
} from './formatters.js';

function isDirectCliInvocation(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  try {
    const entryPath = realpathSync(resolve(process.argv[1]));
    const selfPath = realpathSync(fileURLToPath(import.meta.url));
    return process.platform === 'win32'
      ? entryPath.toLowerCase() === selfPath.toLowerCase()
      : entryPath === selfPath;
  } catch {
    return false;
  }
}

if (isDirectCliInvocation()) {
  const program = createCliProgram();
  program.parseAsync(process.argv).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[CodeAtlas Error] ${message}`);
    process.exitCode = 1;
  });
}
