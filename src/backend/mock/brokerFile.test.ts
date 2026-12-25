/** The mock reads every broker's layout to the same lines as Rust (`portfolio::broker`): one fixture for both. */
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { readBrokerFile, tidyName, type BrokerRow } from './brokerFile';

const cases = JSON.parse(readFileSync('crates/emp-finance/tests/fixtures/broker_files.json', 'utf8')) as { name: string; dayFirst: boolean; broker: string; text: string; lines: string[] }[];

const line = (r: BrokerRow) =>
  r.problem ? `${r.date ?? ''} ! ${r.symbol ?? '-'} ${r.problem}` : `${r.date} ${r.kind} ${r.symbol ?? '-'} ${r.qty ?? '-'} ${r.price ?? '-'} ${r.amount} ${r.fees}${r.ratio ? ` ratio ${r.ratio}` : ''}`;

test.each(cases)('$name', (c) => {
  const f = readBrokerFile(c.text, c.dayFirst);
  expect(f.broker).toBe(c.broker);
  expect(f.rows.map(line)).toEqual(c.lines);
});

test('a list of holdings says what to download instead', () => {
  expect(() => readBrokerFile('Account Number,Account Name,Symbol,Description,Quantity,Last Price,Current Value\nZ1,Individual,VTI,VANGUARD,10,250,2500\n', false)).toThrow(/activity or history/);
  expect(() => readBrokerFile('hello', false)).toThrow(/No history/);
});

test('names in capitals are written like names', () => {
  expect(['NVIDIA CORP', 'SCHWAB US DIVIDEND EQUITY ETF', 'VANGUARD S&P 500 INDEX', 'iShares Core MSCI', ''].map(tidyName)).toEqual(['Nvidia Corp', 'Schwab US Dividend Equity ETF', 'Vanguard S&P 500 Index', 'iShares Core MSCI', '']);
});
