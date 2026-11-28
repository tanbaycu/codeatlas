import type {
  AbstractionGraphResult,
  AbstractionMode,
  AbstractionModuleNode,
  AbstractionOptions,
  AbstractionSummary,
  AbstractionSuperEdge,
  DsmCell,
  DsmMatrix,
  HistogramBin,
  MartinZone,
} from '../types/abstraction.js';
import type { NodeMetrics, SccCluster } from '../types/analysis.js';
import {
  DEFAULT_EDGE_WEIGHTS,
  type EdgeKind,
  type GraphNode,
  type SupportedLanguage,
} from '../types/graph.js';
import { CodeGraph } from './CodeGraph.js';
import {
  computePartitionModularity,
  detectLouvainCommunities,
} from './louvain.js';
import { findStronglyConnectedComponents } from './tarjan.js';
import { compareLex, normalizePosixPath } from './utils.js';

const DEFAULT_DIRECTORY_DEPTH = 2;
const DEFAULT_RESOLUTION = 1.0;
const MAIN_SEQUENCE_THRESHOLD = 0.3;

interface ModuleGrouping {
  id: string;
  label: string;
  nodes: GraphNode[];
}

interface SuperEdgeAccumulator {
  source: string;
  target: string;
  weight: number;
  edgeCount: number;
  kindBreakdown: Partial<Record<EdgeKind, number>>;
}

/**
 * Rút trích tiền tố thư mục POSIX tại độ sâu `depth` cho tệp.
 * Tệp nằm trực tiếp ở thư mục gốc của repo (không có `/`) được gán nhóm `(root)`.
 */
function extractDirectoryPrefix(filePath: string, depth: number): string {
  const clean = normalizePosixPath(filePath)
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '');
  const parts = clean.split('/').filter((segment) => segment.length > 0);
  if (parts.length <= 1) {
    return '(root)';
  }
  const dirParts = parts.slice(0, parts.length - 1);
  return dirParts.slice(0, depth).join('/');
}

/**
 * Sinh nhãn ngắn gọn, dễ đọc cho cộng đồng Louvain dựa trên thư mục chiếm ưu thế và chỉ số cụm.
 */
function buildCommunityLabel(index: number, filePaths: string[]): string {
  if (filePaths.length === 0) {
    return `C${index + 1}`;
  }
  const dirCounts = new Map<string, number>();
  for (const filePath of filePaths) {
    const dir = extractDirectoryPrefix(filePath, 2);
    dirCounts.set(dir, (dirCounts.get(dir) ?? 0) + 1);
  }
  let topDir = '(root)';
  let topCount = -1;
  for (const [dir, count] of Array.from(dirCounts.entries()).sort((a, b) =>
    compareLex(a[0], b[0]),
  )) {
    if (count > topCount) {
      topCount = count;
      topDir = dir;
    }
  }
  return `C${index + 1} · ${topDir}`;
}

/**
 * Kiểm tra một symbol có phải thành phần trừu tượng theo quy ước Martin (interface, type alias,
 * hoặc class trừu tượng TS / Python ABC) để tính chỉ số Abstractness A = N_abstract / N_sym.
 */
function isAbstractSymbol(node: GraphNode): boolean {
  if (node.kind === 'interface' || node.kind === 'type') {
    return true;
  }
  if (node.kind === 'class' && node.signature !== undefined) {
    return (
      /\babstract\s+class\b/i.test(node.signature) ||
      /\(\s*(?:abc\.)?ABC\s*\)/.test(node.signature)
    );
  }
  return false;
}

/**
 * Phân vùng thiết kế trên mặt phẳng Instability–Abstractness (I–A) của Robert C. Martin:
 * - `main-sequence`: nằm trong dải cân bằng |A + I - 1| <= 0.30.
 * - `zone-of-pain`: nằm ngoài dải cân bằng với A + I < 1 (cụ thể, ít trừu tượng nhưng bị phụ thuộc nhiều).
 * - `zone-of-uselessness`: nằm ngoài dải cân bằng với A + I > 1 (quá trừu tượng nhưng ít nơi dùng).
 */
function classifyMartinZone(
  instability: number,
  abstractness: number,
  distance: number,
): MartinZone {
  if (distance <= MAIN_SEQUENCE_THRESHOLD) {
    return 'main-sequence';
  }
  return abstractness + instability < 1 ? 'zone-of-pain' : 'zone-of-uselessness';
}

function pickDominantEdgeKind(
  breakdown: Partial<Record<EdgeKind, number>>,
): EdgeKind {
  let bestKind: EdgeKind = 'IMPORTS';
  let bestCount = -1;
  for (const [kindKey, count] of Object.entries(breakdown)) {
    const kind = kindKey as EdgeKind;
    const c = count ?? 0;
    if (c > bestCount) {
      bestCount = c;
      bestKind = kind;
    } else if (c === bestCount) {
      const wDiff = DEFAULT_EDGE_WEIGHTS[kind] - DEFAULT_EDGE_WEIGHTS[bestKind];
      if (wDiff > 0 || (wDiff === 0 && compareLex(kind, bestKind) < 0)) {
        bestKind = kind;
      }
    }
  }
  return bestKind;
}

/**
 * Tính hệ số bất bình đẳng Gini ∈ [0, 1] cho phân bố PageRank:
 *   G = Σ_{i=0}^{n-1} (2i - n + 1) * x_i / (n * Σ x_i)
 * với dãy x_i đã sắp xếp không giảm. Đo mức độ tập trung trọng tâm kiến trúc (hub concentration).
 * Trả về 0 nếu n <= 1 hoặc tổng trọng số bằng 0.
 */
function computeGiniCoefficient(values: number[]): number {
  const n = values.length;
  if (n <= 1) return 0;

  const sorted = values
    .map((v) => (Number.isFinite(v) && v > 0 ? v : 0))
    .sort((a, b) => a - b);

  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += sorted[i]!;
  }
  if (sum <= 0) return 0;

  let weightedSum = 0;
  for (let i = 0; i < n; i++) {
    weightedSum += (2 * i - n + 1) * sorted[i]!;
  }

  const gini = weightedSum / (n * sum);
  if (!Number.isFinite(gini)) return 0;
  return Math.min(1, Math.max(0, gini));
}

function buildInstabilityHistogram(
  modules: AbstractionModuleNode[],
): HistogramBin[] {
  const bins: HistogramBin[] = [
    { label: '0.0–0.2', min: 0.0, max: 0.2, count: 0 },
    { label: '0.2–0.4', min: 0.2, max: 0.4, count: 0 },
    { label: '0.4–0.6', min: 0.4, max: 0.6, count: 0 },
    { label: '0.6–0.8', min: 0.6, max: 0.8, count: 0 },
    { label: '0.8–1.0', min: 0.8, max: 1.0, count: 0 },
  ];

  for (const mod of modules) {
    const val = Math.min(1, Math.max(0, mod.instability));
    const idx = val >= 1 ? 4 : Math.min(4, Math.floor(val / 0.2));
    bins[idx]!.count++;
  }

  return bins;
}

function buildDegreeHistogram(
  graph: CodeGraph,
  nodeMetrics: Map<string, NodeMetrics>,
): HistogramBin[] {
  const nodes = graph.getAllNodes();
  let maxDeg = 0;
  const degrees: number[] = [];

  for (const node of nodes) {
    const m = nodeMetrics.get(node.id);
    const deg =
      m !== undefined
        ? m.inDegree + m.outDegree
        : graph.getInEdges(node.id).length + graph.getOutEdges(node.id).length;
    degrees.push(deg);
    if (deg > maxDeg) maxDeg = deg;
  }

  const bins: HistogramBin[] = [
    { label: '0', min: 0, max: 0, count: 0 },
    { label: '1–2', min: 1, max: 2, count: 0 },
    { label: '3–5', min: 3, max: 5, count: 0 },
    { label: '6–10', min: 6, max: 10, count: 0 },
    { label: '11+', min: 11, max: Math.max(11, maxDeg), count: 0 },
  ];

  for (const deg of degrees) {
    if (deg === 0) bins[0]!.count++;
    else if (deg <= 2) bins[1]!.count++;
    else if (deg <= 5) bins[2]!.count++;
    else if (deg <= 10) bins[3]!.count++;
    else bins[4]!.count++;
  }

  return bins;
}

/**
 * Xây dựng Đồ thị Trừu tượng hóa Kiến trúc (Architectural Abstraction Graph) trên `CodeGraph`:
 * 1. Gom đỉnh và cạnh thành các siêu đỉnh mô-đun theo chiến lược `directory` hoặc `community` (Louvain).
 * 2. Tính đầy đủ bộ độ đo Robert C. Martin (C_a, C_e, I, A, D, MartinZone), độ gắn kết (cohesion) và PageRank.
 * 3. Chạy Tarjan SCC trên siêu đồ thị mô-đun -> co cụm DAG (SCC condensation) -> gán tầng tô-pô (`layer = 0` ở tầng gốc).
 * 4. Phát hiện siêu cạnh chu trình (`isCyclic`) và vi phạm phân tầng (`isLayerViolation`), dựng ma trận DSM sắp theo tầng.
 * 5. Tổng hợp hệ số nén, Modularity Q, hệ số Gini PageRank và các histogram phân bố phục vụ UI/Benchmark.
 *
 * Độ phức tạp: O(|V| + |E| + |V_mod| log |V_mod|) (hoặc kèm chi phí Louvain ở chế độ `community`).
 */
export function buildAbstractionGraph(
  graph: CodeGraph,
  nodeMetrics: Map<string, NodeMetrics>,
  options?: AbstractionOptions,
): AbstractionGraphResult {
  const startTime = performance.now();
  const mode: AbstractionMode = options?.mode ?? 'directory';
  const rawDepth = options?.depth ?? DEFAULT_DIRECTORY_DEPTH;
  const depth =
    Number.isFinite(rawDepth) && rawDepth >= 1
      ? Math.floor(rawDepth)
      : DEFAULT_DIRECTORY_DEPTH;
  const rawResolution = options?.resolution ?? DEFAULT_RESOLUTION;
  const resolution =
    Number.isFinite(rawResolution) && rawResolution > 0
      ? rawResolution
      : DEFAULT_RESOLUTION;

  const generatedAt = new Date().toISOString();
  const baseNodes = graph.getAllNodes().sort((a, b) => compareLex(a.id, b.id));
  const baseEdges = graph.getAllEdges().sort((a, b) => compareLex(a.id, b.id));

  if (baseNodes.length === 0) {
    return {
      ...(options?.repoId !== undefined ? { repoId: options.repoId } : {}),
      mode,
      modules: [],
      edges: [],
      cycles: [],
      dsm: {
        moduleIds: [],
        labels: [],
        layers: [],
        cells: [],
        maxWeight: 0,
      },
      summary: {
        mode,
        depth,
        resolution,
        baseNodeCount: 0,
        baseEdgeCount: 0,
        moduleCount: 0,
        superEdgeCount: 0,
        compressionRatio: 0,
        modularityQ: 0,
        layerCount: 0,
        moduleCycleCount: 0,
        layerViolationCount: 0,
        meanInstability: 0,
        meanAbstractness: 0,
        meanMainSequenceDistance: 0,
        pageRankGini: 0,
        zoneCounts: {
          mainSequence: 0,
          zoneOfPain: 0,
          zoneOfUselessness: 0,
        },
        instabilityHistogram: buildInstabilityHistogram([]),
        degreeHistogram: buildDegreeHistogram(graph, nodeMetrics),
        computeTimeMs: 0,
      },
      generatedAt,
    };
  }

  // Bước 1: Phân nhóm đỉnh thành các mô-đun kiến trúc theo mode.
  const groupings: ModuleGrouping[] = [];
  const moduleIdByNodeId = new Map<string, string>();
  let modularityQ = 0;

  if (mode === 'community') {
    const louvain = detectLouvainCommunities(graph, {
      resolution,
      fileLevelOnly: true,
    });
    modularityQ = louvain.modularity;

    for (const comm of louvain.communities) {
      const members: GraphNode[] = [];
      const filePathSet = new Set<string>();
      for (const nodeId of comm.nodeIds) {
        const node = graph.getNode(nodeId);
        if (node !== undefined) {
          members.push(node);
          filePathSet.add(node.filePath);
          moduleIdByNodeId.set(nodeId, comm.id);
        }
      }
      const sortedFiles = Array.from(filePathSet).sort(compareLex);
      groupings.push({
        id: comm.id,
        label: buildCommunityLabel(comm.index, sortedFiles),
        nodes: members,
      });
    }
  } else {
    const dirGroups = new Map<string, GraphNode[]>();
    const partitionByNodeId: Record<string, string> = {};

    for (const node of baseNodes) {
      const prefix = extractDirectoryPrefix(node.filePath, depth);
      const moduleId = `dir:${prefix}`;
      partitionByNodeId[node.id] = moduleId;
      moduleIdByNodeId.set(node.id, moduleId);

      const list = dirGroups.get(prefix);
      if (list !== undefined) {
        list.push(node);
      } else {
        dirGroups.set(prefix, [node]);
      }
    }

    const sortedPrefixes = Array.from(dirGroups.keys()).sort(compareLex);
    for (const prefix of sortedPrefixes) {
      groupings.push({
        id: `dir:${prefix}`,
        label: prefix,
        nodes: dirGroups.get(prefix)!,
      });
    }

    modularityQ = computePartitionModularity(graph, partitionByNodeId, {
      resolution,
      fileLevelOnly: true,
    });
  }

  // Bước 2: Tổng hợp cạnh nội bộ và siêu cạnh liên mô-đun.
  const internalEdgeCountByModule = new Map<string, number>();
  const superEdgeAccumulators = new Map<string, SuperEdgeAccumulator>();
  const afferentByModule = new Map<string, number>();
  const efferentByModule = new Map<string, number>();

  for (const group of groupings) {
    internalEdgeCountByModule.set(group.id, 0);
    afferentByModule.set(group.id, 0);
    efferentByModule.set(group.id, 0);
  }

  for (const edge of baseEdges) {
    const srcMod = moduleIdByNodeId.get(edge.source);
    const tgtMod = moduleIdByNodeId.get(edge.target);
    if (srcMod === undefined || tgtMod === undefined) continue;

    if (srcMod === tgtMod) {
      internalEdgeCountByModule.set(
        srcMod,
        (internalEdgeCountByModule.get(srcMod) ?? 0) + 1,
      );
      continue;
    }

    efferentByModule.set(srcMod, (efferentByModule.get(srcMod) ?? 0) + 1);
    afferentByModule.set(tgtMod, (afferentByModule.get(tgtMod) ?? 0) + 1);

    const key = `${srcMod}->${tgtMod}`;
    let acc = superEdgeAccumulators.get(key);
    if (acc === undefined) {
      acc = {
        source: srcMod,
        target: tgtMod,
        weight: 0,
        edgeCount: 0,
        kindBreakdown: {},
      };
      superEdgeAccumulators.set(key, acc);
    }

    acc.weight += edge.weight;
    acc.edgeCount += 1;
    acc.kindBreakdown[edge.kind] = (acc.kindBreakdown[edge.kind] ?? 0) + 1;
  }

  // Bước 3: Tính toàn bộ độ đo Martin và thuộc tính tĩnh cho từng mô-đun trước khi phân tầng tô-pô.
  const draftModules = groupings.map((group): AbstractionModuleNode => {
    const memberNodeIds = group.nodes.map((n) => n.id).sort(compareLex);
    const filePathSet = new Set<string>();
    const languageBreakdown: Partial<Record<SupportedLanguage, number>> = {};

    let hasFileNode = false;
    let fileLocSum = 0;
    let symbolLocSum = 0;
    let symbolCount = 0;
    let abstractSymbolCount = 0;
    let complexitySum = 0;
    let complexityCount = 0;
    let pageRankSum = 0;

    for (const node of group.nodes) {
      filePathSet.add(node.filePath);
      languageBreakdown[node.language] =
        (languageBreakdown[node.language] ?? 0) + 1;

      const metric = nodeMetrics.get(node.id);
      pageRankSum += metric?.pageRank ?? 0;

      if (node.kind === 'file') {
        hasFileNode = true;
        fileLocSum += node.loc ?? metric?.loc ?? 0;
      } else {
        symbolCount++;
        symbolLocSum += node.loc ?? metric?.loc ?? 0;
        if (isAbstractSymbol(node)) {
          abstractSymbolCount++;
        }
        const comp = node.complexity ?? metric?.complexity;
        if (typeof comp === 'number' && Number.isFinite(comp)) {
          complexitySum += comp;
          complexityCount++;
        }
      }
    }

    const filePaths = Array.from(filePathSet).sort(compareLex);
    const fileCount = filePaths.length;
    const locTotal = hasFileNode ? fileLocSum : symbolLocSum;
    const avgComplexity = complexityCount > 0 ? complexitySum / complexityCount : 0;

    let dominantLanguage: SupportedLanguage = 'typescript';
    let dominantLangCount = -1;
    for (const [langKey, count] of Object.entries(languageBreakdown).sort((a, b) =>
      compareLex(a[0], b[0]),
    )) {
      const c = count ?? 0;
      if (c > dominantLangCount) {
        dominantLangCount = c;
        dominantLanguage = langKey as SupportedLanguage;
      }
    }

    const ca = afferentByModule.get(group.id) ?? 0;
    const ce = efferentByModule.get(group.id) ?? 0;
    const totalCoupling = ca + ce;
    const instability = totalCoupling === 0 ? 0 : ce / totalCoupling;
    const abstractness = symbolCount === 0 ? 0 : abstractSymbolCount / symbolCount;
    const distanceFromMainSequence = Math.abs(abstractness + instability - 1);
    const zone = classifyMartinZone(
      instability,
      abstractness,
      distanceFromMainSequence,
    );

    const internalCount = internalEdgeCountByModule.get(group.id) ?? 0;
    const totalIncident = internalCount + totalCoupling;
    const cohesion = totalIncident === 0 ? 0 : internalCount / totalIncident;

    return {
      id: group.id,
      label: group.label,
      mode,
      memberNodeIds,
      filePaths,
      fileCount,
      symbolCount,
      abstractSymbolCount,
      locTotal,
      avgComplexity,
      pageRankSum,
      afferentCoupling: ca,
      efferentCoupling: ce,
      instability,
      abstractness,
      distanceFromMainSequence,
      zone,
      cohesion,
      layer: 0,
      inCycle: false,
      dominantLanguage,
      languageBreakdown,
    };
  });

  const moduleById = new Map<string, AbstractionModuleNode>();
  for (const mod of draftModules) {
    moduleById.set(mod.id, mod);
  }

  // Bước 4: Dựng siêu đồ thị mô-đun, chạy Tarjan SCC và rút gọn DAG để gán tầng tô-pô (0 = tầng nền).
  const moduleGraph = new CodeGraph();
  for (const mod of draftModules) {
    moduleGraph.addNode({
      id: mod.id,
      kind: 'file',
      name: mod.label,
      qualifiedName: mod.id,
      filePath: mod.label,
      language: mod.dominantLanguage,
    });
  }

  for (const acc of superEdgeAccumulators.values()) {
    const dominantKind = pickDominantEdgeKind(acc.kindBreakdown);
    moduleGraph.addEdge({
      id: `super:${acc.source}->${acc.target}`,
      source: acc.source,
      target: acc.target,
      kind: dominantKind,
      weight: acc.weight,
    });
  }

  const allSccs = findStronglyConnectedComponents(moduleGraph);
  const compIndexByModId = new Map<string, number>();
  for (let i = 0; i < allSccs.length; i++) {
    for (const modId of allSccs[i]!.nodeIds) {
      compIndexByModId.set(modId, i);
    }
  }

  // Chỉ giữ các SCC tạo thành chu trình mô-đun (`size > 1` vì không có self-loop liên mô-đun),
  // đồng thời mở rộng `filePaths` thành tập tệp thực tế thuộc các mô-đun tham gia vòng.
  const cycles: SccCluster[] = [];
  for (const cluster of allSccs) {
    if (!cluster.isCycle) continue;
    const expandedFiles = new Set<string>();
    for (const modId of cluster.nodeIds) {
      const mod = moduleById.get(modId);
      if (mod !== undefined) {
        mod.inCycle = true;
        mod.sccId = cluster.id;
        for (const fp of mod.filePaths) {
          expandedFiles.add(fp);
        }
      }
    }
    cycles.push({
      ...cluster,
      filePaths:
        expandedFiles.size > 0
          ? Array.from(expandedFiles).sort(compareLex)
          : cluster.filePaths,
    });
  }

  // Co cụm SCC thành DAG và gán layer từ các thành phần gốc (sink, outDeg = 0 -> layer = 0) bằng Kahn DP.
  const numComps = allSccs.length;
  const condOutTargets: Array<Set<number>> = Array.from(
    { length: numComps },
    () => new Set<number>(),
  );
  const condInSources: Array<Set<number>> = Array.from(
    { length: numComps },
    () => new Set<number>(),
  );

  for (const acc of superEdgeAccumulators.values()) {
    const cu = compIndexByModId.get(acc.source);
    const cv = compIndexByModId.get(acc.target);
    if (cu === undefined || cv === undefined || cu === cv) continue;
    condOutTargets[cu]!.add(cv);
    condInSources[cv]!.add(cu);
  }

  const condOutDeg = new Int32Array(numComps);
  const compLayer = new Int32Array(numComps);
  const queue: number[] = [];

  for (let c = 0; c < numComps; c++) {
    condOutDeg[c] = condOutTargets[c]!.size;
    if (condOutDeg[c] === 0) {
      queue.push(c);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const cv = queue[head++]!;
    for (const cu of condInSources[cv]!) {
      const candidateLayer = compLayer[cv]! + 1;
      if (candidateLayer > compLayer[cu]!) {
        compLayer[cu] = candidateLayer;
      }
      condOutDeg[cu] = condOutDeg[cu]! - 1;
      if (condOutDeg[cu] === 0) {
        queue.push(cu);
      }
    }
  }

  let maxLayer = 0;
  for (const mod of draftModules) {
    const compIdx = compIndexByModId.get(mod.id);
    const assignedLayer = compIdx !== undefined ? compLayer[compIdx]! : 0;
    mod.layer = assignedLayer;
    if (assignedLayer > maxLayer) {
      maxLayer = assignedLayer;
    }
  }
  const layerCount = draftModules.length > 0 ? maxLayer + 1 : 0;

  // Bước 5: Sắp xếp mô-đun theo tầng tăng dần (nền -> đỉnh) để lập DSM lộ rõ cạnh ngược tầng/vòng.
  const modules = [...draftModules].sort((a, b) => {
    if (a.layer !== b.layer) return a.layer - b.layer;
    if (b.afferentCoupling !== a.afferentCoupling) {
      return b.afferentCoupling - a.afferentCoupling;
    }
    if (a.efferentCoupling !== b.efferentCoupling) {
      return a.efferentCoupling - b.efferentCoupling;
    }
    return compareLex(a.id, b.id);
  });

  const dsmIndexByModId = new Map<string, number>();
  for (let i = 0; i < modules.length; i++) {
    dsmIndexByModId.set(modules[i]!.id, i);
  }

  const edges: AbstractionSuperEdge[] = [];
  let layerViolationCount = 0;

  for (const acc of superEdgeAccumulators.values()) {
    const srcMod = moduleById.get(acc.source)!;
    const tgtMod = moduleById.get(acc.target)!;
    const srcComp = compIndexByModId.get(acc.source);
    const tgtComp = compIndexByModId.get(acc.target);

    const isCyclic = srcComp !== undefined && srcComp === tgtComp;
    const srcDsmIdx = dsmIndexByModId.get(acc.source)!;
    const tgtDsmIdx = dsmIndexByModId.get(acc.target)!;

    // Cạnh hợp lệ phải đi từ tầng cao xuống tầng thấp hơn (source.layer > target.layer, tức row > col trong DSM).
    // Cạnh ngược tầng hoặc cạnh hồi quy nằm trên đường chéo chính trong cùng SCC đều bị đánh dấu vi phạm phân tầng.
    const isLayerViolation =
      srcMod.layer < tgtMod.layer || (isCyclic && srcDsmIdx < tgtDsmIdx);

    if (isLayerViolation) {
      layerViolationCount++;
    }

    edges.push({
      id: `super:${acc.source}->${acc.target}`,
      source: acc.source,
      target: acc.target,
      weight: acc.weight,
      edgeCount: acc.edgeCount,
      dominantKind: pickDominantEdgeKind(acc.kindBreakdown),
      kindBreakdown: acc.kindBreakdown,
      isCyclic,
      isLayerViolation,
    });
  }

  edges.sort((a, b) => compareLex(a.id, b.id));

  // Bước 6: Lập Ma trận Cấu trúc Phụ thuộc (DSM).
  let maxWeight = 0;
  const cells: DsmCell[] = edges
    .map((edge) => {
      if (edge.weight > maxWeight) maxWeight = edge.weight;
      return {
        row: dsmIndexByModId.get(edge.source)!,
        col: dsmIndexByModId.get(edge.target)!,
        sourceId: edge.source,
        targetId: edge.target,
        weight: edge.weight,
        edgeCount: edge.edgeCount,
        isCyclic: edge.isCyclic,
        isLayerViolation: edge.isLayerViolation,
      };
    })
    .sort((a, b) => {
      if (a.row !== b.row) return a.row - b.row;
      return a.col - b.col;
    });

  const dsm: DsmMatrix = {
    moduleIds: modules.map((m) => m.id),
    labels: modules.map((m) => m.label),
    layers: modules.map((m) => m.layer),
    cells,
    maxWeight,
  };

  // Bước 7: Tổng hợp các chỉ số chất lượng toàn cục & biểu đồ phân bố.
  let sumInstability = 0;
  let sumAbstractness = 0;
  let sumDistance = 0;
  const zoneCounts = {
    mainSequence: 0,
    zoneOfPain: 0,
    zoneOfUselessness: 0,
  };

  for (const mod of modules) {
    sumInstability += mod.instability;
    sumAbstractness += mod.abstractness;
    sumDistance += mod.distanceFromMainSequence;
    if (mod.zone === 'main-sequence') zoneCounts.mainSequence++;
    else if (mod.zone === 'zone-of-pain') zoneCounts.zoneOfPain++;
    else zoneCounts.zoneOfUselessness++;
  }

  const moduleCount = modules.length;
  const meanInstability = moduleCount > 0 ? sumInstability / moduleCount : 0;
  const meanAbstractness = moduleCount > 0 ? sumAbstractness / moduleCount : 0;
  const meanMainSequenceDistance =
    moduleCount > 0 ? sumDistance / moduleCount : 0;
  const compressionRatio = Math.max(0, 1 - moduleCount / baseNodes.length);

  // Ưu tiên tính Gini PageRank trên toàn bộ đỉnh gốc (khi có nodeMetrics) để đo độ tập trung hub chính xác.
  const nodePageRanks = baseNodes.map((n) => nodeMetrics.get(n.id)?.pageRank ?? 0);
  const hasNodePageRank = nodePageRanks.some((v) => v > 0);
  const pageRankGini = hasNodePageRank
    ? computeGiniCoefficient(nodePageRanks)
    : computeGiniCoefficient(modules.map((m) => m.pageRankSum));

  const computeTimeMs = Math.max(
    0,
    Number((performance.now() - startTime).toFixed(3)),
  );

  const summary: AbstractionSummary = {
    mode,
    depth,
    resolution,
    baseNodeCount: baseNodes.length,
    baseEdgeCount: baseEdges.length,
    moduleCount,
    superEdgeCount: edges.length,
    compressionRatio,
    modularityQ,
    layerCount,
    moduleCycleCount: cycles.length,
    layerViolationCount,
    meanInstability,
    meanAbstractness,
    meanMainSequenceDistance,
    pageRankGini,
    zoneCounts,
    instabilityHistogram: buildInstabilityHistogram(modules),
    degreeHistogram: buildDegreeHistogram(graph, nodeMetrics),
    computeTimeMs,
  };

  return {
    ...(options?.repoId !== undefined ? { repoId: options.repoId } : {}),
    mode,
    modules,
    edges,
    cycles,
    dsm,
    summary,
    generatedAt,
  };
}
