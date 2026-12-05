export function analyticsPeriodTotal(metric?: {
  data?: Array<{ total: string | number }>;
  average?: boolean;
  ratio?: boolean;
  aggregation?: 'sum' | 'average' | 'latest';
}): number | undefined {
  const values = (metric?.data || [])
    .map((point) => Number(point.total))
    .filter(Number.isFinite);
  if (!values.length) return undefined;
  if (metric.aggregation === 'latest') return values[values.length - 1];
  const sum = values.reduce((all, value) => all + value, 0);
  if (metric.average || metric.aggregation === 'average') {
    const mean = sum / values.length;
    return metric.ratio ? mean : Math.round(mean * 100) / 100;
  }
  return sum;
}
