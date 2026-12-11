import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const OFFLINE_NETWORK_ACTIONS = new Set(['online', 'race', 'createRoom', 'joinRoom']);
const NETWORK_IMPORT = '@dd/net';

function isNamedDeclaration(node, kind, name) {
  return kind(node) && node.name?.text === name;
}

function containsOfflineNetworkAction(node, sourceFile) {
  let found = false;
  const visit = (child) => {
    if (
      ts.isCallExpression(child)
      && ts.isPropertyAccessExpression(child.expression)
      && child.expression.name.text === 'getElementById'
      && child.expression.expression.getText(sourceFile) === 'document'
      && ts.isStringLiteral(child.arguments[0])
      && OFFLINE_NETWORK_ACTIONS.has(child.arguments[0].text)
    ) {
      found = true;
      return;
    }
    if (!found) ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

function isNetHookAssignment(node) {
  if (!ts.isExpressionStatement(node) || !ts.isBinaryExpression(node.expression)) return false;
  const { left, operatorToken } = node.expression;
  return operatorToken.kind === ts.SyntaxKind.EqualsToken
    && ts.isPropertyAccessExpression(left)
    && ts.isIdentifier(left.expression)
    && left.expression.text === 'hooks'
    && left.name.text === 'net';
}

function isUnusedProtocolVersionMarker(node) {
  return ts.isExpressionStatement(node)
    && ts.isVoidExpression(node.expression)
    && ts.isIdentifier(node.expression.expression)
    && node.expression.expression.text === 'PROTO_VERSION';
}

export function createDesktopOfflineGameSource(source, fileName = 'game.ts') {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const transformer = (context) => (root) => {
    const statements = root.statements.filter((statement) => {
      if (
        ts.isImportDeclaration(statement)
        && ts.isStringLiteral(statement.moduleSpecifier)
        && statement.moduleSpecifier.text === NETWORK_IMPORT
      ) return false;
      if (isNamedDeclaration(statement, ts.isClassDeclaration, 'NetGame')) return false;
      if (isNamedDeclaration(statement, ts.isFunctionDeclaration, 'connectNet')) return false;
      if (isNetHookAssignment(statement) || isUnusedProtocolVersionMarker(statement)) return false;
      return !(
        ts.isExpressionStatement(statement)
        && containsOfflineNetworkAction(statement, sourceFile)
      );
    });
    return context.factory.updateSourceFile(root, statements);
  };
  const result = ts.transform(sourceFile, [transformer]);
  try {
    return ts.createPrinter({ newLine: ts.NewLineKind.LineFeed }).printFile(result.transformed[0]);
  } finally {
    result.dispose();
  }
}

export function desktopOfflinePlugin() {
  return {
    name: 'desktop-offline-network-exclusion',
    setup(build) {
      const gameEntry = /[/\\]packages[/\\]client[/\\]src[/\\]game[/\\]game\.ts$/;
      build.onLoad({ filter: gameEntry }, async (args) => ({
        contents: createDesktopOfflineGameSource(await readFile(args.path, 'utf8'), args.path),
        loader: 'ts',
      }));
    },
  };
}
