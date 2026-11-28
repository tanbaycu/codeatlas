import path from 'node:path';
import {
  DEFAULT_EDGE_WEIGHTS,
  type EdgeKind,
  type GraphEdge,
  type GraphEdgeMetadata,
  type GraphNode,
} from '../types/graph.js';
import type { ParsedFileResult, RawImport } from '../types/parser.js';
import {
  parseImportedNameEntry,
  resolvePyImportTargets,
  resolvePySubmoduleForName,
  resolveTsImportTarget,
} from './moduleResolver.js';
import { compareDeterministic, toPosixPath } from './pathUtils.js';

interface ImportBinding {
  targetFilePath: string;
  remoteName: string;
  isNamespace: boolean;
  isDefault: boolean;
}

interface ReExportRule {
  targetFilePath: string;
  namedMap: Map<string, string>;
  wildcard: boolean;
  namespaceExportName?: string;
}

interface FileIndex {
  fileNode: GraphNode;
  symbolByQualifiedName: Map<string, GraphNode>;
  topLevelByName: Map<string, GraphNode>;
  symbols: GraphNode[];
  importBindings: Map<string, ImportBinding>;
  reExports: ReExportRule[];
}

/**
 * Xây dựng tập đỉnh `GraphNode[]` và tập cạnh `GraphEdge[]` có định danh tất định
 * từ danh sách `ParsedFileResult[]`, thực hiện phân giải cross-file cho `IMPORTS`,
 * `DEFINES`, `CALLS`, `EXTENDS` và `IMPLEMENTS`.
 */
export function buildGraphElements(parsedFiles: ParsedFileResult[]): {
  nodes: GraphNode[];
  edges: GraphEdge[];
} {
  // Chuẩn hóa và sắp xếp tệp theo thứ tự POSIX cố định để bảo đảm ID trùng lặp (nếu có) luôn tất định.
  const normalizedFiles = [...parsedFiles]
    .map((file) => ({
      ...file,
      filePath: toPosixPath(file.filePath),
    }))
    .sort((a, b) => compareDeterministic(a.filePath, b.filePath));

  const fileSet = new Set(normalizedFiles.map((f) => f.filePath));
  const nodes: GraphNode[] = [];
  const nodeById = new Map<string, GraphNode>();
  const fileIndices = new Map<string, FileIndex>();
  const edgeMap = new Map<string, GraphEdge>();

  const addEdge = (
    kind: EdgeKind,
    source: string,
    target: string,
    metadata?: GraphEdgeMetadata,
  ): void => {
    const id = `${kind}:${source}->${target}`;
    const existing = edgeMap.get(id);
    if (existing) {
      // Giữ lại dòng xuất hiện sớm nhất khi gộp các cạnh trùng cặp nguồn-đích.
      if (
        metadata?.line !== undefined &&
        (existing.metadata?.line === undefined || metadata.line < existing.metadata.line)
      ) {
        existing.metadata = {
          ...existing.metadata,
          ...metadata,
        };
      }
      return;
    }

    edgeMap.set(id, {
      id,
      source,
      target,
      kind,
      weight: DEFAULT_EDGE_WEIGHTS[kind],
      ...(metadata ? { metadata } : {}),
    });
  };

  // Bước 1: Tạo toàn bộ File nodes & Symbol nodes với ID tất định.
  for (const file of normalizedFiles) {
    if (fileIndices.has(file.filePath)) {
      continue;
    }

    const fileId = `file:${file.filePath}`;
    const fileNode: GraphNode = {
      id: fileId,
      kind: 'file',
      name: path.posix.basename(file.filePath),
      qualifiedName: file.filePath,
      filePath: file.filePath,
      language: file.language,
      loc: file.loc,
      contentHash: file.contentHash,
    };
    nodes.push(fileNode);
    nodeById.set(fileId, fileNode);

    const symbolByQualifiedName = new Map<string, GraphNode>();
    const topLevelByName = new Map<string, GraphNode>();
    const fileSymbols: GraphNode[] = [];

    for (const sym of file.symbols) {
      const symId = allocateDeterministicSymbolId(
        file.filePath,
        sym.qualifiedName,
        sym.range.start.line,
        sym.range.start.column,
        nodeById,
      );

      const symNode: GraphNode = {
        id: symId,
        kind: sym.kind,
        name: sym.name,
        qualifiedName: sym.qualifiedName,
        filePath: file.filePath,
        language: file.language,
        range: sym.range,
        ...(sym.exported !== undefined ? { exported: sym.exported } : {}),
        ...(sym.signature ? { signature: sym.signature } : {}),
        ...(sym.docComment ? { docComment: sym.docComment } : {}),
        ...(sym.complexity !== undefined ? { complexity: sym.complexity } : {}),
        ...(sym.loc !== undefined ? { loc: sym.loc } : {}),
      };

      nodes.push(symNode);
      nodeById.set(symId, symNode);
      fileSymbols.push(symNode);

      if (!symbolByQualifiedName.has(sym.qualifiedName)) {
        symbolByQualifiedName.set(sym.qualifiedName, symNode);
      }
      if (!sym.parentQualifiedName && !topLevelByName.has(sym.name)) {
        topLevelByName.set(sym.name, symNode);
      }
    }

    fileIndices.set(file.filePath, {
      fileNode,
      symbolByQualifiedName,
      topLevelByName,
      symbols: fileSymbols,
      importBindings: new Map(),
      reExports: [],
    });
  }

  // Bước 2: Tạo cạnh DEFINES (file -> top-level symbol, class -> method).
  for (const file of normalizedFiles) {
    const idx = fileIndices.get(file.filePath)!;
    for (let i = 0; i < file.symbols.length; i++) {
      const rawSym = file.symbols[i];
      const symNode = idx.symbols[i];
      if (!symNode) {
        continue;
      }

      if (rawSym.parentQualifiedName) {
        const parentNode = idx.symbolByQualifiedName.get(rawSym.parentQualifiedName);
        if (parentNode) {
          addEdge('DEFINES', parentNode.id, symNode.id, {
            line: rawSym.range.start.line,
            resolved: true,
          });
          continue;
        }
      }

      addEdge('DEFINES', idx.fileNode.id, symNode.id, {
        line: rawSym.range.start.line,
        resolved: true,
      });
    }
  }

  // Bước 3: Phân giải cạnh IMPORTS và lập bảng binding / barrel re-export cho từng tệp.
  for (const file of normalizedFiles) {
    const idx = fileIndices.get(file.filePath)!;
    for (const imp of file.imports) {
      if (file.language === 'python') {
        const targets = resolvePyImportTargets(file.filePath, imp, fileSet);
        for (const targetFile of targets) {
          if (targetFile !== file.filePath) {
            addEdge('IMPORTS', idx.fileNode.id, `file:${targetFile}`, {
              line: imp.line,
              specifier: imp.specifier,
              resolved: true,
            });
          }
        }
        registerPythonImportBindings(file, imp, targets, fileSet, idx, fileIndices);
      } else {
        const targetFile = resolveTsImportTarget(file.filePath, imp.specifier, fileSet);
        if (targetFile) {
          if (targetFile !== file.filePath) {
            addEdge('IMPORTS', idx.fileNode.id, `file:${targetFile}`, {
              line: imp.line,
              specifier: imp.specifier,
              resolved: true,
            });
          }
          registerTsImportOrReExport(imp, targetFile, idx);
        }
      }
    }
  }

  /**
   * Truy vết symbol được export tại `filePath`, đi xuyên qua các tệp barrel (`export ... from` hoặc `__init__.py`).
   * Sử dụng tập `visited` để ngắt chu trình re-export vòng.
   */
  const resolveExportedSymbol = (
    filePath: string,
    exportName: string,
    visited: Set<string> = new Set(),
  ): GraphNode | undefined => {
    const visitKey = `${filePath}#${exportName}`;
    if (visited.has(visitKey)) {
      return undefined;
    }
    visited.add(visitKey);

    const idx = fileIndices.get(filePath);
    if (!idx) {
      return undefined;
    }

    if (exportName === 'default') {
      const explicitDefault = idx.topLevelByName.get('default');
      if (explicitDefault) {
        return explicitDefault;
      }
      const firstExported = idx.symbols.find((s) => s.exported && !s.qualifiedName.includes('.'));
      if (firstExported) {
        return firstExported;
      }
    }

    const direct = idx.topLevelByName.get(exportName);
    if (direct) {
      return direct;
    }

    for (const rule of idx.reExports) {
      const mappedOriginal = rule.namedMap.get(exportName);
      if (mappedOriginal) {
        const found = resolveExportedSymbol(rule.targetFilePath, mappedOriginal, visited);
        if (found) {
          return found;
        }
      }
      if (rule.wildcard) {
        const found = resolveExportedSymbol(rule.targetFilePath, exportName, visited);
        if (found) {
          return found;
        }
      }
    }

    // Với `__init__.py` trong Python, các tên được import ở đầu package cũng đóng vai trò public re-export.
    if (filePath === '__init__.py' || filePath.endsWith('/__init__.py')) {
      const pkgBinding = idx.importBindings.get(exportName);
      if (pkgBinding && !pkgBinding.isNamespace) {
        return resolveExportedSymbol(pkgBinding.targetFilePath, pkgBinding.remoteName, visited);
      }
    }

    return undefined;
  };

  /**
   * Phân giải một tên biểu thức hoặc `ns.Symbol` trong phạm vi tệp `filePath`.
   */
  const resolveSymbolInFileScope = (
    filePath: string,
    symbolExpr: string,
  ): GraphNode | undefined => {
    const idx = fileIndices.get(filePath);
    if (!idx) {
      return undefined;
    }

    // Dạng `ns.ClassName` hoặc `pkg.sub.ClassName`
    if (symbolExpr.includes('.')) {
      const parts = symbolExpr.split('.');
      const memberName = parts[parts.length - 1];
      const prefix = parts.slice(0, -1).join('.');
      const nsBinding =
        idx.importBindings.get(prefix) ?? idx.importBindings.get(parts[0]);
      if (nsBinding) {
        const targetFile = nsBinding.isNamespace
          ? nsBinding.targetFilePath
          : resolveNamespaceReExportTarget(nsBinding.targetFilePath, nsBinding.remoteName);
        if (targetFile) {
          return resolveExportedSymbol(targetFile, memberName);
        }
      }
    }

    const local = idx.topLevelByName.get(symbolExpr) ?? idx.symbolByQualifiedName.get(symbolExpr);
    if (local) {
      return local;
    }

    const binding = idx.importBindings.get(symbolExpr);
    if (!binding) {
      return undefined;
    }
    if (binding.isDefault) {
      return (
        resolveExportedSymbol(binding.targetFilePath, 'default') ??
        resolveExportedSymbol(binding.targetFilePath, symbolExpr)
      );
    }
    return resolveExportedSymbol(binding.targetFilePath, binding.remoteName);
  };

  /**
   * Hỗ trợ truy vết `export * as NS from './sub'` khi module ngoài import `{ NS }` rồi gọi `NS.fn()`.
   */
  const resolveNamespaceReExportTarget = (
    filePath: string,
    exportName: string,
    visited: Set<string> = new Set(),
  ): string | undefined => {
    const key = `${filePath}#ns:${exportName}`;
    if (visited.has(key)) {
      return undefined;
    }
    visited.add(key);
    const idx = fileIndices.get(filePath);
    if (!idx) {
      return undefined;
    }
    for (const rule of idx.reExports) {
      if (rule.namespaceExportName === exportName) {
        return rule.targetFilePath;
      }
      const mapped = rule.namedMap.get(exportName);
      if (mapped) {
        const nested = resolveNamespaceReExportTarget(rule.targetFilePath, mapped, visited);
        if (nested) {
          return nested;
        }
      }
    }
    return undefined;
  };

  // Bước 4: Phân giải EXTENDS & IMPLEMENTS và xây dựng cây kế thừa lớp cho bước resolve `this`/`self`/`super`.
  const classParentsById = new Map<string, string[]>();

  for (const file of normalizedFiles) {
    const idx = fileIndices.get(file.filePath)!;
    for (const h of file.heritage) {
      const subNode = idx.symbolByQualifiedName.get(h.subClassQualifiedName);
      if (!subNode) {
        continue;
      }
      const superNode = resolveSymbolInFileScope(file.filePath, h.superName);
      if (!superNode || superNode.id === subNode.id) {
        continue;
      }

      addEdge(h.kind, subNode.id, superNode.id, {
        line: h.line,
        resolved: true,
      });

      if (h.kind === 'EXTENDS') {
        const list = classParentsById.get(subNode.id) ?? [];
        if (!list.includes(superNode.id)) {
          list.push(superNode.id);
          classParentsById.set(subNode.id, list);
        }
      }
    }
  }

  /**
   * Tìm method `methodName` trên một lớp và các lớp cha theo thứ tự BFS để xử lý `this`/`self`/`super`.
   */
  const findMethodInHierarchy = (
    startClassNode: GraphNode,
    methodName: string,
    includeStartClass: boolean,
  ): GraphNode | undefined => {
    const queue: GraphNode[] = [];
    const visited = new Set<string>();

    if (includeStartClass) {
      queue.push(startClassNode);
    } else {
      visited.add(startClassNode.id);
      for (const parentId of classParentsById.get(startClassNode.id) ?? []) {
        const parentNode = nodeById.get(parentId);
        if (parentNode) {
          queue.push(parentNode);
        }
      }
    }

    while (queue.length > 0) {
      const cls = queue.shift()!;
      if (visited.has(cls.id)) {
        continue;
      }
      visited.add(cls.id);

      const clsFileIdx = fileIndices.get(cls.filePath);
      const methodNode = clsFileIdx?.symbolByQualifiedName.get(
        `${cls.qualifiedName}.${methodName}`,
      );
      if (methodNode) {
        return methodNode;
      }

      for (const parentId of classParentsById.get(cls.id) ?? []) {
        const parentNode = nodeById.get(parentId);
        if (parentNode && !visited.has(parentNode.id)) {
          queue.push(parentNode);
        }
      }
    }

    return undefined;
  };

  // Bước 5: Phân giải cạnh CALLS.
  for (const file of normalizedFiles) {
    const idx = fileIndices.get(file.filePath)!;

    for (const call of file.calls) {
      const callerNode =
        call.callerQualifiedName === '<module>'
          ? idx.fileNode
          : (idx.symbolByQualifiedName.get(call.callerQualifiedName) ?? idx.fileNode);

      const enclosingClass = resolveEnclosingClassNode(call.callerQualifiedName, idx);
      let targetNode: GraphNode | undefined;

      if (!call.receiver) {
        if (call.calleeName === 'super' && enclosingClass) {
          targetNode = findMethodInHierarchy(enclosingClass, 'constructor', false);
        } else {
          targetNode = resolveSymbolInFileScope(file.filePath, call.calleeName);
        }
      } else if (
        call.receiver === 'this' ||
        call.receiver === 'self' ||
        call.receiver === 'cls'
      ) {
        if (enclosingClass) {
          targetNode = findMethodInHierarchy(enclosingClass, call.calleeName, true);
        }
      } else if (call.receiver === 'super') {
        if (enclosingClass) {
          targetNode = findMethodInHierarchy(enclosingClass, call.calleeName, false);
        }
      } else {
        // Thử namespace import trước (vd: `svc.runWorkflow()`, `pkg.sub.fn()`, hoặc `export * as NS`).
        const nsBinding = findNamespaceBinding(call.receiver, idx.importBindings);
        if (nsBinding) {
          targetNode = resolveExportedSymbol(nsBinding.targetFilePath, call.calleeName);
        } else {
          const directBinding = idx.importBindings.get(call.receiver);
          if (directBinding && !directBinding.isNamespace) {
            const nsReExportTarget = resolveNamespaceReExportTarget(
              directBinding.targetFilePath,
              directBinding.remoteName,
            );
            if (nsReExportTarget) {
              targetNode = resolveExportedSymbol(nsReExportTarget, call.calleeName);
            }
          }
        }

        // Nếu chưa khớp namespace, thử receiver như tên lớp cục bộ/imported (`UserRecord.build()`).
        if (!targetNode) {
          const maybeClass = resolveSymbolInFileScope(file.filePath, call.receiver);
          if (maybeClass && maybeClass.kind === 'class') {
            targetNode = findMethodInHierarchy(maybeClass, call.calleeName, true);
          }
        }

        // Cuối cùng, với lời gọi `instance.method()` (như `record.summary()`),
        // chỉ nối cạnh khi có đúng 1 lớp trong scope hiện tại định nghĩa phương thức trùng tên để tránh nối nhầm.
        if (!targetNode) {
          targetNode = resolveUniqueScopedMethod(
            call.calleeName,
            idx,
            resolveExportedSymbol,
            findMethodInHierarchy,
          );
        }
      }

      if (targetNode) {
        addEdge('CALLS', callerNode.id, targetNode.id, {
          line: call.line,
          resolved: true,
        });
      }
    }
  }

  // Sắp xếp nodes và edges tất định trước khi trả về.
  nodes.sort((a, b) => {
    const byFile = compareDeterministic(a.filePath, b.filePath);
    if (byFile !== 0) {
      return byFile;
    }
    const aIsFile = a.kind === 'file' ? 0 : 1;
    const bIsFile = b.kind === 'file' ? 0 : 1;
    if (aIsFile !== bIsFile) {
      return aIsFile - bIsFile;
    }
    const lineDiff = (a.range?.start.line ?? 0) - (b.range?.start.line ?? 0);
    if (lineDiff !== 0) {
      return lineDiff;
    }
    return compareDeterministic(a.id, b.id);
  });

  const edges = Array.from(edgeMap.values()).sort((a, b) =>
    compareDeterministic(a.id, b.id),
  );

  return { nodes, edges };
}

function allocateDeterministicSymbolId(
  filePath: string,
  qualifiedName: string,
  line: number,
  column: number,
  existingNodes: ReadonlyMap<string, GraphNode>,
): string {
  const baseId = `sym:${filePath}#${qualifiedName}`;
  if (!existingNodes.has(baseId)) {
    return baseId;
  }

  // Fallback gắn `@line` chỉ kích hoạt khi có overload hoặc khai báo trùng tên trong cùng tệp.
  const lineId = `${baseId}@${line}`;
  if (!existingNodes.has(lineId)) {
    return lineId;
  }

  const colId = `${baseId}@${line}:${column}`;
  if (!existingNodes.has(colId)) {
    return colId;
  }

  let seq = 2;
  while (existingNodes.has(`${colId}:${seq}`)) {
    seq += 1;
  }
  return `${colId}:${seq}`;
}

function registerTsImportOrReExport(
  imp: RawImport,
  targetFilePath: string,
  idx: FileIndex,
): void {
  if (imp.isReExport) {
    const namedMap = new Map<string, string>();
    let wildcard = false;
    let namespaceExportName: string | undefined;

    if (imp.isNamespace) {
      if (imp.importedNames.includes('*') || imp.importedNames.length === 0) {
        wildcard = true;
      } else {
        namespaceExportName = imp.importedNames[0];
      }
    } else {
      for (const entry of imp.importedNames) {
        const { originalName, localName } = parseImportedNameEntry(entry);
        namedMap.set(localName, originalName);
      }
    }

    idx.reExports.push({
      targetFilePath,
      namedMap,
      wildcard,
      ...(namespaceExportName ? { namespaceExportName } : {}),
    });
    return;
  }

  if (imp.isNamespace) {
    for (const localName of imp.importedNames) {
      idx.importBindings.set(localName, {
        targetFilePath,
        remoteName: '*',
        isNamespace: true,
        isDefault: false,
      });
    }
    return;
  }

  if (imp.isDefault) {
    for (const localName of imp.importedNames) {
      idx.importBindings.set(localName, {
        targetFilePath,
        remoteName: 'default',
        isNamespace: false,
        isDefault: true,
      });
    }
    return;
  }

  for (const entry of imp.importedNames) {
    const { originalName, localName } = parseImportedNameEntry(entry);
    idx.importBindings.set(localName, {
      targetFilePath,
      remoteName: originalName,
      isNamespace: false,
      isDefault: false,
    });
  }
}

function registerPythonImportBindings(
  file: ParsedFileResult,
  imp: RawImport,
  resolvedTargets: string[],
  fileSet: ReadonlySet<string>,
  idx: FileIndex,
  fileIndices: ReadonlyMap<string, FileIndex>,
): void {
  const primaryTarget = resolvedTargets[0];

  if (imp.isNamespace) {
    if (!primaryTarget) {
      return;
    }
    for (const localName of imp.importedNames) {
      if (localName === '*') {
        idx.reExports.push({
          targetFilePath: primaryTarget,
          namedMap: new Map(),
          wildcard: true,
        });
      } else {
        idx.importBindings.set(localName, {
          targetFilePath: primaryTarget,
          remoteName: '*',
          isNamespace: true,
          isDefault: false,
        });
      }
    }
    return;
  }

  const primaryIsInit =
    primaryTarget !== undefined &&
    (primaryTarget === '__init__.py' || primaryTarget.endsWith('/__init__.py'));
  const primaryIdx = primaryTarget ? fileIndices.get(primaryTarget) : undefined;

  for (const entry of imp.importedNames) {
    const { originalName, localName } = parseImportedNameEntry(entry);
    const subModTarget = resolvePySubmoduleForName(
      file.filePath,
      imp,
      originalName,
      fileSet,
    );

    // Nếu `from pkg import submod` mà `submod` không phải symbol định nghĩa trong `__init__.py`
    // và tồn tại tệp submodule `pkg/submod.py`, ưu tiên bind `submod` làm namespace tới `submod.py`.
    if (
      subModTarget &&
      (!primaryTarget || (primaryIsInit && !primaryIdx?.topLevelByName.has(originalName)))
    ) {
      idx.importBindings.set(localName, {
        targetFilePath: subModTarget,
        remoteName: '*',
        isNamespace: true,
        isDefault: false,
      });
    } else if (primaryTarget) {
      idx.importBindings.set(localName, {
        targetFilePath: primaryTarget,
        remoteName: originalName,
        isNamespace: false,
        isDefault: false,
      });
    }
  }
}

function resolveEnclosingClassNode(
  callerQualifiedName: string,
  idx: FileIndex,
): GraphNode | undefined {
  if (callerQualifiedName === '<module>') {
    return undefined;
  }
  const dotIdx = callerQualifiedName.indexOf('.');
  if (dotIdx !== -1) {
    const className = callerQualifiedName.slice(0, dotIdx);
    const cls = idx.symbolByQualifiedName.get(className);
    return cls?.kind === 'class' ? cls : undefined;
  }
  const direct = idx.symbolByQualifiedName.get(callerQualifiedName);
  return direct?.kind === 'class' ? direct : undefined;
}

function findNamespaceBinding(
  receiver: string,
  bindings: ReadonlyMap<string, ImportBinding>,
): ImportBinding | undefined {
  const direct = bindings.get(receiver);
  if (direct?.isNamespace) {
    return direct;
  }
  // Hỗ trợ dạng `pkg.sub` khi Python dùng `import pkg.sub` không alias.
  const firstPart = receiver.split('.')[0];
  const prefixBinding = bindings.get(firstPart);
  return prefixBinding?.isNamespace ? prefixBinding : undefined;
}

function resolveUniqueScopedMethod(
  calleeName: string,
  idx: FileIndex,
  resolveExportedSymbol: (filePath: string, exportName: string) => GraphNode | undefined,
  findMethodInHierarchy: (
    cls: GraphNode,
    methodName: string,
    includeStart: boolean,
  ) => GraphNode | undefined,
): GraphNode | undefined {
  const candidateClasses = new Set<GraphNode>();

  for (const sym of idx.symbols) {
    if (sym.kind === 'class') {
      candidateClasses.add(sym);
    }
  }
  for (const binding of idx.importBindings.values()) {
    if (!binding.isNamespace) {
      const imported = resolveExportedSymbol(binding.targetFilePath, binding.remoteName);
      if (imported?.kind === 'class') {
        candidateClasses.add(imported);
      }
    }
  }

  const matchedMethods = new Map<string, GraphNode>();
  for (const cls of candidateClasses) {
    const method = findMethodInHierarchy(cls, calleeName, true);
    if (method) {
      matchedMethods.set(method.id, method);
    }
  }

  if (matchedMethods.size === 1) {
    return matchedMethods.values().next().value;
  }
  return undefined;
}
