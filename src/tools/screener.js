/**
 * MCP tool registrations for the TradingView scanner (screener).
 */
import { z } from 'zod';
import { jsonResult } from './_format.js';
import * as core from '../core/screener.js';

// Filter entry schema — matches TradingView scanner format.
const filterSchema = z.object({
  left: z.string().describe('Field name (e.g., "RSI", "market_cap_basic", "close")'),
  operation: z.enum([
    'greater', 'less', 'egreater', 'eless', 'equal', 'nequal',
    'in_range', 'not_in_range', 'empty', 'nempty',
    'crosses', 'crosses_above', 'crosses_below',
    'match', 'nmatch',
    'above%', 'below%', 'equal%', 'nequal%',
  ]).describe('Comparison operator'),
  right: z.any().optional().describe('Comparison value — number, string, or [min, max] for in_range'),
});

const sortSchema = z.object({
  sortBy: z.string(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export function registerScreenerTools(server) {
  server.tool(
    'screener_scan',
    'Run a TradingView screener query. Uses your authenticated session → live data per your subscription entitlements. Supports any of the built-in presets OR a fully custom {filters, columns, sort, range} payload. Call screener_fields for common field names and screener_presets to list built-in queries.',
    {
      preset: z.string().optional().describe('Optional preset name (e.g., "top_gainers", "oversold_rsi"). Use screener_presets to list all.'),
      market: z.string().optional().describe('Market: america (default), crypto, forex, coin, futures, cfd, bonds, india, uk, germany, japan, global, etc.'),
      filters: z.array(filterSchema).optional().describe('Array of filter predicates {left, operation, right}'),
      columns: z.array(z.string()).optional().describe('Field names to return per row. See screener_fields.'),
      sort: sortSchema.optional().describe('Sort spec {sortBy, sortOrder}'),
      range: z.tuple([z.number(), z.number()]).optional().describe('[start, end] result window. Default [0, 50]. Max end ~500.'),
    },
    async (args) => {
      try { return jsonResult(await core.screenerScan(args)); }
      catch (err) { return jsonResult({ success: false, error: err.message }, true); }
    }
  );

  server.tool(
    'screener_presets',
    'List built-in screener presets (top_gainers, oversold_rsi, unusual_volume, etc.) with their market + default query shape.',
    {},
    async () => {
      try { return jsonResult(await core.screenerPresets()); }
      catch (err) { return jsonResult({ success: false, error: err.message }, true); }
    }
  );

  server.tool(
    'screener_fields',
    'Cheat sheet of common TradingView scanner field names (price, volume, performance, fundamentals, technicals, moving averages, recommendations) plus supported markets and valid filter operations.',
    {},
    async () => {
      try { return jsonResult(await core.screenerFields()); }
      catch (err) { return jsonResult({ success: false, error: err.message }, true); }
    }
  );
}
