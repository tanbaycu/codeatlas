import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { scanRepository, type ScannedFile } from '../parsers/index.js';
import type { IncrementalChangeSet, IncrementalDiffMode } from '../types/index.js';

const COMMIT_SHA_REGEX = /^[0-9a-fA-F]{7,64}$/;

/** Kết quả kiểm tra thư mục cục bộ có phải Git worktree độc lập của chính nó hay không. */
export interface OwnGitRepoInfo {
  isOwnGit: boolean;
  realRoot: string;
  headCommitSha?: string;
  branch?: string;
}

/** Tùy chọn phát hiện tập tệp thay đổi giữa hai lần lập chỉ mục. */
export interface DetectChangesOptions {
  rootDir: string;
  previousFileHashes: Map<string, string>;
  previousCommitSha?: string;
  mode?: 'auto' | 'git-diff' | 'hash-diff';
  includeTests?: boolean;
  maxFiles?: number;
}

/** Kết quả phát hiện chênh lệch kèm danh sách tệp nguồn hiện có từ `scanRepository`. */
export interface DetectChangesResult {
  changeSet: IncrementalChangeSet;
  scannedFiles: ScannedFile[];
  scannedByPath: Map<string, ScannedFile>;
  isOwnGitRepo: boolean;
  headCommitSha?: string;
  branch?: string;
}

function normalizePathForComparison(rawPath: string): string {
  const posix = rawPath.replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? posix.toLowerCase() : posix;
}

function runGitReadOnly(cwd: string, args: string[]) {
  return spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
    },
  });
}

/**
 * Kiểm tra chặt chẽ `rootDir` có phải root của chính một Git repository hay không.
 *
 * Lưu ý quan trọng trên Windows: nếu `rootDir` là thư mục con/fixture nằm bên trong một repo cha
 * hoặc thư mục người dùng có `.git`, `git rev-parse --show-toplevel` sẽ trả về repo cha.
 * So sánh `realpathSync` giữa `topLevel` và `rootDir` để chặn nhầm lẫn lịch sử git của thư mục cha.
 */
export function inspectOwnGitRepository(rootDir: string): OwnGitRepoInfo {
  const realRoot = realpathSync(resolve(rootDir));
  const topRes = runGitReadOnly(realRoot, ['rev-parse', '--show-toplevel']);
  if (topRes.error || topRes.status !== 0) {
    return { isOwnGit: false, realRoot };
  }

  const rawTop = topRes.stdout.trim();
  if (!rawTop) {
    return { isOwnGit: false, realRoot };
  }

  let realTop: string;
  try {
    realTop = realpathSync(resolve(rawTop));
  } catch {
    return { isOwnGit: false, realRoot };
  }

  if (normalizePathForComparison(realTop) !== normalizePathForComparison(realRoot)) {
    return { isOwnGit: false, realRoot };
  }

  const headRes = runGitReadOnly(realRoot, ['rev-parse', 'HEAD']);
  const headCommitSha =
    !headRes.error && headRes.status === 0 && COMMIT_SHA_REGEX.test(headRes.stdout.trim())
      ? headRes.stdout.trim()
      : undefined;

  const branchRes = runGitReadOnly(realRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch =
    !branchRes.error && branchRes.status === 0 ? branchRes.stdout.trim() || undefined : undefined;

  return {
    isOwnGit: true,
    realRoot,
    headCommitSha,
    branch,
  };
}

function normalizeGitRelPath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^\.\//, '');
}

function collectGitDiffAndStatusPaths(
  realRoot: string,
  baseCommitSha: string,
): { valid: boolean; touchedPaths: Set<string> } {
  if (!COMMIT_SHA_REGEX.test(baseCommitSha)) {
    return { valid: false, touchedPaths: new Set() };
  }

  const verifyCommit = runGitReadOnly(realRoot, ['cat-file', '-e', `${baseCommitSha}^{commit}`]);
  if (verifyCommit.error || verifyCommit.status !== 0) {
    return { valid: false, touchedPaths: new Set() };
  }

  const touchedPaths = new Set<string>();

  // 1. Lấy danh sách tệp thay đổi giữa commit đã index trước đó và HEAD hiện tại.
  const diffRes = runGitReadOnly(realRoot, [
    '-c',
    'core.quotepath=false',
    'diff',
    '--name-status',
    '--no-renames',
    '-z',
    `${baseCommitSha}..HEAD`,
  ]);
  if (diffRes.error || diffRes.status !== 0) {
    return { valid: false, touchedPaths: new Set() };
  }

  const diffTokens = diffRes.stdout.split('\0').filter((token) => token.length > 0);
  for (let i = 0; i + 1 < diffTokens.length; i += 2) {
    const filePath = normalizeGitRelPath(diffTokens[i + 1]!);
    if (filePath) {
      touchedPaths.add(filePath);
    }
  }

  // 2. Bổ sung các thay đổi chưa commit trong working tree / staging area / untracked files.
  const statusRes = runGitReadOnly(realRoot, [
    '-c',
    'core.quotepath=false',
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
  ]);
  if (statusRes.error || statusRes.status !== 0) {
    return { valid: false, touchedPaths: new Set() };
  }

  const statusEntries = statusRes.stdout.split('\0');
  for (let i = 0; i < statusEntries.length; i++) {
    const entry = statusEntries[i];
    if (!entry || entry.length < 4) {
      continue;
    }
    const xy = entry.slice(0, 2);
    const pathPart = normalizeGitRelPath(entry.slice(3));
    if (pathPart) {
      touchedPaths.add(pathPart);
    }
    // Với porcelain -z bản ghi rename (`R` / `C`), phần tử kế tiếp chứa đường dẫn cũ.
    if ((xy[0] === 'R' || xy[0] === 'C') && i + 1 < statusEntries.length) {
      const oldPath = normalizeGitRelPath(statusEntries[i + 1] ?? '');
      if (oldPath) {
        touchedPaths.add(oldPath);
      }
      i++;
    }
  }

  return { valid: true, touchedPaths };
}

/**
 * Phát hiện tập tệp thêm/sửa/xóa/giữ nguyên phục vụ cập nhật đồ thị gia tăng (`IncrementalUpdater`).
 * Tự động dùng `git-diff` khi `rootDir` là Git repository độc lập có `previousCommitSha` hợp lệ,
 * ngược lại đối chiếu `SHA-256 contentHash` từng tệp (`hash-diff` hoặc `full`).
 */
export async function detectChanges(
  options: DetectChangesOptions,
): Promise<DetectChangesResult> {
  const gitInfo = inspectOwnGitRepository(options.rootDir);
  const scannedFiles = await scanRepository(gitInfo.realRoot, {
    includeTests: options.includeTests ?? true,
    maxFiles: options.maxFiles,
  });

  const scannedByPath = new Map<string, ScannedFile>();
  for (const file of scannedFiles) {
    scannedByPath.set(file.filePath, file);
  }

  // Chưa có lịch sử tệp nào trong DB -> bắt buộc lập chỉ mục đầy đủ (`full`).
  if (options.previousFileHashes.size === 0 && !options.previousCommitSha) {
    const added = scannedFiles.map((f) => f.filePath);
    return {
      changeSet: {
        mode: 'full',
        added,
        modified: [],
        deleted: [],
        unchanged: [],
        headCommitSha: gitInfo.headCommitSha,
      },
      scannedFiles,
      scannedByPath,
      isOwnGitRepo: gitInfo.isOwnGit,
      headCommitSha: gitInfo.headCommitSha,
      branch: gitInfo.branch,
    };
  }

  const requestedMode = options.mode ?? 'auto';
  const canTryGitDiff =
    requestedMode !== 'hash-diff' &&
    gitInfo.isOwnGit &&
    Boolean(options.previousCommitSha);

  let mode: IncrementalDiffMode = 'hash-diff';
  let gitTouched: Set<string> | null = null;

  if (canTryGitDiff && options.previousCommitSha) {
    const gitDelta = collectGitDiffAndStatusPaths(
      gitInfo.realRoot,
      options.previousCommitSha,
    );
    if (gitDelta.valid) {
      mode = 'git-diff';
      gitTouched = gitDelta.touchedPaths;
    }
  }

  const added: string[] = [];
  const modified: string[] = [];
  const unchanged: string[] = [];
  const deleted: string[] = [];

  for (const file of scannedFiles) {
    const prevHash = options.previousFileHashes.get(file.filePath);
    if (prevHash === undefined) {
      added.push(file.filePath);
      continue;
    }

    if (mode === 'git-diff' && gitTouched !== null) {
      if (gitTouched.has(file.filePath) || prevHash !== file.contentHash) {
        modified.push(file.filePath);
      } else {
        unchanged.push(file.filePath);
      }
    } else if (prevHash !== file.contentHash) {
      modified.push(file.filePath);
    } else {
      unchanged.push(file.filePath);
    }
  }

  for (const oldPath of options.previousFileHashes.keys()) {
    if (!scannedByPath.has(oldPath)) {
      deleted.push(oldPath);
    }
  }

  added.sort();
  modified.sort();
  deleted.sort();
  unchanged.sort();

  return {
    changeSet: {
      mode,
      added,
      modified,
      deleted,
      unchanged,
      ...(mode === 'git-diff' && options.previousCommitSha
        ? { baseCommitSha: options.previousCommitSha }
        : {}),
      ...(gitInfo.headCommitSha ? { headCommitSha: gitInfo.headCommitSha } : {}),
    },
    scannedFiles,
    scannedByPath,
    isOwnGitRepo: gitInfo.isOwnGit,
    headCommitSha: gitInfo.headCommitSha,
    branch: gitInfo.branch,
  };
}
