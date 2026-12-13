import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('../', import.meta.url))
const taskViews = 'src/web/task-list.tsx'
const rendererRuntimeDependencies = new Set(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'])
const isolatedModules = new Set([
  'src/boards/placement.ts',
  'src/boards/filter.ts',
  'src/details/relations.ts',
  'src/web/tab-sync.ts',
])

function isPolicy(path: string) {
  return path.startsWith('src/tasks/') || isolatedModules.has(path)
}

function moduleSpecifier(node: ts.Node): ts.Expression | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier
  }
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    return node.moduleReference.expression
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) return node.argument.literal
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) return node.arguments[0]
}

function inspectArchitecture(directory: string) {
  const files = ts.sys.readDirectory(join(directory, 'src'), ['.ts', '.mts', '.cts', '.tsx'])
  const options: ts.CompilerOptions = {
    paths: {'#server/*': [join(directory, 'src/server/*')]},
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.NodeNext,
    jsx: ts.JsxEmit.ReactJSX,
    lib: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: ['node'],
    typeRoots: [resolve(root, 'node_modules/@types')],
    strict: true,
    noEmit: true,
  }
  const program = ts.createProgram(files, options)
  const checker = program.getTypeChecker()
  const pathOf = (file: string) => relative(directory, file).split(sep).join('/')
  const graph = new Map<string, Set<string>>(files.map(file => [pathOf(file), new Set<string>()]))
  const violations = new Set<string>()
  const resolution = ts.createModuleResolutionCache(directory, ts.sys.realpath ?? ((path: string) => path), options)

  for (const file of files) {
    const source = program.getSourceFile(file)
    if (!source) throw new Error('Source file not found: ' + file)
    const path = pathOf(file)
    const policy = isPolicy(path)
    const report = (pos: number, message: string) => {
      const line = source.getLineAndCharacterOfPosition(pos).line + 1
      violations.add(path + ':' + line + ' ' + message)
    }

    const web = path.startsWith('src/web/')
    function visit(node: ts.Node): void {
      if (web && path !== 'src/web/rpc.ts' && ts.isCallExpression(node)) {
        const callee = node.expression
        if ((ts.isIdentifier(callee) && callee.text === 'fetch') ||
            (ts.isPropertyAccessExpression(callee) && callee.name.text === 'fetch')) {
          report(node.getStart(), 'Web transport bypasses Hono RPC')
        }
      }
      const specifier = moduleSpecifier(node)
      if (specifier && ts.isStringLiteralLike(specifier)) {
        const target = ts.resolveModuleName(specifier.text, file, options, ts.sys, resolution)
          .resolvedModule?.resolvedFileName
        const dependency = target && pathOf(target)
        if (dependency && graph.has(dependency)) graph.get(path)?.add(dependency)
        if (policy && (!dependency || !isPolicy(dependency))) {
          report(node.getStart(), 'Policy imports outside its boundary: ' + specifier.text)
        }
        const typeOnly = ts.isImportTypeNode(node) ||
          (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) ||
          (ts.isExportDeclaration(node) && node.isTypeOnly)
        if (web && !typeOnly && (specifier.text.startsWith('#server/') ||
            specifier.text.startsWith('node:') || dependency?.startsWith('src/server/'))) {
          report(node.getStart(), 'Browser references server runtime: ' + specifier.text)
        }
        if (path === taskViews && !rendererRuntimeDependencies.has(specifier.text)) {
          if (!typeOnly || !dependency?.startsWith('src/web/')) {
            report(node.getStart(), 'React views imports outside its boundary: ' + specifier.text)
          }
        }
      } else if (policy && specifier) {
        report(node.getStart(), 'Policy uses an unresolved dynamic import')
      } else if (path === taskViews && specifier) {
        report(node.getStart(), 'React views uses an unresolved dynamic import')
      }

      if (policy && ts.isIdentifier(node)) {
        const symbol = checker.getSymbolAtLocation(node)
        const resolved = symbol && (symbol.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(symbol) : symbol
        for (const declaration of resolved?.declarations ?? []) {
          const declaredIn = declaration.getSourceFile()
          const allowed = program.isSourceFileDefaultLibrary(declaredIn)
            ? /^lib\.es[\w.]*\.d\.ts$/.test(basename(declaredIn.fileName))
            : isPolicy(pathOf(declaredIn.fileName))
          if (!allowed) report(node.getStart(), 'Policy references an external symbol: ' + node.text)
        }
      }
      ts.forEachChild(node, visit)
    }

    if (policy) {
      for (const reference of [...source.libReferenceDirectives, ...source.typeReferenceDirectives, ...source.referencedFiles]) {
        report(reference.pos, 'Policy uses a triple-slash reference: ' + reference.fileName)
      }
    }
    visit(source)
  }

  const active = new Set<string>()
  const complete = new Set<string>()
  function checkCycles(path: string): void {
    if (complete.has(path)) return
    if (active.has(path)) {
      const cycle = [...active]
      violations.add('Circular dependency: ' + [...cycle.slice(cycle.indexOf(path)), path].join(' → '))
      return
    }
    active.add(path)
    for (const dependency of graph.get(path) ?? []) checkCycles(dependency)
    active.delete(path)
    complete.add(path)
  }
  for (const path of graph.keys()) checkCycles(path)

  return { files: new Set(graph.keys()), violations: [...violations] }
}

test('application source obeys dependency boundaries and contains no cycles', () => {
  const { files, violations } = inspectArchitecture(root)
  for (const path of isolatedModules) assert.ok(files.has(path), path + ' must be scanned')
  assert.ok(files.has('src/tasks/model.ts'), 'Task policies must be scanned')
  assert.ok(files.has(taskViews), 'The React renderer must be scanned')
  assert.deepEqual(violations, [])
})

test('architecture guard detects type-only cycles and forbidden policy and renderer imports', t => {
  const fixture = mkdtempSync(join(tmpdir(), 'bittern-architecture-'))
  t.after(() => rmSync(fixture, { recursive: true, force: true }))
  writeFileSync(join(fixture, 'package.json'), '{"type":"module"}')
  const sources = {
    'src/tasks/rules.ts': `
      import type { ResponseDto } from '../server/http.js'
      export type Result = ResponseDto
      export type Database = import('node:sqlite').DatabaseSync
      export type RequestContext = import('hono').Context
      export type Element = HTMLElement
      export const fromBrowser = () => document.title
      export const fromNode = () => process.pid
    `,
    'src/server/http.ts': `
      import type { Result } from '../tasks/rules.js'
      export type ResponseDto = { nested?: Result }
    `,
    'src/web/models.ts': 'export type Row = { title: string }',
    'src/web/api.ts': `
      import type { ResponseDto } from '#server/http.js'
      export const fetchTasks = () => fetch('/api/v2/tasks')
      export const leak = () => import('#server/http.js')
    `,
    [taskViews]: `
      import type { Row } from './models.js'
      export const render = (row: Row) => <div>{row.title}</div>
      export const fromApi = () => import('./api.js')
      export const fromUnknown = (name: string) => import(name)
    `,
  }
  for (const [name, source] of Object.entries(sources)) {
    const path = join(fixture, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, source)
  }
  const { violations } = inspectArchitecture(fixture)
  const evidence = violations.join('\n')
  assert.match(evidence, /Policy imports outside its boundary: \.\.\/server\/http\.js/)
  assert.match(evidence, /Policy imports outside its boundary: node:sqlite/)
  assert.match(evidence, /Web transport bypasses Hono RPC/)
  assert.equal(evidence.match(/Browser references server runtime/g)?.length, 1)
  assert.match(evidence, /Policy imports outside its boundary: hono/)
  assert.match(evidence, /Policy references an external symbol: HTMLElement/)
  assert.match(evidence, /Policy references an external symbol: document/)
  assert.match(evidence, /Policy references an external symbol: process/)
  assert.match(evidence, /Circular dependency: src\/server\/http\.ts → src\/tasks\/rules\.ts → src\/server\/http\.ts/)
  assert.match(evidence, /src\/web\/task-list\.tsx:\d+ React views imports outside its boundary: \.\/api\.js/)
  assert.match(evidence, /src\/web\/task-list\.tsx:\d+ React views uses an unresolved dynamic import/)
  assert.doesNotMatch(evidence, /React views imports outside its boundary: \.\/models\.js/)
})
