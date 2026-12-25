import { z } from 'zod';
import type { AnalyticsData } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';

export const analyticsOutputSchema = z.object({
  output: z
    .object({
      analytics: z.array(
        z.object({
          label: z.string().describe('The metric name'),
          percentageChange: z.number(),
          total: z
            .string()
            .optional()
            .describe('The metric value for the whole period'),
          ratio: z
            .boolean()
            .optional()
            .describe('The values are 0-1 ratios (0.15 is 15%)'),
          notDaily: z
            .boolean()
            .optional()
            .describe(
              'The data points are not one per day (a start and an end value): use the total'
            ),
          aggregation: z
            .enum(['sum', 'average', 'latest'])
            .optional()
            .describe(
              'How the data points make the period value: sum, average per day, or the latest point'
            ),
          previous: z
            .object({
              total: z.string(),
              from: z.string(),
              to: z.string(),
            })
            .optional()
            .describe(
              'The same metric over the previous period of the same length, when the platform can load it'
            ),
          average: z
            .boolean()
            .optional()
            .describe(
              'The metric is a rate or an average: average its data points instead of adding them up'
            ),
          breakdowns: z
            .array(
              z.object({
                label: z
                  .string()
                  .describe(
                    'What the metric is split by, for example Content type'
                  ),
                values: z.array(
                  z.object({
                    label: z.string(),
                    total: z.string(),
                  })
                ),
              })
            )
            .optional()
            .describe('The metric total split by a dimension'),
          data: z.array(
            z.object({
              total: z.string(),
              date: z.string(),
            })
          ),
        })
      ),
      post: z
        .object({
          publishDate: z.string().describe('UTC time'),
          content: z.string(),
          platform: z.string(),
          integrationName: z.string(),
          previewUrl: z
            .string()
            .describe('A link the user can open to see the post'),
        })
        .optional()
        .describe('The post the analytics are for'),
    })
    .or(z.object({ errors: z.string() })),
});

export const serializeAnalyticsMetric = (p: AnalyticsData) => ({
  label: p.label || '',
  percentageChange: p.percentageChange || 0,
  ...(p.total !== undefined ? { total: String(p.total) } : {}),
  ...(p.aggregation ? { aggregation: p.aggregation } : {}),
  ...(p.ratio ? { ratio: true } : {}),
  ...(p.notDaily ? { notDaily: true } : {}),
  ...(p.previous
    ? {
        previous: {
          total: String(p.previous.total),
          from: String(p.previous.from),
          to: String(p.previous.to),
        },
      }
    : {}),
  ...(p.average ? { average: true } : {}),
  ...(p.breakdowns?.length
    ? {
        breakdowns: p.breakdowns.map((b) => ({
          label: String(b.label),
          values: (b.values || []).map((v) => ({
            label: String(v.label),
            total: String(v.total ?? ''),
          })),
        })),
      }
    : {}),
  data: (p.data || []).map((d) => ({
    total: String(d.total ?? ''),
    date: String(d.date),
  })),
});
