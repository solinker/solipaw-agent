import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import ts from 'typescript'

const root = resolve(import.meta.dirname, '..')
const src = resolve(root, 'src')
const pi = ['@earendil-works/pi-agent-core', '@earendil-works/pi-ai']

test('the kernel depends only on Pi and the model contract, never a host or a capability plugin', () => {
  const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
  for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const name of Object.keys(manifest[section] ?? {})) {
      assert.ok([...pi, '@solipaw/contracts'].includes(name), 'Unexpected kernel dependency: ' + name)
    }
  }
  for (const path of readdirSync(src, { recursive: true })) {
    if (!/\.[cm]?[jt]sx?$/.test(path)) continue
    const file = resolve(src, path)
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
    const check = specifier => {
      assert.ok(specifier && ts.isStringLiteralLike(specifier), path + ': computed plugin imports are forbidden')
      const name = specifier.text
      if (name.startsWith('.')) assert.ok(resolve(dirname(file), name).startsWith(src + sep), path + ': ' + name)
      else assert.ok(pi.some(pkg => name === pkg || name.startsWith(pkg + '/')) ||
        name === '@solipaw/contracts/ai-catalog', path + ': ' + name)
    }
    function visit(node) {
      if (ts.isImportDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier)) check(node.moduleSpecifier)
      if (ts.isImportTypeNode(node)) check(node.argument.literal)
      if (ts.isExternalModuleReference(node)) check(node.expression)
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) check(node.arguments[0])
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
})
