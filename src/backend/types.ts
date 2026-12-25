/**
 * EMP IPC types — hand-transcribed from SPEC §11.2 / §11.3 (plus the §15.6 tax and §16.1 life-app shapes
 * that §11.3 references). Rust DTOs use `#[serde(rename_all = "camelCase")]` and MUST match these shapes.
 *
 * Naming: shared/named types keep their SPEC names. Inline request/response shapes from §11.3 get a
 * `<Thing>Req` / `<Thing>Result` name here when other modules are likely to reference them. Every
 * command's exact request/response pair is available through `Req<'cmd'>` / `Res<'cmd'>` in `contract.ts`.
 */

// ───────────────────────────────────────────────────────────────────────────── §11.2 shared

export type Id = string;
export type Ts = number;
export type Rev = number;
export type SortKey = string;

export type ErrorCode =
  | 'LOCKED' | 'BAD_PASSWORD' | 'RATE_LIMITED' | 'REAUTH_REQUIRED' | 'NOT_FOUND' | 'CONFLICT' | 'INVALID' | 'CRYPTO'
  | 'INTEGRITY' | 'IO' | 'NETWORK' | 'OFFLINE' | 'AUTH_REQUIRED' | 'PROVIDER' | 'QUOTA' | 'CANCELLED' | 'UNSUPPORTED'
  | 'SCHEMA_TOO_NEW' | 'TOO_LARGE' | 'INTERNAL';

export interface ApiErrorDetails {
  field?: string;
  retryAfterMs?: number;
  currentRev?: Rev;
  correlationId?: string;
}

/** Wire shape of every rejected command. At runtime the facade rejects with `BackendError` (see errors.ts). */
export interface ApiError {
  code: ErrorCode;
  message: string;
  details?: ApiErrorDetails;
}

export type JobEvent<R = unknown> =
  | { kind: 'progress'; done: number; total: number; label?: string }
  | { kind: 'done'; result: R }
  | { kind: 'error'; error: ApiError };

export interface JobRef {
  jobId: Id;
}

export type Channel<T> = import('@tauri-apps/api/core').Channel<T>;

export type BlockColor = 'gray' | 'brown' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink' | 'red';
export type Icon =
  | { t: 'emoji'; v: string }
  | { t: 'lucide'; v: string; color?: BlockColor | 'accent' }
  | { t: 'asset'; assetId: Id };
export type CoverGradient = 'aurora' | 'dusk' | 'mint' | 'sand' | 'slate' | 'rose';
export type Cover = { t: 'gradient'; v: CoverGradient } | { t: 'asset'; assetId: Id; posY: number /* 0..1 */ };
export type PageKind = 'doc' | 'database' | 'sheet' | 'app' | 'dashboard';
export type PageFont = 'sans' | 'serif' | 'mono';

export interface PageFlags {
  fullWidth?: boolean;
  smallText?: boolean;
  font?: PageFont;
  locked?: boolean;
  template?: boolean;
  inline?: boolean;
  /** A project: a doc page whose children are its contents (Ultranote 1.0 brief §2.2). Absent means not a project. */
  project?: boolean;
}

export interface PageMeta {
  id: Id;
  workspaceId: Id;
  parentId: Id | null;
  kind: PageKind;
  sortKey: SortKey;
  title: string;
  icon?: Icon;
  cover?: Cover;
  createdAt: Ts;
  updatedAt: Ts;
  deletedAt?: Ts;
  rev: Rev;
  flags: PageFlags;
  appInstanceId?: Id;
  hasChildren: boolean;
}

export interface TipTapMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface TipTapNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TipTapNode[];
  marks?: TipTapMark[];
  text?: string;
}

export interface TipTapDoc {
  type: 'doc';
  attrs: { schemaVersion: number };
  content: TipTapNode[];
}

export type RichTextMarkType =
  | 'bold' | 'italic' | 'underline' | 'strike' | 'code' | 'link' | 'mention' | 'textColor' | 'highlight';
export type RichText = { text: string; marks?: { type: RichTextMarkType; attrs?: Record<string, unknown> }[] }[];

export type Money = { amount: string; currency: string };
/** start/end: 'YYYY-MM-DD' if !time else RFC3339 */
export type DateValue = { start: string; end?: string; time: boolean; tz?: string };

/** Inclusive, 0-based. */
export interface Rect {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

export interface FileGrant {
  grantId: Id;
  displayName: string;
  size: number;
  /** A folder (chosen in the folder dialog, or dropped). */
  folder?: true;
}

/** 'AAPL:XNAS', 'VOD:XLON', 'BTC:CRYPTO', 'EURUSD:FX' */
export type SymbolKey = string;

export interface InsightMath {
  label: string;
  value: string;
  source?: string;
}

export interface Insight {
  id: string;
  appInstanceId: Id;
  ruleId: string;
  severity: 'info' | 'tip' | 'warn' | 'critical';
  title: string;
  body: string;
  math?: InsightMath[];
  actions: { label: string; route: Route }[];
  mutedUntil?: Ts;
}

export type Route =
  | { t: 'page'; id: Id; blockId?: string }
  | { t: 'row'; id: Id }
  | { t: 'db'; id: Id; viewId?: Id }
  | { t: 'sheet'; id: Id; sheetId?: Id }
  | { t: 'app'; instanceId: Id; tab?: string }
  | { t: 'home' }
  | { t: 'today' }
  | { t: 'markets'; symbol?: SymbolKey }
  | { t: 'settings'; section: string }
  | { t: 'trash' }
  | { t: 'lifeapps'; appId?: string }
  | { t: 'lock' }
  | { t: 'onboarding' };

/** File-dialog filter, shared by file_pick / file_save_grant. */
export interface FileFilter {
  name: string;
  extensions: string[];
}

// ───────────────────────────────────────────────────────────────────────────── App, windows, network

export type Platform = 'macos' | 'windows' | 'linux' | 'ios';
export type AppFeature = 'reduced-transparency' | 'vibrancy' | 'mica' | 'keychain' | 'biometrics' | 'eyedropper';

export interface AppInfo {
  version: string;
  commit: string;
  platform: Platform;
  arch: string;
  webview: string;
  features: AppFeature[];
}

export interface UpdateCheck {
  available: boolean;
  /** The running version. */
  current: string;
  /** Latest published version (no leading `v`); absent when nothing is published. */
  version?: string;
  /** Release notes excerpt (Markdown), only when an update is available. */
  notes?: string;
  /** Release page on github.com. */
  url?: string;
}

export type FilePickPurpose = 'import' | 'attach' | 'restore' | 'image';
export type FileSavePurpose = 'export' | 'backup';

export interface NetworkLogEntry {
  at: Ts;
  connector: string;
  method: string;
  host: string;
  path: string;
  status: number;
  bytes: number;
}

// ───────────────────────────────────────────────────────────────────────────── Vault and security

export interface AutoLock {
  idleMinutes: number | null;
  onSleep: boolean;
  onScreenLock: boolean;
  onBlurMinutes: number | null;
  maxSessionHours: number | null;
}

export interface KdfInfo {
  mKiB: number;
  t: number;
  p: number;
  estMs: number;
  belowStandard: boolean;
}

export interface VaultStatus {
  /** `unavailable`: a workspace is on this computer but did not open; `openError` says why. */
  state: 'uninitialized' | 'locked' | 'unlocked' | 'unavailable';
  openError?: string;
  /** The lost device key was replaced at start: saved API keys and sign-ins have to be added again. */
  keyReplaced?: boolean;
  encrypted: boolean;
  vaultId?: string;
  kdf?: KdfInfo;
  recoveryConfirmed: boolean;
  autoLock: AutoLock;
  failedAttempts: number;
  retryAfterMs: number;
  schemaVersion: number;
  pendingMigrations: number;
  keychainAvailable: boolean;
  integrity: 'ok' | 'warning' | 'unchecked';
  reauthValidUntil?: Ts;
}

export interface VaultOpenOptions {
  snapshots: SnapshotInfo[];
  vaults: VaultDirInfo[];
}

export type VaultProfile = 'standard' | 'high';
export type LockReason = 'manual' | 'idle' | 'sleep' | 'screen' | 'blur' | 'session_max' | 'panic';

export interface VaultCreateResult {
  status: VaultStatus;
  recoveryWords?: string[];
}

export interface KdfBenchmark {
  mKiB: number;
  t: number;
  p: number;
  ms: number;
}

export interface IntegrityReport {
  ok: boolean;
  damaged: { table: string; id: string }[];
  msetMismatch: boolean;
}

export type SecurityEvent =
  | 'unlock_ok' | 'unlock_fail' | 'lock' | 'pw_change' | 'recovery_regen' | 'recovery_unlock' | 'enc_on' | 'enc_off'
  | 'export_plain' | 'backup_create' | 'backup_restore' | 'integrity_fail' | 'reseal' | 'secret_reveal'
  | 'integration_connect';

export interface SecurityLogEntry {
  at: Ts;
  event: SecurityEvent | string;
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  crackTime: string;
  warning?: string;
  suggestions: string[];
  common: boolean;
  /** zxcvbn's guesses estimate as log10; `crackTime` is this at 10^6 guesses a second (fix round 1, walk-enc#9). */
  guessesLog10?: number;
}

export interface GeneratedPassphrase {
  passphrase: string;
  bits: number;
}

// ───────────────────────────────────────────────────────────────────────────── Secrets

export type SecretKind = 'api_key' | 'oauth' | 'client' | 'field';

export interface SecretInfo {
  id: Id;
  provider: string;
  label: string;
  kind: SecretKind;
  last4?: string;
  createdAt: Ts;
  lastUsedAt?: Ts;
}

// ───────────────────────────────────────────────────────────────────────────── Settings and kv

export type ThemeSetting = 'system' | 'light' | 'dark' | 'midnight';
export type ResolvedTheme = 'light' | 'dark' | 'midnight';
export type Accent = 'iris' | 'ocean' | 'jade' | 'amber' | 'ruby' | 'orchid' | 'graphite';
export type Density = 'comfortable' | 'compact';
export type TextSize = 's' | 'm' | 'l' | 'xl';
export type MotionSetting = 'system' | 'reduced' | 'full';
export type EffectsSetting = 'auto' | 'full' | 'reduced';
export type NumberColors = 'standard' | 'cvd' | 'eastasian' | 'mono';

export interface DeviceSettings {
  theme: ThemeSetting;
  accent: Accent;
  density: Density;
  textSize: TextSize;
  motion: MotionSetting;
  effects: EffectsSetting;
  contrast: 'system' | 'more';
  numberColors: NumberColors;
  readableFont: boolean;
  letterSpacing: boolean;
  updates: 'off' | 'check';
  language: string;
}

export interface SnapshotSettings {
  enabled: boolean;
  folderGrantLabel?: string;
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
}

export interface VaultSettings {
  profileName: string;
  baseCurrency: string;
  locale: string;
  timezone: string;
  weekStart: 0 | 1 | 6;
  dateFormat: 'full' | 'mdy' | 'dmy' | 'ymd';
  clock: 12 | 24;
  spellcheck: boolean;
  typography: boolean;
  markdownShortcuts: boolean;
  stripImageLocation: boolean;
  remoteImages: 'ask' | 'allow' | 'block';
  trashRetentionDays: number;
  hideNumbersOnLaunch: boolean;
  blurWhenInactive: boolean;
  clipboardClearSeconds: number;
  celebrations: boolean;
  startPage: 'home' | 'last' | Id;
  snapshots: SnapshotSettings;
  marketProviders: { order: string[]; refreshSeconds: number };
  offline: boolean;
}

export interface SettingsBundle {
  device: DeviceSettings;
  vault?: VaultSettings;
}

export type KvNamespace = `ui.${string}`;

/** `settings_detect_region` result (1.0 brief §2.4–2.5). */
export interface RegionInfo {
  locale: string;
  timezone: string;
  weekStart: 0 | 1 | 6;
  clock: 12 | 24;
  dateFormat: 'full' | 'mdy' | 'dmy' | 'ymd';
  currency?: string;
  /** This call saved the values into the vault settings. */
  applied: boolean;
}

// ───────────────────────────────────────────────────────────────────────────── Backup, import, export

export interface SnapshotInfo {
  id: string;
  at: Ts;
  bytes: number;
  schemaVersion: number;
  /** `earlier`: a folder chosen before the current one (still listed and restorable; never pruned). */
  location: 'local' | 'folder' | 'earlier';
}

/** `backup_vaults` entry (1.0): a workspace (vault directory) on this computer, described without opening it. */
export interface VaultDirInfo {
  dir: string;
  /** The one open now. */
  current: boolean;
  encrypted: boolean;
  /** `YYYY-MM-DD` it was first created (a restore keeps the original's). */
  createdDay: string | null;
  /** Restored from a backup at this time. */
  restoredAt: Ts | null;
  /** Last change on disk. */
  modifiedAt: Ts | null;
}

/** `snapshot_status` (1.0): what Settings › Backups needs beyond the vault settings. */
export interface SnapshotStatus {
  encrypted: boolean;
  /** Unencrypted workspace with a backup password: automatic snapshots can run. */
  backupPasswordSet: boolean;
  /** Snapshots will run: enabled, and encrypted or with a backup password. */
  automatic: boolean;
  /** Where new snapshots are written. */
  folderPath: string;
  /** A folder the user chose (false: Ultranote's data folder). */
  customFolder: boolean;
  /** The chosen folder can't be reached right now; snapshots go to the data folder until it is back. */
  folderUnavailable: boolean;
}

export type ImportKind =
  | 'markdown' | 'document' | 'markdown_folder' | 'notion_zip' | 'csv' | 'xlsx' | 'ofx' | 'qfx' | 'qif' | 'ics' | 'empbackup' | 'unknown';

export interface ImportDetectResult {
  kind: ImportKind;
  details: Record<string, unknown>;
}

export interface NotionImportResult {
  pages: number;
  databases: number;
  rows: number;
  assets: number;
  unresolved: { title: string; ref: string }[];
  warnings: string[];
}

export type ExportFormat = 'markdown' | 'json' | 'pdf';

// ───────────────────────────────────────────────────────────────────────────── Workspaces

export interface WorkspaceDefaults {
  font: PageFont;
  fullWidth: boolean;
  smallText: boolean;
}

export interface Workspace {
  id: Id;
  name: string;
  icon?: Icon;
  favorites: Id[];
  defaults: WorkspaceDefaults;
  /** The person's own template a new daily note starts from (the built-in layout without one). */
  dailyTemplateId?: Id;
}

export interface WorkspaceOpenResult {
  workspace: Workspace;
  pages: PageMeta[];
  recents: Id[];
  lastRoute?: Route;
  lifeapps: LifeAppInstance[];
  /** When each recent page was last opened (fix1; pages opened before this was recorded have none). */
  recentAt?: Record<Id, Ts>;
}

// ───────────────────────────────────────────────────────────────────────────── Pages and docs

export interface Breadcrumb {
  id: Id;
  title: string;
  icon?: Icon;
}

export interface PageGetResult {
  meta: PageMeta;
  doc: TipTapDoc | null;
  docRev: Rev;
  breadcrumbs: Breadcrumb[];
}

export interface PageMetaPatch {
  title?: string;
  icon?: Icon | null;
  cover?: Cover | null;
  flags?: Partial<PageFlags>;
}

export interface Backlink {
  sourceId: Id;
  sourceTitle: string;
  sourceIcon?: Icon;
  blockId?: string;
  snippet: string;
  /** `row`: the link is in the note of a database row (`sourceId` is the row). */
  sourceKind?: "row";
  /** Rows: the database and the pages above it, root first. */
  sourcePath?: string[];
}

export interface OutlineItem {
  blockId: string;
  level: 1 | 2 | 3;
  text: string;
}

/** One line of Trash that stands for rows of a database: one row with the parts that went inside it, or many deleted in one go. */
export interface TrashedRows {
  /** Every row it brings back, in the order they stood in. */
  ids: Id[];
  /** How many rows went (parts of a split and sub-tasks are not counted). */
  count: number;
  /** The row's title; the database's when the line stands for many rows. */
  title: string;
  icon?: Icon;
  databaseId: Id;
  databaseTitle: string;
  databaseIcon?: Icon;
  appInstanceId?: Id;
  deletedAt: number;
}
export interface TemplateInfo {
  id: string;
  title: string;
  icon?: Icon;
  builtin: boolean;
  category: string;
  kind: PageKind;
}

// ───────────────────────────────────────────────────────────────────────────── Versions

export type VersionTargetKind = 'page_doc' | 'db_row' | 'db_schema' | 'sheet' | 'workbook';
export type VersionReason = 'auto' | 'manual' | 'pre_restore' | 'pre_import' | 'pre_bulk' | 'pre_migration' | 'pre_lifeapp';

export interface VersionMeta {
  id: Id;
  createdAt: Ts;
  reason: VersionReason | string;
  label?: string;
  size: number;
}

// ───────────────────────────────────────────────────────────────────────────── Databases

export type PropType =
  | 'title' | 'text' | 'number' | 'money' | 'select' | 'multi_select' | 'status' | 'date' | 'checkbox' | 'url' | 'email'
  | 'phone' | 'files' | 'relation' | 'rollup' | 'formula' | 'created_time' | 'updated_time' | 'unique_id' | 'rating'
  | 'progress' | 'ticker' | 'recurrence' | 'secret' | 'computed';

export interface RecurrenceValue {
  rrule: string;
  dtstart: string;
  tz?: string;
  mode: 'schedule' | 'completion';
}

export type ComputedKind = 'number' | 'money' | 'text' | 'bool' | 'date' | 'list' | 'error';

export type CellValue =
  | { t: 'text'; v: RichText }
  | { t: 'number'; v: number | null }
  | { t: 'money'; v: string | null; cur: string }
  | { t: 'select' | 'status'; v: Id | null }
  | { t: 'multi'; v: Id[] }
  | { t: 'date'; v: DateValue | null }
  | { t: 'check'; v: boolean }
  | { t: 'url' | 'email' | 'phone'; v: string | null }
  | { t: 'files'; v: { assetId: Id; name: string }[] }
  | { t: 'relation'; v: Id[] }
  | { t: 'uid'; v: string }
  | { t: 'rating' | 'progress'; v: number | null }
  | { t: 'ticker'; v: SymbolKey | null }
  | { t: 'recurrence'; v: RecurrenceValue | null }
  | { t: 'secret'; v: { masked: string } | null }
  | { t: 'computed'; v: { kind: ComputedKind; value: unknown; display: string } }
  | { t: 'ts'; v: Ts };

export interface Property {
  id: Id;
  name: string;
  type: PropType;
  config: Record<string, unknown>;
  role?: string;
  hidden: boolean;
  sortKey: SortKey;
  description?: string;
}

export type FilterOp =
  | 'eq' | 'neq' | 'contains' | 'not_contains' | 'starts_with' | 'ends_with' | 'empty' | 'not_empty' | 'gt' | 'gte' | 'lt'
  | 'lte' | 'between' | 'any_of' | 'none_of' | 'all_of' | 'group_eq' | 'before' | 'after' | 'on_or_before'
  | 'on_or_after' | 'within' | 'checked' | 'unchecked';

export type Filter =
  | { and: Filter[] }
  | { or: Filter[] }
  | { prop: Id | '$created' | '$updated'; op: FilterOp; value?: unknown };

export type Sort = { prop: Id | '$created' | '$updated' | '$manual'; dir: 'asc' | 'desc' };

export type GroupBy = {
  prop: Id;
  dateBucket?: 'relative' | 'day' | 'week' | 'month' | 'year';
  byStatusGroup?: boolean;
  hideEmpty?: boolean;
  order?: string[];
};

export type Layout = 'table' | 'board' | 'list' | 'gallery' | 'calendar' | 'chart';

export type AggFn =
  | 'count' | 'count_values' | 'count_unique' | 'empty' | 'not_empty' | 'pct_empty' | 'pct_not_empty' | 'sum' | 'avg'
  | 'median' | 'min' | 'max' | 'range' | 'earliest' | 'latest' | 'checked' | 'unchecked' | 'pct_checked';

export type ChartType =
  | 'bar' | 'hbar' | 'line' | 'area' | 'stacked_area' | 'donut' | 'combo' | 'waterfall' | 'sankey' | 'treemap' | 'heatmap';

export interface ChartSpec {
  type: ChartType;
  x: { prop: Id | '$created'; bucket?: 'day' | 'week' | 'month' | 'quarter' | 'year' };
  y: { agg: AggFn; prop?: Id; as?: 'bar' | 'line' }[];
  series?: { prop: Id };
  stacked?: boolean;
  cumulative?: boolean;
  labels?: boolean;
  smooth?: boolean;
  omitZero?: boolean;
  colors?: 'auto' | 'gainloss';
}

export interface CardSettings {
  preview: 'none' | 'cover' | 'content' | Id;
  size: 's' | 'm' | 'l';
  fit: boolean;
}

export interface View {
  id: Id;
  name: string;
  icon?: string;
  layout: Layout;
  filter?: Filter;
  sorts: Sort[];
  groupBy?: GroupBy;
  visibleProps: Id[];
  propWidths: Record<Id, number>;
  wrap: Record<Id, boolean>;
  card?: CardSettings;
  calendar?: { dateProp: Id; showWeekends: boolean };
  chart?: ChartSpec;
  footerAggs: Record<Id, AggFn>;
  collapsedGroups: string[];
  openIn: 'side_peek' | 'full_page';
  sortKey: SortKey;
}

export interface RowTemplate {
  id: Id;
  name: string;
  icon?: Icon;
  /** CellValue, or a string token such as '@today'. */
  values: Record<Id, CellValue | string>;
  doc?: TipTapDoc;
}

export interface DbInfo {
  id: Id;
  title: string;
  icon?: Icon;
  description?: RichText;
  primaryPropId: Id;
  schemaRev: Rev;
  dataRev: Rev;
  templates: RowTemplate[];
  defaultTemplateId?: Id;
  hideEmptyProps: boolean;
  roles: Record<string, Id>;
  appInstanceId?: Id;
}

export interface DbSchema {
  database: DbInfo;
  properties: Property[];
  views: View[];
}

export interface RowDTO {
  id: Id;
  rev: Rev;
  sortKey: SortKey;
  createdAt: Ts;
  updatedAt: Ts;
  values: Record<Id, CellValue>;
  hasBody: boolean;
  icon?: Icon;
  sample?: boolean;
}

export interface SelectOptionInput {
  id?: Id;
  name: string;
  color: BlockColor;
  group?: 'todo' | 'in_progress' | 'complete';
}

export interface DbQueryOverride {
  filter?: Filter;
  sorts?: Sort[];
  groupBy?: GroupBy | null;
  search?: string;
}

export interface DbQueryReq {
  databaseId: Id;
  viewId?: Id;
  override?: DbQueryOverride;
  window: { offset: number; limit: number };
  group?: string;
  props?: Id[];
  knownQueryRev?: string;
  reqId: number;
}

export interface DbQueryGroup {
  key: string;
  label: string;
  color?: BlockColor;
  count: number;
  aggs: Record<Id, string>;
}

export type DbQueryResult =
  | { reqId: number; notModified: true }
  | {
      reqId: number;
      queryRev: string;
      total: number;
      rows: RowDTO[];
      groups?: DbQueryGroup[];
      aggs: Record<Id, string>;
      tookMs: number;
    };

export interface ChartData {
  x: (string | number)[];
  series: { key: string; label: string; color?: string; values: (number | null)[] }[];
  currency?: string;
  links?: { source: number; target: number; value: number }[];
}

export interface DbRowGetResult {
  row: RowDTO;
  doc: TipTapDoc | null;
  docRev: Rev;
  databaseId: Id;
  prevId?: Id;
  nextId?: Id;
  /** When it was deleted: the row is in Trash (`db_rows_restore` brings it back). */
  deletedAt?: Ts;
}

export interface FormulaCheckResult {
  ok: boolean;
  type?: string;
  error?: { message: string; from: number; to: number };
  preview: string[];
}

export interface DbImportPreview {
  columns: { name: string; inferred: PropType; sample: string[] }[];
  rows: number;
  delimiter: string;
  encoding: string;
  sheets?: string[];
  /** With `match`: property → rows of the file that are there already (properties without any are left out). */
  matches?: Record<Id, number>;
}

export type DbImportTarget =
  /** `matchBy`: rows that show the same value in this property are updated instead of added. */
  | { databaseId: Id; mapping: Record<string, Id | 'new' | 'skip'>; matchBy?: Id }
  | { workspaceId: Id; parentId: Id | null; title: string };

// ───────────────────────────────────────────────────────────────────────────── Sheets

export interface SheetMeta {
  id: Id;
  name: string;
  color?: BlockColor;
  hidden: boolean;
  frozen: { rows: number; cols: number };
  maxRow: number;
  maxCol: number;
  sortKey: SortKey;
}

/** Column-oriented cell batch. k: 0 empty, 1 num, 2 text, 3 bool, 4 err, 5 pending. f: 1 formula, 2 spill child. */
export interface PackedCells {
  r: number[];
  c: number[];
  d: string[];
  k: number[];
  f: number[];
  s: number[];
}

export type BorderStyle = { style: 'thin' | 'medium' | 'thick' | 'dashed'; color: string };

export interface CellStyle {
  font?: { b?: boolean; i?: boolean; u?: boolean; s?: boolean; color?: string; size?: number };
  fill?: string;
  align?: { h?: 'left' | 'center' | 'right'; v?: 'top' | 'middle' | 'bottom'; wrap?: boolean };
  numFmt?: string;
  border?: Partial<Record<'t' | 'r' | 'b' | 'l', BorderStyle>>;
  role?: 'input' | 'output' | 'check';
}

export type CondFormatRule = {
  id?: Id;
  rect: Rect;
  kind: 'cell' | 'formula' | 'data_bar' | 'color_scale';
  op?: 'gt' | 'lt' | 'between' | 'eq' | 'text_contains';
  values?: string[];
  formula?: string;
  styleId?: number;
  colors?: string[];
};

/** A dropdown list on a block of cells: `values`, or the cells in `range` ("Lists!$A$2:$A$9"). */
export interface SheetList {
  rect: Rect;
  values?: string[];
  range?: string;
  /** Nothing else may be typed. */
  strict: boolean;
}

/** A table and its columns. `body`: its rows without heading and totals; `room`: empty rows below that belong to it. */
export interface SheetTableInfo {
  body: Rect;
  room: number;
  columns: { name: string; kind: 'number' | 'date' | 'text' | 'empty'; numFmt?: string; distinct: number }[];
}

/** One sheet of a version of a spreadsheet, as it was shown. */
export interface SheetVersionPreview {
  sheets: string[];
  sheet: number;
  cells: PackedCells;
  styles: Record<number, CellStyle>;
  rows: number;
  cols: number;
}

/** What a new sheet starts with. */
export interface SheetContent {
  cells: { row: number; col: number; input: string; style?: CellStyle }[];
  colWidths?: [number, number][];
  /** Frozen rows and columns. */
  frozen?: [number, number];
}

export interface WorkbookInfo {
  sheets: SheetMeta[];
  styles: Record<number, CellStyle>;
  namedRanges: { name: string; ref: string }[];
  calc: { iterative: boolean; date1904: boolean };
}

export interface SheetRange {
  rev: Rev;
  cells: PackedCells;
  rowHeights: [number, number][];
  colWidths: [number, number][];
  merges: Rect[];
  cf: { r: number; c: number; styleId: number; bar?: number }[];
  /** The sheet's conditional-format rules (Rust `RangeResult.rules`; the browser backend sends the same). */
  rules?: CondFormatRule[];
  /** The sheet's dropdown lists (left out when there are none). */
  lists?: SheetList[];
}

export interface SheetCellInfo {
  input: string;
  display: string;
  kind: number;
  error?: string;
  styleId: number;
  precedents: string[];
  spillOf?: string;
}

export interface DirtyRect {
  sheetId: Id;
  rect: Rect;
}

export interface SheetSetCellsResult {
  rev: Rev;
  changed: PackedCells;
  dirtyRects: DirtyRect[];
  recalcMs: number;
  errors?: { row: number; col: number; message: string }[];
}

/** fix2: a sheet chart takes `SheetChartSpec` (below), not the database `ChartSpec` (SPEC §11.3 addendum). */
export type SheetChartInput = { id?: Id; spec: SheetChartSpec; anchor: Rect } | { id: Id; delete: true };

export interface SheetFunctionInfo {
  name: string;
  category: string;
  signature: string;
  description: string;
  example: string;
  args: { name: string; optional: boolean; repeat: boolean }[];
}

export type SheetLintRule =
  | 'hardcoded_constant' | 'inconsistent_formula' | 'ref_error' | 'div0' | 'circular' | 'number_as_text'
  | 'merged_in_data' | 'unused_name' | 'volatile_heavy';

export interface SheetLintIssue {
  id: string;
  sheetId: Id;
  rect: Rect;
  rule: SheetLintRule;
  message: string;
  fix?: string;
}

// ───────────────────────────────────────────────────────────────────────────── Assets

export interface AssetDTO {
  id: Id;
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  url: string;
}

// ───────────────────────────────────────────────────────────────────────────── Search

/** 1.0: `event` = an imported or Google Calendar event (id `ev:<calendarId>|<eventId>`, path = [calendar name]). */
export type SearchHitKind = 'page' | 'row' | 'database' | 'sheet' | 'block' | 'asset' | 'event';

export interface SearchHit {
  id: Id;
  kind: SearchHitKind;
  title: string;
  icon?: Icon;
  path: string[];
  snippet?: { text: string; ranges: [number, number][] };
  blockId?: string;
  score: number;
  updatedAt: Ts;
  /** Events (1.0): when it, or a series' next instance, starts (`YYYY-MM-DD` for all-day events, else RFC 3339). */
  start?: string;
  /** The words of the query it does not hold. Such near matches come last, and only when few items hold them all. */
  missing?: string[];
}

export interface SearchFilters {
  in?: Id;
  type?: SearchHitKind[];
  db?: Id;
  edited?: { from?: Ts; to?: Ts };
}

export interface SearchQueryResult {
  reqId: number;
  hits: SearchHit[];
  indexReady: boolean;
  tookMs: number;
}

export interface SearchStatus {
  ready: boolean;
  docs: number;
  building: boolean;
  progress?: number;
}

// ───────────────────────────────────────────────────────────────────────────── Life apps (§11.3 + §16.1)

export interface LifeAppSummary {
  id: string;
  version: string;
  title: string;
  tagline: string;
  icon: string;
  color: string;
  category: string;
  estMinutes: number;
  installed: number;
  v1: boolean;
}

export interface LifeAppChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface LifeAppInstance {
  id: Id;
  appId: string;
  version: string;
  rootPageId: Id;
  installedAt: Ts;
  upgradeAvailable: boolean;
  detached: boolean;
  checklist: LifeAppChecklistItem[];
  /** Sample rows the app added are still there (the app menu offers "Remove sample data" instead of "Add"). */
  hasSampleData?: boolean;
}

export type GenerationItemKind =
  | 'page' | 'database' | 'view' | 'dashboard' | 'reminder' | 'recurring' | 'sheet' | 'rule' | 'goal';

export interface GenerationPlanItem {
  key: string;
  kind: GenerationItemKind;
  title: string;
  parentKey?: string;
  optional: boolean;
  enabled: boolean;
  count?: number;
}

export interface GenerationPlan {
  items: GenerationPlanItem[];
  counts: Record<string, number>;
  recommendations: { stepId: string; value: unknown; why: string; source: string }[];
  warnings: string[];
}

export interface PlanDiff {
  add: GenerationPlan['items'];
  update: { key: string; fields: string[]; conflict: boolean }[];
  keep: string[];
}

export type LifeAppMode = 'quick' | 'guided';

export interface LifeAppMetric {
  value: unknown;
  display: string;
  math: InsightMath[];
  asOf: Ts;
}

export type LifeAppStepKind =
  | 'choice_cards' | 'multi_chips' | 'money' | 'percent' | 'number' | 'slider' | 'date' | 'recurrence' | 'list_builder'
  | 'file_import' | 'connect' | 'jurisdiction' | 'text' | 'toggle' | 'review';

export interface Step {
  id: string;
  kind: LifeAppStepKind;
  title: string;
  help?: string;
  why?: string;
  quick: boolean;
  skippable: boolean;
  when?: string;
  default?: unknown;
  /** rust fn id */
  recommend?: string;
  options?: { value: string; label: string; description?: string; icon?: string }[];
  itemSchema?: Record<string, string>;
  min?: number;
  max?: number;
  step?: number;
}

export interface Template {
  key: string;
  kind: 'page' | 'database' | 'view' | 'dashboard' | 'workbook' | 'reminder' | 'recurring' | 'rule' | 'row';
  parentKey?: string;
  optional: boolean;
  when?: string;
  /** typed per kind: PageSpec, DatabaseSpec{properties, roles, views, templates, seedRows}, DashboardSpec{tiles} … */
  spec: unknown;
}

export interface LifeAppManifest {
  id: string;
  /** semver */
  version: string;
  title: string;
  tagline: string;
  icon: string;
  color: string;
  category: 'finance' | 'investing' | 'tax' | 'sheets' | 'planning' | 'health';
  sensitivity: 'normal' | 'high';
  estMinutes: number;
  disclaimer?: string;
  steps: Step[];
  templates: Template[];
  metrics: { name: string; kind: 'rust' | 'expr'; fn?: string; expr?: string; /* templateKey.role */ deps: string[] }[];
  advisor: {
    id: string;
    /** Metric dialect */
    when: string;
    severity: 'info' | 'tip' | 'warn' | 'critical';
    title: string;
    body: string;
    mathMetrics: string[];
    actions: { label: string; route: string }[];
  }[];
  checklist: { id: string; label: string; autoTick?: { event: string; where?: string } }[];
  migrations: { to: string; ops: unknown[] }[];
  sample: { generator: string; seed: number };
}

// ───────────────────────────────────────────────────────────────────────────── Finance

export interface BudgetLine {
  categoryId: Id;
  name: string;
  group: string;
  color: BlockColor;
  assigned: Money;
  activity: Money;
  available: Money;
  pace: number;
}

export interface FinanceOverview {
  /**
   * Net worth as of today = `assets − liabilities`. One definition on both backends (mock `netWorthAt`, Rust
   * `emp_finance::networth::point`): open accounts in the base currency, balances as of today (future-dated rows
   * excluded), positive balances are assets and negative ones liabilities whatever the account type, and the open
   * investment accounts are replaced by Portfolio's market value when Portfolio is installed (§16.8).
   */
  netWorth: Money;
  netWorthDelta30d: Money;
  /** Total assets (≥ 0) behind `netWorth`. */
  assets: Money;
  /** Total liabilities (≥ 0) behind `netWorth`. */
  liabilities: Money;
  /** Portfolio market value counted in `assets` in place of the investment accounts; absent without Portfolio. */
  investments?: Money;
  /** `efMonths = efBalance / essentialMonthly` — the emergency-fund balance (the emergency goal's account, else the
   * goal's saved amount, else the open savings accounts) … */
  efBalance?: Money;
  /** … and the median of the three trailing 30-day essential-spending sums. */
  essentialMonthly?: Money;
  toBeAssigned?: Money;
  leftToSpend?: Money;
  savingsRate3m: number;
  /** Income over the `savingsRate3m` window (fix1 r3): zero means there was nothing to keep from, so the 0 rate shows "—". */
  income3m?: Money;
  efMonths: number;
  debtFreeDate?: string;
  budget: BudgetLine[];
  upcoming: { rowId: Id; name: string; due: string; amount: Money; autopay: boolean }[];
  uncategorized: number;
  asOf: Ts;
}

export interface NetWorthSeries {
  t: string[];
  assets: number[];
  liabilities: number[];
  net: number[];
  currency: string;
}

export interface SpendingSlice {
  key: string;
  label: string;
  color?: string;
  amount: string;
  pct: number;
  deltaPct?: number;
}

export interface SankeyData {
  nodes: { name: string; color?: string }[];
  links: { source: number; target: number; value: number }[];
}

export interface BudgetMonth {
  categories: { categoryId: Id; assigned: string; activity: string; available: string; rollover: string }[];
  toBeAssigned: string;
  currency: string;
  /** The budget method. */
  method?: 'fifty_thirty_twenty' | 'zero_based' | 'pay_yourself_first' | 'envelopes' | 'track_only';
  /** Income the month budgets with. */
  income?: string;
  /** Left to spend = `leftBudget − leftSpent` (methods without To be assigned). */
  leftToSpend?: string;
  /** What the method allows for spending: needs + wants targets (50/30/20), income less the savings target (pay
   *  yourself first), income (track only). */
  leftBudget?: string;
  /** Spending counted against it: needs + wants (50/30/20), all but saving (pay yourself first), all (track only). */
  leftSpent?: string;
  /** Savings share of income, 0–1 (pay yourself first). */
  savingsShare?: number;
  /** Totals of the spending lines (every category outside income groups), summed by the backend in decimals. */
  totals?: { assigned: string; spent: string; available: string };
  /** The same per category group, in category order. */
  groups?: { group: string; assigned: string; activity: string; available: string }[];
}

export interface ImportMapping {
  date?: number;
  amount?: number;
  debit?: number;
  credit?: number;
  payee?: number;
  memo?: number;
  balance?: number;
  dateFormat?: string;
  invert: boolean;
  decimalComma: boolean;
}

export interface FinanceImportStart {
  importId: Id;
  format: 'csv' | 'ofx' | 'qfx' | 'qif';
  columns?: string[];
  sample: string[][];
  mappingGuess: ImportMapping;
  profileMatch?: { id: Id; name: string };
  accountGuess?: Id;
  rowCount: number;
  encoding: string;
}

export interface FinanceImportPreviewRow {
  idx: number;
  date: string;
  payee: string;
  rawPayee: string;
  amount: string;
  categoryId?: Id;
  /** `suggested`: from the built-in list of shops and words, to be confirmed. */
  confidence: 'rule' | 'learned' | 'suggested' | 'none';
  ruleId?: Id;
  duplicateOf?: Id;
  possibleDuplicate?: Id;
  transferPair?: Id;
}

/**
 * The closing balance the statement file itself reports (PROGRAMME-v3 K5 contract delta, additive). OFX/QFX:
 * `<LEDGERBAL>` of the statement section; CSV: the mapped balance column on the latest-dated row (last such row in
 * file order). QIF carries no balance, so it is absent there, as it is when the file has none.
 */
export interface FinanceImportStatement {
  /**
   * Decimal string in the account's currency, e.g. "10900.99" (same format as row amounts), in the **ledger's sign**:
   * an asset's balance is positive, a liability owed is negative (a card owing $80 → "-80.00"), so it compares
   * directly with the account's cleared balance. CSV: the balance column follows the mapping's `invert` like the
   * amounts; it is the closing row of the latest date whatever the file's order. OFX: `LEDGERBAL` as sent (OFX signs
   * amounts from the account holder's side, so an owed card balance is negative).
   */
  balance: string;
  /** YYYY-MM-DD the balance is as of (OFX `DTASOF`, else the latest row date). */
  asOf?: string;
  /** ISO 4217 code the file states (OFX `CURDEF`); absent when the file does not say. */
  currency?: string;
  source: 'ofx' | 'csv';
}

export interface FinanceImportPreview {
  rows: FinanceImportPreviewRow[];
  newCount: number;
  duplicates: number;
  categorized: number;
  statement?: FinanceImportStatement;
}

export interface RuleCondition {
  field: 'payee' | 'raw' | 'memo' | 'amount' | 'abs_amount' | 'account' | 'day_of_month';
  op: 'contains' | 'equals' | 'starts_with' | 'regex' | 'lt' | 'gt' | 'between' | 'in';
  value: unknown;
}

export interface Rule {
  id: Id;
  name: string;
  priority: number;
  when: { all: RuleCondition[] };
  then: {
    categoryId?: Id;
    renamePayee?: string;
    tags?: string[];
    markTransfer?: boolean;
    split?: { categoryId: Id; pct?: number; amount?: string }[];
  };
  continue: boolean;
  timesApplied: number;
}

export type RecurringCadence = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'quarterly' | 'yearly';

export interface RecurringCandidate {
  payee: string;
  cadence: RecurringCadence;
  amount: Money;
  nextDue: string;
  confidence: number;
  rowIds: Id[];
  priceChange?: { from: string; to: string };
  /** The two days of a `semimonthly` series, 31 for the last day of the month. */
  monthDays?: number[];
}

export type DebtStrategy = 'avalanche' | 'snowball' | 'hybrid' | 'custom';

export interface DebtInput {
  name: string;
  balance: string;
  aprPct: string;
  minPayment: string;
}

export interface DebtPlan {
  strategies: { strategy: string; months: number; payoffDate: string; totalInterest: string; interestSavedVsMin: string }[];
  /** schedule for the requested strategy (`total`: every balance together, summed in Rust; 3c perf P2-13) */
  schedule: { month: string; balances: Record<string, string>; payments: Record<string, string>; total?: string }[];
}

export interface Forecast {
  t: string[];
  balance: number[];
  p10?: number[];
  p90?: number[];
  threshold?: number;
  breaches: { date: string; accountId: Id; amount: string; topOutflows: string[] }[];
}

export interface Amortization {
  payment: string;
  totalInterest: string;
  payoffDate: string;
  rows: { n: number; date: string; payment: string; principal: string; interest: string; balance: string }[];
}

// ───────────────────────────────────────────────────────────────────────────── Portfolio and tax

export interface Holding {
  symbol: SymbolKey;
  name: string;
  qty: string;
  price: number | null;
  value: Money;
  costBasis: Money;
  gain: Money;
  gainPct: number;
  weight: number;
  dayPct?: number;
  stale: boolean;
  assetClass: string;
  /** The day of the price when the person set it by hand (no market price was found). */
  ownPriceOn?: string;
}

export interface AllocationRow {
  assetClass: string;
  current: number;
  target: number;
  drift: number;
  status: 'ok' | 'outside_band';
}

export interface PortfolioSummary {
  totalValue: Money;
  dayChange: Money;
  dayChangePct: number;
  unrealized: Money;
  unrealizedPct: number;
  xirrYtd?: number;
  xirrAll?: number;
  divTtm: Money;
  divFwd12m: Money;
  maxDrift: number;
  feesPerYear: Money;
  /** Cash in the accounts (sale proceeds, income, deposits not yet invested); included in `totalValue`. */
  cash?: Money;
  /** Money put in, net of money taken out (deposits, and buys paid from outside the accounts), as of today. */
  contributed?: Money;
  /** The holdings' cost basis, summed by the backend in decimals. */
  totalCost?: Money;
  holdings: Holding[];
  allocation: AllocationRow[];
  asOf: Ts;
}

export type PerfRange = '1m' | '3m' | 'ytd' | '1y' | '5y' | 'all';

export interface PortfolioPerformance {
  t: number[];
  value: number[];
  contributions: number[];
  twr: number[];
  benchmark?: number[];
  xirr?: number;
}

export interface RebalanceTrade {
  accountId: Id;
  symbol: SymbolKey;
  side: 'buy' | 'sell';
  qty: string;
  amount: string;
  estRealizedGain?: string;
}

export interface RebalancePlan {
  trades: RebalanceTrade[];
  after: { assetClass: string; pct: number }[];
  estRealizedGain: string;
  /** Classes still outside their band after the plan. */
  stillOutside?: string[];
  /** New cash the plan leaves uninvested. */
  cashLeft?: string;
  /** Why the plan could not do more (e.g. nothing held in a class to buy). */
  notes?: string[];
}

export interface DividendMonth {
  month: string;
  paid: string;
  projected: string;
}

export interface RealizedLot {
  symbol: SymbolKey;
  acquired: string;
  sold: string;
  qty: string;
  proceeds: string;
  basis: string;
  gain: string;
  term: 'short' | 'long';
}

export interface RealizedReport {
  lots: RealizedLot[];
  totals: { short: string; long: string };
}

export interface TaxPackInfo {
  id: string;
  name: string;
  year: number;
  tier: 'estimator' | 'organizer' | 'custom';
  version: string;
  verifiedOn: string;
  stale: boolean;
  /** ISO 4217 currency of the pack's figures (additive, SPEC §11 note). Absent for the generic pack (user-entered figures). */
  currency?: string;
}

export type TaxIncomeKind =
  | 'wages' | 'self_employment' | 'interest' | 'ordinary_dividends' | 'qualified_dividends' | 'stcg' | 'ltcg'
  | 'retirement' | 'social_security' | 'unemployment' | 'rental' | 'other';

/** §15.6 */
export interface TaxInput {
  packId: string;
  year: number;
  filingStatus: string;
  dependents: number;
  age65OrBlind?: number;
  incomes: { kind: TaxIncomeKind; amount: string; source?: string }[];
  adjustments: { kind: 'ira' | 'hsa' | 'student_loan_interest' | 'se_health' | 'other'; amount: string }[];
  /**
   * Bare `'standard'` / `'auto'` carry no entries (no non-itemiser charitable deduction, no `itemizedWouldBe`).
   * `{ itemized, mode? }` (`mode` additive, PROGRAMME-v3 K5): the entries are itemisable candidates (`kind` =
   * `charity` | `medical` | `salt` | `mortgage` | …, see `TAX_DEDUCTION_CATEGORIES`); `mode` `auto` (default) takes
   * the larger of itemised and standard + the non-itemiser charitable deduction, `standard` the latter, `itemized`
   * itemises even when smaller (IRC §63(e)). Every mode reports `standardWouldBe` and `itemizedWouldBe`.
   */
  deductions: 'standard' | 'auto' | { itemized: { kind: string; amount: string }[]; mode?: 'auto' | 'standard' | 'itemized' };
  credits: { id: string; amount?: string }[];
  withheld: string;
  estimatedPaid: string;
  custom?: Record<string, unknown>;
}

/** §15.6 */
export interface TaxEstimate {
  gross: string;
  agi: string;
  /**
   * `itemizedWouldBe` (additive): the itemized total after the pack's floors and caps (medical 7.5% AGI floor,
   * SALT cap, 0.5% AGI charitable floor), present whenever any itemizable entry exists, whatever the chosen mode.
   */
  deduction: { kind: 'standard' | 'itemized'; amount: string; standardWouldBe: string; itemizedWouldBe?: string };
  taxable: string;
  ordinaryTax: string;
  preferentialTax: string;
  seTax: string;
  niit: string;
  credits: string;
  totalTax: string;
  brackets: { rate: string; from: string; to: string | null; taxed: string }[];
  /** total tax ÷ AGI (0 when AGI ≤ 0), a fraction (0.161 = 16.1%). Same definition in the mock and Rust. */
  effectiveRate: number;
  marginalRate: number;
  /** positive = estimated balance due, negative = estimated refund */
  balance: string;
  range?: { low: string; high: string };
  lines: { label: string; value: string; packRef?: string }[];
  packVersion: string;
  verifiedOn: string;
  stale: boolean;
  disclaimer: string;
  /** ISO 4217 currency of every amount (additive, SPEC §11 note). Absent when the pack's figures are user-entered. */
  currency?: string;
}

export type QuarterlyMethod = 'safe_harbor' | 'current_90' | 'even_split';

export interface QuarterlyPlan {
  due: { period: string; date: string; suggested: string; paid: string; status: 'upcoming' | 'due_soon' | 'paid' | 'late' }[];
  method: string;
  note: string;
}

// ───────────────────────────────────────────────────────────────────────────── Markets

export type MarketState = 'pre' | 'open' | 'post' | 'closed';
export type Freshness = 'live' | 'delayed' | 'eod';

export interface Quote {
  symbol: SymbolKey;
  price: number;
  change: number;
  changePct: number;
  open?: number;
  high?: number;
  low?: number;
  prevClose?: number;
  volume?: number;
  currency: string;
  marketState: MarketState;
  asOf: Ts;
  source: string;
  freshness: Freshness;
  delayedMin: number;
}

export type ProviderCap = 'quote' | 'daily' | 'intraday' | 'search' | 'fx' | 'crypto' | 'dividends';

/**
 * 1.0 (EE-29): `market_provider_test` result, and `keyCheck` on `market_provider_configure` when a key was given.
 * `error` is plain words for people (never a raw transport error); `code` is `AUTH_REQUIRED` when the provider refused
 * the key, else `OFFLINE`, `NETWORK`, `RATE_LIMITED`, `QUOTA`, `UNSUPPORTED` (no key yet) or `PROVIDER`.
 */
export interface ProviderTestResult {
  ok: boolean;
  latencyMs: number;
  error?: string;
  code?: ErrorCode;
}

export interface ProviderInfo {
  id: string;
  name: string;
  needsKey: boolean;
  configured: boolean;
  enabled: boolean;
  termsUrl: string;
  community: boolean;
  caps: ProviderCap[];
  rateLimit: string;
  health: 'ok' | 'degraded' | 'down' | 'unknown';
}

export type InstrumentType = 'equity' | 'etf' | 'fund' | 'crypto' | 'fx' | 'index';

export interface MarketSearchResult {
  symbol: SymbolKey;
  name: string;
  exchange: string;
  type: InstrumentType;
  currency: string;
}

export type BarInterval = '1d' | '1wk' | '1mo';

export interface Bars {
  t: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
  currency: string;
  source: string;
  stale: boolean;
}

export interface IndicatorSpec {
  kind: 'sma' | 'ema' | 'bollinger' | 'rsi' | 'macd';
  period: number;
}

export interface WatchlistSymbol {
  key: SymbolKey;
  alertAbove?: number;
  alertBelow?: number;
  alertPct?: number;
}

export interface Watchlist {
  id: Id;
  name: string;
  symbols: WatchlistSymbol[];
}

export interface FxRates {
  base: string;
  date: string;
  rates: Record<string, number>;
  source: string;
  stale: boolean;
}

// ───────────────────────────────────────────────────────────────────────────── Google and calendars

export interface GoogleAccount {
  id: Id;
  email: string;
  scopes: string[];
  connectedAt: Ts;
  status: 'ok' | 'reauth_required';
}

export interface CalendarEvent {
  id: Id;
  source: 'google' | 'ics' | 'db';
  calendarId: string;
  title: string;
  start: string;
  /** All-day events: the last day they cover (inclusive, like database date ranges; 1.0). Timed: exclusive end. */
  end: string;
  allDay: boolean;
  tz?: string;
  location?: string;
  description?: string;
  color: string;
  recurring: boolean;
  /** 1.0: a repeating event of your own: its rule and its first time (every occurrence carries them; the later ones have
   *  the id `<row>@<day>`). */
  series?: { rrule: string; start: string };
  /** 1.0: a finished task (only with `include: ['done']`). */
  done?: true;
  /** 1.0: what a bill costs, always positive (only with `include: ['bills']`). */
  amount?: Money;
  link?: Route;
}
/** 1.0: what `calendar_events` leaves out unless asked: finished tasks, the later days of tasks that repeat, and the
 *  due days of Money's bills (its income and transfers have the calendar id `<database>#income`). */
export type CalendarInclude = 'done' | 'repeats' | 'bills';

/** 1.0: a calendar imported from an .ics file (`ics_calendar_list`); its events carry `calendarId: id`. */
export interface LocalCalendar {
  id: Id;
  name: string;
  color: string;
  events: number;
  importedAt: Ts;
}

export interface GoogleCalendarInfo {
  id: string;
  summary: string;
  color: string;
  primary: boolean;
  selected: boolean;
}

export type GoogleFeature = 'calendar' | 'docs_import' | 'sheets_import' | 'export';

export interface ImportedPageResult {
  page: PageMeta;
  warnings: string[];
}

export interface GoogleExportResult {
  fileId: string;
  webViewLink: string;
}

// ───────────────────────────────────────────────────────────────────────────── Reminders and jobs

/** 1.0: `event` is a read-only calendar event (imported .ics or Google); its target id is the event id. */
export type ReminderTargetKind = 'page' | 'row' | 'block' | 'event';

export interface Reminder {
  id: Id;
  fireAt: Ts;
  targetKind: ReminderTargetKind;
  targetId: Id;
  text: string;
  fired: boolean;
  /** 1.0: repeats (a life-app ritual or bill); removing it ends the series. */
  recurring?: boolean;
  /** 1.0: the start of the row's date this reminder follows (set with `anchor`); its text then names the row's
   * current title and date. */
  anchor?: string;
  /** Block reminders: the block. */
  blockId?: string;
  /** 1.0: the rule of a reminder made to repeat by hand (`recurring` is true too). A life app's ritual has none. */
  repeat?: ReminderRepeat;
}
/** When a repeating reminder fires: an RFC 5545 rule and its first time, a local `YYYY-MM-DDTHH:MM`. */
export interface ReminderRepeat {
  rrule: string;
  dtstart: string;
}

export interface JobInfo {
  jobId: Id;
  kind: string;
  done: number;
  total: number;
  startedAt: Ts;
  cancellable: boolean;
}

// ───────────────────────────────────────────────────────────────────────────── §11.4 events

export interface EventMap {
  'vault:will-lock': { reason: LockReason | string };
  'vault:locked': { reason: LockReason };
  'vault:status': VaultStatus;
  'vault:autolock-soon': { secondsLeft: number };
  'tree:changed': { workspaceId: Id; upserted: PageMeta[]; removed: Id[] };
  /** `byApp` (shell r4, see `PageChangedByApp` below): the app made this rev by ticking one to-do. */
  'page:changed': { id: Id; metaRev?: Rev; docRev?: Rev; byApp?: PageChangedByApp };
  /** `dependent`: sent only because a database this one reads through a relation changed (its own rows did not). */
  'db:changed': { databaseId: Id; dataRev: Rev; schemaRev: Rev; rowIds?: Id[]; dependent?: boolean };
  'sheet:changed': { workbookId: Id; sheetId: Id; rects: Rect[] };
  'search:ready': { docs: number };
  'file:dropped': { grants: FileGrant[]; x: number; y: number };
  /** `punycode`: the host in punycode (ASCII) as Rust sends it (events.rs `OpenExternalConfirm`); `xn--` labels mark an internationalised name. */
  'open-external:confirm': { requestId: Id; url: string; host: string; punycode: string };
  'reminder:due': { id: Id; text: string };
  'insight:new': Insight;
  'sync:status': { provider: string; state: 'idle' | 'syncing' | 'error'; lastSync?: Ts; error?: string };
  'net:activity': { connector: string; host: string };
  'market:alert': { symbol: SymbolKey; kind: 'above' | 'below' | 'pct'; price: number };
  'update:available': { version: string };
  'integrity:warning': { damaged: number; msetMismatch: boolean };
  'clipboard:cleared': Record<string, never>;
  /** An item of the Mac's menu bar was chosen: run this palette command. */
  'menu:command': { id: string };
  /** macOS is ending the app: send the last saves, then `api.app.flushed({})`. */
  'app:will-quit': Record<string, never>;
  /** Phone only (SPEC §11.5): a backup opened from AirDrop or Files; the grant is for `backup_restore`. */
  'phone:open-backup': FileGrant;
  /** Phone only: how much of the app the keyboard is about to cover, in points; 0 when it goes away. */
  'phone:keyboard': { height: number };
}

export type EventName = keyof EventMap;

// ───────────────────────────────────────────────────────────────────────────── Money, Investments and Taxes views
// ULTRANOTE-1.0 §5: compact, pre-computed views from the backend (Rust computes them over a cached ledger; the
// mock in TypeScript). Money is a decimal string; select/status values are option keys, never option ids.

export interface LedgerAccount {
  id: Id;
  name: string;
  /** `acct.type` key: checking, savings, credit_card, student_loan, auto_loan, mortgage, personal_loan, investment, cash, other_asset, other_liability. */
  type: string;
  institution: string;
  /** ISO code as entered; "" means the base currency. */
  currency: string;
  /** Opening balance as counted (liabilities negative). */
  opening: string;
  apr: number | null;
  minPayment: string;
  limit: string | null;
  onBudget: boolean;
  lowThreshold: string | null;
  reconciled: string | null;
  closed: boolean;
  /** Balance as of today (future-dated rows excluded). */
  balance: string;
  /** Opening plus cleared and reconciled rows, as of today. */
  cleared: string;
  /** End-of-day balances of the last 90 days, oldest first (chart data). */
  history: number[];
}

export interface LedgerCategory {
  id: Id;
  name: string;
  group: string;
  color: string;
  icon: string;
  essential: boolean;
  rollover: boolean;
  target: string;
  isIncome: boolean;
}

export interface LedgerRecurring {
  id: Id;
  name: string;
  amount: string;
  rrule: string;
  dtstart: string;
  accountId: Id | null;
  categoryId: Id | null;
  /** bill, income, subscription, transfer, savings */
  kind: string;
  autopay: boolean;
  variable: boolean;
  prevAmount: string | null;
  cancelUrl: string;
}

export interface LedgerGoal {
  id: Id;
  name: string;
  /** emergency, sinking, savings */
  kind: string;
  target: string;
  date: string | null;
  saved: string;
  accountId: Id | null;
  /** high, medium, low */
  priority: string;
  icon: string;
}

export type ClearedState = 'uncleared' | 'cleared' | 'reconciled';

export interface LedgerTxn {
  id: Id;
  rev: Rev;
  date: string;
  payee: string;
  raw: string;
  memo: string;
  amount: string;
  accountId: Id | null;
  categoryId: Id | null;
  transferId: Id | null;
  /** The account on the other side of a transfer. */
  transferAccountId: Id | null;
  splitParent: Id | null;
  cleared: ClearedState;
  /** `txn.reviewed`; null when the Transactions database has no Reviewed property. */
  reviewed: boolean | null;
  /** manual, import, rule, or "" */
  source: string;
  tags: string[];
  splits: LedgerTxn[];
}

export interface FinanceLedger {
  /** Fingerprint of the data the view was built from. */
  rev: string;
  currency: string;
  today: string;
  dbs: { accounts: Id | null; categories: Id | null; transactions: Id | null; recurring: Id | null; goals: Id | null; budgets: Id | null; payees: Id | null };
  hasReviewed: boolean;
  accounts: LedgerAccount[];
  categories: LedgerCategory[];
  recurring: LedgerRecurring[];
  goals: LedgerGoal[];
  /** The latest top-level transactions (newest first). */
  recent: LedgerTxn[];
  counts: { txns: number; toReview: number | null; uncategorized: number };
  /** Recurring and goal totals summed by the backend in decimals (goals: each capped at its target; a goal linked
   *  to an account counts that account's balance). */
  totals?: { monthlyOut: string; monthlyIn: string; subscriptionsYear: string; goalsTarget: string; goalsSaved: string; /** What the dated goals still ahead need a month, together (3c perf P2-13). */ goalsMonthly?: string };
}

export type FinanceTxnFilter = 'all' | 'review' | 'uncategorized' | 'transfers' | 'income' | 'receipt';

export interface FinanceTxnPage {
  rows: LedgerTxn[];
  /** Rows matching the filter. */
  total: number;
  /** Money in / out of the matching rows, transfers excluded (both ≥ 0). */
  inflow: string;
  outflow: string;
  counts: { all: number; review: number | null; uncategorized: number };
}

export type TaxTreatmentKey = 'taxable' | 'deferred' | 'free';

export interface PortfolioBook {
  currency: string;
  dbs: { accounts: Id | null; securities: Id | null; transactions: Id | null; targets: Id | null };
  accounts: { id: Id; name: string; type: string; tax: TaxTreatmentKey }[];
  securities: { id: Id; symbol: SymbolKey; name: string; assetClass: string }[];
  /** Open FIFO lots. */
  lots: { symbol: SymbolKey; accountId: Id; accountName: string; taxTreatment: TaxTreatmentKey; acquired: string; qty: string; costPerUnit: string; basis: string }[];
  /** Dividends and interest. */
  income: { id: Id; date: string; symbol: SymbolKey; accountId: Id; amount: string; kind: string; reinvested: boolean; taxTreatment: TaxTreatmentKey }[];
  /** The latest investment transactions (newest first). */
  txns: { id: Id; date: string; type: string; symbol: SymbolKey; name: string; accountId: Id; qty: string | null; price: string | null; amount: string | null; fees: string }[];
  warnings: string[];
}

/** `deposit` / `withdraw` move cash into or out of the account (stored as transfers without a security); `opening` is a
 * holding owned before it was recorded here (stored as a transfer in, with its cost: it takes no cash). */
export type PortfolioTradeType = 'buy' | 'sell' | 'dividend' | 'interest' | 'reinvest' | 'fee' | 'deposit' | 'withdraw' | 'opening' | 'split' | 'price';

/** Where the rows of one account named in a broker's file go (`portfolio_import_*`): no `accountId` makes a new account. */
export interface PortfolioImportAccount {
  /** The account's name in the file, empty when the file names none. */
  name: string;
  accountId?: Id;
  newName?: string;
  newType?: string;
}

export type PortfolioImportKind = 'buy' | 'sell' | 'dividend' | 'interest' | 'reinvest' | 'fee' | 'deposit' | 'withdraw' | 'split' | 'opening';

export interface PortfolioImportRow {
  idx: number;
  date: string | null;
  type: PortfolioImportKind | null;
  /** The file's own words. */
  action: string;
  symbol: string | null;
  name: string;
  /** Shares; for a split, new shares per old one. */
  qty: string | null;
  price: string | null;
  amount: string | null;
  fees: string;
  account: string;
  status: 'new' | 'duplicate' | 'problem';
  /** Why a row cannot be added. */
  note?: string;
}

export interface PortfolioImportPreview {
  importId: Id;
  fileName: string;
  broker: 'fidelity' | 'schwab' | 'vanguard' | 'robinhood' | 'trading212' | 'interactive_brokers' | 'other';
  currency: string;
  accounts: { name: string; accountId: Id | null; rows: number }[];
  rows: PortfolioImportRow[];
  newCount: number;
  duplicates: number;
  problems: number;
}

/** What an import added; `portfolio_import_undo` takes it back. */
export interface PortfolioImportResult {
  ids: Id[];
  securityIds: Id[];
  accountIds: Id[];
}

export type TaxDocStatus = 'expected' | 'received' | 'reviewed' | 'sent_to_preparer' | 'n_a';

export interface TaxRecords {
  currency: string;
  dbs: { documents: Id | null; deductions: Id | null; payments: Id | null };
  receiptField: 'checkbox' | 'files' | null;
  docs: { id: Id; name: string; issuer: string; purpose: string; expected: string | null; status: TaxDocStatus; notes: string }[];
  deductions: { id: Id; desc: string; date: string | null; key: string; categoryName: string; kind: string | null; amount: string; pct: number; deductible: string; payee: string; receipt: boolean; year: number | null }[];
  payments: { id: Id; period: string; due: string | null; amount: string; paidOn: string | null; method: string }[];
  /** Itemisable deductions of the year, `amount × pct` summed by engine kind. */
  itemized: { kind: string; amount: string }[];
  /** Estimated payments made (rows with a paid date). */
  paidEstimated: string;
  /** Portfolio's realised gains and taxable-account dividends of the year. */
  pulled: { label: string; kind: TaxInput['incomes'][number]['kind']; amount: string; source: string }[];
  /** Every deduction row's deductible amount, summed exactly in Rust (3c perf P2-13). */
  deductionsTotal?: string;
  /** The same over the itemisable rows only. */
  deductionsItemisable?: string;
  /** Deductible amounts by category, largest first. */
  deductionsByCategory?: { key: string; name: string; total: string; count: number }[];
}

// ── Data lane (1.0): card previews and selection statistics

/** `db_rows_preview` entry: the first lines of a row's page and its first image. */
export interface RowPreview {
  lines: { kind: 'h' | 'p' | 'li' | 'todo' | 'done'; text: string }[];
  imageId?: Id;
}

/** `sheet_selection_stats` result (status bar). */
export interface SelectionStats {
  sum: number;
  count: number;
  countA: number;
  average: number | null;
  min: number | null;
  max: number | null;
}

// ── Tasks and Habits views (1.0): compact read models computed in Rust (SPEC §11.3 "Life apps")

/** One task of Home's to-do list (`lifeos_today`). */
export interface LifeOsTodo {
  id: Id;
  title: string;
  /** List key (`inbox` … `someday`). */
  status: string | null;
  /** Due day 'YYYY-MM-DD'. */
  due: string | null;
  /** The time it shows: its time block today, else its due time (ISO date-time). */
  at: string | null;
  late: boolean;
  daysLate: number;
  top3: boolean;
  listName: string | null;
  repeats: boolean;
}

/** `lifeos_today` result: the Tasks counts, Home's to-dos (at most 20) and the Review figures. */
export interface LifeOsToday {
  tasksDatabaseId: Id | null;
  open: number;
  /** Due or planned for today (or planned for a day that passed), not counting overdue ones. */
  dueToday: number;
  overdue: number;
  inbox: number;
  /** Tasks per list key (`inbox` … `done`; `none` without a status). */
  byStatus: Record<string, number>;
  /** Top 3 first, then overdue, then by time; at most 20. */
  todos: LifeOsTodo[];
  todosTotal: number;
  /** Tasks completed in the last 7 days by area, most first. */
  doneByArea: { area: string; done: number }[];
  /** Today's daily-notes row. */
  dailyNoteId: Id | null;
}

/** `lifeos_lists` entry: one list with its progress and next task. */
export interface LifeOsList {
  id: Id;
  name: string;
  icon?: Icon;
  status: { id: Id; name: string; color: string } | null;
  outcome: string;
  deadline: string | null;
  areaName: string | null;
  done: number;
  total: number;
  next: { id: Id; title: string } | null;
}

export type HabitTypeKey = 'yes_no' | 'count' | 'duration' | 'quantity' | 'avoid';
export type HabitScheduleKey = 'daily' | 'x_per_week' | 'weekdays' | 'every_n_days';
export type HabitTimeKey = 'morning' | 'afternoon' | 'evening' | 'anytime';
export type HabitLogStatus = 'done' | 'partial' | 'skipped' | 'missed' | 'frozen';

/** One active habit of `habits_view`. */
export interface HabitView {
  id: Id;
  name: string;
  icon?: Icon;
  type: HabitTypeKey;
  schedule: HabitScheduleKey;
  perWeek: number;
  everyN: number | null;
  time: HabitTimeKey;
  target: number | null;
  unit: string;
  cue: string;
  /** Due today: scheduled, not skipped, and for a weekly target checked in today or not met yet this week. */
  due: boolean;
  /** Days checked in this week (Monday to today), fully or in part. */
  weekDone: number;
  today: { rowId: Id; status: HabitLogStatus; value: number | null } | null;
  /** The habit's streak columns' definition (Rust `habits::streak`). */
  streak: number;
  best: number;
  rate30: number;
  /** `heatDays` codes, oldest first, ending today: 0 not scheduled · 1 missed / not yet · 2 skipped · 3 frozen · 4 partly done · 5 done · 6 before the habit started. */
  heat: number[];
}

/** `habits_view` result. */
export interface HabitsView {
  habitsDatabaseId: Id | null;
  logDatabaseId: Id | null;
  /** Active habits due today and how many of them are done (partly done is not done). */
  due: number;
  done: number;
  /** This week's check-ins (Monday to today) ÷ what could be expected by now, 0–1; null while nothing could have been missed. */
  week: number | null;
  /** How strict streaks are (the setup answer). */
  grace: 'strict' | 'never_miss_twice' | 'skip_days';
  monthCheckins: number;
  /** Completion (%) of the last 12 calendar weeks (`week`: its Monday), counted as `week` is; empty when `heatDays` is 0. */
  weekly: { week: string; pct: number }[];
  habits: HabitView[];
}

/** `finance_glance` result: Money's one line on Home (3c perf M2). Amounts are decimal strings in `currency`. */
export interface FinanceGlance {
  currency: string;
  /** `YYYY-MM` the budget figures belong to. */
  month: string;
  /** Assigned minus spent in this month's spending envelopes (negative: over budget); absent without a budget. */
  left?: string;
  /** What went out against that budget this month (`left + spent` is the budget itself); without a budget the month's spending, absent when nothing went out. */
  spent?: string;
  toReview: number;
  /** `review`: rows not marked Reviewed; `categorise`: rows without a category (no Reviewed column). */
  reviewKind: 'review' | 'categorise';
  /** When the newest imported row was created (unix ms). */
  lastImportAt?: Ts;
  /** At most one: the spending category most over budget, else a bill due within 3 days. */
  alert?: { kind: 'over' | 'bill'; name: string; amount: string; due?: string };
  /** Answered from a snapshot older than the data or from another day: ask again with `fresh: true`. */
  stale: boolean;
}

// ── Sheet charts and filter (fix round 2; SPEC §11.3 "Sheet charts and filter") ────────────────────────────────────

export type SheetChartType = 'line' | 'bar' | 'area' | 'pie' | 'scatter';

/** What a sheet chart shows. `seriesIn`, `headers` and `labels` left out are detected from the cells (and stored). */
export interface SheetChartSpec {
  type: SheetChartType;
  /** A1 range on the chart's own sheet (`A1:C13`, `A:C`); `#REF!` once all its cells were deleted. */
  range: string;
  title?: string;
  seriesIn?: 'cols' | 'rows';
  /** The first row (series in columns) or column (series in rows) names the series. */
  headers?: boolean;
  /** The first column (series in columns) or row (series in rows) holds the labels (x values of a scatter). */
  labels?: boolean;
  legend?: 'bottom' | 'right' | 'none';
  /** Stack the series (bar and area). */
  stacked?: boolean;
}

/** A chart floating over a sheet; `anchor` is the cells it covers (inclusive). */
export interface SheetChart {
  id: Id;
  spec: SheetChartSpec;
  anchor: Rect;
}

/** One filtered column: the display texts it hides (`''` = empty cells). */
export interface SheetFilterColumn {
  col: number;
  hidden: string[];
}

/** A sheet's filter (an autofilter): the first row of `rect` is the header row. */
export interface SheetFilter {
  rect: Rect;
  cols: SheetFilterColumn[];
  /** Rows the filter hides now, as inclusive runs `[first, last]`. */
  hiddenRows: [number, number][];
}

export interface SheetMeta {
  /** Charts floating over the sheet (left out when there are none). */
  charts?: SheetChart[];
  /** The sheet's filter (left out when it has none). */
  filter?: SheetFilter;
}

/** `sheet_chart_data`: what a chart draws from the sheet's current values (≤ 5,000 points, ≤ 24 series). */
export interface SheetChartData {
  /** Category labels as the cells show them (`1`, `2`, … without a label line). */
  categories: string[];
  /** The label cells as numbers when all are numbers or empty (x values of a scatter). */
  xs?: (number | null)[];
  series: { name: string; values: (number | null)[] }[];
  /** Number format of the first number plotted. */
  numFmt?: string;
  seriesIn: 'cols' | 'rows';
  headers: boolean;
  labels: boolean;
  /** More points or series than a chart draws. */
  truncated: boolean;
  /** Why there is nothing to draw (its cells were deleted). */
  error?: string;
  /** Nothing is left to draw because the filter hides every row that holds a number. */
  allHidden?: boolean;
}

/** `sheet_filter_values` result. */
export interface SheetFilterValues {
  values: { text: string; count: number }[];
  truncated: boolean;
}

// --- shell 2B: auto-lock trigger support (fv-ee#1) ---

/** Whether the app hears a lock trigger's signal on this computer: still starting, watched, or never fires here. */
export type TriggerSupport = 'checking' | 'available' | 'unavailable';

/** `VaultStatus.lockTriggers`: the auto-lock triggers that depend on the operating system. */
export interface LockTriggers {
  /** "When your computer sleeps". */
  sleep: TriggerSupport;
  /** "When you lock your screen or switch users". */
  screenLock: TriggerSupport;
}

export interface VaultStatus {
  /** Filled in by the app from its native signal watchers (absent from older backends: treat as available). */
  lockTriggers?: LockTriggers;
}

// --- finance 2C: one "left to spend", file categories and splits, saved import account, tax range ---------------

export interface FinanceOverview {
  /**
   * What the budget method allows for spending this month (50/30/20: the needs and wants targets; pay yourself first:
   * income less the savings target; track only: income), so Overview reads the figures Budget's hero reads (MO-15).
   * Absent under zero-based and envelopes (they use `toBeAssigned`).
   */
  leftBudget?: Money;
  /** Spending counted against `leftBudget` (`leftToSpend = leftBudget − leftSpent`). */
  leftSpent?: Money;
}

export interface ImportMapping {
  /** The file's own category column (card exports: "Food & Drink", "Shopping"…), matched to a category (MO-N06). */
  category?: number;
}

/** One split line of a statement row (QIF `S`/`E`/`$`), imported as a split part of the row (MO-16). */
export interface FinanceImportSplit {
  /** The category the line's text names, when one matches. */
  categoryId?: Id;
  /** The file's category text for the line, empty when it has none. */
  label: string;
  memo?: string;
  /** Signed like the row. */
  amount: string;
}

export interface FinanceImportPreviewRow {
  /** The file's split lines; the row imports as a split with these parts unless a category is picked for it. */
  splits?: FinanceImportSplit[];
}

export interface ImportMapping {
  /** A column of words that says which way the money went ("debit"/"credit", "DR"/"CR", "Af"/"Bij"). */
  kind?: number;
  /** The column that names each row's account, in a file that holds several. */
  account?: number;
}

export interface FinanceImportStart {
  /** Notes about reading the file. */
  warnings?: string[];
  /** The two readings of the dates when the file fits both: the person says which. */
  dateAmbiguity?: string[];
  /** The accounts the file itself names, when it names several. */
  fileAccounts?: string[];
}

/** One account a file names; its rows are in the preview once `accountId` is known. */
export interface FinanceFileAccount {
  name: string;
  rows: number;
  accountId?: Id;
  leftOut?: boolean;
}

export interface FinanceImportPreviewRow {
  /** The account the row goes into, in a file that holds several. A `transferPair` "#12" is row 12 of the same file. */
  accountId?: Id;
}

export interface FinanceImportPreview {
  /** Rows whose category is a suggestion of the built-in list. */
  suggested?: number;
  fileAccounts?: FinanceFileAccount[];
  /** Category names of the file that the budget does not have. */
  unknownCategories?: string[];
  /** Lines that are no transactions (a total line). */
  unread?: { count: number; lines: string[] };
}

/** `finance_category_history`: amounts are decimal strings, oldest month first. */
export interface FinanceCategoryHistory {
  currency: string;
  months: string[];
  rows: { categoryId?: Id; name: string; group: string; amounts: string[]; total: string; average: string }[];
  totals: string[];
  /** The finished months the averages are taken over. */
  averageOver: number;
}

export interface LedgerTxn {
  /** Receipts kept with it. */
  receipts?: { assetId: Id; name: string }[];
}

export interface FinanceImportPreview {
  /** Rows whose split lines do not add up to the row: they import as one row (MO-16). */
  unsplit?: number;
}

export interface TaxInput {
  /** Some answers are guesses: the estimate adds `range`, the likely balance if income is 10% lower or higher (MO-31). */
  incomplete?: boolean;
}

// ---- fix2c-apps r2 (append-only): a tune-up's review also lists what it takes away ----
/** A record a tune-up takes away or leaves: a plan item, or a generated row (`kind: 'row'`, its database's key in
 * `parentKey`); a reminder carries its template's key in `parentKey` and the template's title. A choice of a select
 * property the new answers turn on or off is `kind: 'option'`, keyed `<db>.prop:<prop>.opt:<option>`, titled by the
 * choice, with its database's key in `parentKey` (apps round 3: Taxes outside the US). */
export type PlanDiffItem = Omit<GenerationPlanItem, 'kind'> & { kind: GenerationItemKind | 'row' | 'option' };
export interface PlanDiff {
  /** Records the new answers no longer make, unchanged since the app made them: pages, databases and sheets go to
   * the Trash, generated rows and pending reminders are deleted. Absent from older backends. */
  remove?: PlanDiffItem[];
  /** Records the new answers no longer make that the user changed: the tune-up leaves them as they are. */
  stay?: PlanDiffItem[];
}

// ---- docs-sheets r3 (append-only): a chart's settings changed in place ----
/** `sheet_chart_set` with `update: true` (the chart settings popover) changes a chart that is there; one deleted
 * meanwhile (in another window) is refused with NOT_FOUND "chart not found", never brought back as an upsert would. */
export type SheetChartUpdate = { id: Id; spec: SheetChartSpec; anchor: Rect; update: true };

// ---- finance r3 (append-only): each Investments account's cost-basis method (r3-fin-basis) ----
/** How a sale's cost is worked out: first in, first out, or average cost (pooled per account and security). An
 * account uses its own "Basis method" (`iacct.basis`), else the method chosen in Portfolio's setup (`basis`). */
export type CostBasisMethod = 'fifo' | 'average';
export interface PortfolioBook {
  /** Each account's method, as its lots are rebuilt. Absent from older backends. */
  basisMethods?: Record<Id, CostBasisMethod>;
  /** The setup's method, which accounts without one of their own use. */
  basisDefault?: CostBasisMethod;
}
export interface RealizedLot {
  /** The account that sold. */
  accountId?: Id;
}
export interface RealizedReport {
  /** The methods behind the year's sales (every account's when nothing was sold), sorted. */
  methods?: CostBasisMethod[];
}

// ---- shell r4 (append-only): a Getting Started tick never conflicts with typing on the page (r4-sh-gsconflict) ----
/** `page:changed.byApp`: the app made `docRev` by ticking the to-do `tickedBlockId` of the document at `baseRev`
 * (Getting Started ticks itself as you try each thing). An editor at `baseRev` ticks the same to-do in its own copy,
 * outside undo history, and carries on from `docRev` with its unsaved typing; a `page_save_doc` based on `baseRev`
 * is saved on top of the tick (the to-do ticked in it too) instead of failing with CONFLICT. */
export interface PageChangedByApp {
  baseRev: Rev;
  tickedBlockId: string;
}

// ---- shell r4 (append-only): a table import's warnings reach the import result (r4-sh-csvwarn) ----
/** `db_import_csv` result, as Rust returns it. `warnings` are shown as worded, for example "2 values couldn’t be
 * converted and were left empty." (a cell whose text does not fit its column's type is left empty) or "Only the
 * first 200 columns were imported.". Absent from older backends. */
export interface DbImportCsvResult {
  databaseId: Id;
  inserted: number;
  /** With `matchBy`: rows that were there and got new values, and those that already said the same. */
  updated?: number;
  unchanged?: number;
  /** For `import_undo`. */
  importId?: Id;
  warnings?: string[];
}

// ---- money 1.0 (append-only): corrections in place ----
export type RecurringItemKind = 'bill' | 'subscription' | 'income' | 'transfer';
export interface FinanceOverview {
  /** This month's outflow without a category in on-budget accounts (transfers left out, ≥ 0). It is spent money, so every
   *  "left" figure counts it: `leftSpent` includes it, and `spendingBudget` takes it off `remaining`. */
  uncategorizedOut?: Money;
  /** Investments' currency when an installed Investments is not in `netWorth` because Money uses another currency. */
  investmentsLeftOut?: string;
}
export interface BudgetMonth {
  /** As {@link FinanceOverview.uncategorizedOut}, for this month; `leftSpent` includes it. */
  uncategorizedOut?: string;
}
export interface FinanceGlance {
  /** As {@link FinanceOverview.uncategorizedOut}: already taken off `left`; absent when zero. */
  uncategorizedOut?: string;
}
export interface LedgerRecurring {
  /** Where a transfer goes (`rec.to_account`); absent when the database has no such column or none is chosen. */
  toAccountId?: Id | null;
}

// ---- invest 1.0 (append-only): contribution limits, itemised floors, the first flow, positions already owned ----
/** Yearly limits of the accounts whose deposits lower AGI (decimal strings; `[from, to]` income ranges per filing status). */
export interface TaxContributionLimits {
  /** IRA limit under age 50, and what is added from 50. */
  ira: string;
  iraCatchUp: string;
  /** Income over which a traditional IRA stops being deductible for someone with a retirement plan at work. */
  iraCoveredPhaseout: Record<string, [string, string]>;
  hsaSelf: string;
  hsaFamily: string;
  /** Added to the HSA limit from age 55. */
  hsaCatchUp: string;
}
export interface TaxPackInfo {
  limits?: TaxContributionLimits;
  /** Itemised kinds that count only above a share of AGI, with that share as a fraction (`medical` "0.075"). */
  itemizedFloors?: Record<string, string>;
}
/** What both engines also answer beside the figures above (decimal strings); the quarterly plan reads them back. */
export interface TaxEstimate {
  addlMedicare?: string;
  /** The part of `credits` paid out beyond the tax: it lowers `balance`, not `totalTax`. */
  refundableCredits?: string;
  withheld?: string;
  estimatedPaid?: string;
  filingStatus?: string;
  packId?: string;
}
export interface PortfolioSummary {
  /** Day of the first money put in ("YYYY-MM-DD"); absent before the first one. A return is worded by how long this is. */
  since?: string;
}
/** What `export_everything` wrote: the size, and how much of each kind is in it. */
export interface ExportEverythingResult {
  bytes: number;
  counts: { pages: number; databases: number; rows: number; spreadsheets: number; files: number; events: number };
}
