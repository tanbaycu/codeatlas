import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import type { CodeGraph } from '../graph/CodeGraph.js';
import { compareLex } from '../graph/utils.js';
import type { CodeChunk, GraphNode } from '../types/index.js';

const DEFAULT_MAX_SNIPPET_LINES = 120;

export interface ExtractCodeChunksOptions {
  maxSnippetLines?: number;
  includeFileFallback?: boolean;
}

/**
 * Đọc danh sách dòng của tệp một cách an toàn bên trong `realRoot`,
 * chặn tuyệt đối path traversal (`..`), đường dẫn tuyệt đối và symlink trỏ ra ngoài repository.
 *
 * Độ phức tạp: O(F) với F là kích thước tệp (được cache theo `filePath` trong cùng lần trích xuất).
 */
function readSafeFileLines(realRoot: string | null, filePath: string): string[] | null {
  if (!realRoot || !filePath) {
    return null;
  }

  // Chặn sớm các dạng đường dẫn bất hợp lệ trước khi gọi syscall giải path.
  if (
    filePath.includes('\0') ||
    isAbsolute(filePath) ||
    /^[A-Za-z]:/.test(filePath) ||
    filePath.startsWith('/') ||
    filePath.startsWith('\\')
  ) {
    return null;
  }

  try {
    const candidate = resolve(realRoot, filePath);
    const lexicalRel = relative(realRoot, candidate);
    if (!lexicalRel || lexicalRel.startsWith('..') || isAbsolute(lexicalRel)) {
      return null;
    }

    const realTarget = realpathSync(candidate);
    const realRel = relative(realRoot, realTarget);
    if (!realRel || realRel.startsWith('..') || isAbsolute(realRel)) {
      return null;
    }

    if (!statSync(realTarget).isFile()) {
      return null;
    }

    return readFileSync(realTarget, 'utf8').split(/\r?\n/);
  } catch {
    return null;
  }
}

function resolveRealRoot(rootDir: string): string | null {
  if (!rootDir) {
    return null;
  }
  try {
    return realpathSync(resolve(rootDir));
  } catch {
    return null;
  }
}

function extractBodyForNode(
  node: GraphNode,
  lines: string[] | null,
  maxSnippetLines: number,
): string {
  if (!lines || lines.length === 0) {
    return '';
  }

  const startLine = node.range
    ? Math.max(1, Math.min(node.range.start.line, lines.length))
    : 1;
  const rawEndLine = node.range
    ? Math.max(startLine, Math.min(node.range.end.line, lines.length))
    : Math.min(lines.length, maxSnippetLines);
  const endLine = Math.min(rawEndLine, startLine + maxSnippetLines - 1);

  return lines.slice(startLine - 1, endLine).join('\n');
}

/**
 * Định dạng `CodeChunk` thành chuỗi văn bản có cấu trúc phục vụ mô hình embedding
 * (kết hợp loại symbol, tên đầy đủ, đường dẫn, chữ ký, docstring và thân mã nguồn).
 */
export function formatChunkForEmbedding(chunk: CodeChunk): string {
  const sections: string[] = [
    `${chunk.kind} ${chunk.qualifiedName}`,
    `file: ${chunk.filePath}`,
  ];
  if (chunk.signature) {
    sections.push(`signature: ${chunk.signature}`);
  }
  if (chunk.docComment) {
    sections.push(`doc: ${chunk.docComment}`);
  }
  if (chunk.body) {
    sections.push(chunk.body);
  }
  return sections.join('\n');
}

/**
 * Trích xuất các `CodeChunk` theo ranh giới AST từ `CodeGraph`:
 * - Toàn bộ symbol node (`function`, `class`, `method`, `interface`, `type`, `variable`).
 * - Bổ sung các file node không có symbol con nào được định nghĩa khi `includeFileFallback !== false`
 *   (ví dụ tệp cấu hình, barrel `index.ts` chỉ re-export, script top-level).
 *
 * Mỗi chunk có `chunkHash` SHA-256 tất định phục vụ `embedding_cache` và `tokenCount = Math.max(1, Math.ceil(content.length / 4))`.
 *
 * Độ phức tạp: O(|V| log |V| + sum(fileBytes)).
 */
export function extractCodeChunks(
  graph: CodeGraph,
  rootDir: string,
  options?: ExtractCodeChunksOptions,
): CodeChunk[] {
  const maxSnippetLines = Math.max(
    1,
    Math.floor(options?.maxSnippetLines ?? DEFAULT_MAX_SNIPPET_LINES),
  );
  const includeFileFallback = options?.includeFileFallback !== false;

  const candidateNodes: GraphNode[] = [...graph.getSymbolNodes()];

  if (includeFileFallback) {
    for (const fileNode of graph.getFileNodes()) {
      const hasSymbolsInFile = graph.getSymbolsInFile(fileNode.filePath).length > 0;
      const hasDefinesEdge = graph.getOutEdges(fileNode.id, ['DEFINES']).length > 0;
      if (!hasSymbolsInFile && !hasDefinesEdge) {
        candidateNodes.push(fileNode);
      }
    }
  }

  // Sắp xếp tất định theo nodeId để thứ tự chunk không phụ thuộc thứ tự Map hay hệ điều hành.
  candidateNodes.sort((a, b) => compareLex(a.id, b.id));

  const realRoot = resolveRealRoot(rootDir);
  const fileLinesCache = new Map<string, string[] | null>();
  const chunks: CodeChunk[] = [];

  for (const node of candidateNodes) {
    let lines = fileLinesCache.get(node.filePath);
    if (lines === undefined) {
      lines = readSafeFileLines(realRoot, node.filePath);
      fileLinesCache.set(node.filePath, lines);
    }

    const body = extractBodyForNode(node, lines, maxSnippetLines);
    // Ước lượng số token theo quy tắc ~4 ký tự / token dùng cho đóng gói tokenBudget.
    const tokenCount = Math.max(1, Math.ceil(body.length / 4));

    const chunk: CodeChunk = {
      nodeId: node.id,
      chunkHash: '',
      kind: node.kind,
      name: node.name,
      qualifiedName: node.qualifiedName,
      filePath: node.filePath,
      language: node.language,
      ...(node.range !== undefined ? { range: node.range } : {}),
      ...(node.signature !== undefined ? { signature: node.signature } : {}),
      ...(node.docComment !== undefined ? { docComment: node.docComment } : {}),
      body,
      tokenCount,
    };

    const embeddingText = formatChunkForEmbedding(chunk);
    chunk.chunkHash = createHash('sha256')
      .update(`${chunk.language}\n${embeddingText}`)
      .digest('hex');

    chunks.push(chunk);
  }

  return chunks;
}
