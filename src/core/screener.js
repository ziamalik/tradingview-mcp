/**
 * TradingView Screener core logic.
 *
 * Calls the scanner.tradingview.com REST endpoint from within the authenticated
 * CDP-controlled TradingView Desktop session, so results honor the user's
 * subscription entitlements (live data for entitled exchanges, Premium filters, etc.).
 *
 * Notes on the transport:
 * - `credentials: 'include'` is required so session cookies are sent.
 * - We intentionally DO NOT set Content-Type — that triggers a CORS preflight
 *   that scanner.tradingview.com rejects. The body is still JSON.
 */

import { evaluateAsync as _evaluateAsync } from '../connection.js';

function _resolve(deps) {
  return {
    evaluateAsync: deps?.evaluateAsync || _evaluateAsync,
  };
}

// Default column set returned when caller doesn't specify one.
const DEFAULT_COLUMNS = [
  'name',
  'description',
  'close',
  'change',
  'change_abs',
  'volume',
  'relative_volume_10d_calc',
  'market_cap_basic',
  'price_earnings_ttm',
  'sector',
  'exchange',
];

// Built-in presets — common screener queries. Each produces a full scanner payload.
// Users override any of {filters, columns, sort, range} when calling screener_scan.
const PRESETS = {
  top_gainers: {
    description: 'Top US stock gainers today on major exchanges (> $300M mkt cap, > $2 close, > 100k volume)',
    market: 'america',
    payload: {
      filter: [
        { left: 'market_cap_basic', operation: 'greater', right: 3e8 },
        { left: 'close', operation: 'greater', right: 2 },
        { left: 'volume', operation: 'greater', right: 100000 },
        { left: 'type', operation: 'equal', right: 'stock' },
      ],
      columns: ['name', 'description', 'close', 'change', 'change_abs', 'volume', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'change', sortOrder: 'desc' },
      range: [0, 25],
    },
  },
  top_losers: {
    description: 'Top US stock losers today on major exchanges (> $300M mkt cap, > $2 close, > 100k volume)',
    market: 'america',
    payload: {
      filter: [
        { left: 'market_cap_basic', operation: 'greater', right: 3e8 },
        { left: 'close', operation: 'greater', right: 2 },
        { left: 'volume', operation: 'greater', right: 100000 },
        { left: 'type', operation: 'equal', right: 'stock' },
      ],
      columns: ['name', 'description', 'close', 'change', 'change_abs', 'volume', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'change', sortOrder: 'asc' },
      range: [0, 25],
    },
  },
  most_active: {
    description: 'US stocks sorted by dollar volume (liquidity)',
    market: 'america',
    payload: {
      filter: [
        { left: 'type', operation: 'equal', right: 'stock' },
        { left: 'close', operation: 'greater', right: 1 },
      ],
      columns: ['name', 'description', 'close', 'change', 'volume', 'Value.Traded', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'Value.Traded', sortOrder: 'desc' },
      range: [0, 25],
    },
  },
  unusual_volume: {
    description: 'US stocks trading at > 3x their 10-day average volume',
    market: 'america',
    payload: {
      filter: [
        { left: 'relative_volume_10d_calc', operation: 'greater', right: 3 },
        { left: 'market_cap_basic', operation: 'greater', right: 1e8 },
        { left: 'type', operation: 'equal', right: 'stock' },
      ],
      columns: ['name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'relative_volume_10d_calc', sortOrder: 'desc' },
      range: [0, 25],
    },
  },
  oversold_rsi: {
    description: 'US stocks with daily RSI < 30 (classically oversold)',
    market: 'america',
    payload: {
      filter: [
        { left: 'RSI', operation: 'less', right: 30 },
        { left: 'market_cap_basic', operation: 'greater', right: 1e8 },
        { left: 'volume', operation: 'greater', right: 100000 },
        { left: 'type', operation: 'equal', right: 'stock' },
      ],
      columns: ['name', 'description', 'close', 'change', 'RSI', 'volume', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'RSI', sortOrder: 'asc' },
      range: [0, 25],
    },
  },
  overbought_rsi: {
    description: 'US stocks with daily RSI > 70 (classically overbought)',
    market: 'america',
    payload: {
      filter: [
        { left: 'RSI', operation: 'greater', right: 70 },
        { left: 'market_cap_basic', operation: 'greater', right: 1e8 },
        { left: 'volume', operation: 'greater', right: 100000 },
        { left: 'type', operation: 'equal', right: 'stock' },
      ],
      columns: ['name', 'description', 'close', 'change', 'RSI', 'volume', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'RSI', sortOrder: 'desc' },
      range: [0, 25],
    },
  },
  '52w_highs': {
    description: 'US stocks within 1% of their 52-week high',
    market: 'america',
    payload: {
      filter: [
        { left: 'High.All', operation: 'eless', right: 'high' }, // 52w high reached
        { left: 'market_cap_basic', operation: 'greater', right: 1e8 },
        { left: 'type', operation: 'equal', right: 'stock' },
      ],
      columns: ['name', 'description', 'close', 'change', 'price_52_week_high', 'volume', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'change', sortOrder: 'desc' },
      range: [0, 25],
    },
  },
  '52w_lows': {
    description: 'US stocks within 1% of their 52-week low',
    market: 'america',
    payload: {
      filter: [
        { left: 'Low.All', operation: 'egreater', right: 'low' }, // 52w low reached
        { left: 'market_cap_basic', operation: 'greater', right: 1e8 },
        { left: 'type', operation: 'equal', right: 'stock' },
      ],
      columns: ['name', 'description', 'close', 'change', 'price_52_week_low', 'volume', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'change', sortOrder: 'asc' },
      range: [0, 25],
    },
  },
  premarket_unusual_volume: {
    description: 'US stocks with heavy pre-market volume (> 500k shares, > $300M mkt cap, > $2 close). Sorted by pre-market volume desc.',
    market: 'america',
    payload: {
      filter: [
        { left: 'premarket_volume', operation: 'greater', right: 500000 },
        { left: 'market_cap_basic', operation: 'greater', right: 3e8 },
        { left: 'close', operation: 'greater', right: 2 },
        { left: 'type', operation: 'equal', right: 'stock' },
      ],
      columns: ['name', 'description', 'close', 'premarket_close', 'premarket_change', 'premarket_change_abs', 'premarket_volume', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'premarket_volume', sortOrder: 'desc' },
      range: [0, 25],
    },
  },
  postmarket_unusual_volume: {
    description: 'US stocks with heavy after-hours volume (> 500k shares, > $300M mkt cap, > $2 close). Sorted by post-market volume desc.',
    market: 'america',
    payload: {
      filter: [
        { left: 'postmarket_volume', operation: 'greater', right: 500000 },
        { left: 'market_cap_basic', operation: 'greater', right: 3e8 },
        { left: 'close', operation: 'greater', right: 2 },
        { left: 'type', operation: 'equal', right: 'stock' },
      ],
      columns: ['name', 'description', 'close', 'postmarket_close', 'postmarket_change', 'postmarket_change_abs', 'postmarket_volume', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'postmarket_volume', sortOrder: 'desc' },
      range: [0, 25],
    },
  },
  premarket_movers: {
    description: 'US stocks moving > 3% pre-market with real volume (> 100k shares, > $300M mkt cap). Sorted by pre-market % change desc.',
    market: 'america',
    payload: {
      filter: [
        { left: 'premarket_volume', operation: 'greater', right: 100000 },
        { left: 'market_cap_basic', operation: 'greater', right: 3e8 },
        { left: 'close', operation: 'greater', right: 2 },
        { left: 'premarket_change', operation: 'greater', right: 3 },
        { left: 'type', operation: 'equal', right: 'stock' },
      ],
      columns: ['name', 'description', 'close', 'premarket_close', 'premarket_change', 'premarket_change_abs', 'premarket_volume', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'premarket_change', sortOrder: 'desc' },
      range: [0, 25],
    },
  },
  postmarket_movers: {
    description: 'US stocks moving > 3% after-hours with real volume (> 100k shares, > $300M mkt cap). Sorted by post-market % change desc.',
    market: 'america',
    payload: {
      filter: [
        { left: 'postmarket_volume', operation: 'greater', right: 100000 },
        { left: 'market_cap_basic', operation: 'greater', right: 3e8 },
        { left: 'close', operation: 'greater', right: 2 },
        { left: 'postmarket_change', operation: 'greater', right: 3 },
        { left: 'type', operation: 'equal', right: 'stock' },
      ],
      columns: ['name', 'description', 'close', 'postmarket_close', 'postmarket_change', 'postmarket_change_abs', 'postmarket_volume', 'market_cap_basic', 'sector'],
      sort: { sortBy: 'postmarket_change', sortOrder: 'desc' },
      range: [0, 25],
    },
  },
  crypto_top: {
    description: 'Top cryptocurrencies by 24h volume',
    market: 'crypto',
    payload: {
      filter: [],
      columns: ['name', 'description', 'close', 'change', 'volume', '24h_vol_cmc', 'market_cap_calc'],
      sort: { sortBy: '24h_vol_cmc', sortOrder: 'desc' },
      range: [0, 25],
    },
  },
};

// Reference field groupings — surfaced by `screener_fields` tool as a cheat sheet.
const FIELDS_REFERENCE = {
  price: ['close', 'open', 'high', 'low', 'change', 'change_abs', 'gap', 'price_52_week_high', 'price_52_week_low'],
  volume: ['volume', 'Value.Traded', 'relative_volume_10d_calc', 'average_volume_10d_calc', 'average_volume_30d_calc', 'average_volume_60d_calc', 'average_volume_90d_calc'],
  performance: ['Perf.W', 'Perf.1M', 'Perf.3M', 'Perf.6M', 'Perf.Y', 'Perf.YTD', 'Perf.5Y', 'Perf.All'],
  fundamentals: ['market_cap_basic', 'price_earnings_ttm', 'earnings_per_share_basic_ttm', 'price_sales_ratio', 'price_book_fq', 'dividend_yield_recent', 'dividends_per_share_fq', 'number_of_employees', 'debt_to_equity'],
  growth: ['earnings_per_share_fq', 'earnings_per_share_diluted_yoy_growth_fy', 'revenue_yoy_growth_fy', 'ebitda_yoy_growth_fy'],
  technicals_daily: ['RSI', 'ADX', 'Stoch.K', 'Stoch.D', 'MACD.macd', 'MACD.signal', 'ATR', 'AO', 'Mom', 'CCI20', 'BB.upper', 'BB.lower', 'Pivot.M.Classic.S1', 'Pivot.M.Classic.R1'],
  technicals_weekly: ['RSI|1W', 'ADX|1W', 'MACD.macd|1W', 'Stoch.K|1W'],
  moving_averages: ['SMA10', 'SMA20', 'SMA50', 'SMA100', 'SMA200', 'EMA10', 'EMA20', 'EMA50', 'EMA100', 'EMA200', 'HullMA9'],
  recommendations: ['Recommend.All', 'Recommend.MA', 'Recommend.Other'],
  classification: ['type', 'sector', 'industry', 'exchange', 'country', 'currency'],
};

/**
 * Valid TradingView scanner operations.
 * Reference: https://github.com/shner-elmo/TradingView-Screener (docs)
 *   greater, less, egreater (>=), eless (<=), equal, nequal, in_range, not_in_range,
 *   empty, nempty, crosses, crosses_above, crosses_below, match, nmatch,
 *   above%, below%, equal%, nequal%
 */
const VALID_OPERATIONS = new Set([
  'greater', 'less', 'egreater', 'eless', 'equal', 'nequal',
  'in_range', 'not_in_range', 'empty', 'nempty',
  'crosses', 'crosses_above', 'crosses_below',
  'match', 'nmatch',
  'above%', 'below%', 'equal%', 'nequal%',
]);

function validatePayload(payload) {
  if (!Array.isArray(payload.filter)) throw new Error('filter must be an array');
  if (!Array.isArray(payload.columns)) throw new Error('columns must be a non-empty array');
  if (payload.columns.length === 0) throw new Error('columns must be a non-empty array');
  if (!Array.isArray(payload.range) || payload.range.length !== 2) throw new Error('range must be [start, end]');
  for (const f of payload.filter) {
    if (!f.left || !f.operation) throw new Error(`filter entry missing left/operation: ${JSON.stringify(f)}`);
    if (!VALID_OPERATIONS.has(f.operation)) throw new Error(`unknown operation "${f.operation}" — valid: ${[...VALID_OPERATIONS].join(', ')}`);
  }
}

/**
 * Run a scanner query. Returns normalized rows: [{ symbol, exchange, <col>: <val>, ... }, ...]
 *
 * @param {Object} opts
 * @param {string} [opts.market='america'] - Scanner market: america, crypto, forex, coin, futures, cfd, bonds, india, uk, etc.
 * @param {Array}  [opts.filters=[]]       - Array of {left, operation, right} filter objects.
 * @param {Array}  [opts.columns]          - Column field names. Defaults to DEFAULT_COLUMNS.
 * @param {Object} [opts.sort]             - {sortBy, sortOrder: 'asc'|'desc'}
 * @param {Array}  [opts.range=[0,50]]     - [start, end] result window (inclusive start, exclusive end).
 * @param {string} [opts.preset]           - Name of built-in preset; overrides other fields unless they're explicitly passed.
 */
export async function screenerScan(opts = {}) {
  const { evaluateAsync } = _resolve(opts._deps);
  let market = opts.market || 'america';
  let payload;

  if (opts.preset) {
    const preset = PRESETS[opts.preset];
    if (!preset) throw new Error(`unknown preset "${opts.preset}" — available: ${Object.keys(PRESETS).join(', ')}`);
    market = opts.market || preset.market;
    payload = {
      filter: opts.filters ?? preset.payload.filter,
      columns: opts.columns ?? preset.payload.columns,
      sort: opts.sort ?? preset.payload.sort,
      range: opts.range ?? preset.payload.range,
    };
  } else {
    payload = {
      filter: opts.filters ?? [],
      columns: opts.columns ?? DEFAULT_COLUMNS,
      sort: opts.sort ?? { sortBy: 'market_cap_basic', sortOrder: 'desc' },
      range: opts.range ?? [0, 50],
    };
  }

  validatePayload(payload);

  // Run the fetch inside the TradingView page so session cookies authenticate us.
  const raw = await evaluateAsync(`
    new Promise(function(resolve, reject) {
      fetch('https://scanner.tradingview.com/' + ${JSON.stringify(market)} + '/scan', {
        method: 'POST',
        credentials: 'include',
        body: ${JSON.stringify(JSON.stringify(payload))}
      })
      .then(function(r) {
        if (!r.ok) return r.text().then(function(t) { reject(new Error('scanner HTTP ' + r.status + ': ' + t.slice(0, 200))); });
        return r.json().then(resolve);
      })
      .catch(function(e) { reject(new Error('scanner fetch failed: ' + (e && e.message ? e.message : String(e)))); });
    })
  `);

  if (!raw || typeof raw !== 'object') {
    throw new Error('scanner returned malformed response');
  }

  const rows = (raw.data || []).map((entry) => {
    const [exchange, symbol] = (entry.s || '').split(':');
    const row = { symbol: symbol || entry.s, exchange };
    (payload.columns).forEach((col, i) => {
      row[col] = entry.d?.[i] ?? null;
    });
    return row;
  });

  return {
    success: true,
    market,
    total_matches: raw.totalCount ?? rows.length,
    returned: rows.length,
    columns: payload.columns,
    rows,
    preset: opts.preset || null,
  };
}

export async function screenerPresets() {
  return {
    success: true,
    presets: Object.entries(PRESETS).map(([name, p]) => ({
      name,
      market: p.market,
      description: p.description,
      filter_count: p.payload.filter.length,
      columns: p.payload.columns,
      sort: p.payload.sort,
      range: p.payload.range,
    })),
  };
}

export async function screenerFields() {
  return {
    success: true,
    note: 'Common scanner field names, grouped for discoverability. TradingView exposes hundreds more; these are the most widely used.',
    valid_operations: [...VALID_OPERATIONS],
    categories: FIELDS_REFERENCE,
    markets: ['america', 'crypto', 'forex', 'coin', 'futures', 'cfd', 'bonds', 'india', 'uk', 'germany', 'japan', 'australia', 'canada', 'brazil', 'global'],
  };
}
