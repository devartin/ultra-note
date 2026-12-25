/**
 * What a database made from the "/" menu starts with: the columns its layout needs, and the view settings that use them,
 * so a board has its columns and a calendar has its days at once instead of a question.
 */
import type { DbSchema, Id, Layout, PropType, View } from '@/backend/types';
import { defaultConfig } from '@/features/databases/engine/schema';

export interface StarterProperty {
  name: string;
  type: PropType;
  config: Record<string, unknown>;
}

const STARTERS: Record<Layout, [name: string, type: PropType][]> = {
  board: [['Status', 'status'], ['Date', 'date']],
  calendar: [['Date', 'date'], ['Tags', 'multi_select']],
  table: [['Tags', 'multi_select'], ['Date', 'date']],
  list: [['Tags', 'multi_select'], ['Date', 'date']],
  gallery: [['Tags', 'multi_select'], ['Date', 'date']],
  chart: [['Status', 'status'], ['Date', 'date']],
};

/** Columns besides the title ("Name"). */
export function starterProperties(layout: Layout): StarterProperty[] {
  return STARTERS[layout].map(([name, type]) => ({ name, type, config: defaultConfig(type) }));
}

/** The settings of the first view for this layout, pointing at the columns above. */
export function starterView(layout: Layout, schema: DbSchema): Pick<Partial<View>, 'groupBy' | 'calendar'> {
  const id = (type: PropType): Id | undefined => schema.properties.find((p) => p.type === type)?.id;
  const status = id('status');
  const date = id('date');
  if (layout === 'board' && status) return { groupBy: { prop: status } };
  if (layout === 'calendar' && date) return { calendar: { dateProp: date, showWeekends: true } };
  return {};
}
