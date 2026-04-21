/**
 * Screener unit tests — offline, no TradingView connection needed.
 * Injects a mock evaluateAsync that captures the expression and returns a stubbed
 * scanner response, then asserts the payload built, normalization, and validation.
 *
 * Run: node --test tests/screener.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { screenerScan, screenerPresets, screenerFields } from '../src/core/screener.js';

// ── helpers ──────────────────────────────────────────────────────────────

/**
 * Build a mock `evaluateAsync` that:
 *  1. captures the JS expression passed by the core
 *  2. parses the request payload out of that expression
 *  3. returns a canned response
 */
function mockEvaluateAsync(response) {
  const calls = [];
  const fn = async (expression) => {
    calls.push(expression);
    return response;
  };
  fn.calls = calls;
  return fn;
}

function extractPayloadFromExpression(expression) {
  // Core builds: fetch('https://scanner.tradingview.com/' + "<market>" + '/scan', {..., body: "<json-of-json>"})
  const marketMatch = expression.match(/scanner\.tradingview\.com\/'\s*\+\s*("[a-z_]+")\s*\+\s*'\/scan'/);
  const bodyMatch = expression.match(/body:\s*("(?:\\.|[^"\\])*")/);
  assert.ok(marketMatch, `could not find market in expression: ${expression.slice(0, 300)}`);
  assert.ok(bodyMatch, `could not find body in expression: ${expression.slice(0, 300)}`);
  const market = JSON.parse(marketMatch[1]);
  const body = JSON.parse(JSON.parse(bodyMatch[1])); // body is JSON-encoded JSON (safe embedding in JS string)
  return { market, body };
}

// ── screenerScan: payload construction ──────────────────────────────────

describe('screenerScan — payload construction', () => {
  it('builds payload with defaults when neither preset nor custom fields are passed', async () => {
    const evaluateAsync = mockEvaluateAsync({ totalCount: 0, data: [] });
    await screenerScan({ _deps: { evaluateAsync } });
    const { market, body } = extractPayloadFromExpression(evaluateAsync.calls[0]);
    assert.equal(market, 'america');
    assert.deepEqual(body.filter, []);
    assert.ok(Array.isArray(body.columns) && body.columns.length > 0);
    assert.equal(body.sort.sortBy, 'market_cap_basic');
    assert.deepEqual(body.range, [0, 50]);
  });

  it('uses custom market when provided', async () => {
    const evaluateAsync = mockEvaluateAsync({ totalCount: 0, data: [] });
    await screenerScan({ market: 'crypto', _deps: { evaluateAsync } });
    const { market } = extractPayloadFromExpression(evaluateAsync.calls[0]);
    assert.equal(market, 'crypto');
  });

  it('uses preset payload when preset name is given', async () => {
    const evaluateAsync = mockEvaluateAsync({ totalCount: 0, data: [] });
    await screenerScan({ preset: 'top_gainers', _deps: { evaluateAsync } });
    const { market, body } = extractPayloadFromExpression(evaluateAsync.calls[0]);
    assert.equal(market, 'america');
    assert.equal(body.sort.sortBy, 'change');
    assert.equal(body.sort.sortOrder, 'desc');
    assert.ok(body.filter.some((f) => f.left === 'market_cap_basic'));
  });

  it('caller overrides preset fields when both are passed', async () => {
    const evaluateAsync = mockEvaluateAsync({ totalCount: 0, data: [] });
    await screenerScan({
      preset: 'top_gainers',
      range: [0, 5],
      columns: ['name', 'close'],
      _deps: { evaluateAsync },
    });
    const { body } = extractPayloadFromExpression(evaluateAsync.calls[0]);
    assert.deepEqual(body.range, [0, 5]);
    assert.deepEqual(body.columns, ['name', 'close']);
  });

  it('throws on unknown preset name', async () => {
    await assert.rejects(
      () => screenerScan({ preset: 'does_not_exist', _deps: { evaluateAsync: mockEvaluateAsync({}) } }),
      /unknown preset/i,
    );
  });
});

// ── screenerScan: validation ────────────────────────────────────────────

describe('screenerScan — validation', () => {
  it('rejects empty columns', async () => {
    await assert.rejects(
      () => screenerScan({ columns: [], _deps: { evaluateAsync: mockEvaluateAsync({}) } }),
      /columns must be a non-empty array/i,
    );
  });

  it('rejects unknown filter operation', async () => {
    await assert.rejects(
      () => screenerScan({
        filters: [{ left: 'close', operation: 'TOTALLY_BOGUS', right: 1 }],
        _deps: { evaluateAsync: mockEvaluateAsync({}) },
      }),
      /unknown operation/i,
    );
  });

  it('rejects filter missing "left" field', async () => {
    await assert.rejects(
      () => screenerScan({
        filters: [{ operation: 'greater', right: 1 }],
        _deps: { evaluateAsync: mockEvaluateAsync({}) },
      }),
      /missing left\/operation/i,
    );
  });

  it('rejects malformed range', async () => {
    await assert.rejects(
      () => screenerScan({
        range: [0],
        _deps: { evaluateAsync: mockEvaluateAsync({}) },
      }),
      /range must be \[start, end\]/i,
    );
  });
});

// ── screenerScan: response normalization ────────────────────────────────

describe('screenerScan — response normalization', () => {
  it('normalizes {s, d} entries into {symbol, exchange, ...cols}', async () => {
    const evaluateAsync = mockEvaluateAsync({
      totalCount: 2,
      data: [
        { s: 'NASDAQ:NVDA', d: ['NVDA', 200.5, 1.5] },
        { s: 'NASDAQ:AAPL', d: ['AAPL', 190.2, -0.3] },
      ],
    });
    const res = await screenerScan({
      columns: ['name', 'close', 'change'],
      _deps: { evaluateAsync },
    });
    assert.equal(res.success, true);
    assert.equal(res.total_matches, 2);
    assert.equal(res.returned, 2);
    assert.deepEqual(res.rows[0], { symbol: 'NVDA', exchange: 'NASDAQ', name: 'NVDA', close: 200.5, change: 1.5 });
    assert.deepEqual(res.rows[1], { symbol: 'AAPL', exchange: 'NASDAQ', name: 'AAPL', close: 190.2, change: -0.3 });
  });

  it('fills missing column values with null', async () => {
    const evaluateAsync = mockEvaluateAsync({
      totalCount: 1,
      data: [{ s: 'NYSE:XYZ', d: ['XYZ'] }], // only 1 of 3 cols returned
    });
    const res = await screenerScan({
      columns: ['name', 'close', 'change'],
      _deps: { evaluateAsync },
    });
    assert.equal(res.rows[0].close, null);
    assert.equal(res.rows[0].change, null);
  });

  it('falls back total_matches to rows.length when totalCount missing', async () => {
    const evaluateAsync = mockEvaluateAsync({ data: [{ s: 'NYSE:A', d: ['A'] }] });
    const res = await screenerScan({
      columns: ['name'],
      _deps: { evaluateAsync },
    });
    assert.equal(res.total_matches, 1);
  });

  it('throws when scanner returns a non-object', async () => {
    const evaluateAsync = mockEvaluateAsync(null);
    await assert.rejects(
      () => screenerScan({ _deps: { evaluateAsync } }),
      /malformed response/i,
    );
  });
});

// ── screenerPresets ─────────────────────────────────────────────────────

describe('screenerPresets', () => {
  it('returns non-empty preset list with expected shape', async () => {
    const res = await screenerPresets();
    assert.equal(res.success, true);
    assert.ok(Array.isArray(res.presets) && res.presets.length > 0);
    for (const p of res.presets) {
      assert.ok(typeof p.name === 'string' && p.name.length > 0);
      assert.ok(typeof p.market === 'string' && p.market.length > 0);
      assert.ok(typeof p.description === 'string');
      assert.ok(Array.isArray(p.columns));
      assert.ok(p.sort && typeof p.sort.sortBy === 'string');
    }
  });

  it('includes the pre/post-market presets', async () => {
    const res = await screenerPresets();
    const names = res.presets.map((p) => p.name);
    for (const expected of ['top_gainers', 'top_losers', 'oversold_rsi', 'overbought_rsi',
                            'premarket_unusual_volume', 'postmarket_unusual_volume',
                            'premarket_movers', 'postmarket_movers']) {
      assert.ok(names.includes(expected), `missing preset: ${expected}`);
    }
  });
});

// ── screenerFields ──────────────────────────────────────────────────────

describe('screenerFields', () => {
  it('returns categories, valid operations, and market list', async () => {
    const res = await screenerFields();
    assert.equal(res.success, true);
    assert.ok(res.categories && typeof res.categories === 'object');
    assert.ok(Array.isArray(res.valid_operations) && res.valid_operations.includes('greater'));
    assert.ok(Array.isArray(res.markets) && res.markets.includes('america'));
  });
});
