/**
 * CLI: `tv screener <scan|presets|fields>` — mirror of the MCP screener tools.
 */
import { register } from '../router.js';
import * as core from '../../core/screener.js';

function parseJSON(arg, fieldName) {
  if (arg === undefined || arg === null || arg === '') return undefined;
  try { return JSON.parse(arg); }
  catch (err) { throw new Error(`--${fieldName} must be valid JSON: ${err.message}`); }
}

function parseRange(arg) {
  if (!arg) return undefined;
  // Accept "0,50" or "[0,50]"
  const cleaned = arg.replace(/[\[\]\s]/g, '');
  const parts = cleaned.split(',').map(Number);
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error('--range must be "start,end" (e.g., "0,50")');
  }
  return parts;
}

register('screener', {
  description: 'TradingView scanner tools',
  subcommands: new Map([
    ['scan', {
      description: 'Run a screener query. Use --preset, or combine --filters/--columns/--sort/--range.',
      options: {
        preset: { type: 'string', short: 'p', description: 'Preset name (e.g., top_gainers, oversold_rsi)' },
        market: { type: 'string', short: 'm', description: 'Market: america (default), crypto, forex, futures, global, etc.' },
        filters: { type: 'string', short: 'f', description: 'JSON array of {left,operation,right}' },
        columns: { type: 'string', short: 'c', description: 'JSON array of field names' },
        sort: { type: 'string', short: 's', description: 'JSON {sortBy,sortOrder}' },
        range: { type: 'string', short: 'r', description: 'Result window "start,end" (default 0,50)' },
      },
      handler: (opts) => core.screenerScan({
        preset: opts.preset,
        market: opts.market,
        filters: parseJSON(opts.filters, 'filters'),
        columns: parseJSON(opts.columns, 'columns'),
        sort: parseJSON(opts.sort, 'sort'),
        range: parseRange(opts.range),
      }),
    }],
    ['presets', {
      description: 'List built-in screener presets',
      handler: () => core.screenerPresets(),
    }],
    ['fields', {
      description: 'Show scanner field cheat sheet (price, volume, fundamentals, technicals) + valid operations + market list',
      handler: () => core.screenerFields(),
    }],
  ]),
});
