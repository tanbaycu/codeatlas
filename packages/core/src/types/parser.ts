import type { NodeKind, SourceRange, SupportedLanguage } from './graph.js';

/**
 * Biểu diễn câu lệnh import hoặc re-export thô trích xuất từ AST trước bước resolve đường dẫn.
 */
export interface RawImport {
  specifier: string;
  importedNames: string[];
  isDefault?: boolean;
  isNamespace?: boolean;
  isTypeOnly?: boolean;
  isDynamic?: boolean;
  isReExport?: boolean;
  /** Số cấp dấu chấm cho relative import trong Python ('.' = 1, '..' = 2). */
  relativeLevel?: number;
  line: number;
  range?: SourceRange;
}

/**
 * Lời gọi hàm hoặc phương thức trích xuất ở mức AST trước khi gắn cạnh CALLS.
 */
export interface RawCall {
  callerQualifiedName: string;
  calleeName: string;
  receiver?: string;
  line: number;
  range?: SourceRange;
}

/**
 * Quan hệ kế thừa lớp hoặc triển khai interface ở mức AST.
 */
export interface RawHeritage {
  subClassQualifiedName: string;
  superName: string;
  kind: 'EXTENDS' | 'IMPLEMENTS';
  line: number;
  range?: SourceRange;
}

/**
 * Symbol cấp hàm, lớp, phương thức, interface, type hoặc biến được trích xuất từ một tệp.
 */
export interface ParsedSymbol {
  kind: Exclude<NodeKind, 'file'>;
  name: string;
  qualifiedName: string;
  parentQualifiedName?: string;
  range: SourceRange;
  exported?: boolean;
  signature?: string;
  docComment?: string;
  complexity?: number;
  loc?: number;
}

/**
 * Kết quả phân tích chuẩn hóa của một tệp đơn lẻ trả về bởi LanguageAnalyzer.
 */
export interface ParsedFileResult {
  /** Đường dẫn tương đối chuẩn hóa POSIX `/` tính từ repository root. */
  filePath: string;
  language: SupportedLanguage;
  contentHash: string;
  loc: number;
  symbols: ParsedSymbol[];
  imports: RawImport[];
  calls: RawCall[];
  heritage: RawHeritage[];
  parseErrors?: number;
}

/**
 * Giao diện hợp đồng chung cho mọi bộ phân tích cú pháp theo ngôn ngữ (Wave 2 parsers).
 */
export interface LanguageAnalyzer {
  readonly id: string;
  readonly language: SupportedLanguage;
  readonly extensions: readonly string[];
  init(): Promise<void>;
  parseFile(
    filePath: string,
    sourceCode: string,
    contentHash: string,
  ): Promise<ParsedFileResult>;
}
