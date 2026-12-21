import { z } from 'zod';
import {
  type IndicatorGroup,
  indicatorDefinitions,
  type Requirement,
} from '../../../domain/market-data/indicators/catalog';
import { type InputOf, Query } from '../../use-case';

const GROUPS = ['trend', 'momentum', 'volatility', 'volume', 'levels'] as const;

const input = {
  group: z.enum(GROUPS).optional().describe('Only this group'),
};

export interface IndicatorCatalogEntry {
  id: string;
  group: IndicatorGroup;
  description: string;
  /** Parameters in the order they are written after the id (`macd:12:26:9`). */
  params: Array<{ name: string; default: number; min: number; max: number; integer: boolean }>;
  /** `close`: every market; `ohlc`/`volume`/`ohlcv`: Egypt only (other markets have closing prices only). */
  requires: Requirement;
  /** Bar sizes it is limited to, if any. */
  spacing: 'intraday' | 'daily' | 'any';
  example: string;
}

export interface IndicatorCatalog {
  count: number;
  usage: string;
  indicators: IndicatorCatalogEntry[];
}

export class ListTechnicalIndicators extends Query<typeof input, IndicatorCatalog> {
  readonly name = 'list_technical_indicators';
  readonly title = 'Technical indicator catalog';
  readonly description =
    'Lists every indicator get_technical_indicators computes, with its parameters, defaults and the data it needs ' +
    '(close-only indicators work in every market; those needing high/low or volume work in Egypt only).';
  readonly context = 'market-data';
  readonly input = input;
  override readonly local = true;

  async execute(params: InputOf<typeof input> = {}): Promise<IndicatorCatalog> {
    const indicators = indicatorDefinitions()
      .filter((d) => !params.group || d.group === params.group)
      .map(
        (d): IndicatorCatalogEntry => ({
          id: d.id,
          group: d.group,
          description: d.description,
          params: d.params.map((p) => ({
            name: p.name,
            default: p.default,
            min: p.min,
            max: p.max,
            integer: p.integer,
          })),
          requires: d.requires,
          spacing: d.spacing ?? 'any',
          example: [d.id, ...d.params.map((p) => p.default)].join(':'),
        }),
      );
    return {
      count: indicators.length,
      usage:
        'Pass ids to get_technical_indicators, optionally with parameters after ":" in the listed order, e.g. ' +
        '"ema:50" or "macd:8:21:5". Omitted parameters take the defaults.',
      indicators,
    };
  }
}
