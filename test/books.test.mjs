import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEntry, checkBooks, totals, units, evidenceUrl } from '../src/books.js';

const sig = '5'.repeat(30) + 'h'.repeat(58);
const txid = 'ab'.repeat(32);
const inv = 'cd'.repeat(32);

const BOOKS = [
  { id: 'f1', at: '2027-01-02T10:00:00Z', kind: 'fees', amount: '12.5', evidence: { kind: 'solana', ref: sig } },
  { id: 'c1', at: '2027-01-03T10:00:00Z', kind: 'convert', amount: '700.25', sol: '12', evidence: { kind: 'solana', ref: sig } },
  { id: 's1', at: '2027-01-04T10:00:00Z', kind: 'spend', line: 'machine', amount: '650', evidence: { kind: 'invoice', ref: inv } },
  { id: 'm1', at: '2027-02-01T10:00:00Z', kind: 'mined', amount: '0.1', evidence: { kind: 'zcash', ref: txid } },
  { id: 'm2', at: '2027-02-04T10:00:00Z', kind: 'mined', amount: '0.10000001', evidence: { kind: 'zcash', ref: txid } },
  { id: 'k1', at: '2027-02-05T10:00:00Z', kind: 'costs', amount: '0.05', evidence: { kind: 'zcash', ref: txid } },
  { id: 'p1', at: '2027-02-06T10:00:00Z', kind: 'payout', round: 1, amount: '0.1', evidence: { kind: 'zcash', ref: txid } },
];

test('amounts are exact in the smallest unit', () => {
  assert.equal(units('0.10000001', 8), 10_000_001n);
  assert.equal(units('12', 9), 12_000_000_000n);
  assert.throws(() => units('1.234', 2), /at most 2 decimals/);
  assert.throws(() => units('-1', 2));
  assert.throws(() => units('1e3', 8));
});

test('the books add up, and what is held equals mined less everything paid out', () => {
  const t = totals(BOOKS);
  assert.equal(t.feesLamports, 12_500_000_000n);
  assert.equal(t.unconvertedLamports, 500_000_000n);
  assert.equal(t.raisedCents, 70_025n);
  assert.equal(t.cashCents, 5_025n);
  assert.equal(t.byLine.machine, 65_000n);
  assert.equal(t.minedZat, 20_000_001n);
  assert.equal(t.heldZat, 20_000_001n - 5_000_000n - 10_000_000n);
  assert.equal(t.rounds, 1);
});

test('an entry without evidence of the right kind is refused', () => {
  assert.throws(() => checkEntry({ ...BOOKS[3], evidence: { kind: 'solana', ref: sig } }), /needs zcash evidence/);
  assert.throws(() => checkEntry({ ...BOOKS[3], evidence: { kind: 'zcash', ref: 'nope' } }), /not a Zcash transaction id/);
  assert.throws(() => checkEntry({ ...BOOKS[2], evidence: { kind: 'invoice', ref: 'invoice.pdf' } }), /SHA-256/);
  assert.throws(() => checkEntry({ ...BOOKS[2], line: undefined }), /which budget line/);
  assert.throws(() => checkEntry({ ...BOOKS[6], round: 0 }), /which round/);
  assert.throws(() => checkEntry({ ...BOOKS[0], kind: 'gift' }), /unknown kind/);
  assert.throws(() => checkEntry({ ...BOOKS[0], amount: '0' }), /positive/);
  assert.throws(() => checkBooks([BOOKS[0], BOOKS[0]]), /used twice/);
});

test('evidence links go to the chains', () => {
  assert.match(evidenceUrl({ kind: 'zcash', ref: txid }), /blockchair\.com\/zcash\/transaction\//);
  assert.match(evidenceUrl({ kind: 'solana', ref: sig }), /solscan\.io\/tx\//);
  assert.equal(evidenceUrl({ kind: 'invoice', ref: inv }), null);
});
