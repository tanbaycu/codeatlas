# Kiến trúc Hệ thống CodeAtlas (System Architecture Specification)

Tài liệu này quy định thiết kế kiến trúc lõi, mô hình đồ thị hình thức, ranh giới module giữa các package trong monorepo và hợp đồng giao tiếp cho các pha triển khai Wave 2 – Phase 3.

---

## 1. Mô hình Đồ thị Hình thức (Formal Graph Model)

Hệ thống biểu diễn toàn bộ cấu trúc phụ thuộc của một repository dưới dạng đồ thị có hướng có trọng số (**Directed Weighted Property Graph**):

$$
G = (V_{\text{file}} \cup V_{\text{sym}}, \; E_{\text{imp}} \cup E_{\text{def}} \cup E_{\text{call}} \cup E_{\text{inh}})
$$

### 1.1 Tập Đỉnh ($V = V_{\text{file}} \cup V_{\text{sym}}$)

Mọi đỉnh thuộc `GraphNode` đều chuẩn hóa đường dẫn `filePath` theo chuẩn POSIX (`/`) tương đối từ root của repository:

- **$V_{\text{file}}$ (`kind = 'file'`)**: Đại diện cho từng tệp mã nguồn thuộc ngôn ngữ hỗ trợ (`typescript`, `javascript`, `python`).
- **$V_{\text{sym}}$ (`kind ∈ {'function', 'class', 'method', 'interface', 'type', 'variable'}`)**: Đại diện cho các symbol cấp ngữ nghĩa được trích xuất từ AST, kèm thông tin `qualifiedName`, `range`, `exported`, `signature`, `docComment`, `complexity`, `loc` và `contentHash`.

**Quy ước định danh tất định (Deterministic Node ID):**
- File node: `file:<posixRelativePath>` (ví dụ: `file:ts/service.ts`)
- Symbol node: `sym:<posixRelativePath>#<qualifiedName>` (ví dụ: `sym:ts/service.ts#UserRecord.summary`)

### 1.2 Tập Cạnh ($E = E_{\text{imp}} \cup E_{\text{def}} \cup E_{\text{call}} \cup E_{\text{inh}}$)

Mỗi cạnh thuộc `GraphEdge` mang một `EdgeKind`, trọng số `weight` mặc định từ `DEFAULT_EDGE_WEIGHTS`, và `metadata` (`line`, `specifier`, `resolved`):

| Tập cạnh | `EdgeKind` | Quan hệ nguồn → đích | Trọng số mặc định | Ý nghĩa phân tích |
| :--- | :--- | :--- | :---: | :--- |
| $E_{\text{imp}}$ | `IMPORTS` | `file` → `file` | `0.75` | Phụ thuộc module/import (bao gồm barrel re-export & relative import Python) |
| $E_{\text{def}}$ | `DEFINES` | `file` → `symbol` hoặc `class` → `method` | `0.50` | Quan hệ sở hữu/khai báo cấu trúc phân cấp |
| $E_{\text{call}}$ | `CALLS` | `symbol`/`file` → `symbol` | `1.00` | Lời gọi hàm, phương thức (`self.helper()`, cross-file call) |
| $E_{\text{inh}}$ | `EXTENDS` | `class`/`interface` → `class`/`interface` | `0.95` | Kế thừa lớp hoặc mở rộng interface |
| $E_{\text{inh}}$ | `IMPLEMENTS` | `class` → `interface` | `0.90` | Lớp hiện thực hóa hợp đồng interface |

**Edge ID tất định:** `<kind>:<source>-><target>` (kèm discriminator nếu trùng cặp đỉnh/loại ở các dòng khác nhau hoặc gộp metadata hợp nhất).

---

## 2. Bảng Phân Định Sở Hữu Thuật Toán (Algorithmic Ownership Table)

Để đảm bảo giá trị nghiên cứu và tính kiểm soát hoàn toàn ở tầng phân tích đồ thị, CodeAtlas tách biệt rõ thuật toán **100% tự cài đặt** trong `@codeatlas/core` với các thư viện hạ tầng:

| Thành phần / Nhiệm vụ | Sở hữu | Công nghệ / Giải thuật sử dụng | Ghi chú triển khai |
| :--- | :--- | :--- | :--- |
| **AST Parsing & Grammar WASM** | Infrastructure Lib | `web-tree-sitter@0.24.7` + `tree-sitter-wasms@0.1.13` | Chỉ dùng để sinh Concrete Syntax Tree; duyệt AST và trích xuất semantics do adapter tự viết |
| **Import & Symbol Resolution** | **100% Custom Core Engine** | Resolver TS/JS (`index.ts` barrel, `.ts/.tsx/.js`) & Python (`.`, `..`, `__init__.py`) | Không phụ thuộc `tsc` runtime compiler API hay Python interpreter |
| **Graph Construction** | **100% Custom Core Engine** | Adjacency list + Deterministic ID builder | Chuẩn hóa thành `SerializedGraph` bất biến |
| **Cycle Detection (Phụ thuộc vòng)** | **100% Custom Core Engine** | **Tarjan's Strongly Connected Components (SCC)** ($O(|V| + |E|)$) | Phát hiện cụm có `size > 1` hoặc self-loop; phân tách file-level & symbol-level |
| **Centrality Ranking** | **100% Custom Core Engine** | **Weighted PageRank** (power iteration + dangling node redistribution) | Hỗ trợ lọc `edgeKinds`, `dampingFactor`, `tolerance` |
| **Change Impact Analysis** | **100% Custom Core Engine** | **Bounded Weighted BFS / Propagation** (`upstream`, `downstream`, `both`) | Suy giảm trọng số theo độ sâu và giữ vết đường đi ngắn nhất/ảnh hưởng lớn nhất |
| **Structural Metrics** | **100% Custom Core Engine** | Cyclomatic Complexity, Graph Density, Martin Instability $I = \frac{C_e}{C_a + C_e}$ | Theo dõi `timingsMs` cho 5 giai đoạn pipeline |
| **Persistence & Incremental Cache** | Platform / Infra | Node.js built-in `node:sqlite` (`DatabaseSync`) | Không cần native addon C++ (`better-sqlite3`); lưu schema quan hệ + snapshot |
| **HTTP REST API** | Infrastructure Lib | `hono` + `@hono/node-server` | Routing mỏng, validation DTO, gọi thẳng Core Engine & SQLite store |
| **CLI Runner** | Infrastructure Lib | `commander` | Parsing tham số terminal và format output |
| **Graph Canvas & Force Layout (UI)** | Infrastructure Lib | `sigma` + `graphology` + `graphology-layout` + `graphology-layout-forceatlas2` | **Chỉ dùng ở Frontend** để dựng tọa độ và render WebGL; không chạy thuật toán đồ thị phân tích trên UI |

---

## 3. Ranh giới Package & Hợp đồng Wave 2 (Package Boundaries & Wave 2 Contracts)

### 3.1 Ranh giới các Package

1. **`packages/core` (`@codeatlas/core`)**:
   - Không phụ thuộc React, Sigma hay Commander.
   - Chứa `types/` (Single Source of Truth), `parsers/` (TS/JS & Python Tree-sitter analyzers), `graph/` (builder, resolvers, Tarjan SCC, PageRank, Impact BFS, metrics), `storage/` (`node:sqlite` repository store), và `server/` (Hono REST API app).
2. **`packages/cli` (`@codeatlas/cli`)**:
   - Chỉ import từ `@codeatlas/core` và `commander`.
   - Cung cấp binary `codeatlas` với các lệnh: `analyze`, `serve`, `impact`, `cycles`, `metrics`.
3. **`packages/benchmark` (`@codeatlas/benchmark`)**:
   - Chỉ import từ `@codeatlas/core`.
   - Chạy kịch bản benchmark trên `fixtures/sample-polyglot` và các repository thực tế, thu thập `StageTimingsMs` và xuất kết quả JSON/Markdown.
4. **`apps/web` (`@codeatlas/web`)**:
   - Ứng dụng SPA thuần trình duyệt (React 19 + Vite + Tailwind CSS v4 + Sigma.js + Graphology).
   - **Không** import trực tiếp mã runtime Node/WASM từ `@codeatlas/core`; toàn bộ giao tiếp dữ liệu đi qua HTTP `/api/*` (Vite dev proxy tới `http://127.0.0.1:4173`).

### 3.2 Hợp đồng Wave 2 theo Worker

| Wave 2 Module | Phạm vi tệp sở hữu dự kiến | Hợp đồng bắt buộc tuân thủ |
| :--- | :--- | :--- |
| `parsers` | `packages/core/src/parsers/*` | Cài đặt `LanguageAnalyzer` (`init`, `parseFile`), trả về `ParsedFileResult` với POSIX `filePath` |
| `graph-engine` | `packages/core/src/graph/*` | Nhận `ParsedFileResult[]`, xuất `SerializedGraph`, `SccCluster[]`, `PageRankResult`, `ImpactResult`, `NodeMetrics[]`, `RepoMetricsSummary` |
| `sqlite-storage` | `packages/core/src/storage/*` | Dùng `node:sqlite` (`DatabaseSync`), lưu tại `.codeatlas/codeatlas.db` (hoặc path cấu hình), hỗ trợ incremental cache theo `contentHash` |
| `api-server` | `packages/core/src/server/*` | Cài đặt Hono server tại `127.0.0.1:4173` phục vụ đầy đủ 10 endpoints khớp DTO trong `packages/core/src/types/api.ts` |
| `cli` | `packages/cli/src/*` | Cài đặt `codeatlas` CLI dùng `commander` và gọi pipeline/server của `@codeatlas/core` |
| `workbench-ui` | `apps/web/src/*` | Thay thế placeholder `apps/web/src/main.tsx`, dựng Workbench dùng Sigma.js + Graphology + Lucide icons |

---

## 4. Hợp đồng REST API (Exact REST API Contract)

Mọi response lỗi đều dùng chuẩn `ApiErrorResponse`: `{ error: { code, message, details? } }`.

| # | Method & Endpoint | Request (Body / Query) | Response DTO (`packages/core/src/types/api.ts`) | Mô tả |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `GET /api/health` | — | `HealthResponse` | Kiểm tra trạng thái server, phiên bản, uptime, và kết nối SQLite |
| 2 | `GET /api/repos` | — | `ReposListResponse` | Danh sách các repository đã lập chỉ mục trong SQLite |
| 3 | `POST /api/index/local` | Body: `IndexLocalRequest` (`{ path, name?, forceReindex?, includeTests? }`) | `IndexResponse` | Quét, phân tích AST, chạy thuật toán đồ thị và lưu repository cục bộ |
| 4 | `POST /api/index/github` | Body: `IndexGitHubRequest` (`{ repoUrl, branch?, name?, forceReindex? }`) | `IndexResponse` | Clone shallow repository từ GitHub về vùng tạm và lập chỉ mục |
| 5 | `GET /api/repos/:repoId/graph` | Query: `GraphViewQuery` (`level`, `language`, `edgeKinds`, `focusNodeId`, `depth`, `limit`, `search`) | `GraphViewResponse` | Trả về subgraph/full graph kèm `NodeMetrics` để hiển thị trên Sigma canvas |
| 6 | `GET /api/repos/:repoId/node/:encodedNodeId` | Path: `encodeURIComponent(nodeId)` | `NodeDetailResponse` | Chi tiết node, độ đo, neighbors `incoming`/`outgoing`, `definedSymbols`, và `sourceSnippet` |
| 7 | `POST /api/repos/:repoId/impact` | Body: `ImpactRequest` (`{ targetNodeId, direction?, maxDepth?, edgeKinds?, minWeight? }`) | `ImpactResponse` | Chạy phân tích lan truyền ảnh hưởng từ `targetNodeId` |
| 8 | `GET /api/repos/:repoId/cycles` | — | `CyclesResponse` | Toàn bộ các cụm phụ thuộc vòng (Tarjan SCC) và cạnh nội bộ trong vòng |
| 9 | `GET /api/repos/:repoId/metrics` | — | `MetricsResponse` | Bảng tổng hợp `RepoMetricsSummary` và `NodeMetrics[]` |
| 10 | `GET /api/repos/:repoId/metrics/export` | Query: `format=json \| csv` | `MetricsExportResponse` (hoặc `text/csv`) | Xuất dữ liệu độ đo phục vụ báo cáo luận văn và đối chiếu thực nghiệm |

---

## 5. Ghi chú Kỹ thuật WASM & Visualization (Sigma + Graphology)

Kết quả kiểm chứng thực tế trên môi trường mục tiêu (**Windows, Node.js v24.12.0, pnpm v12.23.0, TypeScript v7.0.2**):

### 5.1 `web-tree-sitter@0.24.7` & `tree-sitter-wasms@0.1.13` trên Windows / Node 24
- Trong pnpm strict `node_modules`, việc resolve `.wasm` phải neo từ `packages/core` bằng `createRequire(import.meta.url)` bên trong `@codeatlas/core`:
  - `web-tree-sitter/tree-sitter.wasm`
  - `tree-sitter-wasms/out/tree-sitter-typescript.wasm`
  - `tree-sitter-wasms/out/tree-sitter-tsx.wasm`
  - `tree-sitter-wasms/out/tree-sitter-javascript.wasm`
  - `tree-sitter-wasms/out/tree-sitter-python.wasm`
- **Lưu ý Windows ESM**: Nếu dùng dynamic `import()` với đường dẫn tuyệt đối do `require.resolve()` trả về (`C:\...`), Node 24 báo lỗi `ERR_UNSUPPORTED_ESM_URL_SCHEME`. Cần import trực tiếp `'web-tree-sitter'` (hoặc chuyển qua `pathToFileURL(resolved).href`) và truyền `Parser.init({ locateFile: () => wtsWasmPath })`.
- Trên `web-tree-sitter@0.24.7`, module ESM export `{ default: Parser }` (trong đó `Parser.Language.load(wasmPath)` hoạt động ổn định cho cả 4 grammar `typescript`, `tsx`, `javascript`, `python`).

### 5.2 `node:sqlite` trên Node v24.12.0
- `node:sqlite` tích hợp sẵn các API `DatabaseSync`, `StatementSync`, `Session`, `backup`, `constants` — không cần native build C++ (`better-sqlite3`). Khi chạy có thể xuất hiện `ExperimentalWarning` trên stderr (không ảnh hưởng exit code hay chức năng).

### 5.3 `sigma@4.0.6` + `graphology@0.26.0` (Lưu ý quan trọng cho `workbench-ui`)
- Đã kiểm chứng `sigma@4.0.6`, `graphology@0.26.0`, `graphology-layout@0.6.1`, `graphology-layout-forceatlas2@0.10.1` biên dịch sạch với TypeScript `7.0.2` (`moduleResolution: "Bundler"`) và Vite `8.4.0`.
- **Khác biệt API của Sigma v4 so với Sigma v2/v3**:
  - Khởi tạo chuẩn: `import Sigma from 'sigma'` (default hoặc named `{ Sigma }`), `import Graph from 'graphology'`, `import { circular } from 'graphology-layout'`, `import forceAtlas2 from 'graphology-layout-forceatlas2'`.
  - Tùy chọn hiển thị (`renderLabels`, `renderEdgeLabels`, `labelDensity`, `enableEdgeEvents`, ...) phải đặt bên trong `options.settings` (`new Sigma(graph, container, { settings: { renderEdgeLabels: true } })`), **không** đặt ở top-level `options`.
  - `NodeReducer` / `EdgeReducer` dùng thuộc tính `visibility: 'visible' | 'hidden'` (thay cho `hidden: boolean` ở v3), hỗ trợ declarative `styles` (`DEFAULT_STYLES`) và node/edge state (`setNodeState(id, { isHovered, isHighlighted, isHidden })`).
  - `sigma@4.0.6` tham chiếu `WebGL2RenderingContext` ở top-level module scope, do đó các unit test chạy trong Node (`environment: 'node'`) nên giữ pure graph-transform helpers tách khỏi file import trực tiếp `sigma`.

### 5.4 Monorepo Typecheck trước Build
- `@codeatlas/core` định nghĩa custom export condition `@codeatlas/source` trỏ tới `./src/index.ts`. Script `typecheck` của `@codeatlas/cli` và `@codeatlas/benchmark` chạy `tsc --noEmit --customConditions @codeatlas/source`, giúp `pnpm -r typecheck` chạy sạch ngay cả khi chưa chạy `pnpm build`.

---

## 6. Lộ trình Triển khai (Phase 1–3 Roadmap)

### Phase 1 — Foundation & Architecture (Hoàn tất)
- Khởi tạo monorepo pnpm (`@codeatlas/core`, `@codeatlas/cli`, `@codeatlas/benchmark`, `@codeatlas/web`).
- Chuẩn hóa Shared Core Types (`graph.ts`, `analysis.ts`, `parser.ts`, `api.ts`).
- Thiết lập bộ fixture kiểm thử đa ngôn ngữ (`fixtures/sample-polyglot/ts` & `py`), Core Engine, Hono REST API, CLI và Web Workbench.

### Phase 2 — Hybrid Retrieval, HNSW, Bidirectional PPR & GraphRAG (Hoàn tất)
- Mở rộng `PageRankOptions` cho Personalized & Bidirectional PageRank; bổ sung bộ kiểu `retrieval.ts` và 5 REST API endpoints cho Retrieval & Ablation Lab.
- Tự cài đặt Multi-field Okapi BM25 Inverted Index (không dùng SQLite FTS5), `Float32Array` HNSW Vector Index, Hybrid RRF và Graph-Augmented Retrieval (Bidirectional PPR + K-Hop Structural Expansion).
- Hỗ trợ Dual Embedding Providers (`local-onnx`, `hashed-ngram`, `openai`, `gemini`), lưu trữ `retrieval_indexes`, `retrieval_chunks`, `embedding_cache` trên `node:sqlite`, và Retrieval Lab trên Web Workbench.

### Phase 3 — Incremental Indexing, Benchmark Suite & Thesis Evaluation (Hoàn tất)
- Xây dựng **Incremental Indexing Engine** (`GitDiffDetector` + `hash-diff`, delta graph/SQLite patch, cập nhật gia tăng BM25 & tái sử dụng `embedding_cache`).
- Triển khai `@codeatlas/benchmark` với giao thức đánh giá 2 trục: **Hiệu năng / Tốc độ gia tăng** (*Performance & Incremental Speedup*) và **Độ chính xác** (*Git Co-change* & *SWE-bench Lite Sample* với Recall@k, MRR, NDCG@10).
- Bổ sung 5 REST API endpoints cho Incremental Re-index & Benchmark Suite, bảng `benchmark_runs` trên `node:sqlite`, xuất báo cáo `json` / `csv` / `markdown` / `latex` phục vụ luận văn.

### Phase 4 — Architectural Abstraction, Module Analytics & Thesis Charts (Đang triển khai)
- Bổ sung hệ kiểu trừu tượng hóa kiến trúc (`packages/core/src/types/abstraction.ts`), mở rộng `BenchmarkSuiteType` (`| 'abstraction'`) và `BenchmarkRunnerAdapter.generateCharts`.
- Tự cài đặt gom cụm **Louvain Modularity $Q$** vs gom nhóm theo cây thư mục (`depth`), tính bộ độ đo **Robert C. Martin ($C_a, C_e, I, A, D$ & Martin Zones)**, **SCC Condensation Topological Layering**, **Dependency Structure Matrix (DSM)** và **PageRank Gini Coefficient**.
- Bổ sung endpoint `GET /api/repos/:repoId/abstraction`, lệnh CLI `codeatlas abstract`, biểu đồ tương tác trên Web Workbench và sinh SVG headless (`GeneratedChartArtifact`) phục vụ báo cáo luận văn.

---

## 7. Đặc tả Truy hồi Mã nguồn & GraphRAG (Phase 2 — Formal Retrieval & GraphRAG Specification)

Phase 2 mở rộng đồ thị tri thức $G$ thành nền tảng **Graph-Augmented Code Retrieval** phục vụ nghiên cứu so sánh định lượng (**Ablation Study**) giữa 4 chiến lược truy hồi: `bm25`, `vector`, `hybrid`, và `graph-augmented`.

### 7.1 Trích xuất `CodeChunk` & Code-Aware Tokenization
- Mỗi đỉnh symbol (và tệp đại diện) trong $G$ được trích xuất thành một `CodeChunk` (`nodeId`, `chunkHash`, `signature`, `docComment`, `body`, `tokenCount`).
- Bộ tách từ chuyên biệt cho mã nguồn (*Code-Aware Tokenizer*) chuẩn hóa đường dẫn POSIX, tách `camelCase`, `PascalCase`, `snake_case`, và các định danh phân cấp dấu chấm (`.`) trước khi lập chỉ mục lexical.

### 7.2 Custom Multi-field Okapi BM25 Inverted Index (100% Custom — Không dùng SQLite FTS5)
Để kiểm soát hoàn toàn trọng số trường và công thức xếp hạng, tầng lexical **không sử dụng SQLite FTS5** mà tự cài đặt Inverted Index trong `@codeatlas/core`:
- Phân tách văn bản mỗi `CodeChunk` thành các trường có trọng số độc lập: `name`, `qualifiedName`, `signature`, `filePath`, `docComment`, `body`.
- Tính điểm theo mô hình **Multi-field Okapi BM25** với tham số $k_1, b$ và $\text{IDF}(t) = \ln\left(1 + \frac{N - n_t + 0.5}{n_t + 0.5}\right)$, đồng thời trả về `matchedTerms` phục vụ giải thích kết quả.

### 7.3 Custom `Float32Array` HNSW Vector Index (100% Custom)
- Tự triển khai chỉ mục tìm kiếm láng giềng gần đúng **Hierarchical Navigable Small World (HNSW)** bằng `Float32Array` liên tiếp cho các vector đã chuẩn hóa $L_2$ (cho phép tính tương đồng cosine qua tích vô hướng $O(d)$).
- Cấu hình qua `HnswParams`: `M` (số liên kết tối đa mỗi tầng), `efConstruction` (độ sâu beam khi chèn), `efSearch` (độ sâu beam khi truy vấn), và `seed` PRNG tất định để kết quả tái lập được khi benchmark.

### 7.4 Hybrid Reciprocal Rank Fusion (RRF)
Chế độ `hybrid` hợp nhất hai danh sách xếp hạng độc lập từ BM25 và HNSW Vector Index mà không cần chuẩn hóa thang điểm thô:

$$
\text{RRF}(d) = \frac{1}{k_{\text{rrf}} + \text{rank}_{\text{BM25}}(d)} + \frac{1}{k_{\text{rrf}} + \text{rank}_{\text{vector}}(d)}
$$

trong đó $k_{\text{rrf}}$ (`rrfK`, mặc định `60`) làm mượt đóng góp của các vị trí hạng cao.

### 7.5 Graph-Augmented Retrieval (Bidirectional Personalized PageRank + K-Hop Structural Expansion)
Chế độ `graph-augmented` khai thác cấu trúc phụ thuộc của $G$ để tìm cả các thành phần liên kết ngữ nghĩa mà truy vấn từ khóa/embedding đơn thuần dễ bỏ sót (`graphOnlyDiscoveries`):
1. **Seed Selection**: Chọn top `seedCount` đỉnh đạt điểm cao nhất từ Hybrid RRF làm tập hạt giống `seedNodeIds`.
2. **Bidirectional Personalized PageRank (PPR)**: Mở rộng `computePageRank` trong Core Graph Engine thông qua `PageRankOptions` (`personalization`, `bidirectional`, `reverseEdgeWeightFactor`). Khi `bidirectional = true`, bước đi ngẫu nhiên lan truyền theo cả cạnh xuôi ($u \to v$) lẫn cạnh ngược ($v \to u$ với hệ số giảm `reverseEdgeWeightFactor`), giúp bắt được cả *caller* lẫn *callee* / lớp cha-con quanh tập hạt giống.
3. **K-Hop Structural Expansion & Token Budget Packing**: Duyệt mở rộng tối đa `maxHops` bước qua các cạnh `CALLS`, `EXTENDS`, `IMPLEMENTS`, `IMPORTS`, `DEFINES`, ghi vết `GraphExpansionInfo` (`fromSeedId`, `hop`, `path`, `viaEdgeKind`), kết hợp điểm theo `graphAlpha` / `graphBeta`, và chọn kết quả trong ngưỡng `tokenBudget`.
4. **Ablation & Optional GraphRAG Synthesis**: Endpoint `/ablation` chạy đối chiếu 4 chế độ song song và tính `pairwiseOverlap`, `graphOnlyDiscoveries`, `RetrievalGraphOverlay`; endpoint `/query` hỗ trợ tùy chọn tổng hợp câu trả lời có trích dẫn mã nguồn (`GraphRagSynthesisResult`) qua `gemini` hoặc `openai`.

### 7.6 Kiến trúc Dual Embedding Provider

| `EmbeddingProviderId` | Cơ chế thực thi | Yêu cầu API Key | Hoạt động Offline | Ghi chú kỹ thuật |
| :--- | :--- | :---: | :---: | :--- |
| `local-onnx` | `@huggingface/transformers` (ONNX Runtime) | Không | Có (sau khi tải model) | Đã xác minh `@huggingface/transformers@4.3.2` trên Node v24.12.0 Windows nạp backend `onnxruntime-node@1.30.0` (`pipeline`, `env.backends.onnx.versions.node = "1.30.0"`). |
| `hashed-ngram` | Feature hashing n-gram chuẩn hóa $L_2$ thuần JS | Không | Có (100%) | Tất định, không cần mạng hay trọng số model; dùng làm fallback an toàn trong CI/test hoặc máy giới hạn RAM. |
| `openai` | HTTPS Embeddings API (`apiBaseUrl` cấu hình được) | Có | Không | Yêu cầu `apiKey` truyền trong request hoặc biến môi trường; lưu cache vector vào SQLite. |
| `gemini` | Google Gemini Embeddings API | Có | Không | Yêu cầu `apiKey`; lưu cache vector theo `chunkHash` để tránh gọi lại khi re-index. |

### 7.7 5 REST API Routes Mới & Lưu trữ SQLite (`node:sqlite`)

| # | Method & Endpoint | Request DTO | Response DTO | Mô tả |
| :-: | :--- | :--- | :--- | :--- |
| 11 | `GET /api/retrieval/providers` | — | `RetrievalProvidersResponse` | Liệt kê 4 embedding providers và trạng thái khả dụng (`available`, `offlineCapable`) |
| 12 | `GET /api/repos/:repoId/retrieval/status` | — | `RetrievalStatusResponse` | Kiểm tra repository đã dựng chỉ mục retrieval chưa và trả về `RetrievalIndexMeta` |
| 13 | `POST /api/repos/:repoId/retrieval/index` | `RetrievalIndexRequest` | `RetrievalIndexResponse` | Trích xuất `CodeChunk`, tính embedding (tận dụng `embedding_cache`), dựng BM25 + HNSW và lưu SQLite |
| 14 | `POST /api/repos/:repoId/retrieval/ablation` | `AblationQueryRequest` | `AblationQueryResponse` | Chạy đối chiếu `bm25`, `vector`, `hybrid`, `graph-augmented`, trả về `overlap` & `graphOverlay` |
| 15 | `POST /api/repos/:repoId/retrieval/query` | `RetrievalQueryRequest` | `RetrievalQueryResponse` | Truy vấn đơn chế độ, tùy chọn tổng hợp câu trả lời GraphRAG kèm trích dẫn (`synthesis`) |

**3 bảng SQLite bổ sung cho tầng Retrieval (`node:sqlite`):**
- `retrieval_indexes`: Lưu `repo_id`, `provider_id`, `model_id`, `dimensions`, `chunk_count`, `hnsw_params_json`, `cache_hits`, `cache_misses`, `timings_json`, `indexed_at`.
- `retrieval_chunks`: Lưu `repo_id`, `node_id`, `chunk_hash`, `kind`, `name`, `qualified_name`, `file_path`, `language`, `range_json`, `signature`, `doc_comment`, `body`, `token_count`.
- `embedding_cache`: Khóa chính tổng hợp `(chunk_hash, provider_id, model_id)` lưu `dimensions`, `vector_blob` (`Float32Array` nhị phân dạng `Uint8Array` / `BLOB`), và `created_at` nhằm tối đa hóa `cacheHits` khi tái lập chỉ mục.

---

## 8. Kiến trúc Phase 3: Incremental Indexing & Hệ thống Đánh giá Thực nghiệm

### 8.1 Đồ thị Phụ thuộc Phi chu trình giữa các Package (Acyclic Package DAG)

Để giữ kiến trúc module sạch và không phát sinh vòng lặp phụ thuộc giữa `@codeatlas/core` và `@codeatlas/benchmark`, Phase 3 áp dụng cơ chế **Dependency Inversion** thông qua `BenchmarkRunnerAdapter` định nghĩa trong `packages/core/src/types/benchmark.ts`:

```text
@codeatlas/cli  ──────────────▶  @codeatlas/benchmark  ──────────────▶  @codeatlas/core
     │                                                                        ▲
     └──────────────────── truyền BenchmarkRunnerAdapter vào server ──────────┘
```

- `@codeatlas/core` **tuyệt đối không** phụ thuộc hay import `@codeatlas/benchmark`.
- Hono server (`createApiApp`) nhận `benchmarkRunner?: BenchmarkRunnerAdapter` tùy chọn qua dependency injection; `@codeatlas/cli` khởi tạo runner từ `@codeatlas/benchmark` và truyền vào `startServer(...)`.

### 8.2 Incremental Indexing Engine (`GitDiffDetector` vs `hash-diff`)

Thay vì quét, phân tích AST và ghi đè toàn bộ repository mỗi lần có commit hoặc chỉnh sửa nhỏ, Phase 3 triển khai quy trình cập nhật đồ thị gia tăng (`IncrementalUpdateReport`):

1. **Phát hiện thay đổi (`IncrementalChangeSet`)**:
   - **Strict `GitDiffDetector`**: Kiểm tra chặt chẽ `realpathSync` của thư mục repo có trùng khớp root của Git worktree hay không (nhằm tránh đọc nhầm lịch sử git của thư mục cha khi phân tích fixture/subfolder). Nếu hợp lệ và có `baseCommitSha` đã lưu, chạy `spawnSync('git', ['diff', '--name-status', ...])` + `git status --porcelain` để thu danh sách `added`, `modified`, `deleted`, `unchanged`.
   - **Fallback `hash-diff`**: Khi thư mục không phải Git repository gốc (ví dụ `fixtures/sample-polyglot`), đối chiếu `SHA-256 contentHash` từng tệp với `file_parse_cache` đã lưu trong `node:sqlite`.
2. **Delta Parse & Importer Closure**:
   - Chỉ chạy lại `TypeScriptAnalyzer` / `PythonAnalyzer` trên `added ∪ modified` (`reparsedFiles`).
   - Xác định tập **affected importers** (các tệp hiện hữu có cạnh `IMPORTS`, `CALLS`, `EXTENDS`, `IMPLEMENTS` trỏ tới tệp bị thay đổi/xóa) để vá liên kết cạnh xuyên tệp chính xác mà không làm sai lệch cấu trúc (`graphParityOk`).
3. **Delta Graph / SQLite Patch & Incremental Retrieval**:
   - Cập nhật chênh lệch trên bảng `nodes`, `edges`, `file_parse_cache`, tính lại độ đo Tarjan SCC / PageRank / Instability và xuất `IncrementalTimingsMs` (`diffDetect`, `parseDelta`, `graphPatch`, `algorithms`, `persistDelta`, `retrievalPatch`, `total`).
   - Khi `updateRetrieval = true`, chỉ tái lập chunk cho node thay đổi và tái sử dụng vector đã có trong `embedding_cache` (đạt tỷ lệ `cacheHitRate` cao).

### 8.3 Giao thức Đánh giá 2 Trục (2-Axis Evaluation Protocol)

Hệ thống đánh giá trong `@codeatlas/benchmark` được thiết kế theo **hai trục định lượng độc lập**:

| Trục đánh giá | Suite (`BenchmarkSuiteType`) | Đầu vào & Phương pháp | Bộ độ đo chính |
| :--- | :--- | :--- | :--- |
| **Trục 1: Hiệu năng & Tốc độ gia tăng** | `performance`, `incremental` | Chạy lập chỉ mục toàn bộ so với đột biến 1 tệp / tỷ lệ nhỏ (`IncrementalScaleTrial`), cùng truy vấn lặp qua 4 chế độ | `speedup`, `parseReductionPct`, `cacheHitRate`, `graphParityOk`, `filesPerSecond`, `heapUsedMb`, `dbSizeKb`, `LatencyPercentiles` (`p50Ms`, `p95Ms`, `p99Ms`) |
| **Trục 2A: Lịch sử Git Co-change** | `git-cochange` | Khai thác các commit đa tệp thực tế của Git repo (hoặc synthetic Git fixture) dùng 1 file neo (*anchor*) để kiểm tra `analyzeImpact` và retrieval | `Recall@5`, `Recall@10`, `Precision@5`, `MRR`, `HitRate` |
| **Trục 2B: SWE-bench Lite Sample** | `swebench-sample` | Đánh giá 8 tác vụ thực tế tại `fixtures/swebench-lite-sample/` (triệu chứng nằm ở entrypoint, bản vá chạm cả file helper/base class dùng thuật ngữ khác biệt) | `Recall@5`, `Recall@10`, `Precision@5`, `MRR`, `NDCG@10`, `graphOnlyHitRate`, `deltaVsBm25` |

### 8.4 5 REST API Routes Mới & Bảng SQLite `benchmark_runs`

| # | Method & Endpoint | Request DTO | Response DTO | Mô tả |
| :-: | :--- | :--- | :--- | :--- |
| 16 | `POST /api/repos/:repoId/reindex/incremental` | `IncrementalReindexRequest` | `IncrementalReindexResponse` | Chạy cập nhật đồ thị gia tăng (`auto` / `git-diff` / `hash-diff`) và trả về `IncrementalUpdateReport` |
| 17 | `GET /api/benchmarks/runs` | — | `BenchmarkRunsListResponse` | Danh sách lịch sử các phiên chạy benchmark đã lưu |
| 18 | `GET /api/benchmarks/runs/:runId` | — | `RunBenchmarkResponse` | Chi tiết toàn bộ `BenchmarkSuiteResult` của một phiên benchmark |
| 19 | `POST /api/benchmarks/run` | `RunBenchmarkRequest` | `RunBenchmarkResponse` | Khởi chạy các suite (`performance`, `incremental`, `git-cochange`, `swebench-sample`) qua `BenchmarkRunnerAdapter` |
| 20 | `GET /api/benchmarks/runs/:runId/export` | Query: `format=json \| csv \| markdown \| latex` | Formatted document / JSON | Xuất bảng số liệu định lượng (bao gồm bảng LaTeX cho luận văn) |

**Bảng SQLite `benchmark_runs` (`node:sqlite`):**
- `run_id` (`TEXT PRIMARY KEY`), `repo_id` (`TEXT`), `repo_name` (`TEXT NOT NULL`), `suites_json` (`TEXT NOT NULL`), `provider_id` (`TEXT NOT NULL`), `scale_preset` (`TEXT NOT NULL`), `created_at` (`TEXT NOT NULL`), `total_duration_ms` (`REAL NOT NULL`), `avg_incremental_speedup` (`REAL`), `graph_aug_mrr` (`REAL`), `bm25_mrr` (`REAL`), `result_json` (`TEXT NOT NULL`).

---

## 9. Kiến trúc Phase 4: Trừu tượng hóa Kiến trúc, Phân tích Mô-đun & Biểu đồ Luận văn (v0.4.0)

Phase 4 nâng cấp CodeAtlas từ đồ thị mức tệp/ký hiệu chi tiết lên **mô hình kiến trúc cấp mô-đun (Architectural Abstraction Graph)** giúp đánh giá chất lượng thiết kế hệ thống ở tầm vĩ mô và xuất biểu đồ định lượng trực tiếp cho luận văn.

### 9.1 Hai Chiến lược Gom nhóm Mô-đun (`directory` vs `community` Louvain)

- **Chế độ `directory`**: Gom các đỉnh thuộc $V_{\text{file}}$ (và symbol sở hữu tương ứng) theo tiền tố đường dẫn POSIX tại độ sâu `depth` (mặc định tính theo gói/thư mục con), bảo toàn cấu trúc phân cấp vật lý do lập trình viên tổ chức.
- **Chế độ `community` (100% Custom Louvain Modularity $Q$)**: Tự cài đặt giải thuật tối ưu hóa **Louvain** đa pha (*local node moves* + *community graph aggregation*) với tham số phân giải `resolution` ($\gamma$) để phát hiện các mô-đun chức năng tự nhiên dựa trên mật độ liên kết thực tế:

$$
Q = \frac{1}{2m} \sum_{i, j} \left[ A_{ij} - \gamma \frac{k_i k_j}{2m} \right] \delta(c_i, c_j)
$$

trong đó $A_{ij}$ là trọng số cạnh giữa hai đỉnh, $k_i = \sum_j A_{ij}$, $m = \frac{1}{2} \sum_{i,j} A_{ij}$, và $\delta(c_i, c_j) = 1$ nếu $i, j$ thuộc cùng cộng đồng (`LouvainResult`, `LouvainCommunity`).

### 9.2 Bộ Độ đo Kiến trúc Robert C. Martin & Phân vùng Thiết kế

Mỗi siêu đỉnh `AbstractionModuleNode` được đánh giá đầy đủ các chỉ số ổn định và trừu tượng hóa:

| Độ đo | Ký hiệu / Trường | Công thức | Ý nghĩa kiến trúc |
| :--- | :--- | :--- | :--- |
| **Afferent Coupling** | `afferentCoupling` ($C_a$) | Số lượng phụ thuộc từ mô-đun ngoài đi vào mô-đun | Mức độ trách nhiệm / bị phụ thuộc của mô-đun |
| **Efferent Coupling** | `efferentCoupling` ($C_e$) | Số lượng phụ thuộc từ mô-đun đi ra các mô-đun ngoài | Mức độ nhạy cảm với thay đổi từ bên ngoài |
| **Instability** | `instability` ($I$) | $I = \frac{C_e}{C_a + C_e}$ ($0$ nếu cô lập) | $I \to 0$: ổn định cao; $I \to 1$: dễ biến động |
| **Abstractness** | `abstractness` ($A$) | $A = \frac{N_{\text{abstract}}}{N_{\text{sym}}}$ (`interface`, `type`, abstract) | Tỷ trọng hợp đồng trừu tượng trong mô-đun |
| **Main Sequence Distance** | `distanceFromMainSequence` ($D$) | $D = |A + I - 1| \in [0, 1]$ | Độ lệch khỏi đường cân bằng lý tưởng $A + I = 1$ |

**3 Phân vùng (`MartinZone`)**:
- `main-sequence`: Mô-đun nằm gần đường $A + I = 1$, cân bằng giữa tính trừu tượng và mức độ ổn định.
- `zone-of-pain`: Vùng $A$ thấp, $I$ thấp — mô-đun chứa mã cụ thể nhưng lại bị nhiều nơi phụ thuộc, rất cứng nhắc khi bảo trì.
- `zone-of-uselessness`: Vùng $A$ cao, $I$ cao — mô-đun định nghĩa nhiều trừu tượng nhưng ít thành phần sử dụng.

### 9.3 SCC Condensation, Phân tầng Tô-pô, DSM & Hệ số Gini

1. **SCC Condensation & Topological Layering**:
   - Dựng đồ thị siêu cạnh `AbstractionSuperEdge` giữa các mô-đun, chạy **Tarjan SCC** trên siêu đồ thị để co mỗi cụm phụ thuộc vòng mô-đun (`moduleCycleCount`) thành một đỉnh trong DAG rút gọn (*condensation DAG*).
   - Gán `layer` theo thứ tự tô-pô từ tầng gốc (`layer = 0`) lên tầng cao hơn (`layerCount`); mọi siêu cạnh đi ngược tầng (`source.layer < target.layer` hoặc cùng chu trình tùy hướng phụ thuộc chuẩn hóa) được gắn cờ `isLayerViolation = true` (`layerViolationCount`), cạnh nằm trong SCC gắn `isCyclic = true`.
2. **Dependency Structure Matrix (`DsmMatrix`)**:
   - Sắp xếp hàng/cột mô-đun theo `layer` và nhãn (`moduleIds`, `labels`, `layers`) để trực quan hóa ma trận phụ thuộc `DsmCell`, giúp nhận diện tức thời các điểm vi phạm kiến trúc và cụm vòng tròn quanh đường chéo chính.
3. **Phân bố PageRank Gini & Histograms**:
   - Tính **Gini Coefficient** (`pageRankGini` $\in [0, 1]$) phản ánh mức độ tập trung trọng tâm kiến trúc (Pareto/hub concentration) của PageRank, cùng `instabilityHistogram` và `degreeHistogram` (`HistogramBin[]`).

### 9.4 Hợp đồng API, CLI, Biểu đồ Tương tác & Headless SVG (`v0.4.0`)

| Thành phần | Giao diện / Đường dẫn | Mô tả chức năng |
| :--- | :--- | :--- |
| **REST API #21** | `GET /api/repos/:repoId/abstraction` | Query `AbstractionQuery` (`mode`, `depth`, `resolution`) → trả về `AbstractionGraphResponse` |
| **CLI Command** | `codeatlas abstract <target>` | Phân tích mô-đun `directory`/`community`, in tóm tắt Martin Zones, $Q$, layers, DSM & xuất JSON/SVG |
| **Benchmark Suite** | `suites: ['abstraction']` | Đo `AbstractionBenchmarkSection` & `AbstractionScaleTierResult[]`, lưu `abstractionModularityQ` vào `benchmark_runs` |
| **Charts (UI & Headless SVG)** | `BenchmarkRunnerAdapter.generateCharts` | Kết hợp biểu đồ tương tác trên Web Workbench với bộ xuất SVG vector không giao diện (`GeneratedChartArtifact`) cho báo cáo luận văn |
