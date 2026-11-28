import type { EdgeKind } from '../types/graph.js';

/**
 * So sánh chuỗi tất định theo thứ tự code-unit UTF-16 để kết quả sắp xếp không phụ thuộc locale máy.
 * Độ phức tạp: O(min(|a|, |b|)).
 */
export function compareLex(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Chuẩn hóa đường dẫn tệp về chuẩn POSIX (`/`) nhằm đảm bảo nhất quán trên Windows và Linux/macOS.
 */
export function normalizePosixPath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

/**
 * Chuyển mảng `EdgeKind` tùy chọn thành `Set` tra cứu O(1).
 * Trả về `null` nếu không lọc (undefined); nếu truyền mảng rỗng `[]`, trả về `Set` rỗng (không khớp cạnh nào).
 */
export function toEdgeKindSet(edgeKinds?: readonly EdgeKind[]): Set<EdgeKind> | null {
  if (edgeKinds === undefined) {
    return null;
  }
  return new Set(edgeKinds);
}
