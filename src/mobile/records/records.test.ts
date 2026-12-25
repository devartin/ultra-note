/** What a record says about itself in a list, and which details its page shows first. */
import { describe, expect, test } from 'vitest';
import type { CellValue, DbSchema, Property, RowDTO, View } from '@/backend/types';
import { doneProp, factProps, FIRST_FACTS, piecesOf, splitFacts, titleOf, viewProps } from './describe';

const prop = (id: string, type: Property['type'], config: object = {}) => ({ id, name: id, type, config, hidden: false }) as unknown as Property;
const text = (v: string): CellValue => ({ t: 'text', v: [{ text: v }] }) as unknown as CellValue;
const props = [
  prop('name', 'title'),
  prop('stage', 'select', { options: [{ id: 'n', name: 'Negotiation', color: 'blue' }] }),
  prop('value', 'money', { currency: 'USD' }),
  prop('notes', 'text'),
  prop('id', 'unique_id'),
  prop('total', 'formula'),
  ...Array.from({ length: 8 }, (_, i) => prop(`p${i}`, 'text')),
];
const schema = { database: { id: 'db', title: 'Deals', primaryPropId: 'name', roles: {} }, properties: props, views: [] } as unknown as DbSchema;
const view = (visible: string[]) => ({ id: 'v', name: 'All', layout: 'table', visibleProps: visible }) as unknown as View;
const row = (values: Record<string, CellValue>) => ({ id: 'r', values, createdAt: 0, updatedAt: 0 }) as unknown as RowDTO;

describe('the quiet line of a row', () => {
  const v = view(['name', 'stage', 'notes', 'value', 'id']);
  test('two short values, without the title, long text and ids', () => {
    const r = row({ name: text('Acme'), stage: { t: 'select', v: 'n' }, notes: text('A long note that nobody can scan in a list of rows'), value: { t: 'money', v: '48000', cur: 'USD' } });
    expect(titleOf(r, schema)).toBe('Acme');
    const pieces = piecesOf(r, schema, viewProps(schema, v));
    expect(pieces.map((p) => p.prop.id)).toEqual(['stage', 'value']);
    expect(pieces[0].text).toBe('Negotiation');
    expect(pieces[1].sensitive).toBe(true);
  });
  test('what the group says already is left out', () => {
    const r = row({ stage: { t: 'select', v: 'n' } });
    expect(piecesOf(r, schema, viewProps(schema, v), new Set(['stage']))).toEqual([]);
  });
  test('only a list that starts with a checkbox gets circles', () => {
    const packed = { ...schema, properties: [props[0], prop('packed', 'checkbox'), props[1]] } as unknown as DbSchema;
    expect(doneProp(packed, view(['name', 'packed']))?.id).toBe('packed');
    expect(doneProp(packed, view(['name', 'stage', 'packed']))).toBeUndefined();
  });
});

describe('the details of a record', () => {
  test('filled ones first, at most seven, and all of them can be reached', () => {
    const r = row(Object.fromEntries(['notes', ...Array.from({ length: 8 }, (_, i) => `p${i}`)].map((id) => [id, text('x')])));
    const all = factProps(schema, view(['name', 'stage', 'value']));
    const { first, rest } = splitFacts(r, all);
    expect(first).toHaveLength(FIRST_FACTS);
    expect(first.every((p) => r.values[p.id])).toBe(true);
    expect([...first, ...rest].map((p) => p.id).sort()).toEqual(all.map((p) => p.id).sort());
    expect(all.at(-1)?.id).toMatch(/id|total/);
  });
  test('a new record offers the first few to fill in', () => {
    const { first } = splitFacts(row({}), factProps(schema, view(['name', 'stage', 'value'])));
    expect(first[0].id).toBe('stage');
    expect(first.length).toBeGreaterThan(2);
  });
});
