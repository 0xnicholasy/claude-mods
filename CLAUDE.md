# claude-mods

Marketplace repo: `.claude-plugin/marketplace.json` lists each mod from its own repo, `claude-mod-<name>`, cloned into a gitignored folder here. Never merge a mod into this repo.

- New mod: `node scripts/new-mod.mjs <name> --description "<one line>"`. It scaffolds `claude-mod-<name>/` from `template/` and adds the catalog entry; then follow the steps it prints.
- Mod rules are enforced by each mod's `scripts/check-rules.mjs`. Change them in `template/scripts/check-rules.mjs`, then copy that file to every mod.
- When a mod's `plugin.json` version or description changes, update its catalog entry. Gate here: `npm run check` (CI runs `check:marketplace` and `test`).
- Run a mod: `claude --plugin-dir <repo>/.claude/skills/<mod>`.
