import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { SupportedLanguage } from '../types/graph.js';
import { loadRootGitignore } from './gitignore.js';
import {
  compareDeterministic,
  computeSha256,
  countLines,
  inferLanguageFromPath,
  isTestFile,
  normalizeRelativePosix,
} from './pathUtils.js';

/**
 * Thông tin một tệp mã nguồn hợp lệ thu được sau bước quét repository.
 */
export interface ScannedFile {
  /** Đường dẫn tương đối tính từ `rootDir`, luôn chuẩn hóa POSIX `/`. */
  filePath: string;
  /** Đường dẫn tuyệt đối trên hệ thống tệp để đọc nội dung / snippet. */
  absPath: string;
  language: SupportedLanguage;
  contentHash: string;
  sourceCode: string;
  loc: number;
}

/**
 * Tùy chọn cấu hình cho bộ quét tệp mã nguồn `scanRepository`.
 */
export interface ScanRepositoryOptions {
  maxFiles?: number;
  includeTests?: boolean;
}

/**
 * Danh sách thư mục build/vendor mặc định luôn bỏ qua để bảo vệ hiệu năng quét.
 */
const DEFAULT_IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.codeatlas',
  '__pycache__',
  '.venv',
  'venv',
  '.next',
  'coverage',
]);

/**
 * Kiểm tra tên tệp có thuộc nhóm artifact sinh tự động không cần phân tích AST.
 */
function isIgnoredGeneratedFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.min.js') || lower.endsWith('.d.ts');
}

/**
 * Quét đệ quy thư mục `rootDir`, lọc tệp theo quy tắc ignore + `.gitignore`,
 * chuẩn hóa toàn bộ `filePath` sang POSIX `/` và tính SHA-256 `contentHash`.
 */
export async function scanRepository(
  rootDir: string,
  options: ScanRepositoryOptions = {},
): Promise<ScannedFile[]> {
  const resolvedRoot = path.resolve(rootDir);
  let rootStat;
  try {
    rootStat = await fs.stat(resolvedRoot);
  } catch (err: unknown) {
    throw new Error(`Không thể truy cập thư mục nguồn "${resolvedRoot}": ${(err as Error).message}`);
  }

  if (!rootStat.isDirectory()) {
    throw new Error(`Đường dẫn "${resolvedRoot}" không phải là thư mục hợp lệ.`);
  }

  const maxFiles = options.maxFiles;
  if (maxFiles !== undefined && maxFiles <= 0) {
    return [];
  }

  const includeTests = options.includeTests ?? true;
  const gitignore = await loadRootGitignore(resolvedRoot);
  const results: ScannedFile[] = [];

  async function walkDir(currentDir: string): Promise<void> {
    if (maxFiles !== undefined && results.length >= maxFiles) {
      return;
    }

    let entries: Dirent[];
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch (err: unknown) {
      throw new Error(`Không thể đọc thư mục "${currentDir}": ${(err as Error).message}`);
    }

    // Sắp xếp cố định theo tên trước khi duyệt để thứ tự kết quả không phụ thuộc OS/filesystem.
    entries.sort((a, b) => compareDeterministic(a.name, b.name));

    for (const entry of entries) {
      if (maxFiles !== undefined && results.length >= maxFiles) {
        return;
      }

      // Bỏ qua symlink nhằm tránh vòng lặp vô hạn (đặc biệt junction trên Windows).
      if (entry.isSymbolicLink()) {
        continue;
      }

      const absPath = path.join(currentDir, entry.name);
      const relPosix = normalizeRelativePosix(resolvedRoot, absPath);

      if (entry.isDirectory()) {
        if (DEFAULT_IGNORED_DIRS.has(entry.name) || gitignore.ignores(relPosix, true)) {
          continue;
        }
        await walkDir(absPath);
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      if (isIgnoredGeneratedFile(entry.name) || gitignore.ignores(relPosix, false)) {
        continue;
      }

      const language = inferLanguageFromPath(entry.name);
      if (!language) {
        continue;
      }

      if (!includeTests && isTestFile(relPosix)) {
        continue;
      }

      let sourceCode: string;
      try {
        sourceCode = await fs.readFile(absPath, 'utf8');
      } catch (err: unknown) {
        throw new Error(`Không thể đọc tệp mã nguồn "${absPath}": ${(err as Error).message}`);
      }

      results.push({
        filePath: relPosix,
        absPath,
        language,
        contentHash: computeSha256(sourceCode),
        sourceCode,
        loc: countLines(sourceCode),
      });
    }
  }

  await walkDir(resolvedRoot);
  results.sort((a, b) => compareDeterministic(a.filePath, b.filePath));
  return maxFiles !== undefined ? results.slice(0, maxFiles) : results;
}
