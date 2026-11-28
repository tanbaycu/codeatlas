/**
 * Bộ tách từ chuyên biệt cho mã nguồn (Code-Aware Tokenizer).
 *
 * Mục tiêu:
 * - Chuẩn hóa dấu phân tách đường dẫn Windows (`\`) về chuẩn POSIX (`/`).
 * - Tách các định danh ghép (`camelCase`, `PascalCase`, `snake_case`, `kebab-case`)
 *   cũng như phân tách theo `.`, `/`, `:`, `#` và ký tự dấu câu.
 * - Giữ lại cả định danh ghép gốc đã lowercase (khi có từ 2 thành phần trở lên,
 *   như `userrecord` hay `format_task`) lẫn các sub-token (`user`, `record`, `format`, `task`)
 *   để khớp tốt cả truy vấn tên symbol chính xác lẫn truy vấn ngôn ngữ tự nhiên.
 * - Loại bỏ nhiễu dấu câu đơn ký tự (`.`, `;`, `(`, `)`, `+`, `_`, ...).
 *
 * Độ phức tạp: O(L) với L là độ dài chuỗi đầu vào `text`.
 */
const IDENTIFIER_SPAN_RE = /[A-Za-z0-9_]+/g;

function splitCamelAndAcronym(segment: string): string[] {
  // Tách ranh giới chữ thường/số -> chữ hoa (camelCase, v2Api) và cụm viết hoa liên tiếp -> từ mới (HTTPServer -> HTTP + Server),
  // đồng thời tách chữ số -> chữ cái (2fa -> 2 + fa) nhưng giữ nguyên hậu tố số gắn liền định danh như `sha256`.
  const spaced = segment
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([0-9])([A-Za-z])/g, '$1 $2');

  const parts: string[] = [];
  for (const part of spaced.split(/\s+/)) {
    if (part.length > 0) {
      parts.push(part.toLowerCase());
    }
  }
  return parts;
}

export function tokenizeCode(text: string): string[] {
  if (!text) {
    return [];
  }

  // Chuẩn hóa backslash của Windows sang POSIX để đường dẫn nhất quán trên mọi hệ điều hành.
  const normalized = text.replace(/\\/g, '/');
  const tokens: string[] = [];

  IDENTIFIER_SPAN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IDENTIFIER_SPAN_RE.exec(normalized)) !== null) {
    const rawSpan = match[0];
    // Loại bỏ gạch dưới ở hai đầu (ví dụ `_`, `__init__`), bỏ qua chuỗi chỉ toàn dấu gạch dưới.
    const trimmed = rawSpan.replace(/^_+|_+$/g, '');
    if (trimmed.length === 0) {
      continue;
    }

    const underscoreParts = trimmed.split(/_+/).filter((part) => part.length > 0);
    if (underscoreParts.length === 0) {
      continue;
    }

    const subTokens: string[] = [];
    for (const segment of underscoreParts) {
      const splitParts = splitCamelAndAcronym(segment);
      for (const p of splitParts) {
        subTokens.push(p);
      }
    }

    if (subTokens.length === 0) {
      continue;
    }

    const wholeLower = trimmed.toLowerCase();
    // Giữ lại định danh ghép hoàn chỉnh khi nó thực sự tách thành nhiều sub-token (hoặc chứa `_`)
    // để khớp chính xác tên hàm/lớp có IDF cao hơn các sub-token rời rạc.
    if (subTokens.length > 1 || (trimmed.includes('_') && wholeLower.length > 1)) {
      tokens.push(wholeLower);
    }

    for (const sub of subTokens) {
      tokens.push(sub);
    }
  }

  return tokens;
}
