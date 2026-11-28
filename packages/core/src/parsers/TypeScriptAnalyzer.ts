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
  compactSignature,
  computeCyclomaticComplexity,
  computeNodeLoc,
  countParseErrors,
  extractLeadingComment,
  extractStringLiteral,
  nodeToRange,
} from './astUtils.js';
import { countLines, normalizeExtension, toPosixPath } from './pathUtils.js';
import {
  type GrammarKind,
  loadTreeSitterLanguage,
  type TreeSitterNode,
  withParsedTree,
} from './wasmRuntime.js';

const TS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'] as const;
const JS_EXTENSION_SET = new Set(['.js', '.jsx', '.mjs', '.cjs']);

/**
 * Bộ phân tích AST cho hệ sinh thái TypeScript và JavaScript dùng `web-tree-sitter`.
 * Sử dụng grammar riêng (`typescript`, `tsx`, `javascript`) tùy phần mở rộng để giữ độ chính xác cú pháp cao nhất.
 */
export class TypeScriptAnalyzer implements LanguageAnalyzer {
  readonly id = 'typescript';
  readonly language: SupportedLanguage = 'typescript';
  readonly extensions = TS_EXTENSIONS;

  async init(): Promise<void> {
    await Promise.all([
      loadTreeSitterLanguage('typescript'),
      loadTreeSitterLanguage('tsx'),
      loadTreeSitterLanguage('javascript'),
    ]);
  }

  async parseFile(
    filePath: string,
    sourceCode: string,
    contentHash: string,
  ): Promise<ParsedFileResult> {
    const normalizedPath = toPosixPath(filePath);
    const ext = normalizeExtension(normalizedPath);
    const grammar: GrammarKind =
      ext === '.tsx' ? 'tsx' : JS_EXTENSION_SET.has(ext) ? 'javascript' : 'typescript';
    const language: SupportedLanguage = JS_EXTENSION_SET.has(ext) ? 'javascript' : 'typescript';

    return withParsedTree(grammar, sourceCode, (rootNode) => {
      const symbols: ParsedSymbol[] = [];
      const imports: RawImport[] = [];
      const calls: RawCall[] = [];
      const heritage: RawHeritage[] = [];
      const exportedLocalNames = new Set<string>();
      const variableCandidates: Array<{ symbol: ParsedSymbol; name: string }> = [];

      // Duyệt các khai báo top-level trực tiếp dưới `program` để giữ ranh giới symbol rõ ràng.
      for (const child of rootNode.namedChildren) {
        if (child.type === 'import_statement') {
          extractImportStatement(child, imports);
          continue;
        }

        if (child.type === 'export_statement') {
          handleExportStatement(child, sourceCode, {
            symbols,
            imports,
            heritage,
            exportedLocalNames,
            variableCandidates,
          });
          continue;
        }

        extractDeclarationNode(child, child, false, sourceCode, {
          symbols,
          heritage,
          variableCandidates,
        });
      }

      // Gắn cờ `exported` cho các symbol khai báo trước rồi mới `export { foo }` ở cuối tệp.
      for (const sym of symbols) {
        if (!sym.parentQualifiedName && exportedLocalNames.has(sym.name)) {
          sym.exported = true;
        }
      }

      // Chỉ giữ các biến non-function top-level được export (hằng số cấu hình/module public).
      for (const candidate of variableCandidates) {
        if (candidate.symbol.exported || exportedLocalNames.has(candidate.name)) {
          candidate.symbol.exported = true;
          symbols.push(candidate.symbol);
        }
      }

      // Thu thập `require(...)`, dynamic `import(...)` và toàn bộ lời gọi hàm/phương thức theo scope stack.
      collectCallsAndDynamicImports(rootNode, '<module>', calls, imports);

      const parseErrors = countParseErrors(rootNode);
      return {
        filePath: normalizedPath,
        language,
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

interface ExtractionContext {
  symbols: ParsedSymbol[];
  imports: RawImport[];
  heritage: RawHeritage[];
  exportedLocalNames: Set<string>;
  variableCandidates: Array<{ symbol: ParsedSymbol; name: string }>;
}

function extractImportStatement(node: TreeSitterNode, imports: RawImport[]): void {
  const sourceNode = node.childForFieldName('source');
  const specifier = extractStringLiteral(sourceNode);
  if (!specifier) {
    return;
  }

  const line = node.startPosition.row + 1;
  const range = nodeToRange(node);
  const isTypeOnly = node.children.some((c) => !c.isNamed && c.type === 'type');
  const importClause = node.namedChildren.find((c) => c.type === 'import_clause');

  if (!importClause) {
    imports.push({
      specifier,
      importedNames: [],
      ...(isTypeOnly ? { isTypeOnly: true } : {}),
      line,
      range,
    });
    return;
  }

  const defaultIdent = importClause.namedChildren.find((c) => c.type === 'identifier');
  const namedImports = importClause.namedChildren.find((c) => c.type === 'named_imports');
  const namespaceImport = importClause.namedChildren.find((c) => c.type === 'namespace_import');

  if (defaultIdent) {
    imports.push({
      specifier,
      importedNames: [defaultIdent.text],
      isDefault: true,
      ...(isTypeOnly ? { isTypeOnly: true } : {}),
      line,
      range,
    });
  }

  if (namespaceImport) {
    const nsIdent = namespaceImport.namedChildren.find((c) => c.type === 'identifier');
    if (nsIdent) {
      imports.push({
        specifier,
        importedNames: [nsIdent.text],
        isNamespace: true,
        ...(isTypeOnly ? { isTypeOnly: true } : {}),
        line,
        range,
      });
    }
  }

  if (namedImports) {
    const names: string[] = [];
    for (const spec of namedImports.namedChildren) {
      if (spec.type !== 'import_specifier') {
        continue;
      }
      const nameNode = spec.childForFieldName('name');
      const aliasNode = spec.childForFieldName('alias');
      if (!nameNode) {
        continue;
      }
      if (aliasNode && aliasNode.text !== nameNode.text) {
        names.push(`${nameNode.text} as ${aliasNode.text}`);
      } else {
        names.push(nameNode.text);
      }
    }
    imports.push({
      specifier,
      importedNames: names,
      ...(isTypeOnly ? { isTypeOnly: true } : {}),
      line,
      range,
    });
  }
}

function handleExportStatement(
  exportNode: TreeSitterNode,
  sourceCode: string,
  ctx: ExtractionContext,
): void {
  const sourceNode = exportNode.childForFieldName('source');
  const line = exportNode.startPosition.row + 1;
  const range = nodeToRange(exportNode);
  const isTypeOnly = exportNode.children.some((c) => !c.isNamed && c.type === 'type');

  // Re-export: `export { ... } from '...'`, `export * from '...'`, `export * as ns from '...'`
  if (sourceNode) {
    const specifier = extractStringLiteral(sourceNode);
    if (!specifier) {
      return;
    }

    const exportClause = exportNode.namedChildren.find((c) => c.type === 'export_clause');
    const nsExport = exportNode.namedChildren.find((c) => c.type === 'namespace_export');

    if (exportClause) {
      const names: string[] = [];
      for (const spec of exportClause.namedChildren) {
        if (spec.type !== 'export_specifier') {
          continue;
        }
        const nameNode = spec.childForFieldName('name');
        const aliasNode = spec.childForFieldName('alias');
        if (!nameNode) {
          continue;
        }
        if (aliasNode && aliasNode.text !== nameNode.text) {
          names.push(`${nameNode.text} as ${aliasNode.text}`);
        } else {
          names.push(nameNode.text);
        }
      }
      ctx.imports.push({
        specifier,
        importedNames: names,
        isReExport: true,
        ...(isTypeOnly ? { isTypeOnly: true } : {}),
        line,
        range,
      });
      return;
    }

    if (nsExport) {
      const nsIdent = nsExport.namedChildren.find((c) => c.type === 'identifier');
      ctx.imports.push({
        specifier,
        importedNames: nsIdent ? [nsIdent.text] : ['*'],
        isNamespace: true,
        isReExport: true,
        ...(isTypeOnly ? { isTypeOnly: true } : {}),
        line,
        range,
      });
      return;
    }

    ctx.imports.push({
      specifier,
      importedNames: ['*'],
      isNamespace: true,
      isReExport: true,
      ...(isTypeOnly ? { isTypeOnly: true } : {}),
      line,
      range,
    });
    return;
  }

  // `export { foo, bar as baz }` không có `from`
  const exportClause = exportNode.namedChildren.find((c) => c.type === 'export_clause');
  if (exportClause) {
    for (const spec of exportClause.namedChildren) {
      if (spec.type !== 'export_specifier') {
        continue;
      }
      const nameNode = spec.childForFieldName('name');
      if (nameNode) {
        ctx.exportedLocalNames.add(nameNode.text);
      }
    }
    return;
  }

  const declaration =
    exportNode.childForFieldName('declaration') ??
    exportNode.namedChildren.find((c) =>
      [
        'function_declaration',
        'generator_function_declaration',
        'class_declaration',
        'abstract_class_declaration',
        'interface_declaration',
        'type_alias_declaration',
        'lexical_declaration',
        'variable_declaration',
      ].includes(c.type),
    );

  if (declaration) {
    extractDeclarationNode(declaration, exportNode, true, sourceCode, {
      symbols: ctx.symbols,
      heritage: ctx.heritage,
      variableCandidates: ctx.variableCandidates,
    });
    return;
  }

  // `export default MySymbol;`
  const isDefault = exportNode.children.some((c) => !c.isNamed && c.type === 'default');
  if (isDefault) {
    const valueNode = exportNode.childForFieldName('value') ?? exportNode.namedChildren[0];
    if (valueNode?.type === 'identifier') {
      ctx.exportedLocalNames.add(valueNode.text);
    }
  }
}

function extractDeclarationNode(
  declNode: TreeSitterNode,
  docAnchorNode: TreeSitterNode,
  isExported: boolean,
  sourceCode: string,
  out: Pick<ExtractionContext, 'symbols' | 'heritage' | 'variableCandidates'>,
): void {
  const docComment = extractLeadingComment(docAnchorNode);

  if (
    declNode.type === 'function_declaration' ||
    declNode.type === 'generator_function_declaration'
  ) {
    const nameNode = declNode.childForFieldName('name');
    const name = nameNode?.text ?? 'default';
    const bodyNode = declNode.childForFieldName('body');
    const sigRaw = bodyNode
      ? sourceCode.slice(declNode.startIndex, bodyNode.startIndex)
      : declNode.text;

    out.symbols.push({
      kind: 'function',
      name,
      qualifiedName: name,
      range: nodeToRange(declNode),
      exported: isExported,
      signature: compactSignature(sigRaw),
      ...(docComment ? { docComment } : {}),
      complexity: computeCyclomaticComplexity(declNode, 'ts'),
      loc: computeNodeLoc(declNode),
    });
    return;
  }

  if (declNode.type === 'class_declaration' || declNode.type === 'abstract_class_declaration') {
    const nameNode = declNode.childForFieldName('name');
    if (!nameNode) {
      return;
    }
    const className = nameNode.text;
    const bodyNode = declNode.childForFieldName('body');
    const sigRaw = bodyNode
      ? sourceCode.slice(declNode.startIndex, bodyNode.startIndex)
      : declNode.text;

    out.symbols.push({
      kind: 'class',
      name: className,
      qualifiedName: className,
      range: nodeToRange(declNode),
      exported: isExported,
      signature: compactSignature(sigRaw),
      ...(docComment ? { docComment } : {}),
      loc: computeNodeLoc(declNode),
    });

    extractClassHeritage(declNode, className, out.heritage);
    if (bodyNode) {
      extractClassMembers(bodyNode, className, isExported, sourceCode, out.symbols);
    }
    return;
  }

  if (declNode.type === 'interface_declaration') {
    const nameNode = declNode.childForFieldName('name');
    if (!nameNode) {
      return;
    }
    const ifaceName = nameNode.text;
    const bodyNode = declNode.childForFieldName('body');
    const sigRaw = bodyNode
      ? sourceCode.slice(declNode.startIndex, bodyNode.startIndex)
      : declNode.text;

    out.symbols.push({
      kind: 'interface',
      name: ifaceName,
      qualifiedName: ifaceName,
      range: nodeToRange(declNode),
      exported: isExported,
      signature: compactSignature(sigRaw),
      ...(docComment ? { docComment } : {}),
      loc: computeNodeLoc(declNode),
    });

    // Interface có thể kế thừa nhiều interface cha qua `extends_type_clause`.
    for (const child of declNode.namedChildren) {
      if (child.type === 'extends_type_clause') {
        for (const typeNode of child.namedChildren) {
          const superName = extractTypeReferenceName(typeNode);
          if (superName) {
            out.heritage.push({
              subClassQualifiedName: ifaceName,
              superName,
              kind: 'EXTENDS',
              line: typeNode.startPosition.row + 1,
              range: nodeToRange(typeNode),
            });
          }
        }
      }
    }
    return;
  }

  if (declNode.type === 'type_alias_declaration') {
    const nameNode = declNode.childForFieldName('name');
    if (!nameNode) {
      return;
    }
    out.symbols.push({
      kind: 'type',
      name: nameNode.text,
      qualifiedName: nameNode.text,
      range: nodeToRange(declNode),
      exported: isExported,
      signature: compactSignature(declNode.text),
      ...(docComment ? { docComment } : {}),
      loc: computeNodeLoc(declNode),
    });
    return;
  }

  if (declNode.type === 'lexical_declaration' || declNode.type === 'variable_declaration') {
    const declarators = declNode.namedChildren.filter((c) => c.type === 'variable_declarator');
    const isSingle = declarators.length === 1;

    for (const declarator of declarators) {
      const nameNode = declarator.childForFieldName('name');
      const valueNode = declarator.childForFieldName('value');
      if (!nameNode || nameNode.type !== 'identifier') {
        continue;
      }
      const varName = nameNode.text;

      if (
        valueNode &&
        (valueNode.type === 'arrow_function' ||
          valueNode.type === 'function_expression' ||
          valueNode.type === 'generator_function')
      ) {
        const fnBody = valueNode.childForFieldName('body');
        const rangeNode = isSingle ? declNode : declarator;
        const sigEnd = fnBody ? fnBody.startIndex : valueNode.endIndex;
        const sigRaw = sourceCode.slice(rangeNode.startIndex, sigEnd);

        out.symbols.push({
          kind: 'function',
          name: varName,
          qualifiedName: varName,
          range: nodeToRange(rangeNode),
          exported: isExported,
          signature: compactSignature(sigRaw),
          ...(docComment ? { docComment } : {}),
          complexity: computeCyclomaticComplexity(valueNode, 'ts'),
          loc: computeNodeLoc(rangeNode),
        });
      } else {
        const rangeNode = isSingle ? declNode : declarator;
        out.variableCandidates.push({
          name: varName,
          symbol: {
            kind: 'variable',
            name: varName,
            qualifiedName: varName,
            range: nodeToRange(rangeNode),
            exported: isExported,
            signature: compactSignature(rangeNode.text),
            ...(docComment ? { docComment } : {}),
            loc: computeNodeLoc(rangeNode),
          },
        });
      }
    }
  }
}

function extractClassHeritage(
  classNode: TreeSitterNode,
  className: string,
  heritage: RawHeritage[],
): void {
  const heritageNode = classNode.namedChildren.find((c) => c.type === 'class_heritage');
  if (!heritageNode) {
    return;
  }

  // Trong grammar TS, `class_heritage` bọc `extends_clause` và `implements_clause`.
  // Trong grammar JS, `class_heritage` chứa trực tiếp node tên lớp cha sau từ khóa `extends`.
  const extendsClause = heritageNode.namedChildren.find((c) => c.type === 'extends_clause');
  const implementsClause = heritageNode.namedChildren.find((c) => c.type === 'implements_clause');

  if (extendsClause) {
    const baseNode = extendsClause.childForFieldName('value') ?? extendsClause.namedChildren[0];
    const superName = baseNode ? extractTypeReferenceName(baseNode) : undefined;
    if (superName && baseNode) {
      heritage.push({
        subClassQualifiedName: className,
        superName,
        kind: 'EXTENDS',
        line: baseNode.startPosition.row + 1,
        range: nodeToRange(baseNode),
      });
    }
  } else if (!implementsClause && heritageNode.namedChildren.length > 0) {
    const baseNode = heritageNode.namedChildren[0];
    const superName = extractTypeReferenceName(baseNode);
    if (superName) {
      heritage.push({
        subClassQualifiedName: className,
        superName,
        kind: 'EXTENDS',
        line: baseNode.startPosition.row + 1,
        range: nodeToRange(baseNode),
      });
    }
  }

  if (implementsClause) {
    for (const ifaceNode of implementsClause.namedChildren) {
      const superName = extractTypeReferenceName(ifaceNode);
      if (superName) {
        heritage.push({
          subClassQualifiedName: className,
          superName,
          kind: 'IMPLEMENTS',
          line: ifaceNode.startPosition.row + 1,
          range: nodeToRange(ifaceNode),
        });
      }
    }
  }
}

function extractTypeReferenceName(node: TreeSitterNode): string | undefined {
  if (
    node.type === 'identifier' ||
    node.type === 'type_identifier' ||
    node.type === 'member_expression' ||
    node.type === 'nested_type_identifier'
  ) {
    return node.text;
  }
  if (node.type === 'generic_type') {
    const nameNode = node.childForFieldName('name') ?? node.namedChildren[0];
    return nameNode ? extractTypeReferenceName(nameNode) : undefined;
  }
  return undefined;
}

function extractClassMembers(
  bodyNode: TreeSitterNode,
  className: string,
  classExported: boolean,
  sourceCode: string,
  symbols: ParsedSymbol[],
): void {
  for (const member of bodyNode.namedChildren) {
    if (member.type === 'method_definition') {
      const nameNode = member.childForFieldName('name');
      if (!nameNode) {
        continue;
      }
      const methodName = nameNode.text;
      const qualifiedName = `${className}.${methodName}`;
      const methodBody = member.childForFieldName('body');
      const sigRaw = methodBody
        ? sourceCode.slice(member.startIndex, methodBody.startIndex)
        : member.text;
      const docComment = extractLeadingComment(member);
      const isPrivate = member.namedChildren.some(
        (c) =>
          c.type === 'accessibility_modifier' &&
          (c.text === 'private' || c.text === 'protected'),
      );

      symbols.push({
        kind: 'method',
        name: methodName,
        qualifiedName,
        parentQualifiedName: className,
        range: nodeToRange(member),
        exported: classExported && !isPrivate,
        signature: compactSignature(sigRaw),
        ...(docComment ? { docComment } : {}),
        complexity: computeCyclomaticComplexity(member, 'ts'),
        loc: computeNodeLoc(member),
      });
      continue;
    }

    if (member.type === 'public_field_definition' || member.type === 'field_definition') {
      const nameNode = member.childForFieldName('name');
      const valueNode = member.childForFieldName('value');
      if (
        !nameNode ||
        !valueNode ||
        (valueNode.type !== 'arrow_function' && valueNode.type !== 'function_expression')
      ) {
        continue;
      }
      const methodName = nameNode.text;
      const qualifiedName = `${className}.${methodName}`;
      const fnBody = valueNode.childForFieldName('body');
      const sigEnd = fnBody ? fnBody.startIndex : valueNode.endIndex;
      const sigRaw = sourceCode.slice(member.startIndex, sigEnd);
      const docComment = extractLeadingComment(member);
      const isPrivate = member.namedChildren.some(
        (c) =>
          c.type === 'accessibility_modifier' &&
          (c.text === 'private' || c.text === 'protected'),
      );

      symbols.push({
        kind: 'method',
        name: methodName,
        qualifiedName,
        parentQualifiedName: className,
        range: nodeToRange(member),
        exported: classExported && !isPrivate,
        signature: compactSignature(sigRaw),
        ...(docComment ? { docComment } : {}),
        complexity: computeCyclomaticComplexity(valueNode, 'ts'),
        loc: computeNodeLoc(member),
      });
    }
  }
}

/**
 * Duyệt AST để trích xuất toàn bộ lời gọi `call_expression`, `require(...)` và `import(...)`
 * gắn với `callerQualifiedName` chính xác của hàm/phương thức bao quanh.
 */
function collectCallsAndDynamicImports(
  rootNode: TreeSitterNode,
  initialCaller: string,
  calls: RawCall[],
  imports: RawImport[],
): void {
  function visit(node: TreeSitterNode, currentCaller: string, currentClass: string | null): void {
    // Cập nhật ngữ cảnh caller khi bước vào các symbol top-level hoặc phương thức lớp.
    if (
      (node.type === 'function_declaration' || node.type === 'generator_function_declaration') &&
      currentCaller === '<module>' &&
      currentClass === null
    ) {
      const nameNode = node.childForFieldName('name');
      const nextCaller = nameNode?.text ?? 'default';
      for (const child of node.namedChildren) {
        visit(child, nextCaller, null);
      }
      return;
    }

    if (
      (node.type === 'class_declaration' || node.type === 'abstract_class_declaration') &&
      currentCaller === '<module>' &&
      currentClass === null
    ) {
      const nameNode = node.childForFieldName('name');
      const className = nameNode?.text ?? null;
      for (const child of node.namedChildren) {
        visit(child, currentCaller, className);
      }
      return;
    }

    if (node.type === 'method_definition' && currentClass) {
      const nameNode = node.childForFieldName('name');
      const nextCaller = nameNode ? `${currentClass}.${nameNode.text}` : currentCaller;
      for (const child of node.namedChildren) {
        visit(child, nextCaller, currentClass);
      }
      return;
    }

    if (
      (node.type === 'public_field_definition' || node.type === 'field_definition') &&
      currentClass
    ) {
      const nameNode = node.childForFieldName('name');
      const valueNode = node.childForFieldName('value');
      if (
        nameNode &&
        valueNode &&
        (valueNode.type === 'arrow_function' || valueNode.type === 'function_expression')
      ) {
        const nextCaller = `${currentClass}.${nameNode.text}`;
        visit(valueNode, nextCaller, currentClass);
        return;
      }
    }

    if (
      node.type === 'variable_declarator' &&
      currentCaller === '<module>' &&
      currentClass === null &&
      isTopLevelVariableDeclarator(node)
    ) {
      const nameNode = node.childForFieldName('name');
      const valueNode = node.childForFieldName('value');
      if (
        nameNode?.type === 'identifier' &&
        valueNode &&
        (valueNode.type === 'arrow_function' ||
          valueNode.type === 'function_expression' ||
          valueNode.type === 'generator_function')
      ) {
        visit(valueNode, nameNode.text, null);
        return;
      }
    }

    if (node.type === 'call_expression') {
      const handledModuleLoad = tryExtractModuleLoadCall(node, imports);
      if (!handledModuleLoad) {
        extractCallExpression(node, currentCaller, calls);
      }
    }

    for (const child of node.namedChildren) {
      visit(child, currentCaller, currentClass);
    }
  }

  visit(rootNode, initialCaller, null);
}

function isTopLevelVariableDeclarator(declarator: TreeSitterNode): boolean {
  const decl = declarator.parent;
  if (!decl) {
    return false;
  }
  const container = decl.parent;
  return (
    container?.type === 'program' ||
    (container?.type === 'export_statement' && container.parent?.type === 'program')
  );
}

function tryExtractModuleLoadCall(callNode: TreeSitterNode, imports: RawImport[]): boolean {
  const fnNode = callNode.childForFieldName('function');
  const argsNode = callNode.childForFieldName('arguments');
  if (!fnNode || !argsNode) {
    return false;
  }

  const firstArg = argsNode.namedChildren[0];
  const specifier = extractStringLiteral(firstArg);
  if (!specifier) {
    return false;
  }

  if (fnNode.type === 'identifier' && fnNode.text === 'require') {
    const importedNames = extractRequireBoundNames(callNode);
    imports.push({
      specifier,
      importedNames,
      isDynamic: false,
      line: callNode.startPosition.row + 1,
      range: nodeToRange(callNode),
    });
    return true;
  }

  if (fnNode.type === 'import') {
    imports.push({
      specifier,
      importedNames: [],
      isDynamic: true,
      line: callNode.startPosition.row + 1,
      range: nodeToRange(callNode),
    });
    return true;
  }

  return false;
}

function extractRequireBoundNames(callNode: TreeSitterNode): string[] {
  const parent = callNode.parent;
  if (!parent || parent.type !== 'variable_declarator') {
    return [];
  }
  const nameNode = parent.childForFieldName('name');
  if (!nameNode) {
    return [];
  }
  if (nameNode.type === 'identifier') {
    return [nameNode.text];
  }
  if (nameNode.type === 'object_pattern') {
    const names: string[] = [];
    for (const prop of nameNode.namedChildren) {
      if (prop.type === 'shorthand_property_identifier_pattern') {
        names.push(prop.text);
      } else if (prop.type === 'pair_pattern') {
        const keyNode = prop.childForFieldName('key');
        const valNode = prop.childForFieldName('value');
        if (keyNode && valNode?.type === 'identifier' && valNode.text !== keyNode.text) {
          names.push(`${keyNode.text} as ${valNode.text}`);
        } else if (keyNode) {
          names.push(keyNode.text);
        }
      }
    }
    return names;
  }
  return [];
}

function extractCallExpression(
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

  if (fnNode.type === 'super') {
    calls.push({
      callerQualifiedName,
      calleeName: 'super',
      line,
      range,
    });
    return;
  }

  if (fnNode.type === 'member_expression') {
    const objNode = fnNode.childForFieldName('object');
    const propNode = fnNode.childForFieldName('property');
    if (!propNode) {
      return;
    }

    let receiver: string | undefined;
    if (objNode?.type === 'this') {
      receiver = 'this';
    } else if (objNode?.type === 'super') {
      receiver = 'super';
    } else if (objNode?.type === 'identifier' || objNode?.type === 'member_expression') {
      receiver = objNode.text;
    }

    calls.push({
      callerQualifiedName,
      calleeName: propNode.text,
      ...(receiver ? { receiver } : {}),
      line,
      range,
    });
  }
}
