import { createHash } from 'node:crypto';
import path from 'node:path';
import type { SupportedLanguage } from '../types/graph.js';

/**
 * Bản đồ phần mở rộng tệp sang ngôn ngữ được CodeAtlas hỗ trợ phân tích AST.
 */
const EXTENSION_TO_LANGUAGE: Readonly<Record<string, SupportedLanguage>> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
};

/**
 * Chuẩn hóa đường dẫn sang định dạng POSIX dùng dấu `/`.
 * Trên Windows `path.relative` trả về dấu `\`, nên mọi đường dẫn lưu vào graph
 * đều phải quy đổi về `/` để tạo ID tất định và tương thích đa nền tảng.
 */
export function toPosixPath(inputPath: string): string {
  const replaced = inputPath.replace(/\\/g, '/').replace(/\/+/g, '/');
  if (replaced.length > 1 && replaced.endsWith('/')) {
    return replaced.slice(0, -1);
  }
  return replaced.startsWith('./') ? replaced.slice(2) : replaced;
}

/**
 * Tính đường dẫn tương đối chuẩn POSIX `/` từ `rootDir` tới `absPath`.
 */
export function normalizeRelativePosix(rootDir: string, absPath: string): string {
  const rel = path.relative(rootDir, absPath);
  return toPosixPath(rel);
}

/**
 * Chuẩn hóa tên phần mở rộng về dạng chữ thường có dấu chấm đứng đầu (vd: `.ts`).
 */
export function normalizeExtension(extOrPath: string): string {
  const trimmed = extOrPath.trim().toLowerCase();
  if (!trimmed) {
    return '';
  }
  const base = trimmed.includes('/') || trimmed.includes('\\')
    ? path.posix.extname(toPosixPath(trimmed))
    : trimmed;
  if (!base) {
    return '';
  }
  return base.startsWith('.') ? base : `.${base}`;
}

/**
 * Xác định ngôn ngữ nguồn dựa trên phần mở rộng hoặc đường dẫn tệp.
 */
export function inferLanguageFromPath(filePathOrExt: string): SupportedLanguage | undefined {
  const ext = filePathOrExt.startsWith('.') && !filePathOrExt.includes('/') && !filePathOrExt.includes('\\')
    ? filePathOrExt.toLowerCase()
    : path.posix.extname(toPosixPath(filePathOrExt)).toLowerCase();
  return EXTENSION_TO_LANGUAGE[ext];
}

/**
 * Tính mã băm SHA-256 dạng hex cho nội dung mã nguồn để phục vụ incremental cache.
 */
export function computeSha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Đếm số dòng mã nguồn nhất quán, loại bỏ dòng trống cuối do trailing newline gây ra.
 */
export function countLines(sourceCode: string): number {
  if (sourceCode.length === 0) {
    return 0;
  }
  const lines = sourceCode.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    return lines.length - 1;
  }
  return lines.length;
}

/**
 * Kiểm tra đường dẫn tương đối POSIX có phải tệp kiểm thử hay không.
 * Hỗ trợ quy ước JS/TS (`*.test.*`, `*.spec.*`, `/tests/`, `/__tests__/`) và Python (`test_*.py`, `*_test.py`).
 */
export function isTestFile(posixRelPath: string): boolean {
  const normalized = toPosixPath(posixRelPath).toLowerCase();
  if (
    normalized.startsWith('tests/') ||
    normalized.includes('/tests/') ||
    normalized.startsWith('__tests__/') ||
    normalized.includes('/__tests__/')
  ) {
    return true;
  }

  const baseName = path.posix.basename(normalized);
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(baseName)) {
    return true;
  }
  if (/^test_.*\.py$/.test(baseName) || /_test\.py$/.test(baseName)) {
    return true;
  }
  return false;
}

/**
 * So sánh chuỗi theo mã UTF-16 thuần để kết quả sắp xếp tất định giữa mọi locale hệ điều hành.
 */
export function compareDeterministic(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}
