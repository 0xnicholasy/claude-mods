// Runs template/scripts/check-rules.mjs on a freshly scaffolded mod: clean passes, each planted violation fails.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scaffold } from './new-mod.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let out
let mod
const hooks = () => path.join(mod, '.claude/skills/demo/hooks')

const run = () => spawnSync('node', ['scripts/check-rules.mjs'], { cwd: mod, encoding: 'utf8' })

// Writes extra files, runs the check, then removes them again.
function withFiles(extra, fn) {
  for (const [rel, text] of Object.entries(extra)) writeFileSync(path.join(mod, rel), text)
  try {
    return fn(run())
  } finally {
    for (const rel of Object.keys(extra)) rmSync(path.join(mod, rel), { force: true })
  }
}

before(() => {
  mkdirSync(path.join(repoRoot, '.tmp'), { recursive: true })
  out = mkdtempSync(path.join(repoRoot, '.tmp', 'rules-'))
  // A stub declarations file is enough here: check-rules never typechecks.
  const types = path.join(out, 'claude-code.d.ts')
  writeFileSync(types, '// Written by Claude Code 9.9.9.\ndeclare module \'claude-code\' {}\n')
  mod = scaffold({ name: 'demo', mod: 'demo', description: 'Demo.', types, out, marketplace: false, git: true }).target
})
after(() => rmSync(out, { recursive: true, force: true }))

test('a fresh scaffold passes', () => {
  const r = run()
  assert.equal(r.status, 0, r.stderr)
})

const H = '.claude/skills/demo/hooks'
const cases = [
  ['no-emoji', { [`${H}/a.ts`]: 'export const star = "⭐"\n' }],
  ['no-suppression', { [`${H}/a.ts`]: '// @' + 'ts-ignore\nexport const a = 1\n' }],
  ['any-unknown', { [`${H}/a.ts`]: 'export const a = (v: any) => v\n', [`${H}/a.test.ts`]: '' }],
  ['module-state', { [`${H}/a.ts`]: 'let n = 0\nexport const a = () => ++n\n', [`${H}/a.test.ts`]: '' }],
  ['module-state', { [`${H}/a.ts`]: 'const seen: string[] = []\nexport const a = (s: string) => seen.push(s)\n', [`${H}/a.test.ts`]: '' }],
  ['module-state', { [`${H}/a.ts`]: 'const m = new Map() as Map<string, number>\nexport const a = (k: string) => { m.set(k, 1) }\n', [`${H}/a.test.ts`]: '' }],
  ['module-state', { [`${H}/a.ts`]: 'const o: Record<string, number> = {}\nexport const a = (k: string) => { o[k] = 1 }\n', [`${H}/a.test.ts`]: '' }],
  ['logic-tested', { [`${H}/a.ts`]: 'export const a = () => 1\n' }],
  ['logic-tested', { [`${H}/view.tsx`]: 'export function view() { return 1 }\n' }],
]
for (const [rule, files] of cases) {
  test(`${rule} fails on ${Object.values(files)[0].trim().split('\n').pop()}`, () => {
    withFiles(files, (r) => {
      assert.equal(r.status, 1)
      assert.match(r.stderr, new RegExp(`^${rule}: `, 'm'))
    })
  })
}

test('constant lookup tables, types-only modules and commented unknowns pass', () => {
  withFiles(
    {
      [`${H}/a.ts`]: "const TOOLS = new Set(['Bash'])\nconst NAMES = ['a', 'b']\n// input from the store is untyped\nexport const a = (v: unknown) => TOOLS.has(String(v)) || NAMES.includes(String(v))\n",
      [`${H}/a.test.ts`]: '',
      [`${H}/shapes.ts`]: 'export type Handler = () => void\nexport interface Box { open(): void }\n',
    },
    (r) => assert.equal(r.status, 0, r.stderr),
  )
})

test('--update-baseline lowers counts but never raises one', () => {
  const pkgPath = path.join(mod, 'package.json')
  const original = readFileSync(pkgPath, 'utf8')
  const file = `${H}/a.ts`
  const baseOf = () => JSON.parse(readFileSync(pkgPath, 'utf8')).codeRules?.baseline?.['any-unknown'] ?? {}
  try {
    // A new uncommented any: the update refuses to add it and the run still fails.
    withFiles({ [file]: 'export const a = (v: any) => v\n', [`${H}/a.test.ts`]: '' }, () => {
      const r = spawnSync('node', ['scripts/check-rules.mjs', '--update-baseline'], { cwd: mod, encoding: 'utf8' })
      assert.equal(r.status, 1)
      assert.match(r.stderr, /^any-unknown: .*1 found, baseline allows 0/m)
      assert.equal(baseOf()[file], undefined)
    })
    // A file allowed 2 that now has 1: the update lowers it to 1 and the run passes.
    const pkg = JSON.parse(original)
    pkg.codeRules = { ...pkg.codeRules, baseline: { 'any-unknown': { [file]: 2 } } }
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')
    withFiles({ [file]: 'export const a = (v: any) => v\n', [`${H}/a.test.ts`]: '' }, () => {
      const r = spawnSync('node', ['scripts/check-rules.mjs', '--update-baseline'], { cwd: mod, encoding: 'utf8' })
      assert.equal(r.status, 0, r.stderr)
      assert.equal(baseOf()[file], 1)
    })
  } finally {
    writeFileSync(pkgPath, original)
  }
})

test('an edited vendored file fails vendor-lock', () => {
  const file = path.join(mod, 'vendor/claude-code/claude-code.d.ts')
  const original = readFileSync(file)
  appendFileSync(file, '// edit\n')
  try {
    const r = run()
    assert.equal(r.status, 1)
    assert.match(r.stderr, /^vendor-lock: vendor\/claude-code\/claude-code\.d\.ts: changed since it was locked/m)
  } finally {
    writeFileSync(file, original)
  }
})

test('a scaffold drift fails: CI without lint:rules', () => {
  const file = path.join(mod, '.github/workflows/ci.yml')
  const original = readFileSync(file, 'utf8')
  writeFileSync(file, original.replace('      - run: npm run lint:rules\n', ''))
  try {
    const r = run()
    assert.equal(r.status, 1)
    assert.match(r.stderr, /^scaffold: \.github\/workflows\/ci\.yml: must contain "npm run lint:rules"/m)
  } finally {
    writeFileSync(file, original)
  }
})
