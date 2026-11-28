import { createRequire } from 'node:module';
import ParserModule from 'web-tree-sitter';
import type ParserNamespace from 'web-tree-sitter';

export type TreeSitterParser = ParserNamespace;
export type TreeSitterLanguage = ParserNamespace.Language;
export type TreeSitterNode = ParserNamespace.SyntaxNode;
export type TreeSitterTree = ParserNamespace.Tree;

export type GrammarKind = 'typescript' | 'tsx' | 'javascript' | 'python';

const GRAMMAR_SPECIFIERS: Readonly<Record<GrammarKind, string>> = {
  typescript: 'tree-sitter-wasms/out/tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-wasms/out/tree-sitter-tsx.wasm',
  javascript: 'tree-sitter-wasms/out/tree-sitter-javascript.wasm',
  python: 'tree-sitter-wasms/out/tree-sitter-python.wasm',
};

/**
 * Neo `createRequire` ngay tại `packages/core/src/parsers/` để `pnpm` strict `node_modules`
 * luôn tìm đúng đường dẫn tuyệt đối tới các tệp `.wasm` của `web-tree-sitter` và `tree-sitter-wasms`.
 */
const requireFromCore = createRequire(import.meta.url);

/**
 * Chuẩn hóa export của `web-tree-sitter@0.24.7`: trên Node ESM `import ParserModule from 'web-tree-sitter'`
 * có thể bọc `Parser` ở `.default` tùy theo loader (`tsx`, `vitest`, hoặc Node thuần).
 */
function resolveParserCtor(): typeof ParserNamespace {
  const candidate = ParserModule as unknown as {
    init?: unknown;
    default?: typeof ParserNamespace;
  };
  if (typeof candidate.init === 'function') {
    return ParserModule;
  }
  if (candidate.default && typeof candidate.default.init === 'function') {
    return candidate.default;
  }
  throw new Error('Không thể xác định constructor Parser từ package web-tree-sitter.');
}

let initPromise: Promise<void> | null = null;
const languageCache = new Map<GrammarKind, Promise<TreeSitterLanguage>>();

/**
 * Khởi tạo runtime WASM của `web-tree-sitter` đúng một lần (singleton promise guard).
 * Không bao giờ dùng `import(absWindowsPath)` vì Node 24 từ chối đường dẫn `C:\...` trong ESM.
 */
export async function ensureTreeSitterInitialized(): Promise<typeof ParserNamespace> {
  const ParserCtor = resolveParserCtor();
  if (!initPromise) {
    let wtsWasmPath: string;
    try {
      wtsWasmPath = requireFromCore.resolve('web-tree-sitter/tree-sitter.wasm');
    } catch (err: unknown) {
      throw new Error(
        `Không tìm thấy web-tree-sitter/tree-sitter.wasm từ @codeatlas/core: ${(err as Error).message}`,
      );
    }

    initPromise = ParserCtor.init({
      locateFile: () => wtsWasmPath,
    }).catch((err: unknown) => {
      // Cho phép thử lại nếu lần khởi tạo đầu tiên gặp lỗi I/O hoặc WASM.
      initPromise = null;
      throw err;
    });
  }

  await initPromise;
  return ParserCtor;
}

/**
 * Nạp và cache grammar WASM tương ứng theo ngôn ngữ.
 * Luôn đợi `ensureTreeSitterInitialized()` hoàn tất trước vì `Parser.Language` chỉ được gắn sau `Parser.init()`.
 */
export async function loadTreeSitterLanguage(grammar: GrammarKind): Promise<TreeSitterLanguage> {
  const cached = languageCache.get(grammar);
  if (cached) {
    return cached;
  }

  const loadPromise = (async () => {
    const ParserCtor = await ensureTreeSitterInitialized();
    const specifier = GRAMMAR_SPECIFIERS[grammar];
    let wasmPath: string;
    try {
      wasmPath = requireFromCore.resolve(specifier);
    } catch (err: unknown) {
      throw new Error(`Không tìm thấy grammar WASM "${specifier}": ${(err as Error).message}`);
    }
    return ParserCtor.Language.load(wasmPath);
  })().catch((err: unknown) => {
    languageCache.delete(grammar);
    throw err;
  });

  languageCache.set(grammar, loadPromise);
  return loadPromise;
}

/**
 * Phân tích văn bản mã nguồn thành Tree-sitter AST và giải phóng bộ nhớ WASM ngay sau khi callback kết thúc.
 * Việc tạo/xóa `Parser` và `Tree` cục bộ giúp `parseFile` an toàn khi chạy song song (`Promise.all`)
 * và tránh rò rỉ bộ nhớ trên WASM heap khi lập chỉ mục repo lớn.
 */
export async function withParsedTree<T>(
  grammar: GrammarKind,
  sourceCode: string,
  visitor: (rootNode: TreeSitterNode) => T,
): Promise<T> {
  const [ParserCtor, language] = await Promise.all([
    ensureTreeSitterInitialized(),
    loadTreeSitterLanguage(grammar),
  ]);

  const parser = new ParserCtor();
  parser.setLanguage(language);
  const tree = parser.parse(sourceCode);
  try {
    return visitor(tree.rootNode);
  } finally {
    tree.delete();
    parser.delete();
  }
}
