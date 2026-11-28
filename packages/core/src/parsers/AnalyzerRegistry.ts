import type { SupportedLanguage } from '../types/graph.js';
import type { LanguageAnalyzer } from '../types/parser.js';
import { normalizeExtension } from './pathUtils.js';
import { PythonAnalyzer } from './PythonAnalyzer.js';
import { TypeScriptAnalyzer } from './TypeScriptAnalyzer.js';

const JS_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs']);

/**
 * Trung tâm quản lý các `LanguageAnalyzer` theo phần mở rộng tệp và ngôn ngữ.
 * Hỗ trợ đăng ký analyzer tùy biến và khởi tạo WASM một lần an toàn cho toàn bộ bộ phân tích.
 */
export class AnalyzerRegistry {
  private readonly byExtension = new Map<string, LanguageAnalyzer>();
  private readonly byLanguage = new Map<SupportedLanguage, LanguageAnalyzer>();
  private readonly analyzers = new Set<LanguageAnalyzer>();

  register(analyzer: LanguageAnalyzer): void {
    this.analyzers.add(analyzer);
    this.byLanguage.set(analyzer.language, analyzer);

    let handlesJs = false;
    for (const rawExt of analyzer.extensions) {
      const ext = normalizeExtension(rawExt);
      if (ext) {
        this.byExtension.set(ext, analyzer);
        if (JS_EXTENSIONS.has(ext)) {
          handlesJs = true;
        }
      }
    }

    // TypeScriptAnalyzer hỗ trợ cả JS/JSX; đăng ký fallback cho `'javascript'` nếu chưa có analyzer JS riêng.
    if (handlesJs && !this.byLanguage.has('javascript')) {
      this.byLanguage.set('javascript', analyzer);
    }
  }

  getForExtension(ext: string): LanguageAnalyzer | undefined {
    const normalized = normalizeExtension(ext);
    if (!normalized) {
      return undefined;
    }
    return this.byExtension.get(normalized);
  }

  getForLanguage(language: SupportedLanguage): LanguageAnalyzer | undefined {
    return this.byLanguage.get(language);
  }

  async initAll(): Promise<void> {
    await Promise.all(Array.from(this.analyzers, (analyzer) => analyzer.init()));
  }
}

/**
 * Tạo registry mặc định với đầy đủ `TypeScriptAnalyzer` (TS/TSX/JS/JSX) và `PythonAnalyzer` (PY).
 */
export function createDefaultRegistry(): AnalyzerRegistry {
  const registry = new AnalyzerRegistry();
  registry.register(new TypeScriptAnalyzer());
  registry.register(new PythonAnalyzer());
  return registry;
}
