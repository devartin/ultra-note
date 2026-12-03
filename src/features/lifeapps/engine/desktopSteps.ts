/**
 * The desktop manifests (crates/emp-store/lifeapps/*.json, §16.2) as the browser preview reads them, so it behaves as
 * the desktop app does: the wizard steps of Tasks (life-os), Taxes, Investments and Habits are imported from the JSON
 * itself (the same questions in the same answer shapes; only `steps` is taken, the rest of each manifest stays out of
 * the bundle), and every app's database seed rows (`ROW_SEEDS`: key, list and condition, which "What gets created"
 * counts as Rust's `count_for` does) are mirrored below. engine/manifests.test.ts holds them equal to the JSON.
 */
import type { Step } from '@/backend/types';
import { steps as habitsSteps } from '../../../../crates/emp-store/lifeapps/habits.json';
import { steps as lifeOsSteps } from '../../../../crates/emp-store/lifeapps/life-os.json';
import { steps as portfolioSteps } from '../../../../crates/emp-store/lifeapps/portfolio.json';
import { steps as taxOrganizerSteps } from '../../../../crates/emp-store/lifeapps/tax-organizer.json';

/** crates/emp-store/lifeapps/life-os.json `steps`. */
export const LIFE_OS_STEPS = lifeOsSteps as unknown as Step[];
/** crates/emp-store/lifeapps/tax-organizer.json `steps`. */
export const TAX_ORGANIZER_STEPS = taxOrganizerSteps as unknown as Step[];
/** crates/emp-store/lifeapps/portfolio.json `steps`. */
export const PORTFOLIO_STEPS = portfolioSteps as unknown as Step[];
/** crates/emp-store/lifeapps/habits.json `steps`. */
export const HABITS_STEPS = habitsSteps as unknown as Step[];

/** A database seed row: its key (rows with the same key are made once), the list it repeats over and its condition. */
export interface RowSeed {
 key: string;
 forEach?: string;
 when?: string;
}

/** Each app's database seed rows by template key (crates/emp-store/lifeapps/*.json `spec.rows`, without values). */
export const ROW_SEEDS: Record<string, Record<string, RowSeed[]>> = {
 "life-os": {
  "areas": [
   {
    "key": "work",
    "when": "answers.areas_work"
   },
   {
    "key": "health",
    "when": "answers.areas_health"
   },
   {
    "key": "money",
    "when": "answers.areas_money"
   },
   {
    "key": "home",
    "when": "answers.areas_home"
   },
   {
    "key": "relationships",
    "when": "answers.areas_relationships"
   },
   {
    "key": "learning",
    "when": "answers.areas_learning"
   },
   {
    "key": "fun",
    "when": "answers.areas_fun"
   },
   {
    "key": "side_project",
    "when": "answers.areas_side_project"
   },
   {
    "key": "family",
    "when": "answers.areas_family"
   },
   {
    "key": "community",
    "when": "answers.areas_community"
   }
  ]
 },
 "money-hq": {
  "accounts": [
   {
    "key": "${item.name}",
    "forEach": "answers.accounts"
   }
  ],
  "categories": [
   {
    "key": "Paycheck"
   },
   {
    "key": "Other income"
   },
   {
    "key": "Rent / Mortgage"
   },
   {
    "key": "Utilities"
   },
   {
    "key": "Phone"
   },
   {
    "key": "Internet"
   },
   {
    "key": "Insurance"
   },
   {
    "key": "Groceries"
   },
   {
    "key": "Transportation"
   },
   {
    "key": "Medical"
   },
   {
    "key": "Childcare",
    "when": "answers.household_dependents > 0"
   },
   {
    "key": "Dining out"
   },
   {
    "key": "Coffee"
   },
   {
    "key": "Entertainment"
   },
   {
    "key": "Shopping"
   },
   {
    "key": "Subscriptions"
   },
   {
    "key": "Personal care"
   },
   {
    "key": "Travel"
   },
   {
    "key": "Gifts & holidays"
   },
   {
    "key": "Emergency fund"
   },
   {
    "key": "Debt payments"
   },
   {
    "key": "Investing"
   },
   {
    "key": "Car replacement"
   },
   {
    "key": "Home repair"
   },
   {
    "key": "Taxes"
   },
   {
    "key": "Shared",
    "when": "answers.household_mode == \"partner_split\" or answers.household_mode == \"partner_joint\""
   }
  ],
  "recurring": [
   {
    "key": "bill:${item.name}",
    "forEach": "answers.bills"
   },
   {
    "key": "income:${item.name}",
    "forEach": "answers.income.items",
    "when": "${item.amount} > 0"
   }
  ],
  "goals": [
   {
    "key": "emergency"
   },
   {
    "key": "${item.name}",
    "forEach": "answers.goals"
   }
  ]
 },
 "tax-organizer": {
  "documents": [
   {
    "key": "${item.key}",
    "forEach": "pack.selectedDocuments"
   },
   {
    "key": "generic:W-2",
    "when": "not pack.id and answers.income_employment"
   },
   {
    "key": "generic:1099-INT",
    "when": "not pack.id and answers.income_interest"
   },
   {
    "key": "generic:1099-DIV",
    "when": "not pack.id and answers.income_dividends"
   },
   {
    "key": "generic:1099-B",
    "when": "not pack.id and (answers.income_brokerage or answers.income_crypto)"
   },
   {
    "key": "generic:1099-NEC",
    "when": "not pack.id and answers.income_self_employment"
   },
   {
    "key": "generic:1099-K",
    "when": "not pack.id and answers.income_self_employment"
   },
   {
    "key": "generic:1098",
    "when": "not pack.id and answers.events_bought_home"
   },
   {
    "key": "generic:1098-T",
    "when": "not pack.id and answers.events_education"
   },
   {
    "key": "generic:1099-R",
    "when": "not pack.id and answers.income_retirement"
   },
   {
    "key": "generic:SSA-1099",
    "when": "not pack.id and answers.income_social_security"
   },
   {
    "key": "generic:1099-G",
    "when": "not pack.id and (answers.income_unemployment or answers.events_job_loss)"
   },
   {
    "key": "generic:Schedule K-1",
    "when": "not pack.id and answers.income_k1"
   },
   {
    "key": "prior-return"
   }
  ],
  "estimates": [
   {
    "key": "${item.id}",
    "forEach": "pack.estimatedPeriods",
    "when": "answers.income_self_employment or answers.payments_expectestimated"
   },
   {
    "key": "generic:Q1",
    "when": "not pack.id and (answers.income_self_employment or answers.payments_expectestimated)"
   },
   {
    "key": "generic:Q2",
    "when": "not pack.id and (answers.income_self_employment or answers.payments_expectestimated)"
   },
   {
    "key": "generic:Q3",
    "when": "not pack.id and (answers.income_self_employment or answers.payments_expectestimated)"
   },
   {
    "key": "generic:Q4",
    "when": "not pack.id and (answers.income_self_employment or answers.payments_expectestimated)"
   }
  ],
  "deadlines": [
   {
    "key": "${item.name}",
    "forEach": "pack.deadlines"
   },
   {
    "key": "generic:return",
    "when": "not pack.id"
   }
  ]
 },
 "portfolio": {
  "inv_accounts": [
   {
    "key": "${item.name}",
    "forEach": "answers.accounts"
   }
  ],
  "targets": [
   {
    "key": "three_fund:us_equity",
    "when": "answers.targets_preset == \"three_fund\""
   },
   {
    "key": "three_fund:intl_developed",
    "when": "answers.targets_preset == \"three_fund\""
   },
   {
    "key": "three_fund:bonds",
    "when": "answers.targets_preset == \"three_fund\""
   },
   {
    "key": "sixty_forty:us_equity",
    "when": "answers.targets_preset == \"sixty_forty\""
   },
   {
    "key": "sixty_forty:intl_developed",
    "when": "answers.targets_preset == \"sixty_forty\""
   },
   {
    "key": "sixty_forty:bonds",
    "when": "answers.targets_preset == \"sixty_forty\""
   },
   {
    "key": "all_equity:us_equity",
    "when": "answers.targets_preset == \"all_equity\""
   },
   {
    "key": "all_equity:intl_developed",
    "when": "answers.targets_preset == \"all_equity\""
   },
   {
    "key": "all_equity:emerging",
    "when": "answers.targets_preset == \"all_equity\""
   },
   {
    "key": "age:us",
    "when": "answers.targets_preset == \"age_based\""
   },
   {
    "key": "age:intl",
    "when": "answers.targets_preset == \"age_based\""
   },
   {
    "key": "age:bonds",
    "when": "answers.targets_preset == \"age_based\""
   },
   {
    "key": "custom:${item.class}",
    "forEach": "answers.targets.custom",
    "when": "answers.targets_preset == \"custom\""
   }
  ],
  "watchlist": [
   {
    "key": "${item.ticker}",
    "forEach": "answers.watchlist"
   }
  ]
 },
 "habits": {
  "habits": [
   {
    "key": "${item.name}",
    "forEach": "answers.pick"
   }
  ]
 }
};
