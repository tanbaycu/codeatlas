import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scanRepository } from '../../src/parsers/index.js';

vi.setConfig({ testTimeout: 15_000, hookTimeout: 15_000 });

const FIXTURE_ROOT = fileURLToPath(
  new URL('../../../../fixtures/sample-polyglot', import.meta.url),
);

const tempDirs: string[] = [];

async function makeTempRepo(files: Record<string, string>): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codeatlas-scanner-'));
  tempDirs.push(dir);
  for (const [relPath, content] of Object.entries(files)) {
    const full = path.join(dir, ...relPath.split('/'));
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, 'utf8');
  }
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('scanRepository', () => {
  it('scans fixtures/sample-polyglot with POSIX relative paths and valid SHA-256 hashes', async () => {
    const scanned = await scanRepository(FIXTURE_ROOT);
    const paths = scanned.map((f) => f.filePath);

    expect(paths).toEqual([
      'py/base.py',
      'py/cycle_x.py',
      'py/cycle_y.py',
      'py/services/__init__.py',
      'py/services/worker.py',
      'ts/cycleA.ts',
      'ts/cycleB.ts',
      'ts/index.ts',
      'ts/models.ts',
      'ts/service.ts',
    ]);

    for (const file of scanned) {
      expect(file.filePath.includes('\\')).toBe(false);
      expect(path.isAbsolute(file.absPath)).toBe(true);
      expect(file.contentHash).toMatch(/^[a-f0-9]{64}$/);
      expect(file.contentHash).toBe(
        createHash('sha256').update(file.sourceCode, 'utf8').digest('hex'),
      );
      expect(file.loc).toBeGreaterThan(0);
    }
  });

  it('ignores default vendor/build directories, generated files, and root .gitignore patterns', async () => {
    const repoDir = await makeTempRepo({
      '.gitignore': [
        '# Comment line',
        'generated/',
        '*.ignored.ts',
        '!keep.ignored.ts',
        '/secret_root.py',
      ].join('\n'),
      'src/main.ts': 'export const ok = 1;\n',
      'src/app.jsx': 'export const App = () => <div />;\n',
      'src/mod.mts': 'export const m = 1;\n',
      'src/mod.cjs': 'module.exports = { c: 1 };\n',
      'src/types.d.ts': 'export type Hidden = string;\n',
      'src/vendor.min.js': 'console.log(1);\n',
      'src/skip.ignored.ts': 'export const skip = true;\n',
      'src/keep.ignored.ts': 'export const keep = true;\n',
      'secret_root.py': 'x = 1\n',
      'nested/secret_root.py': 'y = 2\n',
      'generated/schema.ts': 'export const gen = 1;\n',
      'node_modules/pkg/index.js': 'export const nm = 1;\n',
      '.git/hooks/pre-commit.py': 'print(1)\n',
      'dist/index.js': 'export const d = 1;\n',
      'build/out.js': 'export const b = 1;\n',
      '.codeatlas/cache.js': 'export const c = 1;\n',
      '__pycache__/mod.py': 'x = 1\n',
      '.venv/lib/site.py': 'x = 1\n',
      'venv/lib/site.py': 'x = 1\n',
      '.next/server.js': 'export const n = 1;\n',
      'coverage/report.js': 'export const cov = 1;\n',
    });

    const scanned = await scanRepository(repoDir);
    expect(scanned.map((f) => f.filePath)).toEqual([
      'nested/secret_root.py',
      'src/app.jsx',
      'src/keep.ignored.ts',
      'src/main.ts',
      'src/mod.cjs',
      'src/mod.mts',
    ]);
  });

  it('filters test files when includeTests is false and enforces maxFiles', async () => {
    const repoDir = await makeTempRepo({
      'src/core.ts': 'export const a = 1;\n',
      'src/core.test.ts': 'export const t1 = 1;\n',
      'src/core.spec.tsx': 'export const t2 = 1;\n',
      'src/__tests__/helper.ts': 'export const t3 = 1;\n',
      'tests/integration.py': 'def run(): pass\n',
      'pkg/test_auth.py': 'def test_ok(): pass\n',
      'pkg/auth_test.py': 'def test_ok(): pass\n',
      'pkg/auth.py': 'def login(): return True\n',
    });

    const withTests = await scanRepository(repoDir, { includeTests: true });
    expect(withTests).toHaveLength(8);

    const withoutTests = await scanRepository(repoDir, { includeTests: false });
    expect(withoutTests.map((f) => f.filePath)).toEqual(['pkg/auth.py', 'src/core.ts']);

    const limited = await scanRepository(repoDir, { maxFiles: 3 });
    expect(limited).toHaveLength(3);
  });

  it('normalizes Windows-style rootDir paths cleanly', async () => {
    const repoDir = await makeTempRepo({
      'a/b/c.py': 'def ok():\n    return 1\n',
    });
    // Thử truyền rootDir có trailing separator hoặc mixed slashes trên Windows.
    const mixedRoot = `${repoDir}${path.sep}`;
    const scanned = await scanRepository(mixedRoot);
    expect(scanned).toHaveLength(1);
    expect(scanned[0].filePath).toBe('a/b/c.py');
    expect(scanned[0].loc).toBe(2);
  });
});
