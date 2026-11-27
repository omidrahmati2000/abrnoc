import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';

/**
 * Executable architecture rules. These are what keep the modular monolith splittable:
 *  1. a module may import another module ONLY through its index.ts (its public surface: module + port);
 *  2. modules never import another module's service/controller/dto files directly;
 *  3. the platform (shared kernel) never imports a bounded context.
 */
const SRC = resolve(__dirname, '../src');
const MODULES = readdirSync(join(SRC, 'modules')).filter((d) => statSync(join(SRC, 'modules', d)).isDirectory());

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}
const importsOf = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/from\s+'(\.[^']*)'/g)].map((m) => resolve(dirname(file), m[1]));

describe('module boundaries', () => {
  it.each(MODULES)('%s imports other modules only through their public index', (mod) => {
    const violations: string[] = [];
    for (const f of files(join(SRC, 'modules', mod))) {
      for (const target of importsOf(f)) {
        const rel = relative(join(SRC, 'modules'), target);
        if (rel.startsWith('..')) continue;                       // platform or sibling folder outside modules
        const [other, ...rest] = rel.split('/');
        if (other === mod) continue;
        if (rest.length > 0 && !(rest.length === 1 && rest[0] === 'index')) violations.push(`${relative(SRC, f)} -> ${rel}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('platform never depends on a bounded context', () => {
    const bad = files(join(SRC, 'platform')).flatMap((f) => importsOf(f).filter((t) => t.startsWith(join(SRC, 'modules'))).map((t) => `${relative(SRC, f)} -> ${relative(SRC, t)}`));
    expect(bad).toEqual([]);
  });

  it('no module reads or writes tables owned by another context (outside reporting read-models)', () => {
    const OWN: Record<string, string[]> = {
      catalog: ['categories', 'menu_items', 'branch_items', 'price_history'],
      inventory: ['ingredients', 'recipe_lines', 'stock_movements', 'stock_balances'],
      ordering: ['orders', 'order_items', 'payments', 'cash_counts'],
    };
    const problems: string[] = [];
    for (const [mod, _own] of Object.entries(OWN)) {
      const foreign = Object.entries(OWN).filter(([m]) => m !== mod).flatMap(([, t]) => t);
      for (const f of files(join(SRC, 'modules', mod))) {
        const src = readFileSync(f, 'utf8');
        for (const t of foreign) if (new RegExp(`(FROM|JOIN|INTO|UPDATE)\\s+${t}\\b`, 'i').test(src)) problems.push(`${mod}: ${relative(SRC, f)} touches ${t}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
