import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SKIPPED_COPY_DIRS = new Set([
  '.git',
  'node_modules',
  '.codeatlas',
  'dist',
  'build',
  '__pycache__',
  '.venv',
  'venv',
]);

const GIT_AUTHOR_FLAGS = [
  '-c',
  'user.name=CodeAtlas Benchmark',
  '-c',
  'user.email=benchmark@codeatlas.local',
  '-c',
  'commit.gpgsign=false',
] as const;

/** Chuẩn hóa đường dẫn thực để so sánh trên Windows (không phân biệt hoa/thường và backslash). */
function normalizeFsIdentity(targetPath: string): string {
  const resolved = realpathSync(resolve(targetPath)).replace(/\\/g, '/');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Rào chắn an toàn bắt buộc: chỉ cho phép thực thi các thao tác `git init` / `git commit`
 * trên thư mục tạm nằm hoàn toàn bên trong `os.tmpdir()`, tuyệt đối không chạm workspace chính.
 */
export function assertInsideOsTempDir(targetDir: string): void {
  const realTemp = normalizeFsIdentity(tmpdir()).replace(/\/+$/, '');
  const realTarget = normalizeFsIdentity(targetDir).replace(/\/+$/, '');
  if (realTarget !== realTemp && !realTarget.startsWith(`${realTemp}/`)) {
    throw new Error(
      `Refusing git mutation outside os.tmpdir(): ${targetDir}`,
    );
  }
}

/** Thực thi lệnh git an toàn với `shell: false` và trả về stdout/stderr. */
export function runGitCommand(
  args: string[],
  cwd: string,
  input?: string | Buffer,
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    ...(input !== undefined
      ? { input, stdio: ['pipe', 'pipe', 'pipe'] }
      : { stdio: ['ignore', 'pipe', 'pipe'] }),
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
    },
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

/** Thực thi lệnh git và ném lỗi chi tiết nếu thoát khác 0. */
export function runGitOrThrow(
  args: string[],
  cwd: string,
  input?: string | Buffer,
): string {
  const res = runGitCommand(args, cwd, input);
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(' ')} failed in ${cwd} (exit=${res.status}): ${res.stderr.trim() || res.stdout.trim()}`,
    );
  }
  return res.stdout.trim();
}

/**
 * Kiểm tra chặt chẽ `dir` có đúng là thư mục gốc của chính Git repository đó hay không
 * nhằm ngăn đọc nhầm lịch sử `.git` của thư mục cha khi chạy trên fixture/subfolder.
 */
export function isOwnGitRepository(dir: string): boolean {
  try {
    const resolvedDir = resolve(dir);
    if (!statSync(resolvedDir).isDirectory()) {
      return false;
    }
    const res = runGitCommand(['rev-parse', '--show-toplevel'], resolvedDir);
    if (res.status !== 0 || !res.stdout.trim()) {
      return false;
    }
    return normalizeFsIdentity(res.stdout.trim()) === normalizeFsIdentity(resolvedDir);
  } catch {
    return false;
  }
}

/**
 * Sao chép toàn bộ mã nguồn từ `srcDir` sang `destDir`, bỏ qua thư mục `.git`, `node_modules`, `.codeatlas`.
 */
export function copyRepoSources(srcDir: string, destDir: string): void {
  mkdirSync(destDir, { recursive: true });
  const entries = readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      continue;
    }
    const srcPath = join(srcDir, entry.name);
    const destPath = join(destDir, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_COPY_DIRS.has(entry.name)) {
        continue;
      }
      copyRepoSources(srcPath, destPath);
    } else if (entry.isFile()) {
      copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Khởi tạo một Git repository tạm biệt lập hoàn toàn trong `os.tmpdir()` và tạo commit cơ sở
 * bằng số lần gọi tiến trình `git` tối thiểu (giảm chi phí spawn trên Windows).
 */
export function initTempGitRepo(
  tempDir: string,
  initialMessage = 'chore: initial baseline commit',
): void {
  assertInsideOsTempDir(tempDir);
  runGitOrThrow(['init', '-b', 'main'], tempDir);
  runGitOrThrow(['add', '-A'], tempDir);
  runGitOrThrow([...GIT_AUTHOR_FLAGS, 'commit', '-m', initialMessage], tempDir);
}

/** Tạo commit mới trong repository tạm (hỗ trợ `trackedOnly` để bỏ qua bước `git add -A`). */
export function commitAllInTempGitRepo(
  tempDir: string,
  message: string,
  options?: { trackedOnly?: boolean },
): void {
  assertInsideOsTempDir(tempDir);
  if (options?.trackedOnly) {
    runGitOrThrow(
      [...GIT_AUTHOR_FLAGS, 'commit', '-a', '--allow-empty', '-m', message],
      tempDir,
    );
    return;
  }
  runGitOrThrow(['add', '-A'], tempDir);
  runGitOrThrow([...GIT_AUTHOR_FLAGS, 'commit', '--allow-empty', '-m', message], tempDir);
}

/** Đặc tả một commit nạp hàng loạt qua `git fast-import`. */
export interface FastImportCommitSpec {
  message: string;
  files: Array<{ path: string; content: string }>;
}

/**
 * Dựng toàn bộ lịch sử nhiều commit của một Git repository tạm chỉ bằng 3 tiến trình `git`
 * (`init` -> `fast-import` -> `reset --hard HEAD`), nhanh hơn gấp nhiều lần so với gọi N lần `git commit` trên Windows.
 */
export function buildGitRepoViaFastImport(
  tempDir: string,
  commits: FastImportCommitSpec[],
): void {
  assertInsideOsTempDir(tempDir);
  mkdirSync(tempDir, { recursive: true });
  runGitOrThrow(['init', '-b', 'main'], tempDir);

  const buffers: Buffer[] = [];
  let nextMark = 1;
  let prevCommitMark: number | null = null;

  for (let idx = 0; idx < commits.length; idx += 1) {
    const spec = commits[idx]!;
    const fileMarks: Array<{ path: string; mark: number }> = [];

    for (const file of spec.files) {
      const mark = nextMark++;
      const payload = Buffer.from(file.content, 'utf8');
      buffers.push(Buffer.from(`blob\nmark :${mark}\ndata ${payload.byteLength}\n`, 'utf8'));
      buffers.push(payload);
      if (payload.byteLength === 0 || payload[payload.byteLength - 1] !== 0x0a) {
        buffers.push(Buffer.from('\n', 'utf8'));
      }
      fileMarks.push({ path: file.path.replace(/\\/g, '/'), mark });
    }

    const commitMark = nextMark++;
    const ts = 1700000000 + idx * 60;
    const msgBuf = Buffer.from(spec.message, 'utf8');

    buffers.push(
      Buffer.from(
        [
          `commit refs/heads/main`,
          `mark :${commitMark}`,
          `author CodeAtlas Benchmark <benchmark@codeatlas.local> ${ts} +0000`,
          `committer CodeAtlas Benchmark <benchmark@codeatlas.local> ${ts} +0000`,
          `data ${msgBuf.byteLength}`,
          '',
        ].join('\n'),
        'utf8',
      ),
    );
    buffers.push(msgBuf);
    if (msgBuf.byteLength === 0 || msgBuf[msgBuf.byteLength - 1] !== 0x0a) {
      buffers.push(Buffer.from('\n', 'utf8'));
    }

    const ops: string[] = [];
    if (prevCommitMark !== null) {
      ops.push(`from :${prevCommitMark}`);
    }
    for (const fm of fileMarks) {
      ops.push(`M 100644 :${fm.mark} ${fm.path}`);
    }
    buffers.push(Buffer.from(`${ops.join('\n')}\n`, 'utf8'));
    prevCommitMark = commitMark;
  }

  runGitOrThrow(['fast-import', '--quiet'], tempDir, Buffer.concat(buffers));
  runGitOrThrow(['reset', '--hard', 'HEAD'], tempDir);
}

/** Dọn dẹp thư mục tạm an toàn trên Windows (có retry nhẹ cho handle SQLite vừa đóng). */
export function safeRemoveTempDir(tempDir: string | undefined): void {
  if (!tempDir) {
    return;
  }
  try {
    rmSync(tempDir, {
      recursive: true,
      force: true,
      maxRetries: 4,
      retryDelay: 50,
    });
  } catch {
    // Bỏ qua lỗi dọn dẹp tạm cuối vòng đời tiến trình để không che khuất lỗi chính.
  }
}
