# CodeAtlas — Multi-Language Code Intelligence & Graph-Augmented Retrieval Workbench

**CodeAtlas (v0.3.0)** là hệ thống phân tích mã nguồn đa ngôn ngữ (TypeScript, JavaScript, Python) kết hợp **Source Code Knowledge Graph**, **Graph-Augmented Hybrid Retrieval** (BM25F + HNSW + Personalized PageRank) và **Benchmark Suite 2 trục** phục vụ nghiên cứu kỹ thuật phần mềm, đánh giá kiến trúc và khoanh vùng ngữ cảnh sửa lỗi tự động.

---

## 1. Tính năng cốt lõi (Phases 1–3)

### Phase 1 — Đa ngôn ngữ AST Parsing & Core Graph Engine
- **Phân tích cú pháp AST đa ngôn ngữ**: Sử dụng `web-tree-sitter` (WASM) trích xuất symbol (`file`, `function`, `class`, `method`, `interface`, `type`, `variable`) và quan hệ (`IMPORTS`, `DEFINES`, `CALLS`, `EXTENDS`, `IMPLEMENTS`) cho TypeScript, JavaScript và Python.
- **Core Graph Engine tự cài đặt**:
  - **Tarjan Strongly Connected Components (SCC)** dạng iterative (`Int32Array`) phát hiện Circular Dependencies.
  - **Weighted PageRank** xếp hạng thành phần trọng yếu trong đồ thị phụ thuộc.
  - **Bounded Weighted BFS (Impact Propagation)** đánh giá phạm vi ảnh hưởng khi thay đổi file/symbol.
  - Bộ độ đo cấu trúc: *Cyclomatic Complexity*, *Martin Instability* $I = C_e / (C_a + C_e)$, *Graph Density*.
- **SQLite Persistence**: Lưu trữ snapshot đồ thị và độ đo bằng `node:sqlite` (tích hợp sẵn từ Node.js v24) theo `contentHash`.

### Phase 2 — Graph-Augmented Hybrid Retrieval
- **Code-Aware Tokenizer & AST Chunking**: Tách token nhận biết camelCase/snake_case và trích xuất `CodeChunk` theo ranh giới AST.
- **Tự cài đặt Dual Retrieval Indexes**:
  - **Multi-field Okapi BM25F (`BM25Index`)**: Tự cài đặt hoàn toàn trong bộ nhớ/SQLite persistence (không dùng SQLite FTS5).
  - **HNSW Vector Index (`HnswIndex`)**: Lưu trữ vector trên `Float32Array` cho truy vấn tương đồng ngữ nghĩa tốc độ cao.
- **Dual Embedding Providers**: Hỗ trợ mặc định offline `local-onnx` (`Xenova/all-MiniLM-L6-v2`, 384 chiều) và `hashed-ngram` tốc độ cao không cần tải model, kèm tùy chọn BYOK (`openai`, `gemini`).
- **Graph-Augmented Fusion**: Kết hợp **Reciprocal Rank Fusion (RRF)** với **Bidirectional Personalized PageRank + K-Hop Structural Expansion**, cùng tùy chọn BYOK GraphRAG Synthesis.

### Phase 3 — Delta Incremental Indexing, 2-Axis Benchmark & Web Workbench
- **Delta Incremental Updates**: `GitDiffDetector` (`git-diff` / `hash-diff`) và `IncrementalUpdater` cập nhật tăng dần trên SQLite, `BM25Index.removeChunk` và `embedding_cache`.
- **2-Axis Research Benchmark (`@codeatlas/benchmark`)**:
  - Trục hệ thống: `performance`, `incremental`.
  - Trục chất lượng truy xuất & thực nghiệm: `git-cochange`, `swebench-sample`.
  - Xuất báo cáo đa định dạng: **JSON**, **CSV**, **Markdown** và **LaTeX (`booktabs`)**.
- **Web Workbench (`@codeatlas/web`)**: 4 không gian làm việc trực quan kết nối Hono REST API:
  1. **Graph Explorer**: Đồ thị WebGL2 tương tác với Sigma.js v4 & ForceAtlas2.
  2. **Impact Simulator**: Mô phỏng lan truyền ảnh hưởng theo bán kính phụ thuộc.
  3. **Retrieval Lab**: So sánh Ablation 4 chế độ (`bm25`, `vector`, `hybrid`, `graph-augmented`) và trực quan hóa subgraph WebGL.
  4. **Benchmark & Metrics**: `Architecture Telemetry` và `Research Benchmark Suite`.

---

## 2. Kết quả thực nghiệm trên SWE-bench Lite Sample (`n = 8`)

Đánh giá trên tập `fixtures/swebench-lite-sample` (`n = 8`):

| Embedding Provider | Mode | Recall@5 | Δ vs BM25 | MRR | NDCG@10 | Δ vs BM25 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `hashed-ngram` | `bm25` | 81.25% | — | 1.0000 | 0.8295 | — |
| `hashed-ngram` | `graph-augmented` | 93.75% | **+15.38%** | 0.9375 | 0.8779 | **+5.83%** |
| `local-onnx` (`Xenova/all-MiniLM-L6-v2`) | `bm25` | 81.25% | — | — | 0.8295 | — |
| `local-onnx` (`Xenova/all-MiniLM-L6-v2`) | `graph-augmented` | **100.00%** | **+23.08%** | — | **0.9329** | **+12.46%** |

---

## 3. Cấu trúc Monorepo

```text
codeatlas/
├── apps/
│   └── web/                    # @codeatlas/web — React + Vite + Tailwind + Sigma.js WebGL2 Workbench
├── packages/
│   ├── core/                   # @codeatlas/core — AST parsers, Graph Engine, Retrieval Engine, node:sqlite, Hono API
│   ├── cli/                    # @codeatlas/cli — Commander CLI (`codeatlas`)
│   └── benchmark/              # @codeatlas/benchmark — 2-Axis Benchmark Engine & JSON/CSV/MD/LaTeX exporters
├── fixtures/
│   ├── sample-polyglot/        # Tập mã nguồn mẫu đa ngôn ngữ (ts/ + py/) cho kiểm thử tích hợp
│   └── swebench-lite-sample/   # Tập ground-truth SWE-bench Lite mẫu cho đánh giá truy xuất
├── docs/
│   └── ARCHITECTURE.md         # Đặc tả mô hình đồ thị hình thức, hợp đồng API và lộ trình Phase 1–3
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── vitest.config.ts
```

---

## 4. Yêu cầu Môi trường & Cài đặt

- **Node.js**: `>= 24.0.0` (tích hợp sẵn `node:sqlite`, đã xác minh trên `v24.12.0`)
- **pnpm**: `>= 10.0.0`
- **PowerShell trên Windows**: Sử dụng `;` khi nối các lệnh liên tiếp.

### Cài đặt, Typecheck, Build & Test

```powershell
pnpm install ; pnpm typecheck
```

```powershell
pnpm build ; pnpm test
```

### Khởi chạy Web Workbench (Development Mode)

1. Khởi chạy backend Hono API server qua `@codeatlas/cli` (`serve`, mặc định cổng `4173`).
2. Khởi chạy Vite frontend dev server (proxy `/api` về `http://127.0.0.1:4173`):

```powershell
pnpm dev
```

---

## 5. Lệnh CLI (`codeatlas`)

Chạy CLI qua `tsx` trong workspace bằng `pnpm cli -- <command>`:

| Lệnh | Tùy chọn chính | Mô tả |
| :--- | :--- | :--- |
| `index` | `--incremental`, `--with-retrieval` | Lập chỉ mục AST, đồ thị phụ thuộc, và chỉ mục retrieval |
| `analyze` | — | Tính toán và xuất các độ đo kiến trúc & phân hạng PageRank |
| `impact` | — | Chạy phân tích lan truyền ảnh hưởng cho symbol/file mục tiêu |
| `cycles` | — | Phát hiện các thành phần liên thông mạnh (Circular Dependencies) bằng Tarjan SCC |
| `search` | `--ablation`, `--mode`, `--provider` | Truy vấn ngữ cảnh mã nguồn & chạy Ablation Study 4 chế độ |
| `benchmark` | `--suite`, `--provider`, `--scale`, `--format` | Chạy bộ benchmark (`performance`, `incremental`, `git-cochange`, `swebench-sample`) |
| `serve` | `--port` | Khởi chạy Hono REST API server phục vụ Web Workbench |

---

## 6. Tài liệu Kiến trúc

Xem chi tiết mô hình toán học của đồ thị, thiết kế Retrieval Engine, Benchmark Engine và đặc tả REST API tại [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).
