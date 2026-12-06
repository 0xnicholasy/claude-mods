import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { addCatalogEntry, newestVendoredTypes, parseArgs, scaffold } from './new-mod.mjs'
import { checkCatalog } from './check-marketplace.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TYPES_URL = 'https://raw.githubusercontent.com/0xnicholasy/claude-mod-todo-list/main/vendor/claude-code/claude-code.d.ts'

// Real API declarations: a local claude-mod-* checkout when there is one, else todo-list's vendored copy on main.
async function apiTypes(dir) {
  const local = newestVendoredTypes(repoRoot)
  if (local) return local.file
  const res = await fetch(TYPES_URL)
  assert.ok(res.ok, `could not fetch ${TYPES_URL}: HTTP ${res.status}`)
  const file = path.join(dir, 'claude-code.d.ts')
  writeFileSync(file, await res.text())
  return file
}

test('parseArgs requires a kebab-case name and a one-line description', () => {
  assert.throws(() => parseArgs(['Bad_Name', '--description', 'x']), /kebab-case/)
  assert.throws(() => parseArgs(['ok']), /--description/)
  assert.throws(() => parseArgs(['ok', '--description', 'two\nlines']), /one line/)
  assert.deepEqual(parseArgs(['speak', '--description', 'Says it', '--mod', 'speak-out']), {
    marketplace: true, git: true, name: 'speak', mod: 'speak-out', description: 'Says it',
  })
})

test('a scaffolded mod passes its own rules check and typechecks against the real API', async () => {
  mkdirSync(path.join(repoRoot, '.tmp'), { recursive: true })
  const out = mkdtempSync(path.join(repoRoot, '.tmp', 'new-mod-'))
  try {
    const types = await apiTypes(out)
    const { target } = scaffold({ name: 'demo', mod: 'demo-mod', description: 'A demo mod for $& and $$.', types, out, marketplace: false, git: true })
    const manifest = JSON.parse(readFileSync(path.join(target, '.claude/skills/demo-mod/.claude-plugin/plugin.json'), 'utf8'))
    assert.equal(manifest.description, 'A demo mod for $& and $$.')
    assert.ok(existsSync(path.join(target, '.claude/skills/demo-mod/hooks/register.tsx')))
    assert.ok(existsSync(path.join(target, '.gitignore')))
    assert.match(readFileSync(path.join(target, 'CLAUDE.md'), 'utf8'), /^# claude-mod-demo\n/)
    const files = (dir) => readdirSync(dir).filter((e) => e !== '.git').flatMap((e) => (statSync(path.join(dir, e)).isDirectory() ? files(path.join(dir, e)) : [path.join(dir, e)]))
    for (const f of files(target)) assert.doesNotMatch(readFileSync(f, 'utf8'), /__(MOD|REPO|DESCRIPTION|CC_VERSION)__/, f)
    execFileSync('node', ['scripts/check-rules.mjs'], { cwd: target, stdio: 'pipe' })
    execFileSync(path.join(repoRoot, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.json'], { cwd: target, stdio: 'pipe' })
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})

test('the catalog entry the generator writes passes the catalog rules', () => {
  mkdirSync(path.join(repoRoot, '.tmp'), { recursive: true })
  const dir = mkdtempSync(path.join(repoRoot, '.tmp', 'catalog-'))
  try {
    const file = path.join(dir, 'marketplace.json')
    writeFileSync(file, JSON.stringify({ plugins: [] }))
    addCatalogEntry(file, { mod: 'demo-mod', description: 'A demo mod.' }, 'claude-mod-demo')
    assert.deepEqual(checkCatalog(JSON.parse(readFileSync(file, 'utf8'))), [])
    assert.throws(() => addCatalogEntry(file, { mod: 'demo-mod', description: 'again' }, 'claude-mod-demo'), /already lists/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
