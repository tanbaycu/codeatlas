import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Kết quả sinh repository đa ngôn ngữ tổng hợp phục vụ benchmark khả năng mở rộng. */
export interface SyntheticPolyglotResult {
  totalFiles: number;
  tsFiles: number;
  pyFiles: number;
  filePaths: string[];
}

const DOMAIN_TOPICS = [
  'ledger',
  'session',
  'router',
  'queue',
  'cache',
  'policy',
  'metric',
  'broker',
] as const;

/**
 * Bộ sinh số giả ngẫu nhiên tất định Mulberry32 để đảm bảo cùng `seed` luôn tạo ra
 * cấu trúc phụ thuộc và đồ thị mã nguồn giống hệt nhau giữa các lần chạy benchmark.
 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildTsFileContent(
  index: number,
  totalTs: number,
  topic: string,
  salt: number,
): string {
  if (index === 0) {
    const cycleImport =
      totalTs >= 4 ? `import { cyclePing3 } from './module_3';\n\n` : '';
    const cycleCall =
      totalTs >= 4 ? `\nexport function rootProbe(): number {\n  return cyclePing3(1);\n}\n` : '';
    return [
      cycleImport + `export interface ServiceContract {`,
      `  computeScore(seed: number): number;`,
      `  describeTopic(): string;`,
      `}`,
      ``,
      `export abstract class BaseDomainService implements ServiceContract {`,
      `  protected readonly salt: number = ${salt};`,
      ``,
      `  computeScore(seed: number): number {`,
      `    return (seed * 31 + this.salt) % 997;`,
      `  }`,
      ``,
      `  abstract describeTopic(): string;`,
      `}`,
      ``,
      `export function normalizeSignal(value: number): number {`,
      `  return Math.max(0, value + ${salt});`,
      `}`,
      cycleCall,
    ].join('\n');
  }

  const prevIdx = index - 1;
  const imports: string[] = [
    `import { BaseDomainService, normalizeSignal } from './module_0';`,
  ];
  if (prevIdx > 0) {
    imports.push(`import { runStage${prevIdx} } from './module_${prevIdx}';`);
  }

  // Tạo chu trình có kiểm soát giữa cặp (2, 3) hoặc mỗi cụm 6 tệp để kiểm thử Tarjan SCC ở quy mô lớn.
  let extraCycleImport = '';
  let extraCycleFn = '';
  if (index === 2 && totalTs >= 4) {
    extraCycleImport = `import { cyclePing3 } from './module_3';\n`;
    extraCycleFn = `\nexport function cyclePing2(depth: number): number {\n  return depth > 0 ? cyclePing3(depth - 1) + 1 : 1;\n}\n`;
  } else if (index === 3 && totalTs >= 4) {
    extraCycleImport = `import { cyclePing2 } from './module_2';\n`;
    extraCycleFn = `\nexport function cyclePing3(depth: number): number {\n  return depth > 0 ? cyclePing2(depth - 1) + 2 : 2;\n}\n`;
  }

  const prevStageCall =
    prevIdx > 0 ? `const upstream = runStage${prevIdx}(input);\n  ` : `const upstream = 0;\n  `;

  return [
    ...imports,
    extraCycleImport ? extraCycleImport.trimEnd() : null,
    ``,
    `export class ${capitalize(topic)}Worker${index} extends BaseDomainService {`,
    `  describeTopic(): string {`,
    `    return '${topic}-${index}';`,
    `  }`,
    ``,
    `  execute(input: number): number {`,
    `    return this.computeScore(input) + normalizeSignal(input);`,
    `  }`,
    `}`,
    ``,
    `export function runStage${index}(input: number): number {`,
    `  const worker = new ${capitalize(topic)}Worker${index}();`,
    `  ${prevStageCall}return worker.execute(input) + upstream;`,
    `}`,
    extraCycleFn,
  ]
    .filter((line) => line !== null)
    .join('\n');
}

function buildPyFileContent(
  index: number,
  totalPy: number,
  topic: string,
  salt: number,
): string {
  if (index === 0) {
    return [
      `class BasePythonWorker:`,
      `    """Base component for synthetic polyglot pipeline evaluation."""`,
      ``,
      `    def compute_rank(self, value: int) -> int:`,
      `        return (value * 17 + ${salt}) % 1009`,
      ``,
      `    def normalize_metric(self, raw: int) -> int:`,
      `        return max(0, raw + ${salt})`,
      ``,
      ``,
      `def core_helper_0(value: int) -> int:`,
      `    return value + ${salt}`,
      ``,
    ].join('\n');
  }

  const prevIdx = index - 1;
  const lines: string[] = [
    `from .mod_0 import BasePythonWorker, core_helper_0`,
  ];
  if (prevIdx > 0) {
    lines.push(`from .mod_${prevIdx} import dispatch_task_${prevIdx}`);
  }
  if (index === 2 && totalPy >= 4) {
    lines.push(`from .mod_3 import py_cycle_b`);
  } else if (index === 3 && totalPy >= 4) {
    lines.push(`from .mod_2 import py_cycle_a`);
  }

  lines.push(``);
  lines.push(`class ${capitalize(topic)}Adapter${index}(BasePythonWorker):`);
  lines.push(`    """Synthetic Python adapter #${index} handling ${topic} tasks."""`);
  lines.push(``);
  lines.push(`    def process(self, payload: int) -> int:`);
  lines.push(`        base_val = self.compute_rank(payload)`);
  lines.push(`        return self.normalize_metric(base_val) + core_helper_0(payload)`);
  lines.push(``);
  lines.push(``);
  lines.push(`def dispatch_task_${index}(payload: int) -> int:`);
  lines.push(`    adapter = ${capitalize(topic)}Adapter${index}()`);
  if (prevIdx > 0) {
    lines.push(`    return adapter.process(payload) + dispatch_task_${prevIdx}(payload)`);
  } else {
    lines.push(`    return adapter.process(payload)`);
  }

  if (index === 2 && totalPy >= 4) {
    lines.push(``);
    lines.push(`def py_cycle_a(depth: int) -> int:`);
    lines.push(`    return py_cycle_b(depth - 1) if depth > 0 else 1`);
  } else if (index === 3 && totalPy >= 4) {
    lines.push(``);
    lines.push(`def py_cycle_b(depth: int) -> int:`);
    lines.push(`    return py_cycle_a(depth - 1) if depth > 0 else 2`);
  }
  lines.push(``);
  return lines.join('\n');
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * Sinh một repository polyglot (TypeScript + Python) hoàn toàn tất định với số lượng tệp cấu hình được,
 * có đầy đủ liên kết `IMPORTS`, `DEFINES`, `CALLS`, `EXTENDS`, `IMPLEMENTS` và chu trình phụ thuộc
 * để đo kiểm khả năng mở rộng (scalability tiers) và tốc độ cập nhật gia tăng.
 */
export async function generateSyntheticPolyglotRepo(
  destDir: string,
  options: { fileCount: number; seed?: number },
): Promise<SyntheticPolyglotResult> {
  const totalRequested = Math.max(0, Math.floor(options.fileCount));
  if (totalRequested === 0) {
    return { totalFiles: 0, tsFiles: 0, pyFiles: 0, filePaths: [] };
  }

  const rng = mulberry32(options.seed ?? 42);
  const tsCount = Math.ceil(totalRequested / 2);
  const pyCount = totalRequested - tsCount;
  const filePaths: string[] = [];

  await mkdir(destDir, { recursive: true });

  const writeTasks: Array<{ relPath: string; content: string }> = [];
  for (let i = 0; i < tsCount; i += 1) {
    const topicIdx = Math.floor(rng() * DOMAIN_TOPICS.length);
    const topic = DOMAIN_TOPICS[topicIdx] ?? 'ledger';
    const salt = 1 + Math.floor(rng() * 97);
    const relPath = `ts/module_${i}.ts`;
    filePaths.push(relPath);
    writeTasks.push({
      relPath,
      content: buildTsFileContent(i, tsCount, topic, salt),
    });
  }

  for (let i = 0; i < pyCount; i += 1) {
    const topicIdx = Math.floor(rng() * DOMAIN_TOPICS.length);
    const topic = DOMAIN_TOPICS[topicIdx] ?? 'queue';
    const salt = 1 + Math.floor(rng() * 97);
    const relPath = `py/mod_${i}.py`;
    filePaths.push(relPath);
    writeTasks.push({
      relPath,
      content: buildPyFileContent(i, pyCount, topic, salt),
    });
  }

  for (const task of writeTasks) {
    const absPath = join(destDir, task.relPath);
    await mkdir(dirname(absPath), { recursive: true });
    await writeFile(absPath, task.content, 'utf8');
  }

  return {
    totalFiles: filePaths.length,
    tsFiles: tsCount,
    pyFiles: pyCount,
    filePaths,
  };
}
