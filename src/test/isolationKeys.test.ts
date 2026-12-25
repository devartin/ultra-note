/**
 * The isolation frame (src-tauri/isolation/index.js) refuses a sensitive command that carries a key it does not know. A
 * key added to the contract but not to that list breaks the desktop app only, never the browser preview: first run
 * stopped working that way once. So every list there must name exactly the contract's keys.
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';

const parse = (path: string) => ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
const keysOf = (members: ts.NodeArray<ts.TypeElement>) => members.filter(ts.isPropertySignature).map((m) => m.name.getText().replace(/['"]/g, ''));

/** Request keys per command, from contract.ts (`vault_create: C<{ … }, …>`), named types looked up in types.ts. */
function contractKeys(): Map<string, string[]> {
  const named = new Map<string, string[]>();
  parse('src/backend/types.ts').forEachChild((n) => {
    if (ts.isInterfaceDeclaration(n)) named.set(n.name.text, keysOf(n.members));
    if (ts.isTypeAliasDeclaration(n) && ts.isTypeLiteralNode(n.type)) named.set(n.name.text, keysOf(n.type.members));
  });
  const read = (t: ts.TypeNode): string[] | null => {
    if (ts.isTypeLiteralNode(t)) return keysOf(t.members);
    if (ts.isIntersectionTypeNode(t)) {
      const parts = t.types.map(read);
      return parts.every((p) => p !== null) ? parts.flat() as string[] : null;
    }
    return ts.isTypeReferenceNode(t) ? (named.get(t.typeName.getText().replace(/^T\./, '')) ?? null) : null;
  };
  const out = new Map<string, string[]>();
  const visit = (n: ts.Node): void => {
    if (ts.isPropertySignature(n) && n.type && ts.isTypeReferenceNode(n.type) && n.type.typeName.getText() === 'C' && n.type.typeArguments) {
      const keys = read(n.type.typeArguments[0]);
      if (keys) out.set(n.name.getText(), keys);
    }
    n.forEachChild(visit);
  };
  visit(parse('src/backend/contract.ts'));
  return out;
}

/** The commands the frame checks, each with its list (several `case`s may share one). */
function frameKeys(): [command: string, keys: string[]][] {
  const js = readFileSync('src-tauri/isolation/index.js', 'utf8');
  return [...js.matchAll(/((?:case '\w+':\s*)+)return onlyKeys\(req, \[([^\]]*)\]/g)].flatMap(([, cases, list]) =>
    [...cases.matchAll(/'(\w+)'/g)].map(([, c]): [string, string[]] => [c, [...list.matchAll(/'(\w+)'/g)].map((m) => m[1])]),
  );
}

describe('isolation frame', () => {
  const contract = contractKeys();
  const frame = frameKeys();

  test('its lists were found', () => {
    expect(frame.length).toBeGreaterThan(10);
    expect(contract.get('vault_create')).toContain('startNew');
  });

  // Phone-only commands are not in the contract (src/mobile/native.ts).
  test.each(frame.filter(([c]) => contract.has(c)))('%s knows every key of the contract', (command, keys) => {
    expect([...keys].sort()).toEqual([...contract.get(command)!].sort());
  });
});
