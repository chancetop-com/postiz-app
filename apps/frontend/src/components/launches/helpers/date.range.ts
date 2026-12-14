import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';

export type RecentDays = '7' | '30' | '90';

export function getDateRange(
  display: 'day' | 'week' | 'month' | 'list' | RecentDays,
  referenceDate?: string
) {
  const date = referenceDate ? newDayjs(referenceDate) : newDayjs();

  switch (display) {
    case '7':
    case '30':
    case '90':
      return {
        startDate: date
          .subtract(Number(display) - 1, 'day')
          .format('YYYY-MM-DD'),
        endDate: date.format('YYYY-MM-DD'),
      };
    case 'day':
      return {
        startDate: date.format('YYYY-MM-DD'),
        endDate: date.format('YYYY-MM-DD'),
      };
    case 'week':
      return {
        startDate: date.startOf('isoWeek').format('YYYY-MM-DD'),
        endDate: date.endOf('isoWeek').format('YYYY-MM-DD'),
      };
    case 'month':
      return {
        startDate: date.startOf('month').format('YYYY-MM-DD'),
        endDate: date.endOf('month').format('YYYY-MM-DD'),
      };
    case 'list':
      return {
        startDate: date.format('YYYY-MM-DD'),
        endDate: date.format('YYYY-MM-DD'),
      };
  }
}
