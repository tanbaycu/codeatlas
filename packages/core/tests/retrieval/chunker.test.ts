import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CodeGraph } from '../../src/graph/index.js';
import {
  extractCodeChunks,
  formatChunkForEmbedding,
} from '../../src/retrieval/index.js';

describe('extractCodeChunks & formatChunkForEmbedding', () => {
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'codeatlas-chunker-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it('trích xuất chunk theo AST boundary, fallback file không có symbol và tính chunkHash/tokenCount', () => {
    const root = makeTempDir();
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(
      join(root, 'src', 'service.ts'),
      [
        'export class Worker {',
        '  run(task: string): string {',
        '    return task.trim();',
        '  }',
        '}',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      join(root, 'src', 'index.ts'),
      "export { Worker } from './service';\n",
      'utf8',
    );

    const graph = new CodeGraph();
    graph.addNode({
      id: 'file:src/service.ts',
      kind: 'file',
      name: 'service.ts',
      qualifiedName: 'src/service.ts',
      filePath: 'src/service.ts',
      language: 'typescript',
    });
    graph.addNode({
      id: 'file:src/index.ts',
      kind: 'file',
      name: 'index.ts',
      qualifiedName: 'src/index.ts',
      filePath: 'src/index.ts',
      language: 'typescript',
    });
    graph.addNode({
      id: 'sym:src/service.ts#Worker.run',
      kind: 'method',
      name: 'run',
      qualifiedName: 'Worker.run',
      filePath: 'src/service.ts',
      language: 'typescript',
      signature: 'run(task: string): string',
      docComment: 'Execute worker task',
      range: { start: { line: 2, column: 2 }, end: { line: 4, column: 3 } },
    });

    const withFallback = extractCodeChunks(graph, root);
    expect(withFallback.map((c) => c.nodeId)).toEqual([
      'file:src/index.ts',
      'sym:src/service.ts#Worker.run',
    ]);

    const methodChunk = withFallback.find((c) => c.nodeId === 'sym:src/service.ts#Worker.run')!;
    expect(methodChunk.body).toBe(
      ['  run(task: string): string {', '    return task.trim();', '  }'].join('\n'),
    );
    expect(methodChunk.tokenCount).toBe(Math.max(1, Math.ceil(methodChunk.body.length / 4)));
    expect(methodChunk.chunkHash).toMatch(/^[a-f0-9]{64}$/);

    const formatted = formatChunkForEmbedding(methodChunk);
    expect(formatted).toContain('method Worker.run');
    expect(formatted).toContain('file: src/service.ts');
    expect(formatted).toContain('signature: run(task: string): string');
    expect(formatted).toContain('doc: Execute worker task');
    expect(formatted).toContain('return task.trim();');

    const withoutFallback = extractCodeChunks(graph, root, {
      includeFileFallback: false,
    });
    expect(withoutFallback.map((c) => c.nodeId)).toEqual(['sym:src/service.ts#Worker.run']);
  });

  it('chặn path traversal, đường dẫn tuyệt đối và symlink escape ra ngoài rootDir', () => {
    const baseDir = makeTempDir();
    const repoRoot = join(baseDir, 'repo');
    mkdirSync(repoRoot, { recursive: true });
    writeFileSync(join(baseDir, 'secret.ts'), 'export const SECRET = "DO_NOT_LEAK";\n', 'utf8');

    let symlinkCreated = false;
    try {
      symlinkSync(join(baseDir, 'secret.ts'), join(repoRoot, 'escape.ts'));
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }

    const graph = new CodeGraph();
    graph.addNode({
      id: 'file:../secret.ts',
      kind: 'file',
      name: 'secret.ts',
      qualifiedName: '../secret.ts',
      filePath: '../secret.ts',
      language: 'typescript',
    });
    graph.addNode({
      id: 'file:/etc/passwd',
      kind: 'file',
      name: 'passwd',
      qualifiedName: '/etc/passwd',
      filePath: '/etc/passwd',
      language: 'typescript',
    });
    if (symlinkCreated) {
      graph.addNode({
        id: 'file:escape.ts',
        kind: 'file',
        name: 'escape.ts',
        qualifiedName: 'escape.ts',
        filePath: 'escape.ts',
        language: 'typescript',
      });
    }

    const chunks = extractCodeChunks(graph, repoRoot);
    for (const chunk of chunks) {
      expect(chunk.body).toBe('');
      expect(chunk.body).not.toContain('DO_NOT_LEAK');
      expect(chunk.tokenCount).toBe(1);
    }
  });
});
