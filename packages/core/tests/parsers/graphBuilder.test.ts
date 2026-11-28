import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_EDGE_WEIGHTS } from '../../src/types/graph.js';

vi.setConfig({ testTimeout: 15_000 });
import type { ParsedFileResult } from '../../src/types/parser.js';
import {
  buildGraphElements,
  createDefaultRegistry,
  scanRepository,
} from '../../src/parsers/index.js';

const FIXTURE_ROOT = fileURLToPath(
  new URL('../../../../fixtures/sample-polyglot', import.meta.url),
);

describe('buildGraphElements on fixtures/sample-polyglot', () => {
  it('builds deterministic nodes and cross-file IMPORTS, DEFINES, CALLS, EXTENDS, and IMPLEMENTS edges', async () => {
    const registry = createDefaultRegistry();
    await registry.initAll();

    const scanned = await scanRepository(FIXTURE_ROOT);
    const parsedFiles = await Promise.all(
      scanned.map(async (file) => {
        const ext = `.${file.filePath.split('.').pop()}`;
        const analyzer = registry.getForExtension(ext)!;
        return analyzer.parseFile(file.filePath, file.sourceCode, file.contentHash);
      }),
    );

    const { nodes, edges } = buildGraphElements(parsedFiles);
    const nodeIds = new Set(nodes.map((n) => n.id));
    const edgeIds = new Set(edges.map((e) => e.id));

    // File & Symbol deterministic IDs
    expect(nodeIds.has('file:ts/models.ts')).toBe(true);
    expect(nodeIds.has('file:ts/service.ts')).toBe(true);
    expect(nodeIds.has('file:py/services/worker.py')).toBe(true);
    expect(nodeIds.has('sym:ts/service.ts#UserRecord.summary')).toBe(true);
    expect(nodeIds.has('sym:py/services/worker.py#PipelineWorker.execute')).toBe(true);

    // DEFINES edges (file -> top-level symbol & class -> method)
    expect(edgeIds.has('DEFINES:file:ts/models.ts->sym:ts/models.ts#BaseRecord')).toBe(true);
    expect(edgeIds.has('DEFINES:sym:ts/models.ts#BaseRecord->sym:ts/models.ts#BaseRecord.describe')).toBe(
      true,
    );
    expect(
      edgeIds.has('DEFINES:sym:py/base.py#BaseWorker->sym:py/base.py#BaseWorker.helper'),
    ).toBe(true);

    // IMPORTS edges (TS cycles, barrel, Python . and .. relative imports)
    expect(edgeIds.has('IMPORTS:file:ts/cycleA.ts->file:ts/cycleB.ts')).toBe(true);
    expect(edgeIds.has('IMPORTS:file:ts/cycleB.ts->file:ts/cycleA.ts')).toBe(true);
    expect(edgeIds.has('IMPORTS:file:ts/service.ts->file:ts/models.ts')).toBe(true);
    expect(edgeIds.has('IMPORTS:file:ts/index.ts->file:ts/service.ts')).toBe(true);

    expect(edgeIds.has('IMPORTS:file:py/cycle_x.py->file:py/cycle_y.py')).toBe(true);
    expect(edgeIds.has('IMPORTS:file:py/cycle_y.py->file:py/cycle_x.py')).toBe(true);
    expect(edgeIds.has('IMPORTS:file:py/services/__init__.py->file:py/services/worker.py')).toBe(
      true,
    );
    expect(edgeIds.has('IMPORTS:file:py/services/worker.py->file:py/base.py')).toBe(true);
    expect(edgeIds.has('IMPORTS:file:py/services/worker.py->file:py/cycle_x.py')).toBe(true);

    // EXTENDS & IMPLEMENTS edges
    expect(edgeIds.has('EXTENDS:sym:ts/service.ts#UserRecord->sym:ts/models.ts#BaseRecord')).toBe(
      true,
    );
    expect(edgeIds.has('IMPLEMENTS:sym:ts/service.ts#UserRecord->sym:ts/models.ts#Auditable')).toBe(
      true,
    );
    expect(
      edgeIds.has('EXTENDS:sym:py/services/worker.py#PipelineWorker->sym:py/base.py#BaseWorker'),
    ).toBe(true);

    // CALLS edges (local, cross-file, this/self inherited, super, cycle calls)
    expect(edgeIds.has('CALLS:sym:ts/cycleA.ts#stepA->sym:ts/cycleA.ts#localTagA')).toBe(true);
    expect(edgeIds.has('CALLS:sym:ts/cycleA.ts#stepA->sym:ts/cycleB.ts#stepB')).toBe(true);
    expect(edgeIds.has('CALLS:sym:ts/cycleB.ts#stepB->sym:ts/cycleA.ts#stepA')).toBe(true);
    expect(edgeIds.has('CALLS:sym:ts/service.ts#runWorkflow->sym:ts/cycleA.ts#stepA')).toBe(true);
    expect(
      edgeIds.has('CALLS:sym:ts/service.ts#runWorkflow->sym:ts/service.ts#UserRecord.summary'),
    ).toBe(true);
    expect(
      edgeIds.has(
        'CALLS:sym:ts/service.ts#UserRecord.summary->sym:ts/models.ts#createAuditStamp',
      ),
    ).toBe(true);
    expect(
      edgeIds.has(
        'CALLS:sym:ts/service.ts#UserRecord.summary->sym:ts/models.ts#BaseRecord.describe',
      ),
    ).toBe(true);
    expect(
      edgeIds.has(
        'CALLS:sym:ts/service.ts#UserRecord.constructor->sym:ts/models.ts#BaseRecord.constructor',
      ),
    ).toBe(true);

    expect(edgeIds.has('CALLS:sym:py/cycle_x.py#ping_x->sym:py/cycle_y.py#ping_y')).toBe(true);
    expect(
      edgeIds.has('CALLS:sym:py/base.py#BaseWorker.run->sym:py/base.py#BaseWorker.helper'),
    ).toBe(true);
    expect(
      edgeIds.has(
        'CALLS:sym:py/services/worker.py#PipelineWorker.format_task->sym:py/base.py#BaseWorker.helper',
      ),
    ).toBe(true);
    expect(
      edgeIds.has(
        'CALLS:sym:py/services/worker.py#PipelineWorker.execute->sym:py/base.py#BaseWorker.run',
      ),
    ).toBe(true);
    expect(
      edgeIds.has(
        'CALLS:sym:py/services/worker.py#PipelineWorker.execute->sym:py/services/worker.py#PipelineWorker.format_task',
      ),
    ).toBe(true);
    expect(
      edgeIds.has('CALLS:sym:py/services/worker.py#PipelineWorker.execute->sym:py/cycle_x.py#ping_x'),
    ).toBe(true);

    // Edge weights match DEFAULT_EDGE_WEIGHTS
    for (const edge of edges) {
      expect(edge.weight).toBe(DEFAULT_EDGE_WEIGHTS[edge.kind]);
    }

    // Order determinism regardless of input order
    const reversedResult = buildGraphElements([...parsedFiles].reverse());
    expect(reversedResult).toEqual({ nodes, edges });
  });
});

describe('buildGraphElements resolution edge cases', () => {
  it('resolves TS .js ESM specifiers to .ts/.tsx, barrel re-exports, and Python __init__.py re-exports', async () => {
    const registry = createDefaultRegistry();
    await registry.initAll();
    const ts = registry.getForLanguage('typescript')!;
    const py = registry.getForLanguage('python')!;

    const files = await Promise.all([
      ts.parseFile('src/core/math.ts', 'export function add(a: number, b: number) { return a + b; }', 'h1'),
      ts.parseFile(
        'src/core/index.ts',
        "export { add as sumValues } from './math.js';\nexport * as MathNs from './math.js';\n",
        'h2',
      ),
      ts.parseFile('src/ui/Card.tsx', 'export function Card() { return <div />; }', 'h3'),
      ts.parseFile(
        'src/app.ts',
        [
          "import { sumValues, MathNs } from './core';",
          "import { Card } from './ui/Card.js';",
          'export function boot() {',
          '  const s = sumValues(1, 2);',
          '  const s2 = MathNs.add(3, 4);',
          '  return [s, s2, Card()];',
          '}',
        ].join('\n'),
        'h4',
      ),
      py.parseFile('app/pkg/impl.py', 'def run_job():\n    return 1\n', 'h5'),
      py.parseFile('app/pkg/__init__.py', 'from .impl import run_job\n', 'h6'),
      py.parseFile(
        'app/main.py',
        'from pkg import run_job\nfrom pkg import impl\n\ndef start():\n    run_job()\n    impl.run_job()\n',
        'h7',
      ),
    ]);

    const { edges } = buildGraphElements(files);
    const edgeIds = new Set(edges.map((e) => e.id));

    expect(edgeIds.has('IMPORTS:file:src/core/index.ts->file:src/core/math.ts')).toBe(true);
    expect(edgeIds.has('IMPORTS:file:src/app.ts->file:src/core/index.ts')).toBe(true);
    expect(edgeIds.has('IMPORTS:file:src/app.ts->file:src/ui/Card.tsx')).toBe(true);
    expect(edgeIds.has('CALLS:sym:src/app.ts#boot->sym:src/core/math.ts#add')).toBe(true);
    expect(edgeIds.has('CALLS:sym:src/app.ts#boot->sym:src/ui/Card.tsx#Card')).toBe(true);

    expect(edgeIds.has('IMPORTS:file:app/main.py->file:app/pkg/__init__.py')).toBe(true);
    expect(edgeIds.has('IMPORTS:file:app/main.py->file:app/pkg/impl.py')).toBe(true);
    expect(edgeIds.has('CALLS:sym:app/main.py#start->sym:app/pkg/impl.py#run_job')).toBe(true);
  });

  it('handles duplicate qualifiedNames with @line fallback and deduplicates repeated call edges', () => {
    const synthetic: ParsedFileResult[] = [
      {
        filePath: 'dup\\sample.ts',
        language: 'typescript',
        contentHash: 'hash-dup',
        loc: 10,
        symbols: [
          {
            kind: 'function',
            name: 'dupFn',
            qualifiedName: 'dupFn',
            range: { start: { line: 1, column: 0 }, end: { line: 1, column: 20 } },
            exported: true,
          },
          {
            kind: 'function',
            name: 'dupFn',
            qualifiedName: 'dupFn',
            range: { start: { line: 2, column: 0 }, end: { line: 4, column: 1 } },
            exported: true,
          },
          {
            kind: 'function',
            name: 'caller',
            qualifiedName: 'caller',
            range: { start: { line: 6, column: 0 }, end: { line: 9, column: 1 } },
            exported: true,
          },
        ],
        imports: [],
        calls: [
          { callerQualifiedName: 'caller', calleeName: 'dupFn', line: 7 },
          { callerQualifiedName: 'caller', calleeName: 'dupFn', line: 8 },
        ],
        heritage: [],
      },
    ];

    const { nodes, edges } = buildGraphElements(synthetic);
    const symIds = nodes.filter((n) => n.kind !== 'file').map((n) => n.id);
    expect(symIds).toEqual([
      'sym:dup/sample.ts#dupFn',
      'sym:dup/sample.ts#dupFn@2',
      'sym:dup/sample.ts#caller',
    ]);

    const callEdges = edges.filter((e) => e.kind === 'CALLS');
    expect(callEdges).toHaveLength(1);
    expect(callEdges[0]).toMatchObject({
      id: 'CALLS:sym:dup/sample.ts#caller->sym:dup/sample.ts#dupFn',
      metadata: { line: 7, resolved: true },
    });
  });
});
