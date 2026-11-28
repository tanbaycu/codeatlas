import { describe, expect, it, vi } from 'vitest';
import {
  AnalyzerRegistry,
  createDefaultRegistry,
  PythonAnalyzer,
  TypeScriptAnalyzer,
} from '../../src/parsers/index.js';

vi.setConfig({ testTimeout: 15_000 });

describe('AnalyzerRegistry & WASM initialization', () => {
  it('registers TS/JS and Python analyzers and initializes WASM cleanly even concurrently', async () => {
    const registry = createDefaultRegistry();
    await Promise.all([registry.initAll(), registry.initAll()]);

    for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', 'ts']) {
      expect(registry.getForExtension(ext)).toBeInstanceOf(TypeScriptAnalyzer);
    }
    expect(registry.getForExtension('.py')).toBeInstanceOf(PythonAnalyzer);
    expect(registry.getForExtension('.rs')).toBeUndefined();

    expect(registry.getForLanguage('typescript')).toBeInstanceOf(TypeScriptAnalyzer);
    expect(registry.getForLanguage('javascript')).toBeInstanceOf(TypeScriptAnalyzer);
    expect(registry.getForLanguage('python')).toBeInstanceOf(PythonAnalyzer);
  });

  it('supports custom analyzer registration', () => {
    const registry = new AnalyzerRegistry();
    const py = new PythonAnalyzer();
    registry.register(py);
    expect(registry.getForExtension('.PY')).toBe(py);
    expect(registry.getForLanguage('python')).toBe(py);
  });
});

describe('TypeScriptAnalyzer', () => {
  it('extracts functions, arrow functions, classes, methods, interfaces, types, exported variables, complexity, and docs', async () => {
    const analyzer = new TypeScriptAnalyzer();
    await analyzer.init();

    const code = `
import DefaultThing, { Alpha as Beta, type Gamma } from './alpha';
import * as NsMod from './ns';
export { ReExported, OldName as NewName } from './re';
export * from './wild';
const cjs = require('./legacy');
const dyn = import('./lazy');

/** Interface doc */
export interface ServiceLike extends BaseLike {
  execute(): void;
}

export type TokenId = string;

export const APP_CONFIG = { retries: 3 };
const INTERNAL_SECRET = 'hidden';

/** Complex workflow */
export const evaluate = (x: number, y: boolean): number => {
  if (x > 10 && y) {
    for (let i = 0; i < x; i++) {
      if (i === 5 || x === 99) {
        return i;
      }
    }
  } else if (x < 0) {
    return -1;
  }
  return x === 0 ? 0 : 1;
};

const helperExpr = function (a: number): number {
  switch (a) {
    case 1:
      return 10;
    default:
      return 0;
  }
};

export class Runner extends BaseRunner implements ServiceLike {
  private handleInternal = () => helperExpr(1);

  /** Execute task */
  execute(): void {
    try {
      this.handleInternal();
      Beta();
      NsMod.ping();
    } catch (err) {
      DefaultThing(err);
    }
  }
}

function deferredExport(): void {}
export { deferredExport };
`;

    const result = await analyzer.parseFile('src\\nested\\demo.ts', code, 'hash-ts');
    expect(result.filePath).toBe('src/nested/demo.ts');
    expect(result.language).toBe('typescript');
    expect(result.parseErrors).toBeUndefined();

    const byQName = new Map(result.symbols.map((s) => [s.qualifiedName, s]));
    expect(byQName.get('ServiceLike')?.kind).toBe('interface');
    expect(byQName.get('ServiceLike')?.docComment).toBe('Interface doc');
    expect(byQName.get('TokenId')?.kind).toBe('type');
    expect(byQName.get('APP_CONFIG')?.kind).toBe('variable');
    expect(byQName.get('APP_CONFIG')?.exported).toBe(true);
    expect(byQName.has('INTERNAL_SECRET')).toBe(false);

    const evaluate = byQName.get('evaluate');
    expect(evaluate?.kind).toBe('function');
    expect(evaluate?.exported).toBe(true);
    expect(evaluate?.docComment).toBe('Complex workflow');
    // 1 + if + && + for + if + || + else if + ternary = 8
    expect(evaluate?.complexity).toBe(8);

    expect(byQName.get('helperExpr')?.kind).toBe('function');
    expect(byQName.get('helperExpr')?.exported).toBe(false);
    expect(byQName.get('helperExpr')?.complexity).toBe(2);

    expect(byQName.get('Runner')?.kind).toBe('class');
    expect(byQName.get('Runner.handleInternal')?.kind).toBe('method');
    expect(byQName.get('Runner.handleInternal')?.parentQualifiedName).toBe('Runner');
    expect(byQName.get('Runner.handleInternal')?.exported).toBe(false);
    expect(byQName.get('Runner.execute')?.kind).toBe('method');
    expect(byQName.get('Runner.execute')?.docComment).toBe('Execute task');
    expect(byQName.get('Runner.execute')?.complexity).toBe(2); // 1 + catch

    expect(byQName.get('deferredExport')?.exported).toBe(true);

    // Imports & re-exports
    expect(result.imports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          specifier: './alpha',
          isDefault: true,
          importedNames: ['DefaultThing'],
        }),
        expect.objectContaining({
          specifier: './alpha',
          importedNames: ['Alpha as Beta', 'Gamma'],
        }),
        expect.objectContaining({
          specifier: './ns',
          isNamespace: true,
          importedNames: ['NsMod'],
        }),
        expect.objectContaining({
          specifier: './re',
          isReExport: true,
          importedNames: ['ReExported', 'OldName as NewName'],
        }),
        expect.objectContaining({
          specifier: './wild',
          isReExport: true,
          isNamespace: true,
          importedNames: ['*'],
        }),
        expect.objectContaining({
          specifier: './legacy',
          importedNames: ['cjs'],
          isDynamic: false,
        }),
        expect.objectContaining({
          specifier: './lazy',
          isDynamic: true,
        }),
      ]),
    );

    // Heritage
    expect(result.heritage).toEqual([
      expect.objectContaining({
        subClassQualifiedName: 'ServiceLike',
        superName: 'BaseLike',
        kind: 'EXTENDS',
      }),
      expect.objectContaining({
        subClassQualifiedName: 'Runner',
        superName: 'BaseRunner',
        kind: 'EXTENDS',
      }),
      expect.objectContaining({
        subClassQualifiedName: 'Runner',
        superName: 'ServiceLike',
        kind: 'IMPLEMENTS',
      }),
    ]);

    // Calls
    expect(result.calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          callerQualifiedName: 'Runner.handleInternal',
          calleeName: 'helperExpr',
        }),
        expect.objectContaining({
          callerQualifiedName: 'Runner.execute',
          receiver: 'this',
          calleeName: 'handleInternal',
        }),
        expect.objectContaining({
          callerQualifiedName: 'Runner.execute',
          calleeName: 'Beta',
        }),
        expect.objectContaining({
          callerQualifiedName: 'Runner.execute',
          receiver: 'NsMod',
          calleeName: 'ping',
        }),
        expect.objectContaining({
          callerQualifiedName: 'Runner.execute',
          calleeName: 'DefaultThing',
        }),
      ]),
    );
  });

  it('parses TSX and JavaScript/JSX cleanly with accurate language tags', async () => {
    const analyzer = new TypeScriptAnalyzer();
    await analyzer.init();

    const tsxRes = await analyzer.parseFile(
      'ui/Button.tsx',
      'export const Button = ({ label }: { label: string }) => <button>{label}</button>;',
      'h1',
    );
    expect(tsxRes.language).toBe('typescript');
    expect(tsxRes.parseErrors).toBeUndefined();
    expect(tsxRes.symbols.map((s) => s.qualifiedName)).toEqual(['Button']);

    const jsRes = await analyzer.parseFile(
      'legacy/widget.jsx',
      'export class Widget extends BaseWidget { render() { return <span>ok</span>; } }',
      'h2',
    );
    expect(jsRes.language).toBe('javascript');
    expect(jsRes.parseErrors).toBeUndefined();
    expect(jsRes.heritage).toEqual([
      expect.objectContaining({
        subClassQualifiedName: 'Widget',
        superName: 'BaseWidget',
        kind: 'EXTENDS',
      }),
    ]);
  });
});

describe('PythonAnalyzer', () => {
  it('extracts functions, classes, static/class methods, docstrings, complexity, relative imports, heritage, and calls', async () => {
    const analyzer = new PythonAnalyzer();
    await analyzer.init();

    const code = `
import os, pkg.utils as utils
from ..core import BaseService
from .helpers import format_id as fmt

__all__ = ["WorkerService", "compute_score"]

def compute_score(items: list[int], flag: bool) -> int:
    """Compute weighted score."""
    total = 0
    for item in items:
        if item > 0 and flag:
            total += item
        elif item < 0 or not flag:
            total -= 1
    try:
        return total if total > 0 else 0
    except ValueError:
        return 0

def _private_helper():
    return fmt("x")

class WorkerService(BaseService):
    """Service worker class."""

    @staticmethod
    def normalize(raw: str) -> str:
        return raw.strip()

    @classmethod
    def create(cls, name: str):
        return cls(name)

    def run(self) -> str:
        boot = super().run()
        norm = self.normalize(boot)
        utils.emit(norm)
        return norm

boot_val = compute_score([1], True)
`;

    const result = await analyzer.parseFile('pkg\\services\\worker.py', code, 'hash-py');
    expect(result.filePath).toBe('pkg/services/worker.py');
    expect(result.language).toBe('python');
    expect(result.parseErrors).toBeUndefined();

    const byQName = new Map(result.symbols.map((s) => [s.qualifiedName, s]));
    const score = byQName.get('compute_score');
    expect(score?.kind).toBe('function');
    expect(score?.docComment).toBe('Compute weighted score.');
    expect(score?.exported).toBe(true);
    // 1 + for + if + and + elif + or + conditional + except = 8
    expect(score?.complexity).toBe(8);

    expect(byQName.get('_private_helper')?.exported).toBe(false);

    expect(byQName.get('WorkerService')?.kind).toBe('class');
    expect(byQName.get('WorkerService')?.docComment).toBe('Service worker class.');
    expect(byQName.get('WorkerService')?.exported).toBe(true);

    expect(byQName.get('WorkerService.normalize')?.kind).toBe('method');
    expect(byQName.get('WorkerService.normalize')?.signature).toContain('@staticmethod');
    expect(byQName.get('WorkerService.create')?.signature).toContain('@classmethod');
    expect(byQName.get('WorkerService.run')?.parentQualifiedName).toBe('WorkerService');

    expect(result.imports).toEqual([
      expect.objectContaining({
        specifier: 'os',
        isNamespace: true,
        importedNames: ['os'],
      }),
      expect.objectContaining({
        specifier: 'pkg.utils',
        isNamespace: true,
        importedNames: ['utils'],
      }),
      expect.objectContaining({
        specifier: '..core',
        relativeLevel: 2,
        importedNames: ['BaseService'],
      }),
      expect.objectContaining({
        specifier: '.helpers',
        relativeLevel: 1,
        importedNames: ['format_id as fmt'],
      }),
    ]);

    expect(result.heritage).toEqual([
      expect.objectContaining({
        subClassQualifiedName: 'WorkerService',
        superName: 'BaseService',
        kind: 'EXTENDS',
      }),
    ]);

    expect(result.calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          callerQualifiedName: '_private_helper',
          calleeName: 'fmt',
        }),
        expect.objectContaining({
          callerQualifiedName: 'WorkerService.run',
          receiver: 'super',
          calleeName: 'run',
        }),
        expect.objectContaining({
          callerQualifiedName: 'WorkerService.run',
          receiver: 'self',
          calleeName: 'normalize',
        }),
        expect.objectContaining({
          callerQualifiedName: 'WorkerService.run',
          receiver: 'utils',
          calleeName: 'emit',
        }),
        expect.objectContaining({
          callerQualifiedName: '<module>',
          calleeName: 'compute_score',
        }),
      ]),
    );
  });
});
