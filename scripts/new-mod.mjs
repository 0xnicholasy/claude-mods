#!/usr/bin/env node
// Scaffolds a new mod repo, claude-mod-<name>/, from template/ and adds its catalog entry. template/ keeps
// gitignore and CLAUDE.template.md under inert names so they do not act on this repo; they are renamed on copy.
//
//   node scripts/new-mod.mjs <name> --description "<one line>" [--mod <plugin name>] [--types <claude-code.d.ts>]
//                                   [--out <parent dir>] [--no-marketplace] [--no-git]
//
// <name> is the repo suffix; the plugin name (--mod) defaults to it. --types is the API declarations file
// to vendor; by default the newest vendor/claude-code/claude-code.d.ts among the claude-mod-* checkouts here.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

export function parseArgs(argv) {
  const opts = { marketplace: true, git: true }
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--no-marketplace') opts.marketplace = false
    else if (a === '--no-git') opts.git = false
    else if (['--description', '--mod', '--types', '--out'].includes(a)) {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      opts[a.slice(2)] = v
    } else if (a.startsWith('--')) throw new Error(`unknown option ${a}`)
    else rest.push(a)
  }
  if (rest.length !== 1) throw new Error('usage: node scripts/new-mod.mjs <name> --description "<one line>"')
  opts.name = rest[0]
  opts.mod ??= opts.name
  if (!KEBAB.test(opts.name)) throw new Error(`name "${opts.name}" must be kebab-case`)
  if (!KEBAB.test(opts.mod)) throw new Error(`mod "${opts.mod}" must be kebab-case`)
  if (!opts.description?.trim()) throw new Error('--description "<one line>" is required')
  if (/[\u0000-\u001f"\\]/.test(opts.description)) throw new Error('--description must be one line without quotes, backslashes or control characters')
  return opts
}

// "// Written by Claude Code 2.1.337 ..." on the first line of a vendored declarations file.
export const typesVersion = (text) => text.match(/^\/\/ Written by Claude Code (\d+\.\d+\.\d+)/)?.[1]

const compareVersions = (a, b) => {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  return 0
}

export function newestVendoredTypes(dir) {
  let best
  for (const entry of readdirSync(dir)) {
    if (!entry.startsWith('claude-mod-')) continue
    const file = path.join(dir, entry, 'vendor/claude-code/claude-code.d.ts')
    if (!existsSync(file)) continue
    const version = typesVersion(readFileSync(file, 'utf8').slice(0, 200))
    if (version && (!best || compareVersions(version, best.version) > 0)) best = { file, version }
  }
  return best
}

function walk(dir) {
  return readdirSync(dir).flatMap((e) => {
    const p = path.join(dir, e)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

export function scaffold(opts) {
  const parent = path.resolve(opts.out ?? repoRoot)
  const repo = `claude-mod-${opts.name}`
  const target = path.join(parent, repo)
  if (existsSync(target)) throw new Error(`${target} already exists`)

  const typesFile = opts.types ? { file: path.resolve(opts.types) } : newestVendoredTypes(parent)
  if (!typesFile || !existsSync(typesFile.file)) {
    throw new Error('no API declarations to vendor: pass --types <claude-code.d.ts> (the plugin-authoring skill provides it)')
  }
  const typesBytes = readFileSync(typesFile.file)
  const ccVersion = typesVersion(typesBytes.toString('utf8', 0, 200))
  if (!ccVersion) throw new Error(`${typesFile.file} does not start with "// Written by Claude Code x.y.z"`)

  // Replacer functions, so a "$&" or "$$" in the description is copied literally.
  const values = { __MOD__: opts.mod, __REPO__: repo, __DESCRIPTION__: opts.description.trim(), __CC_VERSION__: ccVersion }
  const fill = (s) => s.replace(/__(MOD|REPO|DESCRIPTION|CC_VERSION)__/g, (token) => values[token])

  const catalogPath = path.join(repoRoot, '.claude-plugin/marketplace.json')
  if (opts.marketplace) catalogEntry(catalogPath, opts, repo) // throws on a duplicate before anything is written

  cpSync(path.join(repoRoot, 'template'), target, { recursive: true })
  try {
    finish(target, fill, opts, typesBytes)
  } catch (e) {
    rmSync(target, { recursive: true, force: true })
    throw e
  }
  if (opts.marketplace) addCatalogEntry(catalogPath, opts, repo)
  return { target, repo, ccVersion, typesFrom: typesFile.file }
}

function finish(target, fill, opts, typesBytes) {
  for (const file of walk(target)) writeFileSync(file, fill(readFileSync(file, 'utf8')))
  renameSync(path.join(target, '.claude/skills/__MOD__'), path.join(target, `.claude/skills/${opts.mod}`))
  renameSync(path.join(target, 'gitignore'), path.join(target, '.gitignore'))
  renameSync(path.join(target, 'CLAUDE.template.md'), path.join(target, 'CLAUDE.md'))

  const vendored = 'vendor/claude-code/claude-code.d.ts'
  mkdirSync(path.join(target, 'vendor/claude-code'), { recursive: true })
  writeFileSync(path.join(target, vendored), typesBytes)
  const pkgPath = path.join(target, 'package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  pkg.codeRules = {
    baseline: { 'any-unknown': {}, 'module-state': {} },
    vendorSha256: { [vendored]: createHash('sha256').update(typesBytes).digest('hex') },
  }
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')

  if (opts.git) execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: target })
}

// The catalog with the new entry appended; throws when the catalog is unreadable or already lists the mod.
function catalogEntry(catalogPath, opts, repo) {
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'))
  if (!Array.isArray(catalog.plugins)) throw new Error(`${catalogPath} has no "plugins" array`)
  if (catalog.plugins.some((p) => p.name === opts.mod)) throw new Error(`the catalog already lists "${opts.mod}"`)
  const url = `https://github.com/0xnicholasy/${repo}.git`
  if (catalog.plugins.some((p) => p.source?.url === url)) throw new Error(`the catalog already lists ${url}`)
  catalog.plugins.push({
    name: opts.mod,
    source: { source: 'git-subdir', url: `https://github.com/0xnicholasy/${repo}.git`, path: `.claude/skills/${opts.mod}` },
    description: opts.description.trim(),
    version: '0.1.0',
    author: { name: '0xnicholasy', url: 'https://github.com/0xnicholasy' },
    homepage: `https://github.com/0xnicholasy/${repo}`,
    repository: `https://github.com/0xnicholasy/${repo}`,
    license: 'MIT',
  })
  return catalog
}

export function addCatalogEntry(catalogPath, opts, repo) {
  writeFileSync(catalogPath, JSON.stringify(catalogEntry(catalogPath, opts, repo), null, 2) + '\n')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2))
    const { target, repo, ccVersion, typesFrom } = scaffold(opts)
    console.log(`Created ${target}`)
    console.log(`Vendored API declarations from Claude Code ${ccVersion} (${typesFrom}).`)
    if (opts.marketplace) console.log(`Added "${opts.mod}" to .claude-plugin/marketplace.json.`)
    console.log(`
Next:
  cd ${path.relative(process.cwd(), target) || '.'} && npm install && npm run check
  gh repo create 0xnicholasy/${repo} --private --source . --push
  Back here: npm run check, then commit the catalog entry.`)
  } catch (e) {
    console.error(`new-mod: ${e.message}`)
    process.exit(1)
  }
}
