# CodeAtlas — Multi-Language Code Intelligence & Architectural Abstraction Workbench

**CodeAtlas (v0.4.0)** là hệ thống phân tích mã nguồn đa ngôn ngữ (TypeScript, JavaScript, Python) kết hợp **Source Code Knowledge Graph**, **Architectural Abstraction Engine** (Louvain Community Detection, Robert C. Martin Metrics & Dependency Structure Matrix), **Graph-Augmented Hybrid Retrieval** (BM25F + HNSW + Personalized PageRank) và **Multi-Axis Empirical Benchmark Suite** phục vụ nghiên cứu kỹ thuật phần mềm, đánh giá kiến trúc và khoanh vùng ngữ cảnh sửa lỗi tự động.

---

## 1. Kiến trúc & Tính năng Cốt lõi (Phases 1–4)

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
  - **Multi-field Okapi BM25F (`BM25Index`)**: Tự cài đặt hoàn toàn trong bộ nhớ và lưu trữ SQLite (không dùng SQLite FTS5).
  - **HNSW Vector Index (`HnswIndex`)**: Lưu trữ vector trên `Float32Array` cho truy vấn tương đồng ngữ nghĩa tốc độ cao.
- **Dual Embedding Providers**: Hỗ trợ mặc định offline `local-onnx` (`Xenova/all-MiniLM-L6-v2`, 384 chiều) và `hashed-ngram` tốc độ cao không cần tải model, kèm tùy chọn BYOK (`openai`, `gemini`).
- **Graph-Augmented Fusion**: Kết hợp **Reciprocal Rank Fusion (RRF)** với **Bidirectional Personalized PageRank + K-Hop Structural Expansion**, cùng tùy chọn BYOK GraphRAG Synthesis.

### Phase 3 — Delta Incremental Indexing & 2-Axis Benchmark
- **Delta Incremental Updates**: `GitDiffDetector` (`git-diff` với guard chống dính parent `.git` trên Windows + `hash-diff` fallback) và `IncrementalUpdater` cập nhật chênh lệch nguyên tử trên SQLite, `BM25Index.removeChunk` và `embedding_cache` với độ tương đồng đồ thị 100% (`graphParityOk`).
- **Research Benchmark Engine (`@codeatlas/benchmark`)**:
  - Trục hệ thống: `performance`, `incremental`.
  - Trục chất lượng truy xuất & thực nghiệm: `git-cochange`, `swebench-sample`.
  - Xuất báo cáo đa định dạng: **JSON**, **CSV**, **Markdown** và **LaTeX (`booktabs`)**.

### Phase 4 — Architectural Abstraction Engine & Analytical SVG Charts
- **Louvain Community Detection (`detectLouvainCommunities`)**: Tự cài đặt giải thuật tối ưu Newman–Girvan weighted modularity $Q$ với tham số phân giải $\gamma$ (`resolution`), kết hợp pha di chuyển cục bộ (*local node moves*) và gộp siêu đồ thị cộng đồng (*community aggregation*).
- **Robert C. Martin Metrics & Main Sequence**: Tính cho từng mô-đun kiến trúc các chỉ số $C_a$ (`afferentCoupling`), $C_e$ (`efferentCoupling`), Instability $I = \frac{C_e}{C_a + C_e}$, Abstractness $A = \frac{N_{\text{abstract}}}{N_{\text{sym}}}$, khoảng cách tới đường cân bằng $D = |A + I - 1|$ và phân loại 3 vùng thiết kế (`main-sequence`, `zone-of-pain`, `zone-of-uselessness`).
- **SCC Condensation Layering & DSM**: Co cụm các vòng phụ thuộc cấp mô-đun bằng Tarjan SCC thành DAG rút gọn, gán tầng tô-pô từ tầng gốc (`layer = 0`), gắn cờ siêu cạnh vòng (`isCyclic`) / vi phạm phân tầng (`isLayerViolation`), dựng **Dependency Structure Matrix (`DsmMatrix`)** sắp theo tầng, cùng các chỉ số tổng hợp `pageRankGini`, `compressionRatio`, `instabilityHistogram`, và `degreeHistogram`.
- **Web Workbench (`@codeatlas/web`)**:
  - Nâng cấp **Graph Explorer** (Sigma.js v4 WebGL2) với chế độ siêu đồ thị **Module** (`depth` 1–6) & **Community** (`resolution` 0.1–5.0), overlay **Layer** & **Martin Zone**, `ModuleInspectorDrawer` và drill-down xuống đồ thị tệp.
  - Bộ biểu đồ SVG tương tác thuần React không thêm dependency ngoài: `MainSequenceScatterChart`, `DependencyMatrixChart`, `GroupedMetricsBarChart`, `ScalingCurvesChart`, `DistributionHistogramChart`.
- **Headless Publication SVG & Empirical Reporting**: Mở rộng `@codeatlas/benchmark` với suite thứ 5 `'abstraction'`, bộ sinh 6 biểu đồ vector SVG chuẩn hóa (`generateBenchmarkCharts`) và báo cáo tổng hợp Markdown kèm sơ đồ Mermaid (`buildEmpiricalMarkdownReport`).

---

## 2. Kết quả Thực nghiệm Đã Kiểm chứng (`v0.4.0`)

Toàn bộ kết quả dưới đây được đo trực tiếp trên repository CodeAtlas và bộ dữ liệu `fixtures/swebench-lite-sample` (chi tiết đầy đủ xem tại [docs/BENCHMARK_REPORT.md](./docs/BENCHMARK_REPORT.md); bộ test hợp nhất đạt **29/29 test files, 125/125 tests passed** sau lần dọn dẹp phát hành `v0.4.0`):

### 2.1 Quy mô, Hiệu năng Hệ thống & Cập nhật Gia tăng (`standard` preset)
- **Hệ thống phân tích tĩnh**: `160` files, `877` symbols, `1037` nodes, `2308` edges | Thông lượng **`23.83 files/s`** | Heap `54.57 MB` | SQLite `17468.71 KB`.
- **Incremental Indexing (`parity=OK` trên cả 4 mức đột biến)**: Tăng tốc tối đa **`4.31x`** (sửa 1 tệp: `9140.82 ms -> 2119.28 ms`, giảm `99.4%` chi phí parse AST), tăng tốc trung bình **`2.47x`**.
- **Git Co-change Impact (`synthetic-git-fixture`, `n = 10` commits)**: `Recall@5 = 100.00%`, `Recall@10 = 100.00%`, `Precision@5 = 70.00%`, `MRR = 0.8000`, `HitRate = 100.00%`.

### 2.2 Trừu tượng hóa Kiến trúc (`Directory` vs `Louvain Community`)
- **Directory (`depth = 2`)**: `7` modules, `1` super-edge, nén đồ thị `99.32%`, Modularity $Q = 0.5482$, `mean D = 0.7996`, `2` tầng tô-pô, `0` chu trình mô-đun, `0` vi phạm tầng.
- **Louvain Community (`γ = 1.0`)**: `18` modules, `11` super-edges, nén đồ thị `98.26%`, Modularity **$Q = 0.7067$**, `mean D = 0.7109`, `2` tầng tô-pô, `2` chu trình mô-đun, `4` vi phạm tầng.
- **Synthetic Scale Tiers (`80 / 160 / 320` files)**: thời gian Louvain `12.65 ms` / `17.11 ms` / `46.94 ms` với tỷ lệ nén đồ thị lần lượt `99.5%` / `99.7%` / `99.9%`.

### 2.3 Đối chiếu Truy hồi trên SWE-bench Lite Sample (`n = 8`)

| Embedding Provider | Mode | Recall@5 | Δ vs BM25 | MRR | NDCG@10 | Δ vs BM25 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `hashed-ngram` | `bm25` | 81.25% | — | 1.0000 | 0.8295 | — |
| `hashed-ngram` | `vector` | 75.00% | -7.69% | 0.9375 | 0.7255 | -12.54% |
| `hashed-ngram` | `hybrid` | 87.50% | +7.69% | 0.9375 | 0.8295 | 0.00% |
| `hashed-ngram` | `graph-augmented` | **93.75%** | **+15.38%** | 0.9375 | **0.8779** | **+5.83%** |
| `local-onnx` (`Xenova/all-MiniLM-L6-v2`) | `bm25` | 81.25% | — | 1.0000 | 0.8295 | — |
| `local-onnx` (`Xenova/all-MiniLM-L6-v2`) | `vector` | 100.00% | +23.08% | 1.0000 | 0.9599 | +15.72% |
| `local-onnx` (`Xenova/all-MiniLM-L6-v2`) | `hybrid` | 100.00% | +23.08% | 1.0000 | 0.9512 | +14.67% |
| `local-onnx` (`Xenova/all-MiniLM-L6-v2`) | `graph-augmented` | **100.00%** | **+23.08%** | 0.9375 | **0.9329** | **+12.46%** |

---

## 3. Biểu đồ Phân tích Thực nghiệm (`docs/charts/`)

![Main Sequence (Directory)](./docs/charts/main-sequence-directory.svg)

![Main Sequence (Community)](./docs/charts/main-sequence-community.svg)

![Dependency Structure Matrix](./docs/charts/dsm-matrix.svg)

![SWE-bench Ablation](./docs/charts/ablation-comparison.svg)

![Incremental Speedup](./docs/charts/incremental-speedup.svg)

![Scaling & Throughput](./docs/charts/scaling-throughput.svg)

---

## 4. Cấu trúc Monorepo

```text
codeatlas/
├── apps/
│   └── web/                    # @codeatlas/web — React + Vite + Tailwind + Sigma.js WebGL2 + Interactive SVG Charts
├── packages/
│   ├── core/                   # @codeatlas/core — AST parsers, Graph/Louvain/Martin Engine, Retrieval Engine, node:sqlite, Hono API (21 routes)
│   ├── cli/                    # @codeatlas/cli — Commander CLI (`codeatlas` v0.4.0)
│   └── benchmark/              # @codeatlas/benchmark — 5-suite Benchmark Engine, Headless SVG Chart Renderer & JSON/CSV/MD/LaTeX exporters
├── fixtures/
│   ├── sample-polyglot/        # Tập mã nguồn mẫu đa ngôn ngữ (ts/ + py/) cho kiểm thử tích hợp
│   └── swebench-lite-sample/   # Tập ground-truth SWE-bench Lite mẫu cho đánh giá truy xuất
├── docs/
│   ├── ARCHITECTURE.md         # Đặc tả mô hình đồ thị, Louvain/Martin/DSM, REST API (#1–#21) và lộ trình Phase 1–4
│   ├── BENCHMARK_REPORT.md     # Báo cáo thực nghiệm tổng hợp tự động từ CLI (--report-out) + phụ lục local-onnx
│   └── charts/                 # 6 biểu đồ vector SVG thực nghiệm sinh bởi generateBenchmarkCharts
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── vitest.config.ts
```

---

## 5. Yêu cầu Môi trường & Cài đặt

- **Node.js**: `>= 24.0.0` (tích hợp sẵn `node:sqlite`, đã xác minh trên `v24.12.0`)
- **pnpm**: `>= 10.0.0`
- **PowerShell trên Windows**: Luôn dùng `;` khi nối các lệnh liên tiếp (tránh `&&`).

### Cài đặt, Typecheck, Build & Test

```powershell
pnpm install ; pnpm -r typecheck
```

```powershell
pnpm -r build ; pnpm test
```

### Khởi chạy Web Workbench (Development Mode)

1. Khởi chạy backend Hono API server qua `@codeatlas/cli` (`serve`, mặc định cổng `4173`).
2. Khởi chạy Vite frontend dev server (proxy `/api` về `http://127.0.0.1:4173`):

```powershell
pnpm dev
```

---

## 6. Lệnh CLI (`codeatlas` v0.4.0) & REST API

Chạy CLI qua `tsx` trong workspace bằng `pnpm cli -- <command>` hoặc sau khi build bằng `node packages/cli/dist/index.js <command>`:

| Lệnh | Tùy chọn chính | Mô tả |
| :--- | :--- | :--- |
| `index` | `--incremental`, `--with-retrieval`, `--provider` | Lập chỉ mục AST, đồ thị phụ thuộc, cập nhật gia tăng và chỉ mục retrieval |
| `analyze` | `--json` | Tính toán và xuất các độ đo kiến trúc, chu trình & phân hạng PageRank |
| `impact` | `--node`, `--direction`, `--depth` | Chạy phân tích lan truyền ảnh hưởng cho symbol/file mục tiêu |
| `cycles` | `--level file \| symbol \| all` | Phát hiện các thành phần liên thông mạnh (Circular Dependencies) bằng Tarjan SCC |
| `abstract` | `--mode directory \| community`, `--depth 1..6`, `--resolution 0.1..5.0`, `--mermaid`, `--svg <file>`, `--json` | Trừu tượng hóa kiến trúc cấp mô-đun, tính Robert C. Martin $C_a/C_e/I/A/D$, DSM và xuất sơ đồ Mermaid / SVG |
| `search` | `--ablation`, `--mode`, `--provider`, `--top-k` | Truy vấn ngữ cảnh mã nguồn & chạy Ablation Study 4 chế độ |
| `benchmark` | `--suite performance,incremental,git-cochange,swebench-sample,abstraction \| all`, `--provider`, `--scale`, `--format`, `--charts-dir <dir>`, `--report-out <file>` | Chạy 5 suite benchmark, sinh 6 biểu đồ SVG và xuất báo cáo Markdown / LaTeX / CSV / JSON |
| `serve` | `--port`, `--host`, `--db`, `--no-open` | Khởi chạy Hono REST API server (21 endpoints) phục vụ Web Workbench |

### REST API Endpoint Mới (v0.4.0 — Endpoint #21)
- `GET /api/repos/:repoId/abstraction?mode=directory|community&depth=2&resolution=1.0` — Trả về `AbstractionGraphResponse` gồm danh sách siêu đỉnh mô-đun (`AbstractionModuleNode[]` với $C_a, C_e, I, A, D$, `MartinZone`, `layer`, `cohesion`), siêu cạnh (`AbstractionSuperEdge[]` kèm cờ `isCyclic` và `isLayerViolation`), ma trận `DsmMatrix` và `AbstractionSummary`. Hỗ trợ `POST /api/benchmarks/run` với `suites: ["abstraction"]`.

---

## 7. Tài liệu Kiến trúc, Changelog & Thực nghiệm

- Tổng hợp thay đổi đầy đủ từ `v0.1.0` đến `v0.4.0` và báo cáo dọn dẹp hệ thống: [CHANGELOG.md](./CHANGELOG.md)
- Đặc tả toán học đồ thị, Louvain Modularity $Q$, Robert C. Martin Main Sequence, DSM, Retrieval Engine, Benchmark Engine và toàn bộ 21 REST API routes: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- Báo cáo số liệu thực nghiệm đầy đủ cho CodeAtlas v0.4.0: [docs/BENCHMARK_REPORT.md](./docs/BENCHMARK_REPORT.md)
