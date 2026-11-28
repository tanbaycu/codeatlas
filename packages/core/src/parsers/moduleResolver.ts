import path from 'node:path';
import type { RawImport } from '../types/parser.js';
import { toPosixPath } from './pathUtils.js';

const TS_JS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'] as const;

const JS_TO_TS_EXTENSION_MAP: Readonly<Record<string, readonly string[]>> = {
  '.js': ['.ts', '.tsx', '.js', '.jsx'],
  '.jsx': ['.tsx', '.jsx'],
  '.mjs': ['.mts', '.mjs'],
  '.cjs': ['.cts', '.cjs'],
};

/**
 * Phân giải đường dẫn import/re-export trong TypeScript & JavaScript sang đường dẫn POSIX trong repo.
 * Hỗ trợ mapping ESM `.js` -> `.ts`/`.tsx`, import bỏ phần mở rộng và barrel `index.ts`.
 * Trả về `null` cho package bên ngoài (npm, `node:*`) để không tạo cạnh giả tới node ngoài repo.
 */
export function resolveTsImportTarget(
  fromFilePath: string,
  specifier: string,
  fileSet: ReadonlySet<string>,
): string | null {
  const cleanSpec = toPosixPath(specifier.trim());
  if (!cleanSpec) {
    return null;
  }

  // Chỉ phân giải import tương đối hoặc đường dẫn nội bộ bắt đầu bằng `/`.
  const isRelative =
    specifier.startsWith('./') ||
    specifier.startsWith('../') ||
    specifier === '.' ||
    specifier === '..' ||
    specifier.startsWith('/');
  if (!isRelative) {
    return null;
  }

  let candidate: string;
  if (specifier.startsWith('/')) {
    candidate = path.posix.normalize(cleanSpec).replace(/^\/+/, '');
  } else {
    const fromDir = path.posix.dirname(toPosixPath(fromFilePath));
    const joined = fromDir === '.' ? specifier : `${fromDir}/${specifier}`;
    const normalized = path.posix.normalize(joined);
    if (normalized === '..' || normalized.startsWith('../')) {
      return null;
    }
    candidate = normalized === '.' ? '' : normalized.replace(/^\.\//, '');
  }

  // 1. Khớp chính xác đường dẫn tệp
  if (candidate && fileSet.has(candidate)) {
    return candidate;
  }

  // 2. Quy đổi hậu tố `.js`/`.mjs`/`.cjs` (chuẩn Node ESM trong TS) sang tệp `.ts`/`.tsx` thực tế
  const ext = candidate ? path.posix.extname(candidate).toLowerCase() : '';
  const mappedExts = ext ? JS_TO_TS_EXTENSION_MAP[ext] : undefined;
  if (mappedExts && candidate) {
    const stem = candidate.slice(0, candidate.length - ext.length);
    for (const targetExt of mappedExts) {
      const probe = `${stem}${targetExt}`;
      if (fileSet.has(probe)) {
        return probe;
      }
    }
  }

  // 3. Import bỏ phần mở rộng (`./models` -> `./models.ts`)
  if (candidate && !ext) {
    for (const targetExt of TS_JS_EXTENSIONS) {
      const probe = `${candidate}${targetExt}`;
      if (fileSet.has(probe)) {
        return probe;
      }
    }
  }

  // 4. Barrel directory (`./ts` -> `ts/index.ts`, `.` -> `index.ts`)
  const dirPrefix = candidate ? `${candidate}/` : '';
  for (const targetExt of TS_JS_EXTENSIONS) {
    const probe = `${dirPrefix}index${targetExt}`;
    if (fileSet.has(probe)) {
      return probe;
    }
  }

  return null;
}

/**
 * Phân giải câu lệnh import Python (tương đối `.` / `..` và tuyệt đối dạng `pkg.sub`)
 * sang một hoặc nhiều tệp nguồn trong `fileSet` (ví dụ `from . import a, b`).
 */
export function resolvePyImportTargets(
  fromFilePath: string,
  rawImport: RawImport,
  fileSet: ReadonlySet<string>,
): string[] {
  const normalizedFrom = toPosixPath(fromFilePath);
  const fromDir = path.posix.dirname(normalizedFrom);
  const dirParts = fromDir === '.' ? [] : fromDir.split('/');

  if (rawImport.relativeLevel && rawImport.relativeLevel > 0) {
    // `.` = 1 nghĩa là cùng thư mục chứa tệp hiện tại (0 bước lùi lên cha),
    // `..` = 2 lùi 1 cấp thư mục cha, tương tự với `...`.
    const hopsUp = rawImport.relativeLevel - 1;
    if (hopsUp > dirParts.length) {
      return [];
    }

    const baseParts = dirParts.slice(0, dirParts.length - hopsUp);
    const suffix = rawImport.specifier.replace(/^\.+/, '');
    const moduleParts = suffix ? suffix.split('.').filter(Boolean) : [];

    if (moduleParts.length > 0) {
      const targets = new Set<string>();
      const resolved = probePyModuleAtBase(baseParts, moduleParts, fileSet);
      if (resolved) {
        targets.add(resolved);
      }
      // Nếu là `from .pkg import submod`, hỗ trợ trường hợp `submod` là tệp con `pkg/submod.py`.
      if (!resolved || resolved.endsWith('/__init__.py') || resolved === '__init__.py') {
        for (const entry of rawImport.importedNames) {
          const { originalName } = parseImportedNameEntry(entry);
          if (!originalName || originalName === '*') {
            continue;
          }
          const subMod = probePyModuleAtBase(baseParts, [...moduleParts, originalName], fileSet);
          if (subMod) {
            targets.add(subMod);
          }
        }
      }
      return Array.from(targets);
    }

    // Trường hợp `from . import mod_a, mod_b`: ưu tiên `__init__.py` cùng cấp nếu tồn tại,
    // đồng thời kiểm tra các submodule ngang cấp `mod_a.py` / `mod_b.py` khi chưa có trong `__init__.py`.
    const targets = new Set<string>();
    const initFile = [...baseParts, '__init__.py'].join('/');
    if (fileSet.has(initFile)) {
      targets.add(initFile);
    }

    for (const entry of rawImport.importedNames) {
      const { originalName } = parseImportedNameEntry(entry);
      if (!originalName || originalName === '*') {
        continue;
      }
      const subMod = probePyModuleAtBase(baseParts, [originalName], fileSet);
      if (subMod) {
        targets.add(subMod);
      }
    }

    return Array.from(targets);
  }

  // Absolute import trong Python: thử từ repo root trước, sau đó thử các tiền tố thư mục tổ tiên
  // để hỗ trợ monorepo hoặc fixture dạng `fixtures/sample-polyglot/py/...` hoặc `src/...`.
  const moduleParts = rawImport.specifier.split('.').filter(Boolean);
  if (moduleParts.length === 0) {
    return [];
  }

  const candidateRoots: string[][] = [[]];
  for (let i = 1; i <= dirParts.length; i++) {
    candidateRoots.push(dirParts.slice(0, i));
  }

  for (const rootPrefix of candidateRoots) {
    const resolved = probePyModuleAtBase(rootPrefix, moduleParts, fileSet);
    if (resolved) {
      const targets = new Set<string>([resolved]);
      if (resolved.endsWith('/__init__.py') || resolved === '__init__.py') {
        for (const entry of rawImport.importedNames) {
          const { originalName } = parseImportedNameEntry(entry);
          if (!originalName || originalName === '*') {
            continue;
          }
          const subMod = probePyModuleAtBase(rootPrefix, [...moduleParts, originalName], fileSet);
          if (subMod) {
            targets.add(subMod);
          }
        }
      }
      return Array.from(targets);
    }
    // Hỗ trợ PEP 420 namespace package (không có `__init__.py` ở thư mục cha).
    const subTargets: string[] = [];
    for (const entry of rawImport.importedNames) {
      const { originalName } = parseImportedNameEntry(entry);
      if (!originalName || originalName === '*') {
        continue;
      }
      const subMod = probePyModuleAtBase(rootPrefix, [...moduleParts, originalName], fileSet);
      if (subMod) {
        subTargets.push(subMod);
      }
    }
    if (subTargets.length > 0) {
      return Array.from(new Set(subTargets));
    }
  }

  return [];
}

/**
 * Phân giải đường dẫn tệp đích cho một tên được import cụ thể trong Python
 * (hữu ích cho `from pkg import submod` khi `submod` là tệp `pkg/submod.py`).
 */
export function resolvePySubmoduleForName(
  fromFilePath: string,
  rawImport: RawImport,
  importedName: string,
  fileSet: ReadonlySet<string>,
): string | null {
  const normalizedFrom = toPosixPath(fromFilePath);
  const fromDir = path.posix.dirname(normalizedFrom);
  const dirParts = fromDir === '.' ? [] : fromDir.split('/');
  const suffix = rawImport.specifier.replace(/^\.+/, '');
  const moduleParts = suffix ? suffix.split('.').filter(Boolean) : [];

  if (rawImport.relativeLevel && rawImport.relativeLevel > 0) {
    const hopsUp = rawImport.relativeLevel - 1;
    if (hopsUp > dirParts.length) {
      return null;
    }
    const baseParts = dirParts.slice(0, dirParts.length - hopsUp);
    return probePyModuleAtBase(baseParts, [...moduleParts, importedName], fileSet);
  }

  const candidateRoots: string[][] = [[]];
  for (let i = 1; i <= dirParts.length; i++) {
    candidateRoots.push(dirParts.slice(0, i));
  }
  for (const rootPrefix of candidateRoots) {
    const resolved = probePyModuleAtBase(rootPrefix, [...moduleParts, importedName], fileSet);
    if (resolved) {
      return resolved;
    }
  }
  return null;
}

function probePyModuleAtBase(
  baseParts: string[],
  moduleParts: string[],
  fileSet: ReadonlySet<string>,
): string | null {
  if (moduleParts.length === 0) {
    const initOnly = [...baseParts, '__init__.py'].join('/');
    return fileSet.has(initOnly) ? initOnly : null;
  }

  const joined = [...baseParts, ...moduleParts].join('/');
  const fileCandidate = `${joined}.py`;
  if (fileSet.has(fileCandidate)) {
    return fileCandidate;
  }
  const initCandidate = `${joined}/__init__.py`;
  if (fileSet.has(initCandidate)) {
    return initCandidate;
  }
  return null;
}

/**
 * Tách chuỗi dạng `'Original as LocalAlias'` thành tên gốc ở module đích và tên cục bộ.
 */
export function parseImportedNameEntry(entry: string): {
  originalName: string;
  localName: string;
} {
  const idx = entry.indexOf(' as ');
  if (idx === -1) {
    return { originalName: entry, localName: entry };
  }
  return {
    originalName: entry.slice(0, idx).trim(),
    localName: entry.slice(idx + 4).trim(),
  };
}
