# Báo cáo Đánh giá Thực nghiệm CodeAtlas — linhtinh

- **Run ID**: `bench-1795854861024-c1c6ea93`
- **Suites**: performance, incremental, git-cochange, swebench-sample, abstraction
- **Provider mặc định**: `hashed-ngram` (Scale preset: `standard`)
- **Tổng thời gian chạy**: 124075.37 ms
- **Thời điểm tạo**: 2026-11-28T08:34:21.025Z

## 1. Trừu tượng hóa Kiến trúc: Directory vs Louvain Community

| Chỉ số kiến trúc | Directory (`depth=2`) | Community (Louvain `γ=1.0`) |
| :--- | :---: | :---: |
| Số mô-đun ($|V_{\text{mod}}|$) | 7 | 18 |
| Số siêu cạnh ($|E_{\text{mod}}|$) | 1 | 11 |
| Tỷ lệ nén đồ thị | 99.32% | 98.26% |
| Modularity $Q$ | 0.5482 | 0.7067 |
| Số tầng tô-pô | 2 | 2 |
| Chu trình mô-đun (SCC) | 0 | 2 |
| Vi phạm phân tầng | 0 | 4 |
| Trung bình $I$ / $A$ / $D$ | 0.143 / 0.148 / 0.800 | 0.163 / 0.147 / 0.711 |
| PageRank Gini | 0.2986 | 0.2986 |

### Sơ đồ Kiến trúc Mô-đun (Louvain Community Layers)

```mermaid
flowchart TB
  classDef mainSeq fill:#0c2b22,stroke:#10b981,color:#e6edf3;
  classDef pain fill:#3b1219,stroke:#f43f5e,color:#fda4af;
  classDef useless fill:#33240a,stroke:#f59e0b,color:#fde68a;
  classDef cyclic stroke-width:2.5px,stroke-dasharray: 5 3;
  subgraph L0["Layer 0 (Foundation)"]
    M0["C1 · packages/core<br/>25 files | I=0.07 A=0.62 D=0.32"]
    class M0 pain,cyclic;
    M1["C4 · packages/core<br/>13 files | I=0.54 A=0.11 D=0.35"]
    class M1 pain,cyclic;
    M2["C5 · packages/core<br/>15 files | I=0.35 A=0.19 D=0.47"]
    class M2 pain,cyclic;
    M3["C2 · packages/core<br/>19 files | I=0.89 A=0.23 D=0.12"]
    class M3 mainSeq,cyclic;
    M4["C10 · fixtures/sample-polyglot<br/>5 files | I=0.00 A=0.14 D=0.86"]
    class M4 pain;
    M5["C11 · fixtures/swebench-lite-sample<br/>4 files | I=0.00 A=0.00 D=1.00"]
    class M5 pain;
    M6["C12 · fixtures/sample-polyglot<br/>5 files | I=0.00 A=0.00 D=1.00"]
    class M6 pain;
    M7["C13 · fixtures/swebench-lite-sample<br/>3 files | I=0.00 A=0.00 D=1.00"]
    class M7 pain;
    M8["C14 · fixtures/swebench-lite-sample<br/>3 files | I=0.00 A=0.29 D=0.71"]
    class M8 pain;
    M9["C15 · apps/web<br/>1 files | I=0.00 A=0.00 D=1.00"]
    class M9 pain;
    M10["C16 · packages/benchmark<br/>1 files | I=0.00 A=0.00 D=1.00"]
    class M10 pain;
    M11["C17 · packages/cli<br/>1 files | I=0.00 A=0.00 D=1.00"]
    class M11 pain;
    M12["C18 · (root)<br/>1 files | I=0.00 A=0.00 D=1.00"]
    class M12 pain;
    M13["C6 · packages/benchmark<br/>15 files | I=0.00 A=0.10 D=0.90"]
    class M13 pain;
    M14["C8 · packages/cli<br/>4 files | I=0.00 A=0.06 D=0.94"]
    class M14 pain;
    M15["C9 · fixtures/swebench-lite-sample<br/>4 files | I=0.00 A=0.25 D=0.75"]
    class M15 pain;
  end
  subgraph L1["Layer 1"]
    M16["C7 · apps/web<br/>9 files | I=0.33 A=0.36 D=0.31"]
    class M16 pain,cyclic;
    M17["C3 · apps/web<br/>32 files | I=0.76 A=0.31 D=0.07"]
    class M17 mainSeq,cyclic;
  end
  M0 -.->|"2 IMPORTS [CYCLE]"| M3
  M0 -.->|"4 IMPORTS [CYCLE]"| M1
  M3 -.->|"53 CALLS [CYCLE]"| M0
  M3 -.->|"18 CALLS [CYCLE]"| M1
  M3 -.->|"17 CALLS [CYCLE]"| M2
  M17 -->|"6 IMPORTS"| M0
  M17 -.->|"10 IMPORTS [CYCLE]"| M16
  M1 -.->|"17 IMPORTS [CYCLE]"| M0
  M1 -.->|"9 IMPORTS [CYCLE]"| M3
  M2 -.->|"9 IMPORTS [CYCLE]"| M0
  M16 -.->|"5 IMPORTS [CYCLE]"| M17
```

### Mở rộng Trừu tượng hóa theo Quy mô Tệp

| Mốc quy mô | Files | Symbols | Dir Modules | Louvain Comm. | Dir $Q$ | Comm. $Q$ | Comp. Ratio | Mean $D$ | Layers | Violations | Build (ms) | Louvain (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 80 files | 80 | 286 | 2 | 2 | 0.4968 | 0.4968 | 99.5% | 0.9939 | 1 | 0 | 12.12 | 12.65 |
| 160 files | 160 | 566 | 2 | 2 | 0.4967 | 0.4967 | 99.7% | 0.9969 | 1 | 0 | 14.12 | 17.11 |
| 320 files | 320 | 1126 | 2 | 2 | 0.4966 | 0.4966 | 99.9% | 0.9984 | 1 | 0 | 31.18 | 46.94 |

## 2. Đánh giá Truy hồi Mã nguồn trên SWE-bench Lite Sample

### Baseline Offline Provider (swebench-lite-sample, n=8, provider=`hashed-ngram`)

| Chế độ | Recall@5 | Recall@10 | Precision@5 | MRR | NDCG@10 | p50 (ms) | p95 (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| BM25 Lexical | 81.25% | 81.25% | 53.75% | 1.0000 | 0.8295 | 0.20 | 0.24 |
| Vector HNSW | 75.00% | 75.00% | 30.00% | 0.9375 | 0.7255 | 0.42 | 0.62 |
| Hybrid RRF | 87.50% | 87.50% | 38.75% | 0.9375 | 0.8295 | 0.79 | 1.39 |
| Graph-Augmented | 93.75% | 93.75% | 41.25% | 0.9375 | 0.8779 | 1.97 | 4.12 |

- **So với BM25 (Graph-Augmented)**: Recall@5 +15.38% | Recall@10 +15.38% | MRR -6.25% | NDCG@10 +5.83%

## 3. Hiệu năng Cập nhật Gia tăng (Incremental Indexing)

- **Tăng tốc trung bình**: 2.47x | **Tối đa**: 4.31x

| Phép thử | Tệp đổi | Full (ms) | Incremental (ms) | Speedup | Giảm Parse | Cache Hit | Graph Parity |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 1 file | 1 | 9140.82 | 2119.28 | 4.31x | 99.4% | 99.4% | OK |
| ~5% files | 8 | 6341.19 | 3193.46 | 1.99x | 95.0% | 95.0% | OK |
| ~15% files | 25 | 10843.28 | 4479.71 | 2.42x | 84.5% | 84.5% | OK |
| ~25% files | 41 | 10158.91 | 8629.17 | 1.18x | 74.7% | 74.7% | OK |

## 4. Kiểm chứng Lịch sử Git Co-change (synthetic-git-fixture, n=10)

- **Impact Analysis**: Recall@5 = 100.00% | Recall@10 = 100.00% | Precision@5 = 70.00% | MRR = 0.8000 | HitRate = 100.00%

## 5. Tài nguyên & Thông lượng Hệ thống

- **Quy mô**: 160 files | 877 symbols | 1037 nodes | 2308 edges
- **Thông lượng**: 23.83 files/s | **Heap**: 54.57 MB | **SQLite**: 17468.71 KB

## 6. Biểu đồ Phân tích SVG

- ![main-sequence-directory.svg](charts/main-sequence-directory.svg)
- ![dsm-matrix.svg](charts/dsm-matrix.svg)
- ![main-sequence-community.svg](charts/main-sequence-community.svg)
- ![ablation-comparison.svg](charts/ablation-comparison.svg)
- ![incremental-speedup.svg](charts/incremental-speedup.svg)
- ![scaling-throughput.svg](charts/scaling-throughput.svg)

## 7. Phụ lục Đối chiếu Local-ONNX vs Hashed-Ngram (SWE-bench Lite Sample, n=8)

- **ONNX Run ID**: `bench-1795854991234-9e01ec9c` (`Xenova/all-MiniLM-L6-v2`, 384d, `21216.17 ms`)
- **Baseline Run ID**: `bench-1795854861024-c1c6ea93` (`hashed-ngram`, 384d)

| Provider | Chế độ | Recall@5 | Recall@10 | Precision@5 | MRR | NDCG@10 | p50 (ms) | p95 (ms) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `hashed-ngram` | BM25 Lexical | 81.25% | 81.25% | 53.75% | 1.0000 | 0.8295 | 0.20 | 0.24 |
| `hashed-ngram` | Vector HNSW | 75.00% | 75.00% | 30.00% | 0.9375 | 0.7255 | 0.42 | 0.62 |
| `hashed-ngram` | Hybrid RRF | 87.50% | 87.50% | 38.75% | 0.9375 | 0.8295 | 0.79 | 1.39 |
| `hashed-ngram` | Graph-Augmented | 93.75% | 93.75% | 41.25% | 0.9375 | 0.8779 | 1.97 | 4.12 |
| `local-onnx` | BM25 Lexical | 81.25% | 81.25% | 53.75% | 1.0000 | 0.8295 | 0.21 | 1.24 |
| `local-onnx` | Vector HNSW | 100.00% | 100.00% | 52.50% | 1.0000 | 0.9599 | 0.44 | 1.83 |
| `local-onnx` | Hybrid RRF | 100.00% | 100.00% | 45.00% | 1.0000 | 0.9512 | 0.92 | 1.96 |
| `local-onnx` | Graph-Augmented | 100.00% | 100.00% | 47.08% | 0.9375 | 0.9329 | 4.22 | 17.17 |

- **So với BM25 (`hashed-ngram` Graph-Augmented)**: Recall@5 `+15.38%` | Recall@10 `+15.38%` | MRR `-6.25%` | NDCG@10 `+5.83%`
- **So với BM25 (`local-onnx` Graph-Augmented)**: Recall@5 `+23.08%` | Recall@10 `+23.08%` | MRR `-6.25%` | NDCG@10 `+12.46%` | Graph-Only HitRate `37.50%`
