/**
 * The six v1 life-app manifests (§16) as the browser preview serves them. Step ids, kinds and answer shapes follow
 * the Rust manifests in `crates/emp-store/lifeapps/*.json` (object defaults put the chosen option in their first
 * field; list builders take `options` as library chips unless the default is `{ items, <field> }`).
 *
 * Template `spec`s carry what the plan preview shows ({ title, icon }) plus generator hints read by the mock installer.
 */
import type { LifeAppManifest, Step, Template } from '@/backend/types';
import { MONEY_HQ_STEPS } from './moneyHqSteps';

export const FINANCE_DISCLAIMER =
  'Estimates for planning. Check important decisions with a qualified professional.';
const TAX_DISCLAIMER =
  'Estimates for planning. This is not a filed return; rules change, so check figures with the IRS or a tax professional.';

export interface TemplateSpec {
  title: string;
  /** Emoji or `lucide:<name>`. */
  icon?: string;
  /** Plan count (reminders, rows). Expression in the Metric dialect or a number. */
  count?: number | string;
  /** Short line for the preview. */
  note?: string;
  /** Recurring items: the rule, as in the Rust manifest (`${answers.rituals.weekly.rrule}` names that ritual). */
  rrule?: string;
}

const tpl = (key: string, kind: Template['kind'], title: string, extra: Partial<Template> & { icon?: string; count?: number | string; note?: string; rrule?: string } = {}): Template => {
  const { icon, count, note, rrule, ...rest } = extra;
  const spec: TemplateSpec = { title };
  if (icon) spec.icon = icon;
  if (count !== undefined) spec.count = count;
  if (note) spec.note = note;
  if (rrule) spec.rrule = rrule;
  return { key, kind, optional: false, ...rest, spec };
};

/** The closing review step; its id is `finish` on both backends (Habits already has a `review` toggle). */
const review = (title = 'Review and create'): Step => ({ id: 'finish', kind: 'review', title, quick: true, skippable: false });

// ───────────────────────────────────────────────────────────────────────────── Money HQ (§16.2)

/** The "How your budget works" page of each method (money-hq.json `how`, `how_zero_based` …). */
export const MONEY_METHODS: [string, string][] = [
  ['how', 'fifty_thirty_twenty'],
  ['how_zero_based', 'zero_based'],
  ['how_pay_yourself_first', 'pay_yourself_first'],
  ['how_envelopes', 'envelopes'],
  ['how_track_only', 'track_only'],
];
/** The debt guide is written when the user owes something (money-hq.json `debt_guide`). */
const DEBT_WHEN = ['credit_card', 'student_loan', 'auto_loan', 'mortgage', 'personal_loan', 'other_liability'].map((t) => `answers.accounts_type_${t}`).join(' or ');

const moneyHq: LifeAppManifest = {
  id: 'money-hq',
  version: '1.0.0',
  title: 'Money',
  tagline: 'Budget, accounts and bills.',
  icon: 'wallet',
  color: 'jade',
  category: 'finance',
  sensitivity: 'high',
  estMinutes: 6,
  disclaimer: FINANCE_DISCLAIMER,
  steps: [...MONEY_HQ_STEPS, review()],
  templates: [
    // Keys, kinds, titles, `when` and opt-outs as in money-hq.json (engine/manifests.test.ts holds them together), so
    // the wizard's counts line reads the same on both backends.
    tpl('hq', 'dashboard', 'Money', { icon: 'lucide:wallet', note: 'KPIs, Sankey, budget vs actual, forecast' }),
    ...MONEY_METHODS.map(([key, method]) => tpl(key, 'page', 'How your budget works', { icon: 'book-open', when: `answers.method == "${method}"` })),
    tpl('order', 'page', 'Financial order of operations', { icon: 'list-todo' }),
    tpl('ef_guide', 'page', 'Your emergency fund', { icon: 'life-buoy' }),
    tpl('debt_guide', 'page', 'Avalanche vs snowball', { icon: 'snowflake', when: DEBT_WHEN }),
    tpl('weekly', 'page', 'Weekly check-in', { icon: 'calendar' }),
    tpl('monthly', 'page', 'Monthly review', { icon: 'calendar' }),
    tpl('accounts', 'database', 'Accounts', { icon: 'landmark' }),
    tpl('payees', 'database', 'Payees', { icon: 'receipt' }),
    tpl('categories', 'database', 'Categories', { icon: 'tag' }),
    tpl('transactions', 'database', 'Transactions', { icon: 'credit-card' }),
    tpl('budgets', 'database', 'Budgets', { icon: 'chart-column', when: 'answers.method != "track_only"' }),
    tpl('recurring', 'database', 'Recurring', { icon: 'repeat' }),
    tpl('goals', 'database', 'Goals', { icon: 'flag' }),
    tpl('networth', 'database', 'Net worth snapshots', { icon: 'trending-up' }),
    tpl('subscriptions', 'database', 'Subscriptions', { icon: 'tv', optional: true }),
    tpl('rules', 'database', 'Rules', { icon: 'settings', optional: true }),
    // One reminder per bill with a schedule (reminderPlan.ts), as Rust's `forEach: answers.bills`.
    tpl('bill_reminders', 'reminder', 'Bill reminders', { optional: true }),
    // One recurring item per ritual, keyed and named as in money-hq.json (the rituals step names them from these).
    tpl('weekly_ritual', 'recurring', 'Weekly check-in', { optional: true, count: 1, rrule: '${answers.rituals.weekly.rrule}' }),
    tpl('monthly_ritual', 'recurring', 'Monthly review', { optional: true, count: 1, rrule: '${answers.rituals.monthly.rrule}' }),
  ],
  metrics: [
    'net_worth', 'net_worth_delta_30d', 'to_be_assigned', 'left_to_spend', 'savings_rate_3m', 'essential_monthly_spend', 'ef_months',
    'debt_free_date', 'upcoming_bills_7d', 'uncategorized_count', 'utilization_max', 'forecast_min_balance_30d',
  ].map((name) => ({ name, kind: 'rust' as const, fn: `money.${name}`, deps: ['transactions.txn.amount'] })),
  advisor: [
    { id: 'cat-over', when: 'metrics.cat_over_count > 0', severity: 'warn', title: '{{metrics.cat_over_count}} {{if(metrics.cat_over_count == 1, "category is", "categories are")}} over budget', body: 'Cover it from a category with money left.', mathMetrics: ['cat_over_count'], actions: [{ label: 'Open budget', route: 'tab:budget' }] },
    { id: 'cat-90pct', when: 'metrics.cat_90pct_count > 0', severity: 'tip', title: '{{metrics.cat_90pct_count}} {{if(metrics.cat_90pct_count == 1, "category is", "categories are")}} almost spent', body: '90% or more used, with at least 10 days left this month.', mathMetrics: ['cat_90pct_count'], actions: [{ label: 'Open budget', route: 'tab:budget' }] },
    { id: 'uncategorized', when: 'metrics.uncategorized_count >= 10', severity: 'info', title: '{{metrics.uncategorized_count}} transactions to categorise', body: '', mathMetrics: ['uncategorized_count'], actions: [{ label: 'Review transactions', route: 'tab:transactions' }] },
    { id: 'ef-below-target', when: 'metrics.ef_months < answers.emergency_months', severity: 'tip', title: 'Emergency fund: {{fmt_months(metrics.ef_months)}}', body: 'Below your target.', mathMetrics: ['ef_months', 'essential_monthly_spend'], actions: [{ label: 'Open goals', route: 'tab:goals' }] },
    { id: 'util-30', when: 'metrics.utilization_max > 0.3', severity: 'tip', title: 'Card utilization is {{fmt_pct(metrics.utilization_max)}}', body: 'Under 30% is the usual target.', mathMetrics: ['utilization_max'], actions: [{ label: 'Open accounts', route: 'tab:accounts' }] },
  ],
  checklist: [
    { id: 'import', label: 'Import transactions', autoTick: { event: 'finance.import_committed' } },
    { id: 'categorize', label: 'Categorise last month' },
    { id: 'budget', label: 'Set a budget', autoTick: { event: 'budget.assigned' } },
    { id: 'ef_goal', label: 'Set an emergency-fund goal' },
    { id: 'subscriptions', label: 'Review subscriptions', autoTick: { event: 'subscriptions.reviewed' } },
    { id: 'weekly', label: 'Do your first weekly check-in', autoTick: { event: 'ritual.weekly_done' } },
  ],
  migrations: [],
  sample: { generator: 'money_hq', seed: 20261126 },
};

// ───────────────────────────────────────────────────────────────────────────── Portfolio (§16.3)

const ASSET_CLASSES = 'US equity, Intl developed, Emerging, Bonds, Inflation-linked, REIT, Cash, Crypto, Other';

const portfolio: LifeAppManifest = {
  id: 'portfolio',
  version: '1.0.0',
  title: 'Investments',
  tagline: 'Holdings and allocation across accounts.',
  icon: 'candlestick-chart',
  color: 'ocean',
  category: 'investing',
  sensitivity: 'high',
  estMinutes: 7,
  disclaimer: FINANCE_DISCLAIMER,
  steps: [
    {
      id: 'experience', kind: 'choice_cards', title: 'How familiar are you with investing?', quick: true, skippable: false, default: 'beginner',
      help: 'This only changes which indicators and explanations you see.',
      options: [
        { value: 'beginner', label: 'Beginner', description: 'Plain-language labels and tooltips for jargon.', icon: 'sprout' },
        { value: 'intermediate', label: 'Intermediate', description: 'Allocation, drift and performance views.', icon: 'trending-up' },
        { value: 'advanced', label: 'Advanced', description: 'Adds moving averages and XIRR detail.', icon: 'candlestick-chart' },
      ],
    },
    {
      id: 'accounts', kind: 'list_builder', title: 'Which investment accounts do you have?', quick: true, skippable: false,
      help: 'Account names stay on this device.',
      default: [{ name: 'Brokerage', broker: '', currency: 'USD', type: 'taxable', taxTreatment: 'taxable' }],
      itemSchema: { name: 'text', broker: 'text', currency: 'text', type: 'enum(401k,403b,ira,roth_ira,hsa,taxable,529,crypto)', taxTreatment: 'enum(taxable,deferred,free)' },
      options: [
        { value: '401(k)', label: '401(k)' }, { value: 'Roth IRA', label: 'Roth IRA' }, { value: 'Traditional IRA', label: 'Traditional IRA' },
        { value: 'Brokerage', label: 'Brokerage' }, { value: 'HSA', label: 'HSA' }, { value: 'Crypto', label: 'Crypto' },
      ],
    },
    {
      id: 'depth', kind: 'choice_cards', title: 'How much detail do you want to track?', quick: true, skippable: true, default: 'positions',
      options: [
        { value: 'positions', label: 'Positions only', description: 'Ticker, quantity and cost per position.', icon: 'list' },
        { value: 'history', label: 'Full history', description: 'Every buy, sell and dividend. Import a CSV or enter by hand.', icon: 'history' },
      ],
    },
    {
      id: 'basis', kind: 'choice_cards', title: 'How should cost basis be calculated?', quick: false, skippable: true, default: 'fifo',
      why: 'FIFO is the common default for brokerage accounts; average cost is common for mutual funds.',
      options: [
        { value: 'fifo', label: 'FIFO', description: 'First in, first out.' },
        { value: 'average', label: 'Average cost', description: 'One blended cost per share.' },
      ],
    },
    {
      id: 'risk', kind: 'choice_cards', title: 'When will you need this money?', quick: false, skippable: true,
      help: 'Four quick questions give an educational stock/bond range, not a recommendation.',
      default: { horizon: 'long', drop: 'hold' },
      itemSchema: { horizon: 'text', drop: 'enum(sell,hold,buy)' },
      options: [
        { value: 'short', label: 'Within 3 years' },
        { value: 'medium', label: 'In 3–10 years' },
        { value: 'long', label: 'More than 10 years' },
      ],
    },
    {
      id: 'targets', kind: 'choice_cards', title: 'Pick a target allocation to start from', quick: true, skippable: true, default: 'three_fund',
      help: `Example starting points, not recommendations. Classes: ${ASSET_CLASSES}.`,
      recommend: 'recommend_allocation',
      options: [
        { value: 'three_fund', label: 'Three-fund style', description: '60% US · 30% Intl · 10% Bonds', icon: 'pie-chart' },
        { value: 'sixty_forty', label: '60/40', description: '60% stocks · 40% bonds', icon: 'scale' },
        { value: 'age_based', label: 'Age-based', description: '110 − age in stocks', icon: 'hourglass' },
        { value: 'all_equity', label: 'All-equity', description: '100% stocks', icon: 'rocket' },
        { value: 'custom', label: 'Custom', description: 'Set your own targets later', icon: 'sliders-horizontal' },
      ],
    },
    {
      id: 'rebalance', kind: 'choice_cards', title: 'When to flag a rebalance', quick: false, skippable: true, default: 'hybrid',
      why: 'Check on a schedule; act only when drift leaves the band.',
      options: [
        { value: 'calendar', label: 'Calendar', description: 'Quarterly, semiannual or annual.' },
        { value: 'threshold', label: 'Threshold', description: '5 percentage points or 25% relative drift.' },
        { value: 'hybrid', label: 'Hybrid', description: 'Check quarterly, act on 5 pp drift.' },
      ],
    },
    {
      id: 'contrib', kind: 'money', title: 'How much do you add each month?', quick: false, skippable: true, default: 500,
      help: 'Used for contribution reminders and the value-vs-contributions chart.',
    },
    {
      id: 'market', kind: 'connect', title: 'Prices', quick: true, skippable: true, default: { provider: 'keyless' },
      help: 'Only ticker symbols leave this device. Never quantities, cost basis, account names or balances.',
      options: [
        { value: 'keyless', label: 'Keyless (delayed data)', description: 'Stooq end-of-day and CoinGecko. No account needed.' },
        { value: 'keys', label: 'Add provider keys', description: 'Finnhub or Tiingo for fresher quotes.' },
      ],
    },
    {
      id: 'watchlist', kind: 'list_builder', title: 'Anything to watch?', quick: false, skippable: true, default: [],
      itemSchema: { ticker: 'text', alertAbove: 'number', alertBelow: 'number' },
      options: [{ value: 'EMPX', label: 'EMPX' }, { value: 'NOVA', label: 'NOVA' }, { value: 'ORBT', label: 'ORBT' }, { value: 'KITE', label: 'KITE' }],
    },
    {
      id: 'benchmark', kind: 'choice_cards', title: 'Compare performance against…', quick: false, skippable: true, default: 'blend',
      options: [
        { value: 'blend', label: 'Blend of my targets' },
        { value: 'EMPX:XNAS', label: 'EMPX (market index)' },
      ],
    },
    review(),
  ],
  templates: [
    // As in portfolio.json (engine/manifests.test.ts holds them together).
    tpl('portfolio', 'dashboard', 'Investments', { icon: 'lucide:candlestick-chart', note: 'Value, allocation, drift, dividends' }),
    tpl('ips', 'page', 'Investment Policy Statement', { icon: 'scroll-text' }),
    tpl('rebalance', 'page', 'Rebalance planner', { icon: 'scale' }),
    tpl('review', 'page', 'Annual investing review', { icon: 'search' }),
    tpl('inv_accounts', 'database', 'Investment accounts', { icon: 'landmark' }),
    tpl('securities', 'database', 'Securities', { icon: 'bookmark' }),
    tpl('inv_txns', 'database', 'Investment transactions', { icon: 'repeat' }),
    tpl('lots', 'database', 'Lots', { icon: 'layers' }),
    tpl('holdings', 'database', 'Holdings', { icon: 'briefcase' }),
    tpl('targets', 'database', 'Target allocation', { icon: 'target' }),
    tpl('watchlist', 'database', 'Watchlist', { icon: 'eye', optional: true }),
    tpl('dividends', 'database', 'Dividends', { icon: 'hand-coins' }),
    tpl('review_ritual', 'recurring', 'Annual investing review', { optional: true, count: 1, rrule: 'FREQ=YEARLY' }),
  ],
  metrics: ['total_value', 'day_change', 'unrealized', 'xirr_ytd', 'xirr_all', 'div_ttm', 'div_fwd_12m', 'max_drift', 'fees_per_year'].map((name) => ({ name, kind: 'rust' as const, fn: `portfolio.${name}`, deps: ['inv_txns.inv.qty'] })),
  advisor: [
    { id: 'drift-band', when: 'metrics.max_drift > 0.05', severity: 'warn', title: 'Allocation drifted {{round(metrics.max_drift * 100, 1)}} points', body: 'Put new contributions into the underweight class first.', mathMetrics: ['max_drift'], actions: [{ label: 'Open rebalance planner', route: 'page:rebalance' }] },
  ],
  checklist: [
    { id: 'accounts', label: 'Add accounts' },
    { id: 'positions', label: 'Import or enter positions' },
    { id: 'targets', label: 'Set target allocation' },
    { id: 'ips', label: 'Write your IPS', autoTick: { event: 'ips.signed' } },
    { id: 'rebalance', label: 'Run your first rebalance check', autoTick: { event: 'rebalance.checked' } },
  ],
  migrations: [],
  sample: { generator: 'portfolio', seed: 8 },
};

// ───────────────────────────────────────────────────────────────────────────── Tax Organizer (§16.4)

const taxOrganizer: LifeAppManifest = {
  id: 'tax-organizer',
  version: '1.0.0',
  title: 'Taxes',
  tagline: 'Documents, deadlines and a running estimate.',
  icon: 'receipt-text',
  color: 'amber',
  category: 'tax',
  sensitivity: 'high',
  estMinutes: 6,
  disclaimer: TAX_DISCLAIMER,
  steps: [
    {
      id: 'jurisdiction', kind: 'jurisdiction', title: 'Where and for which year?', quick: true, skippable: false,
      help: 'The estimator covers US federal tax. Other countries get the Generic organizer, without an estimate.',
      default: { country: 'US', year: 2026 },
      // As in crates/emp-store/lifeapps/tax-organizer.json.
      options: [
        { value: 'US', label: 'United States', description: 'Federal estimate, quarterly payments and US deadlines.' },
        ...([['CA', 'Canada'], ['GB', 'United Kingdom'], ['AU', 'Australia'], ['IE', 'Ireland'], ['DE', 'Germany'], ['FR', 'France'], ['NL', 'Netherlands'], ['ES', 'Spain'], ['IT', 'Italy'], ['IN', 'India'], ['OTHER', 'Another country']] as const).map(([value, label]) => ({ value, label, description: 'Generic organizer: documents, deductions and deadlines you add. No tax estimate.' })),
      ],
    },
    {
      id: 'household', kind: 'choice_cards', title: 'What is your filing status?', quick: true, skippable: false,
      default: { status: 'single', dependents: 0, over65: 0 },
      itemSchema: { status: 'text', dependents: 'number', over65: 'number' },
      options: [
        { value: 'single', label: 'Single' },
        { value: 'mfj', label: 'Married filing jointly' },
        { value: 'mfs', label: 'Married filing separately' },
        { value: 'hoh', label: 'Head of household' },
        { value: 'qss', label: 'Qualifying surviving spouse' },
      ],
    },
    {
      id: 'income', kind: 'multi_chips', title: 'Which kinds of income did you have?', quick: true, skippable: false, default: ['employment'],
      options: ['employment', 'self_employment', 'interest', 'dividends', 'brokerage', 'crypto', 'rental', 'retirement', 'social_security', 'unemployment', 'k1', 'foreign', 'other'].map((v) => ({
        value: v,
        label: ({ employment: 'Employment (W-2)', self_employment: 'Self-employment', interest: 'Interest', dividends: 'Dividends', brokerage: 'Brokerage sales', crypto: 'Crypto', rental: 'Rental', retirement: 'Retirement', social_security: 'Social Security', unemployment: 'Unemployment', k1: 'K-1', foreign: 'Foreign', other: 'Other' } as Record<string, string>)[v],
      })),
    },
    {
      id: 'events', kind: 'multi_chips', title: 'Did anything big happen this year?', quick: false, skippable: true, default: [],
      options: ['married', 'divorced', 'baby', 'moved', 'bought_home', 'sold_home', 'started_business', 'retired', 'education', 'inheritance', 'medical', 'landlord', 'job_loss', 'equity_comp'].map((v) => ({
        value: v,
        label: ({ married: 'Got married', divorced: 'Divorced', baby: 'Baby or adoption', moved: 'Moved', bought_home: 'Bought a home', sold_home: 'Sold a home', started_business: 'Started a business', retired: 'Retired', education: 'Education costs', inheritance: 'Inheritance', medical: 'Large medical bills', landlord: 'Became a landlord', job_loss: 'Lost a job', equity_comp: 'Equity compensation' } as Record<string, string>)[v],
      })),
    },
    {
      id: 'deductions', kind: 'choice_cards', title: 'Standard deduction or itemize?', quick: false, skippable: true, default: 'not_sure',
      options: [
        { value: 'not_sure', label: 'Not sure', description: 'Both are compared as you log deductions.' },
        { value: 'standard', label: 'Standard' },
        { value: 'itemized', label: 'Itemized' },
      ],
    },
    {
      id: 'payments', kind: 'money', title: 'What has been paid so far?', quick: false, skippable: true,
      help: 'Year-to-date withholding, expected remaining withholding, estimated payments and last year’s total tax.',
      default: { withheldYtd: 0, withholdingRemaining: 0, estimatesPaid: 0, priorYearTax: 0 },
    },
    {
      id: 'preparer', kind: 'choice_cards', title: 'Who will prepare your return?', quick: false, skippable: true, default: 'software',
      options: [
        { value: 'software', label: 'Me, with software' },
        { value: 'professional', label: 'A professional', description: 'A preparer packet is generated for you.' },
        { value: 'not_sure', label: 'Not sure yet' },
      ],
    },
    // As tax-organizer.json: two reminders before each deadline, the first and the final one (days before).
    { id: 'reminders', kind: 'number', title: 'Deadline reminders', quick: false, skippable: true, help: 'Remind me this many days before each deadline.', default: { first: 14, second: 3 }, min: 1, max: 60, step: 1 },
    review(),
  ],
  templates: [
    // As in tax-organizer.json (engine/manifests.test.ts holds them together); reminders count the pack's deadlines
    // still ahead (reminderPlan.ts).
    tpl('hub', 'dashboard', 'Taxes', { icon: 'lucide:receipt-text', note: 'Status ring, countdown, estimate, timeline' }),
    tpl('estimator', 'page', 'Estimator', { icon: 'calculator' }),
    tpl('quarterly', 'page', 'Quarterly payments', { icon: 'calendar-days' }),
    tpl('packet', 'page', 'Preparer packet', { icon: 'package', optional: true }),
    tpl('year_end', 'page', 'Year-end planning checklist', { icon: 'circle-check' }),
    tpl('retention', 'page', 'Record retention guide', { icon: 'archive' }),
    tpl('documents', 'database', 'Document checklist', { icon: 'file-text' }),
    tpl('deductions', 'database', 'Deductions & credits', { icon: 'receipt' }),
    tpl('estimates', 'database', 'Estimated payments', { icon: 'calendar' }),
    tpl('deadlines', 'database', 'Deadlines', { icon: 'alarm-clock' }),
    tpl('mileage', 'database', 'Mileage log', { icon: 'car', when: 'answers.income_self_employment' }),
    tpl('deadline_first', 'reminder', 'Deadline reminders', { optional: true }),
    tpl('deadline_second', 'reminder', 'Final deadline reminders', { optional: true }),
    tpl('estimate_reminders', 'reminder', 'Estimated payment reminders', { optional: true }),
  ],
  metrics: ['docs_received_pct', 'next_deadline', 'est_balance', 'est_effective_rate', 'deductions_total', 'quarterly_next'].map((name) => ({ name, kind: 'rust' as const, fn: `tax.${name}`, deps: ['documents'] })),
  advisor: [
    { id: 'deadline-14', when: 'metrics.days_to_deadline <= 14 and metrics.days_to_deadline > 3', severity: 'tip', title: '{{metrics.next_deadline_label}} in {{metrics.days_to_deadline}} days', body: 'Check the document list.', mathMetrics: ['next_deadline'], actions: [{ label: 'Open deadlines', route: 'db:deadlines' }] },
  ],
  checklist: [
    { id: 'status', label: 'Confirm filing status', autoTick: { event: 'tax.status_confirmed' } },
    { id: 'docs', label: 'Add expected documents' },
    { id: 'deduction', label: 'Log your first deduction' },
    { id: 'quarterly', label: 'Review quarterly plan', autoTick: { event: 'tax.quarterly_reviewed' } },
    { id: 'preparer', label: 'Choose a preparer path' },
  ],
  migrations: [],
  sample: { generator: 'tax', seed: 2026 },
};

// ───────────────────────────────────────────────────────────────────────────── Spreadsheet Studio (§16.5)

export const SHEET_INTENTS: { value: string; label: string; description: string; icon: string }[] = [
  { value: 'loan', label: 'Loan / mortgage calculator', description: 'PMT payment, amortization schedule, extra payments.', icon: 'landmark' },
  { value: 'budget', label: 'Budget sheet', description: 'Transactions → SUMIFS budget vs actual.', icon: 'wallet' },
  { value: 'decision', label: 'Decision matrix', description: 'Weighted scores, ranks and sensitivity.', icon: 'scale' },
  { value: 'project', label: 'Project budget', description: 'Line items, estimates vs actuals, contingency.', icon: 'hammer' },
  { value: 'timesheet', label: 'Timesheet', description: 'Hours with breaks, weekly totals and overtime.', icon: 'clock' },
  { value: 'inventory', label: 'Inventory', description: 'Stock value and reorder alerts.', icon: 'package' },
  { value: 'split', label: 'Split expenses', description: 'Who paid, balances and who pays whom.', icon: 'split' },
  { value: 'compound', label: 'Savings / compound interest', description: 'FV growth with an inflation-adjusted column.', icon: 'sprout' },
  { value: 'blank', label: 'Blank with best-practice structure', description: 'Inputs, Calculations, Output and Checks sheets.', icon: 'table-2' },
  { value: 'import', label: 'Import a file', description: 'Pick an Excel, CSV or other file once the app is set up.', icon: 'file-up' },
];

const spreadsheetStudio: LifeAppManifest = {
  id: 'spreadsheet-studio',
  version: '1.0.0',
  title: 'Spreadsheet Studio',
  tagline: 'Calculators and trackers built on sheets.',
  icon: 'sheet',
  color: 'iris',
  category: 'sheets',
  sensitivity: 'normal',
  estMinutes: 2,
  steps: [
    {
      id: 'intent', kind: 'choice_cards', title: 'What do you want to build first?', quick: true, skippable: false, default: 'blank', options: SHEET_INTENTS,
      help: 'It opens as an ordinary spreadsheet under Spreadsheets. The other templates stay one click away in the app.',
    },
    {
      id: 'structure', kind: 'multi_chips', title: 'Spreadsheet structure', quick: false, skippable: true, default: ['inputs', 'calculations', 'output', 'checks', 'changelog'],
      why: 'Separating inputs, calculations and outputs is a spreadsheet best practice: it makes models easier to check and reuse.',
      options: [
        { value: 'inputs', label: 'Inputs' }, { value: 'calculations', label: 'Calculations' }, { value: 'output', label: 'Output' }, { value: 'checks', label: 'Checks' }, { value: 'changelog', label: 'Changelog' },
      ],
    },
    review(),
  ],
  templates: [
    // The hub is a page, as in spreadsheet-studio.json. The spreadsheet picked in the wizard is made next to it as an
    // ordinary spreadsheet, not part of the app (as on desktop), so it is not a template here.
    tpl('studio', 'page', 'Spreadsheet Studio', { icon: 'lucide:sheet', note: 'Templates and recent spreadsheets' }),
  ],
  metrics: [
    { name: 'workbook_count', kind: 'rust', fn: 'sheets.workbook_count', deps: [] },
    { name: 'lint_issues', kind: 'rust', fn: 'sheets.lint_issues', deps: [] },
  ],
  advisor: [],
  checklist: [
    { id: 'inputs', label: 'Fill in a spreadsheet’s inputs' },
    { id: 'checks', label: 'Review the checks sheet' },
    { id: 'export', label: 'Export to Excel', autoTick: { event: 'sheet.exported' } },
  ],
  migrations: [],
  sample: { generator: 'sheets', seed: 5 },
};

// ───────────────────────────────────────────────────────────────────────────── Life OS (§16.6)

export const LIFE_AREAS = ['Work', 'Health', 'Money', 'Home', 'Relationships', 'Learning', 'Fun', 'Side project', 'Family', 'Community'];

const lifeOs: LifeAppManifest = {
  id: 'life-os',
  version: '1.0.0',
  title: 'Tasks',
  tagline: 'Tasks, lists and a daily plan.',
  icon: 'kanban',
  color: 'blue',
  category: 'planning',
  sensitivity: 'normal',
  estMinutes: 4,
  steps: [
    {
      id: 'style', kind: 'choice_cards', title: 'How do you like to plan?', quick: true, skippable: false, default: 'simple',
      options: [
        { value: 'simple', label: 'Simple', description: 'One inbox for everything, then a few lists: Next, Scheduled, Waiting and Someday.', icon: 'sun' },
        // Plain words, as in crates/emp-store/lifeapps/life-os.json (EE-27): no GTD, PARA or time-blocking jargon.
        { value: 'gtd', label: 'Inbox and next steps', description: 'Collect everything in one inbox, pick the next step for each list and look back once a week.', icon: 'inbox' },
        { value: 'timeblock', label: 'Plan by the hour', description: 'Give each task a time on your calendar.', icon: 'calendar-clock' },
        { value: 'para', label: 'Projects and areas', description: 'Sort everything into projects, areas of your life, reference notes and an archive.', icon: 'folders' },
        { value: 'mix', label: 'A bit of everything', description: 'An inbox, times on the calendar and areas, together.', icon: 'shuffle' },
      ],
    },
    {
      id: 'areas', kind: 'multi_chips', title: 'Which areas of life should it cover?', quick: true, skippable: false, default: ['Work', 'Health', 'Home'],
      help: 'Each one becomes an Area you can file projects and tasks under.',
      options: LIFE_AREAS.map((a) => ({ value: a, label: a })),
    },
    {
      id: 'priority', kind: 'choice_cards', title: 'How do you prioritise?', quick: false, skippable: true, default: 'p1p4',
      options: [
        { value: 'p1p4', label: 'Four priority levels', description: '1 is for today, 2 for this week, 3 for soon and 4 for whenever.' },
        { value: 'eisenhower', label: 'Urgent and important', description: 'Sort tasks by how urgent and how important they are: do now, schedule, hand off or drop.' },
        { value: 'top3', label: 'Top 3 per day', description: 'Pick the three things that would make today a success.' },
      ],
    },
    {
      id: 'hours', kind: 'recurrence', title: 'When do you work?', quick: false, skippable: true,
      default: { days: 'weekdays', start: '09:00', end: '17:30', focusStart: '09:00', focusEnd: '11:30', maxFocusBlocks: 2 },
      itemSchema: { days: 'enum(weekdays,everyday,custom)', start: 'time', end: 'time', focusStart: 'time', focusEnd: 'time', maxFocusBlocks: 'number' },
    },
    {
      id: 'calendar', kind: 'connect', title: 'Show Google Calendar on Home?', quick: false, skippable: true, default: { provider: 'none' },
      help: 'Read-only. Events are cached on this device; nothing is sent back.',
      options: [{ value: 'google', label: 'Connect Google Calendar' }, { value: 'none', label: 'Not now' }],
    },
    {
      id: 'rituals', kind: 'recurrence', title: 'Your planning rituals', quick: true, skippable: true,
      default: { daily: { rrule: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR', time: '08:30' }, shutdown: { rrule: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR', time: '17:30' }, weekly: { rrule: 'FREQ=WEEKLY;BYDAY=FR', time: '16:00' }, monthly: { rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', time: '09:00' } },
      itemSchema: { daily: 'recurrence', shutdown: 'recurrence', weekly: 'recurrence', monthly: 'recurrence' },
      why: 'A short daily plan and a weekly review keep the lists current.',
    },
    review(),
  ],
  templates: [
    // As in life-os.json (engine/manifests.test.ts holds them together). The "Urgent and important" board is a view
    // of Tasks, not an item of its own.
    tpl('today', 'dashboard', 'Tasks', { icon: 'lucide:kanban', note: 'Tasks and lists' }),
    tpl('method', 'page', 'How Tasks works', { icon: 'brain' }),
    tpl('weekly', 'page', 'Weekly review', { icon: 'repeat' }),
    tpl('tasks', 'database', 'Tasks', { icon: 'circle-check', note: 'Inbox, Due, Upcoming, Board, Someday, Waiting, Completed' }),
    tpl('projects', 'database', 'Lists', { icon: 'target' }),
    tpl('areas', 'database', 'Areas', { icon: 'compass' }),
    tpl('resources', 'database', 'Resources', { icon: 'library', when: 'answers.style == "para" or answers.style == "mix"' }),
    tpl('daily', 'database', 'Daily notes', { icon: 'notebook' }),
    // One recurring item per ritual, keyed and named as in life-os.json (the rituals step names them from these).
    tpl('daily_plan', 'recurring', 'Daily planning', { optional: true, count: 1, rrule: '${answers.rituals.daily.rrule}' }),
    tpl('shutdown', 'recurring', 'Shutdown', { optional: true, count: 1, rrule: '${answers.rituals.shutdown.rrule}' }),
    tpl('weekly_ritual', 'recurring', 'Weekly review', { optional: true, count: 1, rrule: '${answers.rituals.weekly.rrule}' }),
    tpl('monthly_reset', 'recurring', 'Monthly reset', { optional: true, count: 1, rrule: '${answers.rituals.monthly.rrule}' }),
  ],
  metrics: [
    { name: 'inbox_count', kind: 'rust', fn: 'lifeos.inbox_count', deps: ['tasks.task.status'] },
    { name: 'overdue_count', kind: 'rust', fn: 'lifeos.overdue_count', deps: ['tasks.task.due'] },
    { name: 'today_scheduled_min', kind: 'rust', fn: 'lifeos.today_scheduled_min', deps: ['tasks.task.scheduled', 'tasks.task.estimate'] },
    { name: 'projects_without_next', kind: 'rust', fn: 'lifeos.projects_without_next', deps: ['projects'] },
    { name: 'last_review_date', kind: 'rust', fn: 'lifeos.last_review_date', deps: [] },
    { name: 'done_7d', kind: 'rust', fn: 'lifeos.done_7d', deps: ['tasks.task.completed'] },
    { name: 'due_today', kind: 'rust', fn: 'lifeos.due_today', deps: ['tasks.task.due'] },
  ],
  advisor: [
    { id: 'overdue-5', when: 'metrics.overdue_count > 5', severity: 'warn', title: '{{metrics.overdue_count}} overdue tasks', body: 'Reschedule or drop the ones that no longer matter.', mathMetrics: ['overdue_count'], actions: [{ label: 'Review overdue', route: 'tab:tasks' }] },
    { id: 'overbooked', when: 'metrics.today_scheduled_min > metrics.working_min', severity: 'warn', title: 'Today is overbooked', body: 'You have scheduled {{metrics.today_scheduled_min}} minutes of tasks into {{metrics.working_min}} working minutes.', mathMetrics: ['today_scheduled_min', 'working_min'], actions: [{ label: 'Open tasks', route: 'tab:tasks' }] },
    { id: 'inbox-20', when: 'metrics.inbox_count > 20', severity: 'tip', title: '{{metrics.inbox_count}} items in Inbox', body: '', mathMetrics: ['inbox_count'], actions: [{ label: 'Process inbox', route: 'tab:tasks' }] },
    { id: 'project-no-next', when: 'metrics.projects_without_next > 0', severity: 'tip', title: '{{metrics.projects_without_next}} {{if(metrics.projects_without_next == 1, "list has", "lists have")}} no next task', body: '', mathMetrics: ['projects_without_next'], actions: [{ label: 'Open lists', route: 'tab:lists' }] },
    { id: 'review-missed', when: 'metrics.days_since_review > 8', severity: 'tip', title: 'Weekly review is due', body: 'It has been {{metrics.days_since_review}} days since your last review.', mathMetrics: ['last_review_date'], actions: [{ label: 'Start review', route: 'page:weekly' }] },
  ],
  checklist: [
    { id: 'capture5', label: 'Capture 5 tasks' },
    { id: 'inbox', label: 'Process your inbox' },
    { id: 'project', label: 'Create a list with a next action' },
    { id: 'review', label: 'Do your first weekly review' },
  ],
  migrations: [],
  sample: { generator: 'life_os', seed: 6 },
};

// ───────────────────────────────────────────────────────────────────────────── Habits (§16.7)

export const HABIT_LIBRARY: { value: string; label: string; description: string; icon: string }[] = [
  { value: 'sleep', label: 'Sleep 7–9 h', description: 'duration · daily', icon: 'moon' },
  { value: 'walk', label: 'Walk 8k steps', description: 'count · daily', icon: 'footprints' },
  { value: 'strength', label: 'Strength train', description: 'yes/no · 3× week', icon: 'dumbbell' },
  { value: 'water', label: 'Water', description: '8 glasses · daily', icon: 'droplet' },
  { value: 'read', label: 'Read 20 min', description: 'duration · daily', icon: 'book-open' },
  { value: 'meditate', label: 'Meditate', description: '10 min · daily', icon: 'flower-2' },
  { value: 'journal', label: 'Journal', description: 'yes/no · daily', icon: 'pen-line' },
  { value: 'nophone', label: 'No phone first hour', description: 'avoid · daily', icon: 'phone-off' },
  { value: 'inbox', label: 'Inbox zero', description: 'yes/no · weekdays', icon: 'inbox' },
  { value: 'language', label: 'Language practice', description: '15 min · daily', icon: 'languages' },
  { value: 'floss', label: 'Floss', description: 'yes/no · daily', icon: 'smile' },
  { value: 'budget', label: 'Budget check-in', description: 'yes/no · weekly', icon: 'piggy-bank' },
  { value: 'stretch', label: 'Stretch', description: '5 min · daily', icon: 'activity' },
];

const habits: LifeAppManifest = {
  id: 'habits',
  version: '1.0.0',
  title: 'Habits',
  tagline: 'Daily habits and streaks.',
  icon: 'heart-pulse',
  color: 'ruby',
  category: 'health',
  sensitivity: 'normal',
  estMinutes: 3,
  steps: [
    {
      id: 'pick', kind: 'list_builder', title: 'Which habits do you want to build?', quick: true, skippable: false,
      help: 'Start with two or three. Click a chip or add your own; open a habit to set its schedule, cue and two-minute version.',
      why: 'Small habits attached to existing routines stick better.',
      default: [
        { name: 'Read 20 min', type: 'duration', schedule: 'daily', target: 20, unit: 'min', twoMinute: 'Read one page', cue: 'After dinner', timeOfDay: 'evening' },
        { name: 'Walk 8k steps', type: 'count', schedule: 'daily', target: 8000, unit: 'steps', twoMinute: 'Walk around the block', cue: 'After lunch', timeOfDay: 'afternoon' },
      ],
      // As habits.json: a habit given a reminder time gets a daily reminder (no time, no reminder).
      itemSchema: { name: 'text', type: 'enum(yes_no,count,duration,quantity,avoid)', schedule: 'enum(daily,x_per_week,weekdays,every_n_days)', perWeek: 'number', everyN: 'number', target: 'number', unit: 'text', twoMinute: 'text', cue: 'text', timeOfDay: 'enum(morning,afternoon,evening,anytime)', reminder: 'time' },
      options: HABIT_LIBRARY.map(({ value, label, description }) => ({ value, label, description })),
    },
    { id: 'identity', kind: 'text', title: 'I’m becoming someone who…', quick: false, skippable: true, default: '' },
    {
      id: 'grace', kind: 'choice_cards', title: 'How strict should streaks be?', quick: true, skippable: false, default: 'never_miss_twice',
      options: [
        { value: 'strict', label: 'Strict', description: 'Any miss resets the streak.', icon: 'lock' },
        { value: 'never_miss_twice', label: 'Never miss twice', description: 'One miss is fine; two in a row resets.', icon: 'shield-check' },
        { value: 'skip_days', label: 'Skip days', description: 'Freeze days you plan to skip.', icon: 'snowflake' },
      ],
    },
    { id: 'review', kind: 'toggle', title: 'Weekly reflection', quick: false, skippable: true, default: true, help: 'A five-minute look back every Sunday.' },
    review(),
  ],
  templates: [
    // As in habits.json (engine/manifests.test.ts holds them together): a reminder for each habit given a time.
    tpl('dashboard', 'dashboard', 'Habits', { icon: 'lucide:heart-pulse', note: 'Heatmaps, streaks, weekly score' }),
    tpl('guide', 'page', 'How habits stick', { icon: 'puzzle' }),
    tpl('weekly', 'page', 'Weekly habit review', { icon: 'scan-face', when: 'answers.review' }),
    tpl('habits', 'database', 'Habits', { icon: 'sprout' }),
    tpl('log', 'database', 'Habit log', { icon: 'notebook' }),
    tpl('habit_reminders', 'reminder', 'Habit reminders', { optional: true }),
    tpl('weekly_ritual', 'recurring', 'Weekly habit review', { optional: true, count: 1, rrule: 'FREQ=WEEKLY;BYDAY=SU', when: 'answers.review' }),
  ],
  metrics: [
    { name: 'active_count', kind: 'rust', fn: 'habits.active_count', deps: ['habits'] },
    { name: 'today_done_pct', kind: 'rust', fn: 'habits.today_done_pct', deps: ['log'] },
    { name: 'best_streak', kind: 'rust', fn: 'habits.best_streak', deps: ['log'] },
    { name: 'rate_30d_avg', kind: 'rust', fn: 'habits.rate_30d_avg', deps: ['log'] },
  ],
  advisor: [
    { id: 'dont-miss-twice', when: 'metrics.missed_yesterday > 0', severity: 'tip', title: '{{metrics.missed_yesterday_names}} missed yesterday', body: '', mathMetrics: ['missed_yesterday'], actions: [{ label: 'Check in', route: 'tab:checkin' }] },
    { id: 'make-smaller', when: 'metrics.struggling_count > 0', severity: 'tip', title: '{{metrics.struggling_name}}: under 40% for 3 weeks', body: 'A smaller target may stick better.', mathMetrics: ['rate_30d_avg'], actions: [{ label: 'Edit habit', route: 'db:habits' }] },
    { id: 'level-up', when: 'metrics.thriving_count > 0', severity: 'info', title: '{{metrics.thriving_name}}: 90% for 21 days', body: '', mathMetrics: ['best_streak'], actions: [{ label: 'Raise the target', route: 'db:habits' }] },
    { id: 'too-many', when: 'metrics.recent_started > 6', severity: 'tip', title: '{{metrics.recent_started}} habits started in 2 weeks', body: 'New habits stick better one at a time.', mathMetrics: ['active_count'], actions: [] },
  ],
  checklist: [
    { id: 'checkin', label: 'Check in today' },
    { id: 'streak3', label: 'Hit a 3-day streak' },
    { id: 'reflect', label: 'Do a weekly reflection' },
  ],
  migrations: [],
  sample: { generator: 'habits', seed: 42 },
};

export const MANIFESTS: LifeAppManifest[] = [moneyHq, portfolio, taxOrganizer, spreadsheetStudio, lifeOs, habits];

export function manifestById(id: string): LifeAppManifest | undefined {
  return MANIFESTS.find((m) => m.id === id);
}
