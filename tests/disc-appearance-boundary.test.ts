import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const release = '425b35eb3a73663e55c1210deda8e0d821c0f827';
const baseline = (path: string) => execFileSync('git', ['show', `${release}:${path}`], { encoding: 'utf8' });
const source = (path: string) => readFileSync(path, 'utf8');
// User-approved gameplay tuning: exact line edits layered over the pinned sources.
const tuning: { path: string; from: string; to: string }[] = JSON.parse(source('docs/physics/gameplay-tuning.json')).edits;
const tuned = (path: string, text: string) => tuning.filter(e => e.path === path).reduce((t, e) => {
  expect(t.split(e.from).length - 1, e.from).toBe(1); return t.replace(e.from, e.to);
}, text);
function declaration(text: string, name: string) {
  const file = ts.createSourceFile('scene.ts', text, ts.ScriptTarget.ES2020, true);
  let result = '';
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) result = node.getText(file);
    ts.forEachChild(node, visit);
  }
  visit(file); if (!result) throw new Error(`Missing function ${name}`); return result;
}
describe('disc designs preserve the accepted preview-8 game', () => {
  it('keeps every physics, rule, input, audio, board artwork and camera-orbit module byte-exact apart from approved tuning', () => {
    const paths = execFileSync('git', ['ls-tree', '-r', '--name-only', release, 'src'], { encoding: 'utf8' }).trim().split('\n')
      .filter(p => !['src/main.ts', 'src/style.css', 'src/render/scene.ts', 'src/game/flick.ts', 'src/render/orbit.ts'].includes(p));
    expect(paths.length).toBe(14);
    for (const path of paths) expect(source(path), path).toBe(tuned(path, baseline(path)));
  });
  it('changes flick input only by the optional zoom speed scale', () => {
    const current = source('src/game/flick.ts')
      .replace(/\/\/ speedScale converts.*\n\/\/ same screen gesture.*\n/, '')
      .replace(/, speedScale(?:: number| = 1)?/g, '').replace(/ \* speedScale/g, '');
    expect(current).toBe(baseline('src/game/flick.ts'));
  });
  // main.ts now also carries the user-approved camera stops, seat rule and
  // screen-pixel power; its gameplay handlers are covered by the routing,
  // intent and browser suites rather than a byte diff against preview 8.
  it('preserves the physical geometry reference, picking and resize functions', () => {
    for (const name of ['makeDiscGeometry', 'boardPoint', 'resize'])
      expect(declaration(source('src/render/scene.ts'), name), name).toBe(declaration(baseline('src/render/scene.ts'), name));
  });
  it('removes the old inlay mesh and appends CSS without changing board/controls styles', () => {
    expect(/inlayGeo|inlayMaterial|mesh\.add\(inlay\)/.test(source('src/render/scene.ts'))).toBe(false);
    expect(source('src/style.css').startsWith(baseline('src/style.css'))).toBe(true);
  });
});
