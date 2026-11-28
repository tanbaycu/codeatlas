import type {
  LanguageAnalyzer,
  ParsedFileResult,
  ParsedSymbol,
  RawCall,
  RawHeritage,
  RawImport,
} from '../types/parser.js';
import type { SupportedLanguage } from '../types/graph.js';
import {
  cleanStringText,
  compactSignature,
  computeCyclomaticComplexity,
  computeNodeLoc,
  countParseErrors,
  extractLeadingComment,
  nodeToRange,
} from './astUtils.js';
import { countLines, toPosixPath } from './pathUtils.js';
import { loadTreeSitterLanguage, type TreeSitterNode, withParsedTree } from './wasmRuntime.js';

/**
 * Bộ phân tích AST cho Python sử dụng `tree-sitter-python.wasm`.
 * Xử lý đầy đủ decorator (`@staticmethod`, `@classmethod`), docstring, relative import (`.`, `..`),
 * kế thừa đa lớp và lời gọi `self.method()` / `super().method()`.
 */
export class PythonAnalyzer implements LanguageAnalyzer {
  readonly id = 'python';
  readonly language: SupportedLanguage = 'python';
  readonly extensions = ['.py'] as const;

  async init(): Promise<void> {
    await loadTreeSitterLanguage('python');
  }

  async parseFile(
    filePath: string,
    sourceCode: string,
    contentHash: string,
  ): Promise<ParsedFileResult> {
    const normalizedPath = toPosixPath(filePath);

    return withParsedTree('python', sourceCode, (rootNode) => {
      const symbols: ParsedSymbol[] = [];
      const imports: RawImport[] = [];
      const calls: RawCall[] = [];
      const heritage: RawHeritage[] = [];
      const dunderAll = extractDunderAll(rootNode);

      for (const child of rootNode.namedChildren) {
        if (child.type === 'import_statement') {
          extractPythonImport(child, imports);
          continue;
        }

        if (child.type === 'import_from_statement') {
          extractPythonImportFrom(child, imports);
          continue;
        }

        if (child.type === 'decorated_definition') {
          const decorators = child.namedChildren.filter((c) => c.type === 'decorator');
          const definition = child.childForFieldName('definition');
          if (!definition) {
            continue;
          }
          extractPythonTopLevelDefinition(
            definition,
            child,
            decorators,
            dunderAll,
            sourceCode,
            symbols,
            heritage,
          );
          continue;
        }

        extractPythonTopLevelDefinition(
          child,
          child,
          [],
          dunderAll,
          sourceCode,
          symbols,
          heritage,
        );
      }

      collectPythonCalls(rootNode, '<module>', calls);

      const parseErrors = countParseErrors(rootNode);
      return {
        filePath: normalizedPath,
        language: 'python',
        contentHash,
        loc: countLines(sourceCode),
        symbols,
        imports,
        calls,
        heritage,
        ...(parseErrors > 0 ? { parseErrors } : {}),
      };
    });
  }
}

/**
 * Đọc danh sách `__all__ = [...]` ở cấp module nếu có để xác định chính xác symbol public.
 */
function extractDunderAll(rootNode: TreeSitterNode): Set<string> | null {
  for (const child of rootNode.namedChildren) {
    if (child.type !== 'expression_statement') {
      continue;
    }
    const assign = child.namedChildren[0];
    if (!assign || assign.type !== 'assignment') {
      continue;
    }
    const left = assign.childForFieldName('left');
    const right = assign.childForFieldName('right');
    if (!left || left.text !== '__all__' || !right) {
      continue;
    }
    if (right.type !== 'list' && right.type !== 'tuple' && right.type !== 'set') {
      continue;
    }
    const names = new Set<string>();
    for (const elem of right.namedChildren) {
      if (elem.type === 'string') {
        const cleaned = cleanStringText(elem.text);
        if (cleaned) {
          names.add(cleaned);
        }
      }
    }
    return names;
  }
  return null;
}

function isPythonSymbolExported(name: string, dunderAll: Set<string> | null): boolean {
  if (dunderAll) {
    return dunderAll.has(name);
  }
  return !name.startsWith('_');
}

function extractPythonImport(node: TreeSitterNode, imports: RawImport[]): void {
  const line = node.startPosition.row + 1;
  const range = nodeToRange(node);

  for (const child of node.namedChildren) {
    if (child.type === 'dotted_name') {
      imports.push({
        specifier: child.text,
        importedNames: [child.text],
        isNamespace: true,
        line,
        range,
      });
    } else if (child.type === 'aliased_import') {
      const nameNode = child.childForFieldName('name');
      const aliasNode = child.childForFieldName('alias');
      if (nameNode) {
        imports.push({
          specifier: nameNode.text,
          importedNames: [aliasNode ? aliasNode.text : nameNode.text],
          isNamespace: true,
          line,
          range,
        });
      }
    }
  }
}

function extractPythonImportFrom(node: TreeSitterNode, imports: RawImport[]): void {
  const moduleNameNode = node.childForFieldName('module_name');
  if (!moduleNameNode) {
    return;
  }

  let specifier = moduleNameNode.text;
  let relativeLevel: number | undefined;

  if (moduleNameNode.type === 'relative_import') {
    const prefixNode = moduleNameNode.namedChildren.find((c) => c.type === 'import_prefix');
    relativeLevel = prefixNode ? prefixNode.text.length : 1;
    specifier = moduleNameNode.text;
  }

  const importedNames: string[] = [];
  let isNamespace = false;

  for (const nameNode of node.childrenForFieldName('name')) {
    if (nameNode.type === 'dotted_name') {
      importedNames.push(nameNode.text);
    } else if (nameNode.type === 'aliased_import') {
      const orig = nameNode.childForFieldName('name');
      const alias = nameNode.childForFieldName('alias');
      if (orig && alias && alias.text !== orig.text) {
        importedNames.push(`${orig.text} as ${alias.text}`);
      } else if (orig) {
        importedNames.push(orig.text);
      }
    }
  }

  if (node.namedChildren.some((c) => c.type === 'wildcard_import')) {
    isNamespace = true;
    importedNames.push('*');
  }

  imports.push({
    specifier,
    importedNames,
    ...(isNamespace ? { isNamespace: true } : {}),
    ...(relativeLevel !== undefined ? { relativeLevel } : {}),
    line: node.startPosition.row + 1,
    range: nodeToRange(node),
  });
}

function extractPythonTopLevelDefinition(
  defNode: TreeSitterNode,
  outerNode: TreeSitterNode,
  decorators: TreeSitterNode[],
  dunderAll: Set<string> | null,
  sourceCode: string,
  symbols: ParsedSymbol[],
  heritage: RawHeritage[],
): void {
  if (defNode.type === 'function_definition') {
    const nameNode = defNode.childForFieldName('name');
    if (!nameNode) {
      return;
    }
    const fnName = nameNode.text;
    const bodyNode = defNode.childForFieldName('body');
    const docComment = extractPythonDocstring(bodyNode) ?? extractLeadingComment(outerNode);
    const sigPrefix = decorators.map((d) => d.text).join(' ');
    const headerRaw = bodyNode
      ? sourceCode.slice(defNode.startIndex, bodyNode.startIndex).replace(/:\s*$/, '')
      : defNode.text;
    const signature = compactSignature(sigPrefix ? `${sigPrefix} ${headerRaw}` : headerRaw);

    symbols.push({
      kind: 'function',
      name: fnName,
      qualifiedName: fnName,
      range: nodeToRange(outerNode),
      exported: isPythonSymbolExported(fnName, dunderAll),
      signature,
      ...(docComment ? { docComment } : {}),
      complexity: computeCyclomaticComplexity(defNode, 'py'),
      loc: computeNodeLoc(outerNode),
    });
    return;
  }

  if (defNode.type === 'class_definition') {
    const nameNode = defNode.childForFieldName('name');
    if (!nameNode) {
      return;
    }
    const className = nameNode.text;
    const bodyNode = defNode.childForFieldName('body');
    const docComment = extractPythonDocstring(bodyNode) ?? extractLeadingComment(outerNode);
    const sigPrefix = decorators.map((d) => d.text).join(' ');
    const headerRaw = bodyNode
      ? sourceCode.slice(defNode.startIndex, bodyNode.startIndex).replace(/:\s*$/, '')
      : defNode.text;
    const signature = compactSignature(sigPrefix ? `${sigPrefix} ${headerRaw}` : headerRaw);
    const classExported = isPythonSymbolExported(className, dunderAll);

    symbols.push({
      kind: 'class',
      name: className,
      qualifiedName: className,
      range: nodeToRange(outerNode),
      exported: classExported,
      signature,
      ...(docComment ? { docComment } : {}),
      loc: computeNodeLoc(outerNode),
    });

    extractPythonBaseClasses(defNode, className, heritage);
    if (bodyNode) {
      extractPythonClassMethods(bodyNode, className, classExported, sourceCode, symbols);
    }
  }
}

function extractPythonBaseClasses(
  classNode: TreeSitterNode,
  className: string,
  heritage: RawHeritage[],
): void {
  const superclasses = classNode.childForFieldName('superclasses');
  if (!superclasses) {
    return;
  }

  for (const arg of superclasses.namedChildren) {
    // Bỏ qua keyword argument như `metaclass=ABCMeta`.
    if (arg.type === 'keyword_argument') {
      continue;
    }
    const superName = extractPythonBaseName(arg);
    if (superName) {
      heritage.push({
        subClassQualifiedName: className,
        superName,
        kind: 'EXTENDS',
        line: arg.startPosition.row + 1,
        range: nodeToRange(arg),
      });
    }
  }
}

function extractPythonBaseName(node: TreeSitterNode): string | undefined {
  if (node.type === 'identifier' || node.type === 'attribute') {
    return node.text;
  }
  if (node.type === 'subscript') {
    const valueNode = node.childForFieldName('value');
    return valueNode ? extractPythonBaseName(valueNode) : undefined;
  }
  return undefined;
}

function extractPythonClassMethods(
  bodyNode: TreeSitterNode,
  className: string,
  classExported: boolean,
  sourceCode: string,
  symbols: ParsedSymbol[],
): void {
  for (const member of bodyNode.namedChildren) {
    let decorators: TreeSitterNode[] = [];
    let fnNode: TreeSitterNode | null = null;
    const outerNode = member;

    if (member.type === 'function_definition') {
      fnNode = member;
    } else if (member.type === 'decorated_definition') {
      decorators = member.namedChildren.filter((c) => c.type === 'decorator');
      const def = member.childForFieldName('definition');
      if (def?.type === 'function_definition') {
        fnNode = def;
      }
    }

    if (!fnNode) {
      continue;
    }

    const nameNode = fnNode.childForFieldName('name');
    if (!nameNode) {
      continue;
    }
    const methodName = nameNode.text;
    const qualifiedName = `${className}.${methodName}`;
    const methodBody = fnNode.childForFieldName('body');
    const docComment = extractPythonDocstring(methodBody) ?? extractLeadingComment(outerNode);
    const sigPrefix = decorators.map((d) => d.text).join(' ');
    const headerRaw = methodBody
      ? sourceCode.slice(fnNode.startIndex, methodBody.startIndex).replace(/:\s*$/, '')
      : fnNode.text;
    const signature = compactSignature(sigPrefix ? `${sigPrefix} ${headerRaw}` : headerRaw);
    const isDunder = methodName.startsWith('__') && methodName.endsWith('__');
    const methodExported = classExported && (!methodName.startsWith('_') || isDunder);

    symbols.push({
      kind: 'method',
      name: methodName,
      qualifiedName,
      parentQualifiedName: className,
      range: nodeToRange(outerNode),
      exported: methodExported,
      signature,
      ...(docComment ? { docComment } : {}),
      complexity: computeCyclomaticComplexity(fnNode, 'py'),
      loc: computeNodeLoc(outerNode),
    });
  }
}

function extractPythonDocstring(bodyNode: TreeSitterNode | null): string | undefined {
  if (!bodyNode) {
    return undefined;
  }
  const firstStmt = bodyNode.namedChildren[0];
  if (!firstStmt || firstStmt.type !== 'expression_statement') {
    return undefined;
  }
  const stringNode = firstStmt.namedChildren[0];
  if (!stringNode || stringNode.type !== 'string') {
    return undefined;
  }
  const cleaned = cleanStringText(stringNode.text);
  return cleaned || undefined;
}

/**
 * Thu thập mọi lời gọi hàm/phương thức trong Python theo ngữ cảnh hàm/phương thức chứa nó.
 */
function collectPythonCalls(
  rootNode: TreeSitterNode,
  initialCaller: string,
  calls: RawCall[],
): void {
  function visit(node: TreeSitterNode, currentCaller: string, currentClass: string | null): void {
    if (node.type === 'decorated_definition') {
      // Decorator tự nó chạy trong scope bao quanh trước khi định nghĩa hàm/lớp.
      for (const child of node.namedChildren) {
        visit(child, currentCaller, currentClass);
      }
      return;
    }

    if (node.type === 'class_definition' && currentCaller === '<module>' && currentClass === null) {
      const nameNode = node.childForFieldName('name');
      const className = nameNode?.text ?? null;
      const superclasses = node.childForFieldName('superclasses');
      if (superclasses) {
        visit(superclasses, currentCaller, null);
      }
      const bodyNode = node.childForFieldName('body');
      if (bodyNode) {
        visit(bodyNode, currentCaller, className);
      }
      return;
    }

    if (node.type === 'function_definition') {
      const nameNode = node.childForFieldName('name');
      const bodyNode = node.childForFieldName('body');
      const paramsNode = node.childForFieldName('parameters');
      // Default argument được đánh giá tại thời điểm định nghĩa, không phải bên trong thân hàm.
      if (paramsNode) {
        visit(paramsNode, currentCaller, currentClass);
      }

      if (nameNode && bodyNode) {
        const nextCaller =
          currentClass && node.parent?.parent?.type === 'class_definition'
            ? `${currentClass}.${nameNode.text}`
            : currentClass &&
                node.parent?.type === 'decorated_definition' &&
                node.parent.parent?.parent?.type === 'class_definition'
              ? `${currentClass}.${nameNode.text}`
              : currentCaller === '<module>' && currentClass === null
                ? nameNode.text
                : currentCaller;
        visit(bodyNode, nextCaller, currentClass);
      }
      return;
    }

    if (node.type === 'call') {
      extractPythonCall(node, currentCaller, calls);
    }

    for (const child of node.namedChildren) {
      visit(child, currentCaller, currentClass);
    }
  }

  visit(rootNode, initialCaller, null);
}

function extractPythonCall(
  callNode: TreeSitterNode,
  callerQualifiedName: string,
  calls: RawCall[],
): void {
  const fnNode = callNode.childForFieldName('function');
  if (!fnNode) {
    return;
  }

  const line = callNode.startPosition.row + 1;
  const range = nodeToRange(callNode);

  if (fnNode.type === 'identifier') {
    calls.push({
      callerQualifiedName,
      calleeName: fnNode.text,
      line,
      range,
    });
    return;
  }

  if (fnNode.type === 'attribute') {
    const objNode = fnNode.childForFieldName('object');
    const attrNode = fnNode.childForFieldName('attribute');
    if (!attrNode) {
      return;
    }

    let receiver: string | undefined;
    if (objNode?.type === 'call' && objNode.childForFieldName('function')?.text === 'super') {
      receiver = 'super';
    } else if (objNode?.type === 'identifier' || objNode?.type === 'attribute') {
      receiver = objNode.text;
    }

    calls.push({
      callerQualifiedName,
      calleeName: attrNode.text,
      ...(receiver ? { receiver } : {}),
      line,
      range,
    });
  }
}
