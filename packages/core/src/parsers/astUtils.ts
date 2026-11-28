import type { SourceRange } from '../types/graph.js';
import type { TreeSitterNode } from './wasmRuntime.js';

/**
 * Chuyển đổi tọa độ Tree-sitter (row bắt đầu từ 0) sang `SourceRange` của CodeAtlas (line bắt đầu từ 1).
 */
export function nodeToRange(node: TreeSitterNode): SourceRange {
  return {
    start: {
      line: node.startPosition.row + 1,
      column: node.startPosition.column,
    },
    end: {
      line: node.endPosition.row + 1,
      column: node.endPosition.column,
    },
  };
}

/**
 * Tính số dòng (LOC) của một node AST.
 */
export function computeNodeLoc(node: TreeSitterNode): number {
  return Math.max(1, node.endPosition.row - node.startPosition.row + 1);
}

/**
 * Làm sạch chuỗi literal trong AST (bỏ dấu ngoặc kép/đơn/backtick và triple quotes của Python).
 */
export function cleanStringText(rawText: string): string {
  const trimmed = rawText.trim();
  if (
    (trimmed.startsWith('"""') && trimmed.endsWith('"""') && trimmed.length >= 6) ||
    (trimmed.startsWith("'''") && trimmed.endsWith("'''") && trimmed.length >= 6)
  ) {
    return trimmed.slice(3, -3).trim();
  }
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
      (trimmed.startsWith('`') && trimmed.endsWith('`')))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Trích xuất nội dung chuỗi từ node `string` trong AST (ưu tiên `string_fragment` / `string_content`).
 */
export function extractStringLiteral(node: TreeSitterNode | null): string | undefined {
  if (!node) {
    return undefined;
  }
  if (node.type === 'string' || node.type === 'template_string') {
    // Nếu template_string có nội suy `${...}`, không coi là đường dẫn tĩnh.
    if (node.type === 'template_string' && node.namedChildren.some((c) => c.type === 'template_substitution')) {
      return undefined;
    }
    const fragment = node.namedChildren.find(
      (c) => c.type === 'string_fragment' || c.type === 'string_content',
    );
    if (fragment) {
      return fragment.text;
    }
    return cleanStringText(node.text);
  }
  return undefined;
}

/**
 * Làm sạch comment block JSDoc hoặc chuỗi comment `//` / `#` liền kề phía trên node.
 */
export function extractLeadingComment(node: TreeSitterNode): string | undefined {
  const commentNodes: TreeSitterNode[] = [];
  let cursor = node.previousSibling;
  let nextExpectedMaxRow = node.startPosition.row;

  // Thu thập comment liền kề (cho phép cách tối đa 1 dòng trống so với khai báo hoặc comment dưới).
  while (cursor && cursor.type === 'comment') {
    if (nextExpectedMaxRow - cursor.endPosition.row > 2) {
      break;
    }
    commentNodes.push(cursor);
    nextExpectedMaxRow = cursor.startPosition.row;
    cursor = cursor.previousSibling;
  }

  if (commentNodes.length === 0) {
    return undefined;
  }

  commentNodes.reverse();

  // Nếu có block comment (`/** ... */` hoặc `/* ... */`) ngay sát node thì ưu tiên lấy block gần nhất.
  const last = commentNodes[commentNodes.length - 1];
  if (last.text.startsWith('/*')) {
    const cleaned = cleanBlockComment(last.text);
    return cleaned || undefined;
  }

  const lines = commentNodes
    .map((c) => c.text.replace(/^\/\/\s?/, '').replace(/^#\s?/, '').trimEnd())
    .filter((line) => line.length > 0);
  return lines.length > 0 ? lines.join('\n').trim() : undefined;
}

function cleanBlockComment(text: string): string {
  const inner = text
    .replace(/^\/\*\*?/, '')
    .replace(/\*\/$/, '');
  const lines = inner
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\*?\s?/, '').trimEnd());
  return lines.join('\n').trim();
}

/**
 * Chuẩn hóa signature rút gọn trên một dòng để hiển thị gọn trong Node Inspector.
 */
export function compactSignature(raw: string, maxLength = 180): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 3)}...`;
}

/**
 * Đếm số lượng lỗi cú pháp (`ERROR` hoặc `MISSING`) trong cây AST.
 */
export function countParseErrors(rootNode: TreeSitterNode): number {
  if (!rootNode.hasError) {
    return 0;
  }
  let count = 0;
  const stack: TreeSitterNode[] = [rootNode];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.isError || current.isMissing) {
      count += 1;
      continue;
    }
    if (!current.hasError) {
      continue;
    }
    for (let i = current.children.length - 1; i >= 0; i--) {
      stack.push(current.children[i]);
    }
  }
  return count;
}

const TS_BRANCH_TYPES = new Set([
  'if_statement',
  'for_statement',
  'for_in_statement',
  'while_statement',
  'do_statement',
  'switch_case',
  'catch_clause',
  'ternary_expression',
]);

const PY_BRANCH_TYPES = new Set([
  'if_statement',
  'elif_clause',
  'for_statement',
  'while_statement',
  'case_clause',
  'except_clause',
  'conditional_expression',
  'boolean_operator',
]);

/**
 * Ước lượng Cyclomatic Complexity (>= 1) bằng duyệt lặp trên subtree của hàm/phương thức.
 * Dùng stack lặp thay vì đệ quy sâu để an toàn với hàm lồng nhiều tầng.
 */
export function computeCyclomaticComplexity(
  node: TreeSitterNode,
  flavor: 'ts' | 'py',
): number {
  let complexity = 1;
  const stack: TreeSitterNode[] = [node];
  const branchTypes = flavor === 'ts' ? TS_BRANCH_TYPES : PY_BRANCH_TYPES;

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (branchTypes.has(current.type)) {
      complexity += 1;
    } else if (flavor === 'ts' && current.type === 'binary_expression') {
      const op = current.childForFieldName('operator');
      if (op && (op.text === '&&' || op.text === '||')) {
        complexity += 1;
      }
    }

    for (let i = current.namedChildren.length - 1; i >= 0; i--) {
      stack.push(current.namedChildren[i]);
    }
  }

  return complexity;
}
