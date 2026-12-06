import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkCatalog, compareWithManifest } from './check-marketplace.mjs'

const entry = (name, over = {}) => ({
  name,
  source: { source: 'git-subdir', url: `https://github.com/0xnicholasy/claude-mod-${name}.git`, path: `.claude/skills/${name}` },
  description: 'd',
  version: '0.1.0',
  ...over,
})

test('the committed catalog passes the structural rules', () => {
  const catalog = JSON.parse(readFileSync(new URL('../.claude-plugin/marketplace.json', import.meta.url), 'utf8'))
  assert.deepEqual(checkCatalog(catalog), [])
})

test('relative sources, wrong source type, wrong path and duplicate clones are rejected', () => {
  const problems = checkCatalog({
    plugins: [
      entry('a', { source: './.claude/skills/a' }),
      entry('b', { source: { source: 'github', repo: '0xnicholasy/claude-mod-b' } }),
      entry('c', { source: { source: 'git-subdir', url: 'https://github.com/0xnicholasy/claude-mod-c.git', path: '.' } }),
      entry('d'),
      entry('d-v3', { source: { source: 'git-subdir', url: 'https://github.com/0xnicholasy/claude-mod-d.git', path: '.claude/skills/d-v3' } }),
      entry('d'),
    ],
  })
  assert.match(problems.join('\n'), /plugins\[0\] \(a\): source "\.\/\.claude\/skills\/a" is a relative path/)
  assert.match(problems.join('\n'), /plugins\[1\] \(b\): source\.source must be "git-subdir"/)
  assert.match(problems.join('\n'), /plugins\[2\] \(c\): source\.path must be "\.claude\/skills\/c"/)
  assert.match(problems.join('\n'), /plugins\[4\] \(d-v3\): https:\/\/github\.com\/0xnicholasy\/claude-mod-d\.git is listed twice/)
  assert.match(problems.join('\n'), /plugins\[5\] \(d\): duplicate name/)
})

test('an entry must copy name, version and description from plugin.json', () => {
  assert.deepEqual(compareWithManifest(entry('a'), { name: 'a', version: '0.1.0', description: 'd' }), [])
  const problems = compareWithManifest(entry('a'), { name: 'a', version: '0.2.0', description: 'new' })
  assert.equal(problems.length, 2)
  assert.match(problems[0], /a: version is "0\.1\.0" here but "0\.2\.0" in plugin\.json on main/)
})
