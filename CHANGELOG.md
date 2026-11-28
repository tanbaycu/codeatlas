# CodeAtlas — Changelog & Tổng hợp Thay đổi Hệ thống (`v0.1.0` → `v0.4.0`)

Tài liệu này tổng hợp đầy đủ các thành phần đã thiết kế, triển khai, kiểm chứng thực nghiệm, dọn dẹp và phát hành công khai cho dự án **CodeAtlas** (Multi-Language Code Intelligence, Architectural Abstraction, Graph-Augmented Retrieval & Multi-Axis Benchmark Workbench).

---

## 1. Lịch sử Phát hành & Commit trên GitHub (`tanbaycu/codeatlas`)

| Mốc phiên bản | Commit SHA | Nội dung chính | Quy mô thay đổi |
| :--- | :--- | :--- | :--- |
| **v0.1.0 → v0.3.0** (Phases 1–3) | `1d321b3` | Khởi tạo monorepo hoàn chỉnh gồm AST Parser đa ngôn ngữ, Core Graph Engine, Hybrid Graph-Augmented Retrieval, Incremental Git/Hash Updater, Benchmark Engine 4 suite, 20 REST API endpoints, CLI & WebGL2 Workbench | `159 files`, `+36,592` lines |
| **v0.4.0** (Phase 4) | `b8ed382` | Bổ sung Architectural Abstraction Engine (Louvain Modularity $Q$, Robert C. Martin $C_a/C_e/I/A/D$, SCC Layering, DSM), 5 biểu đồ SVG tương tác UI, suite benchmark `'abstraction'`, bộ sinh 6 SVG thực nghiệm + [BENCHMARK_REPORT.md](./docs/BENCHMARK_REPORT.md), REST API #21 & CLI `abstract` | `55 files`, `+9,189 / -234` lines |
| **v0.4.0 Cleanup & Sync** | *(bản hiện tại)* | Dọn dẹp file skeleton dư thừa từ Wave 1, xóa cache SQLite runtime cục bộ, đồng bộ `"version": "0.4.0"` trên toàn bộ 5 `package.json`, và xuất file `CHANGELOG.md` | Xem Mục 3 & 4 |

---

## 2. Chi tiết Kiến trúc & Tính năng Đã Xây dựng theo Từng Phase

### Phase 1 — AST Parsing Đa ngôn ngữ, Core Graph Engine & SQLite Store
- **AST & Symbol Resolution (`packages/core/src/parsers/`)**:
  - `wasmRuntime.ts`, `AnalyzerRegistry.ts`, `TypeScriptAnalyzer.ts`, `PythonAnalyzer.ts`, `astUtils.ts`, `moduleResolver.ts`, `scanner.ts`, `gitignore.ts`, `graphBuilder.ts`, `pathUtils.ts`.
  - Trích xuất AST đa ngôn ngữ (TypeScript, JavaScript, Python) bằng `web-tree-sitter` + `tree-sitter-wasms`, sinh các loại đỉnh (`file`, `function`, `class`, `method`, `interface`, `type`, `variable`) và 5 loại cạnh (`IMPORTS`, `DEFINES`, `CALLS`, `EXTENDS`, `IMPLEMENTS`).
- **Core Graph Algorithms (`packages/core/src/graph/`)**:
  - `CodeGraph.ts`: Mô hình đồ thị có hướng có trọng số.
  - `tarjan.ts`: Thuật toán **Tarjan Strongly Connected Components (SCC)** dạng iterative (`Int32Array`) — đã kiểm thử không tràn stack ở `15,000` đỉnh.
  - `pagerank.ts`: **Weighted PageRank** hỗ trợ vector `personalization` và duyệt hai chiều (`bidirectional`) cho retrieval.
  - `impact.ts`: **Change Impact Analysis** bằng Bounded Weighted BFS (`upstream`, `downstream`, `both`).
  - `metrics.ts`: Tính *Cyclomatic Complexity*, *Martin Instability* $I = C_e / (C_a + C_e)$, *Graph Density* và tổng hợp top-ranked hubs.
- **Persistence, REST API & Workbench v1**:
  - `SqliteGraphStore.ts` (`node:sqlite` trên Node.js `>= 24`), `IndexPipeline.ts`, `GitHubSourceManager.ts`.
  - Hono API Endpoints `#1–#10` trong `packages/core/src/server/app.ts` + `exportFormatter.ts`.
  - Commander CLI (`packages/cli/src/program.ts`) với `index`, `analyze`, `impact`, `cycles`, `serve`.
  - React Web Workbench (`apps/web/src/`) dùng Sigma.js v4 WebGL2, Graphology & ForceAtlas2 (`GraphExplorerView`, `ImpactSimulatorView`, `BenchmarkMetricsView`, `CyclesDrawer`, `NodeInspectorDrawer`).

### Phase 2 — Graph-Augmented Hybrid Retrieval (`@codeatlas/core` + UI + CLI)
- **Retrieval Engine (`packages/core/src/retrieval/`)**:
  - `tokenizer.ts`: Code-aware tokenizer tách identifier `camelCase` / `snake_case`.
  - `chunker.ts`: Trích xuất `CodeChunk` theo ranh giới AST với fallback cấp file.
  - `bm25.ts`: Tự cài đặt **Multi-field Okapi BM25F (`BM25Index`)** hỗ trợ cập nhật/xóa chunk theo ngữ cảnh (không dùng SQLite FTS5).
  - `hnsw.ts`: Tự cài đặt chỉ mục vector **HNSW (`HnswIndex`)** lưu trữ trên `Float32Array`.
  - `embeddings.ts`: Hỗ trợ 2 chế độ offline (`local-onnx` với `Xenova/all-MiniLM-L6-v2` 384 chiều qua `@huggingface/transformers`, và `hashed-ngram` không cần tải model) cùng tùy chọn BYOK (`openai`, `gemini`).
  - `rrf.ts`, `graphAugmented.ts`, `engine.ts`, `synthesizer.ts`: Hợp nhất **Reciprocal Rank Fusion (RRF)** với **Bidirectional Personalized PageRank + K-Hop Structural Expansion**, kèm tùy chọn tổng hợp câu trả lời GraphRAG kèm trích dẫn dòng code.
- **Service, API `#11–#15`, CLI & UI**:
  - `RetrievalService.ts` + bảng `embedding_cache` trong SQLite.
  - CLI `search` (`--ablation`, `--mode`, `--provider`, `--top-k`) & `index --with-retrieval`.
  - Web UI `RetrievalLabView.tsx` + các panel `RetrievalIndexBar`, `AblationControlsPanel`, `AblationComparisonGrid`, `OverlapAndGraphPanel`, `GraphRagSynthesisDrawer`.

### Phase 3 — Delta Incremental Indexing & 2-Axis Benchmark Suite
- **Incremental Indexing (`packages/core/src/indexer/`)**:
  - `GitDiffDetector.ts`: Phát hiện thay đổi qua `git-diff` (kèm guard cách ly không dính repo `.git` cha trên Windows) hoặc fallback `hash-diff`.
  - `IncrementalUpdater.ts`: Cập nhật delta nguyên tử vào SQLite, làm mới `BM25Index.removeChunk` và `embedding_cache`, đảm bảo tương đồng đồ thị 100% (`graphParityOk`) so với lập chỉ mục toàn bộ từ đầu.
- **Benchmark Engine (`packages/benchmark/src/`)**:
  - `syntheticGenerator.ts`, `gitUtils.ts`, `metrics.ts` (`Recall@k`, `Precision@k`, `MRR`, `NDCG@k`, phân vị độ trễ), `perfBenchmark.ts`, `gitCochangeBenchmark.ts`, `sweBenchBenchmark.ts`, `reportExporter.ts` (**JSON**, **CSV**, **Markdown**, **LaTeX `booktabs`**), `runner.ts` (`CodeAtlasBenchmarkRunner`).
  - Tập ground-truth đa ngôn ngữ `fixtures/sample-polyglot/` và `fixtures/swebench-lite-sample/` (`dataset.json` + 14 tệp TS/Py mẫu).
  - REST API `#16–#20` (`POST /api/repos/:repoId/reindex/incremental`, CRUD `/api/benchmarks/*`), CLI `index --incremental` & `benchmark`, và `ResearchBenchmarkTab` UI.

### Phase 4 — Architectural Abstraction Engine & Analytical SVG Charts (`v0.4.0`)
- **Trừu tượng hóa Kiến trúc (`packages/core/src/graph/louvain.ts`, `abstraction.ts`, `types/abstraction.ts`)**:
  - Giải thuật **Louvain Community Detection** tối ưu Newman–Girvan weighted modularity $Q$.
  - Tính chỉ số **Robert C. Martin** cho từng mô-đun: $C_a$ (`afferentCoupling`), $C_e$ (`efferentCoupling`), Instability $I = C_e / (C_a + C_e)$, Abstractness $A$, khoảng cách tới Main Sequence $D = |A + I - 1|$, phân vùng thiết kế (`main-sequence`, `zone-of-pain`, `zone-of-uselessness`), độ gắn kết `cohesion`.
  - **SCC Condensation & Topological Layering**: Gộp SCC cấp mô-đun thành DAG rút gọn, gán tầng từ tầng nền (`layer = 0`), gắn cờ `isCyclic` và `isLayerViolation`, tạo ma trận **DSM (`DsmMatrix`)** sắp theo tầng, `pageRankGini`, `instabilityHistogram` và `degreeHistogram`.
- **Biểu đồ SVG Tương tác trên Web Workbench (`apps/web/src/components/charts/`)**:
  - `chartMath.ts`, `MainSequenceScatterChart.tsx`, `DependencyMatrixChart.tsx`, `GroupedMetricsBarChart.tsx`, `ScalingCurvesChart.tsx`, `DistributionHistogramChart.tsx` (100% React + SVG, zero dependency mới).
  - Bổ sung chế độ siêu đồ thị **Module** / **Community**, overlay **Layer** / **Robert C. Martin Zone**, `ModuleInspectorDrawer.tsx` vào `GraphExplorerView.tsx`; nâng cấp `ArchitectureTelemetrySection.tsx` & `AbstractionBenchmarkSection.tsx` đáp ứng responsive Desktop (`1440x900`) & Mobile (`390x844`).
- **Benchmark Suite thứ 5 & Publication SVG Renderer (`packages/benchmark/src/`)**:
  - `abstractionBenchmark.ts`: Suite `'abstraction'` đo Directory vs Louvain trên repo mục tiêu và 3 mốc quy mô tổng hợp (`80 / 160 / 320` files ở chế độ `standard`).
  - `chartRenderer.ts`: Sinh 6 biểu đồ vector SVG chuẩn xuất bản (`main-sequence-directory.svg`, `main-sequence-community.svg`, `dsm-matrix.svg`, `ablation-comparison.svg`, `incremental-speedup.svg`, `scaling-throughput.svg`), sơ đồ Mermaid (`formatMermaidAbstractionDiagram`), và báo cáo thực nghiệm (`buildEmpiricalMarkdownReport`).
- **REST API #21 & CLI `v0.4.0`**:
  - `GET /api/repos/:repoId/abstraction?mode=directory|community&depth=2&resolution=1.0` (`packages/core/src/server/app.ts`).
  - `codeatlas abstract <target>` và `codeatlas benchmark --charts-dir <dir> --report-out <file>` (`packages/cli/src/program.ts`).

---

## 3. Báo cáo Kiểm toán & Dọn dẹp Hệ thống (Cleanup Audit)

Trước khi đóng gói bản phát hành `v0.4.0`, hệ thống đã được rà soát toàn diện các file nguồn (`107` file nguồn trong `src/`), file kiểm thử, phụ thuộc trong `package.json` và artifact sinh ra trong quá trình phát triển:

1. **Đã loại bỏ mã nguồn / test skeleton lỗi thời**:
   - Xóa `packages/benchmark/tests/benchmark.test.ts` (bài test skeleton Wave 1 `describe('@codeatlas/benchmark skeleton', ...)` đã được thay thế hoàn toàn bởi `metrics.test.ts`, `runner.test.ts` và `abstractionAndCharts.test.ts`).
   - Xóa interface stub `BenchmarkCaseResult` và dòng import dư `@codeatlas/core` liên quan trong [packages/benchmark/src/index.ts](./packages/benchmark/src/index.ts).
2. **Đã dọn dẹp tệp runtime & đồng bộ phiên bản**:
   - Xóa tệp cache SQLite cục bộ phát sinh khi dev/test trước đó: `.codeatlas/codeatlas.db` (`9,383,936` bytes), `.codeatlas/codeatlas.db-shm` (`32,768` bytes), `.codeatlas/codeatlas.db-wal` (`267,832` bytes) — tổng cộng ~`9.68 MB` tệp runtime tạm.
   - Xóa các thư mục/tệp tạm `codeatlas-*` trong `$env:TEMP` (nếu có).
   - Đồng bộ trường `"version"` từ `"0.1.0"` lên `"0.4.0"` trên toàn bộ 5 manifest: [package.json](./package.json), [packages/core/package.json](./packages/core/package.json), [packages/cli/package.json](./packages/cli/package.json), [packages/benchmark/package.json](./packages/benchmark/package.json) và [apps/web/package.json](./apps/web/package.json).
3. **Kết quả rà soát mã nguồn & giữ lại có chủ đích**:
   - Quét tham chiếu trên toàn bộ `107` file nguồn (`packages/*/src/**`, `apps/web/src/**`): **`0` file nguồn không được tham chiếu** (`UNREFERENCED_SRC = []`).
   - Kiểm tra dependency trên toàn bộ 5 `package.json`: **`0` package phụ thuộc dư thừa** (`POTENTIALLY_UNUSED_DEPS = []`).
   - **Giữ lại có chủ đích**: `.codeatlas/models/Xenova/all-MiniLM-L6-v2/` (`22,972,370` bytes ONNX weights + tokenizer/config, đã được `.gitignore` loại trừ khỏi Git) để embedding provider `local-onnx` tiếp tục hoạt động offline ngay lập tức mà không phải tải lại mô hình.

---

## 4. Kết quả Xác minh & Số liệu Thực nghiệm Mới nhất

### Xác minh Tự động Sau Dọn dẹp (`v0.4.0`)
- `pnpm -r typecheck`: Exit `0` trên cả 4 package (`@codeatlas/core`, `@codeatlas/web`, `@codeatlas/benchmark`, `@codeatlas/cli`).
- `pnpm test` (`vitest run`): **`29/29` file test pass, `125/125` test case pass** trong `28.92s` (`0` failed, `0` skipped).
- `pnpm -r build`: Exit `0` trên cả 4 package (Vite `v8.4.0` build `2221` modules cho `@codeatlas/web` trong `3.10s`).

### Tóm tắt Thực nghiệm ([docs/BENCHMARK_REPORT.md](./docs/BENCHMARK_REPORT.md))
- **Codebase mục tiêu (`linhtinh`, `standard`)**: `160` files, `877` symbols, `1037` nodes, `2308` edges | Thông lượng `23.83 files/s` | Heap `54.57 MB`.
- **Trừu tượng hóa Kiến trúc**: Directory (`depth=2`): `7` modules, nén `99.32%`, $Q = 0.5482$; Louvain Community ($\gamma=1.0$): `18` modules, nén `98.26%`, **$Q = 0.7067$**.
- **Incremental Indexing (`parity=OK`)**: Tối đa **`4.31x`** (`9140.82 ms -> 2119.28 ms`), trung bình **`2.47x`**.
- **SWE-bench Lite Sample (`n=8`)**:
  - `hashed-ngram`: `graph-augmented` đạt Recall@5 **`93.75%`** (`+15.38%` vs BM25) và NDCG@10 **`0.8779`** (`+5.83%`).
  - `local-onnx` (`Xenova/all-MiniLM-L6-v2`): `graph-augmented` đạt Recall@5 **`100.00%`** (`+23.08%` vs BM25) và NDCG@10 **`0.9329`** (`+12.46%`).

### Tài liệu & Biểu đồ Liên quan
- [README.md](./README.md) · [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) · [docs/BENCHMARK_REPORT.md](./docs/BENCHMARK_REPORT.md)
- Biểu đồ SVG thực nghiệm (`docs/charts/`):
  - [main-sequence-directory.svg](./docs/charts/main-sequence-directory.svg)
  - [main-sequence-community.svg](./docs/charts/main-sequence-community.svg)
  - [dsm-matrix.svg](./docs/charts/dsm-matrix.svg)
  - [ablation-comparison.svg](./docs/charts/ablation-comparison.svg)
  - [incremental-speedup.svg](./docs/charts/incremental-speedup.svg)
  - [scaling-throughput.svg](./docs/charts/scaling-throughput.svg)
