import fs from 'node:fs/promises';
import path from 'node:path';
import { toPosixPath } from './pathUtils.js';

interface GitignoreRule {
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
  regex: RegExp;
}

/**
 * Bộ khớp luật `.gitignore` cơ bản ở mức root của repository.
 * Hỗ trợ comment `#`, phủ định `!`, pattern thư mục kết thúc `/`, neo đầu `/` và glob `*` / `**` / `?`.
 */
export class GitignoreMatcher {
  private readonly rules: GitignoreRule[];

  constructor(rules: GitignoreRule[] = []) {
    this.rules = rules;
  }

  static parse(content: string): GitignoreMatcher {
    const rules: GitignoreRule[] = [];
    for (const rawLine of content.split(/\r?\n/)) {
      const rule = parseGitignoreLine(rawLine);
      if (rule) {
        rules.push(rule);
      }
    }
    return new GitignoreMatcher(rules);
  }

  /**
   * Trả về `true` nếu đường dẫn tương đối POSIX bị `.gitignore` bỏ qua.
   * Luật khớp sau cùng sẽ ghi đè luật trước để giữ đúng ngữ nghĩa `!negation` của Git.
   */
  ignores(relPosixPath: string, isDir: boolean): boolean {
    const normalized = toPosixPath(relPosixPath);
    if (!normalized || normalized === '.') {
      return false;
    }

    const baseName = path.posix.basename(normalized);
    let ignored = false;

    for (const rule of this.rules) {
      if (rule.dirOnly && !isDir) {
        // Nếu là tệp nằm bên trong thư mục khớp rule thư mục thì thư mục cha đã bị chặn khi duyệt,
        // nhưng vẫn kiểm tra prefix phòng trường hợp gọi trực tiếp lên đường dẫn tệp.
        if (matchesAncestorDir(normalized, rule)) {
          ignored = !rule.negated;
        }
        continue;
      }

      const matched = rule.anchored
        ? rule.regex.test(normalized)
        : rule.regex.test(normalized) || (!normalized.includes('/') ? false : rule.regex.test(baseName));

      if (matched) {
        ignored = !rule.negated;
      }
    }

    return ignored;
  }
}

function matchesAncestorDir(posixPath: string, rule: GitignoreRule): boolean {
  const parts = posixPath.split('/');
  let acc = '';
  // Bỏ phần tử cuối (tên tệp), chỉ kiểm tra các thư mục tổ tiên.
  for (let i = 0; i < parts.length - 1; i++) {
    acc = acc ? `${acc}/${parts[i]}` : parts[i];
    if (rule.anchored) {
      if (rule.regex.test(acc)) {
        return true;
      }
    } else if (rule.regex.test(acc) || rule.regex.test(parts[i])) {
      return true;
    }
  }
  return false;
}

function parseGitignoreLine(rawLine: string): GitignoreRule | null {
  // Loại bỏ khoảng trắng cuối dòng không được escape bằng backslash.
  let line = rawLine.replace(/(?<!\\)\s+$/, '');
  if (!line || line.startsWith('#')) {
    return null;
  }

  let negated = false;
  if (line.startsWith('!')) {
    negated = true;
    line = line.slice(1);
  } else if (line.startsWith('\\#') || line.startsWith('\\!')) {
    line = line.slice(1);
  }

  line = toPosixPath(line);
  if (!line) {
    return null;
  }

  let dirOnly = false;
  if (rawLine.trimEnd().endsWith('/')) {
    dirOnly = true;
  }

  let anchored = false;
  if (line.startsWith('/')) {
    anchored = true;
    line = line.slice(1);
  } else if (line.includes('/')) {
    // Theo đặc tả Git: pattern có `/` ở giữa luôn neo tương đối từ root `.gitignore`.
    anchored = true;
  }

  if (!line) {
    return null;
  }

  return {
    negated,
    dirOnly,
    anchored,
    regex: globToRegExp(line, anchored),
  };
}

/**
 * Chuyển đổi glob gitignore sang RegExp an toàn, tránh backtracking phức tạp.
 */
function globToRegExp(pattern: string, anchored: boolean): RegExp {
  let out = '^';
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 3;
          continue;
        }
        out += '.*';
        i += 2;
        continue;
      }
      out += '[^/]*';
      i += 1;
      continue;
    }

    if (ch === '?') {
      out += '[^/]';
      i += 1;
      continue;
    }

    if (ch === '\\' && i + 1 < pattern.length) {
      out += escapeRegex(pattern[i + 1]);
      i += 2;
      continue;
    }

    out += escapeRegex(ch);
    i += 1;
  }

  out += '$';
  if (!anchored && !pattern.includes('/')) {
    return new RegExp(out);
  }
  return new RegExp(out);
}

function escapeRegex(char: string): string {
  return char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Đọc `.gitignore` tại `rootDir` nếu tồn tại; trả về matcher rỗng nếu không có tệp.
 */
export async function loadRootGitignore(rootDir: string): Promise<GitignoreMatcher> {
  const gitignorePath = path.join(rootDir, '.gitignore');
  try {
    const content = await fs.readFile(gitignorePath, 'utf8');
    return GitignoreMatcher.parse(content);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return new GitignoreMatcher();
    }
    throw new Error(`Không thể đọc tệp .gitignore tại "${gitignorePath}": ${(err as Error).message}`);
  }
}
