import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

/**
 * Biểu thức chính quy nghiêm ngặt chỉ chấp nhận URL HTTPS trỏ tới repository công khai trên GitHub.
 * Chặn giao thức file/ssh/http, query string, fragment và chuỗi chèn lệnh shell.
 */
export const GITHUB_REPO_URL_REGEX =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;

const SAFE_BRANCH_REGEX = /^[A-Za-z0-9._/-]+$/;
const DEFAULT_CACHE_RELATIVE_DIR = join('.codeatlas', 'repos');

/** Thông tin repository GitHub đã được kiểm chứng hợp lệ. */
export interface ValidatedGitHubRepo {
  owner: string;
  repo: string;
  cleanUrl: string;
  canonicalUrl: string;
}

/** Tùy chọn clone / làm mới repository GitHub vào thư mục cache cô lập. */
export interface PrepareGitHubRepoOptions {
  repoUrl: string;
  branch?: string;
  forceReindex?: boolean;
}

/** Kết quả chuẩn bị mã nguồn GitHub cục bộ sẵn sàng cho `scanRepository`. */
export interface PreparedGitHubRepo extends ValidatedGitHubRepo {
  localPath: string;
  branch: string;
  commitSha: string;
  reusedCheckout: boolean;
}

/** Lỗi nghiệp vụ rõ ràng phát sinh khi xác thực hoặc clone repository GitHub. */
export class GitHubSourceError extends Error {
  public readonly code: string;
  public readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'GitHubSourceError';
    this.code = code;
    this.details = details;
  }
}

/**
 * Quản lý việc kiểm chứng URL và clone nông (`--depth 1`) các repository GitHub
 * vào thư mục cache tách biệt hoàn toàn với git workspace hiện tại.
 */
export class GitHubSourceManager {
  public readonly cacheDir: string;

  constructor(options?: { cacheDir?: string }) {
    this.cacheDir = resolve(
      options?.cacheDir ?? resolve(process.cwd(), DEFAULT_CACHE_RELATIVE_DIR),
    );
  }

  /** Kiểm tra nhanh xem chuỗi mục tiêu có phải URL HTTPS GitHub hợp lệ hay không. */
  public static isGitHubUrl(input: string): boolean {
    try {
      GitHubSourceManager.validateRepoUrl(input);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Kiểm chứng URL GitHub theo whitelist regex và chặn các segment đặc biệt (`.`, `..`).
   */
  public static validateRepoUrl(rawUrl: string): ValidatedGitHubRepo {
    const trimmed = rawUrl.trim();
    const match = GITHUB_REPO_URL_REGEX.exec(trimmed);
    if (!match) {
      throw new GitHubSourceError(
        'INVALID_GITHUB_URL',
        'Invalid GitHub repository URL. Expected https://github.com/<owner>/<repo>.',
        { repoUrl: rawUrl },
      );
    }

    const owner = match[1];
    const repo = match[2];
    if (
      !owner ||
      !repo ||
      owner === '.' ||
      owner === '..' ||
      repo === '.' ||
      repo === '..'
    ) {
      throw new GitHubSourceError(
        'INVALID_GITHUB_URL',
        'Invalid GitHub owner or repository name.',
        { repoUrl: rawUrl },
      );
    }

    const canonicalUrl = `https://github.com/${owner}/${repo}`;
    return {
      owner,
      repo,
      canonicalUrl,
      cleanUrl: `${canonicalUrl}.git`,
    };
  }

  /** Kiểm chứng tên nhánh git để ngăn tham số dạng option injection (`--...`). */
  public static validateBranchName(branch: string): string {
    const trimmed = branch.trim();
    if (
      !trimmed ||
      trimmed.startsWith('-') ||
      trimmed.startsWith('/') ||
      trimmed.endsWith('/') ||
      trimmed.endsWith('.lock') ||
      trimmed.includes('..') ||
      trimmed.includes('@{') ||
      !SAFE_BRANCH_REGEX.test(trimmed)
    ) {
      throw new GitHubSourceError(
        'INVALID_BRANCH',
        `Invalid git branch name: ${branch}`,
        { branch },
      );
    }
    return trimmed;
  }

  /**
   * Chuẩn bị bản sao cục bộ nông của repository GitHub trong `<cacheDir>/<owner>__<repo>`.
   * Tuyệt đối dùng `spawnSync('git', args, { shell: false })` để tránh command injection.
   */
  public prepareRepository(options: PrepareGitHubRepoOptions): PreparedGitHubRepo {
    const validated = GitHubSourceManager.validateRepoUrl(options.repoUrl);
    const requestedBranch = options.branch
      ? GitHubSourceManager.validateBranchName(options.branch)
      : undefined;

    mkdirSync(this.cacheDir, { recursive: true });
    const destDir = resolve(this.cacheDir, `${validated.owner}__${validated.repo}`);
    const rel = relative(this.cacheDir, destDir);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      throw new GitHubSourceError(
        'INVALID_CACHE_PATH',
        'Resolved cache destination escaped cache directory.',
      );
    }

    const hasExistingGit = existsSync(join(destDir, '.git'));
    let reusedCheckout = false;

    if (hasExistingGit && !options.forceReindex) {
      const currentBranch = this.readCurrentBranch(destDir);
      if (!requestedBranch || currentBranch === requestedBranch) {
        reusedCheckout = true;
      } else {
        this.refreshOrReclone(destDir, validated.cleanUrl, requestedBranch);
      }
    } else if (hasExistingGit && options.forceReindex) {
      this.refreshOrReclone(destDir, validated.cleanUrl, requestedBranch);
    } else {
      if (existsSync(destDir)) {
        rmSync(destDir, { recursive: true, force: true });
      }
      this.cloneShallow(validated.cleanUrl, destDir, requestedBranch);
    }

    const commitSha = this.runGit(destDir, ['rev-parse', 'HEAD'], 'GIT_REV_PARSE_FAILED').trim();
    const branch = requestedBranch ?? this.readCurrentBranch(destDir);

    return {
      ...validated,
      localPath: destDir,
      branch,
      commitSha,
      reusedCheckout,
    };
  }

  private refreshOrReclone(destDir: string, cleanUrl: string, branch?: string): void {
    const fetchArgs = branch
      ? ['-C', destDir, 'fetch', '--depth', '1', 'origin', '--', branch]
      : ['-C', destDir, 'fetch', '--depth', '1', 'origin'];
    const fetchResult = this.execGit(fetchArgs);
    if (fetchResult.status === 0) {
      const resetResult = this.execGit(['-C', destDir, 'reset', '--hard', 'FETCH_HEAD']);
      if (resetResult.status === 0) {
        return;
      }
    }

    // Nếu nhánh đổi hoặc cache hỏng, dọn riêng thư mục trong cacheDir và clone mới hoàn toàn.
    rmSync(destDir, { recursive: true, force: true });
    this.cloneShallow(cleanUrl, destDir, branch);
  }

  private cloneShallow(cleanUrl: string, destDir: string, branch?: string): void {
    const args = [
      'clone',
      '--depth',
      '1',
      '--single-branch',
      ...(branch ? ['--branch', branch] : []),
      '--',
      cleanUrl,
      destDir,
    ];

    const result = this.execGit(args);
    if (result.error || result.status !== 0) {
      if (existsSync(destDir)) {
        rmSync(destDir, { recursive: true, force: true });
      }

      if (result.error) {
        throw new GitHubSourceError(
          'GIT_NOT_AVAILABLE',
          `Failed to execute git CLI: ${result.error.message}`,
          { cause: result.error.message },
        );
      }

      throw new GitHubSourceError(
        'GIT_CLONE_FAILED',
        `Git clone failed for ${cleanUrl}: ${result.stderr.trim() || `exit code ${result.status}`}`,
        {
          repoUrl: cleanUrl,
          branch,
          status: result.status,
          stderr: result.stderr.trim(),
        },
      );
    }
  }

  private readCurrentBranch(repoDir: string): string {
    const result = this.execGit(['-C', repoDir, 'rev-parse', '--abbrev-ref', 'HEAD']);
    if (result.status !== 0) {
      return 'HEAD';
    }
    return result.stdout.trim() || 'HEAD';
  }

  private runGit(repoDir: string, args: string[], errorCode: string): string {
    const result = this.execGit(['-C', repoDir, ...args]);
    if (result.error || result.status !== 0) {
      throw new GitHubSourceError(
        errorCode,
        `Git command failed (${args.join(' ')}): ${
          result.error?.message ?? result.stderr.trim()
        }`,
      );
    }
    return result.stdout;
  }

  private execGit(args: string[]) {
    return spawnSync('git', args, {
      encoding: 'utf8',
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
      },
    });
  }
}
