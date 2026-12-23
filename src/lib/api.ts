import { invoke } from '@tauri-apps/api/core';
import type { ClaudeModel } from './models';
import type {
  SharedItem,
  Backup, BackupStatus,
  Account,
  AiChatReply,
  AiPendingChange,
  ChatSummary,
  SavedChat,
  AiRow,
  AiStatus,
  ClaudeUsageRow,
  AccountInput,
  Capture,
  CaptureSync,
  CaptureImage,
  CaptureAsked,
  CaptureIngested,
  CompanionApplied,
  CompanionCaughtUp,
  CompanionConflict,
  CompanionSnapshot,
  CompanionStatus,
  WifiFound,
  WifiReport,
  WifiStatus,
  CardsOverview,
  CardTerm,
  CardTermChange,
  CashbackQuote,
  Category,
  CategoryInput,
  Holding,
  HoldingInput,
  InvestmentLotInput,
  Scheme,
  Debt,
  DebtInput,
  DebtAdditionInput,
  DebtPaymentInput,
  PersonRepaymentInput,
  ImportCommitRow,
  ImportPreviewRow,
  ImportResult,
  InvestmentTab,
  Folder,
  FolderInput,
  Label,
  LabelInput,
  Person,
  PersonInput,
  Overview,
  Paise,
  PricePoint,
  StatementRow,
  ValuePoint,
  BulkResult,
  Transaction,
  TransactionInput,
  TransactionPatch,
  MailChecked,
  MailProvider,
  MailStatus,
  MailSuggestion,
  SignalDryRun,
  SignalField,
  SignalSource,
  TransactionQuery,
  TaxYear,
  TransactionSummary,
  TxTemplate,
  TxTemplateInput,
  Plan,
  PlanInput,
  PlanOccurrence,
} from './types';

export const isDesktop =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isDesktop) {
    throw new Error(
      'flow stores your book in a local SQLite file, so it needs the desktop shell. Run `yarn tauri dev`.',
    );
  }
  return invoke<T>(cmd, args);
}

export const api = {
  listAccounts: () => call<Account[]>('list_accounts'),
  saveAccount: (input: AccountInput) => call<Account>('save_account', { input }),
  setAccountArchived: (id: string, archived: boolean) =>
    call<void>('set_account_archived', { id, archived }),
  deleteAccount: (id: string) => call<void>('delete_account', { id }),
  reorderAccounts: (ids: string[]) => call<void>('reorder_accounts', { ids }),

  listCategories: () => call<Category[]>('list_categories'),
  saveCategory: (input: CategoryInput) => call<Category>('save_category', { input }),
  reorderCategories: (ids: string[]) => call<void>('reorder_categories', { ids }),
  categoryUsage: () => call<Record<string, number>>('category_usage'),
  reassignCategory: (from: string, to: string, includeChildren: boolean) =>
    call<number>('reassign_category', { from, to, includeChildren }),
  deleteCategory: (id: string, reassignTo: string | null, deleteChildren: boolean) =>
    call<void>('delete_category', { id, reassignTo, deleteChildren }),

  listTransactions: (query?: TransactionQuery) =>
    call<Transaction[]>('list_transactions', { query: query ?? null }),
  transactionSummary: (query?: TransactionQuery) =>
    call<TransactionSummary>('transaction_summary', { query: query ?? null }),
  transaction: (id: string) => call<Transaction>('transaction', { id }),
  saveTransaction: (input: TransactionInput) =>
    call<Transaction>('save_transaction', { input }),
  deleteTransaction: (id: string) => call<void>('delete_transaction', { id }),
  updateTransactions: (ids: string[], patch: TransactionPatch) =>
    call<BulkResult>('update_transactions', { ids, patch }),
  deleteTransactions: (ids: string[]) => call<number>('delete_transactions', { ids }),

  overview: (month: string, span = 1) => call<Overview>('overview', { month, span }),

  /** Every credit card: what is owed, what is billed, what the window bought. */
  /** The days a card's terms changed, oldest first. */
  cardTerms: (accountId: string) => call<CardTerm[]>('card_terms', { accountId }),
  /** Records what the terms became on a day — the limit, the day the statement
   *  closes, the day the bill is due, or any of them. One dated today also
   *  moves the card itself, so the two never disagree. */
  saveCardTerm: (
    accountId: string,
    effectiveOn: string,
    terms: CardTermChange,
    note: string | null = null,
  ) => call<CardTerm>('save_card_term', {
    accountId,
    effectiveOn,
    creditLimit: terms.creditLimit ?? null,
    statementDay: terms.statementDay ?? null,
    dueDay: terms.dueDay ?? null,
    cashbackRateE4: terms.cashbackRateE4 ?? null,
    cashbackCap: terms.cashbackCap ?? null,
    note,
  }),
  /** What a purchase being written would earn back on the card it is on. */
  cashbackQuote: (accountId: string, occurredAt: string, amount: Paise, id: string | null) =>
    call<CashbackQuote>('cashback_quote', { accountId, occurredAt, amount, id }),
  deleteCardTerm: (id: string) => call<void>('delete_card_term', { id }),

  /** Every card over a window. Months on the strip by default; `from`/`to`
   *  name the days instead, for a window no run of months can describe — a
   *  billing cycle, or the whole of a card's life. */
  cards: (month: string, span = 1, from: string | null = null, to: string | null = null) =>
    call<CardsOverview>('cards', { month, span, from, to }),

  /** A financial year of earnings, grouped by the head each is filed under.
   *  Computes no tax, on purpose. */
  taxYear: (fy: number) => call<TaxYear>('tax_year', { fy }),
  /** Which financial years the book has anything to say about. */
  taxYears: () => call<number[]>('tax_years'),
  /** Every category that has been given a tax head, as categoryId -> tag. */
  taxMap: () => call<Record<string, string>>('tax_map'),
  /** Files a category under a head; null puts it back on the undecided pile. */
  setTaxTag: (categoryId: string, tag: string | null) =>
    call<void>('set_tax_tag', { categoryId, tag }),
  /** The year as CSV, one row per posting, for whoever actually files it. */
  taxExport: (fy: number) => call<string>('tax_export', { fy }),

  /** Reads a bank statement file into rows. Touches nothing. */
  parseStatement: (path: string) => call<StatementRow[]>('parse_statement', { path }),
  /** Holds parsed rows against one account: matched, or new with a guess. */
  previewStatementImport: (accountId: string, rows: StatementRow[]) =>
    call<ImportPreviewRow[]>('preview_statement_import', { accountId, rows }),
  aiStatus: () => call<AiStatus>('ai_status'),
  aiSaveKey: (key: string) => call<void>('ai_save_key', { key }),
  aiForgetKey: () => call<void>('ai_forget_key'),
  aiTest: () => call<string>('ai_test'),
  /** What Claude has used and cost, by day, purpose and model. */
  claudeUsage: () => call<ClaudeUsageRow[]>('claude_usage'),
  /** Reads statements with Claude. Progress arrives as `ai-read-progress`
   *  events carrying `run`. */
  aiReadStatements: (run: string, paths: string[], accountId: string, from: string, to: string) =>
    call<AiRow[]>('ai_read_statements', { run, paths, accountId, from, to }),
  /** Answers the last question in `messages` from the book. The messages
   *  are the Claude API's own, opaque here; the answer streams in as
   *  `ai-chat-progress` events tagged with `run`. */
  aiChat: (run: string, messages: unknown[], model: ClaudeModel, decisions?: Record<string, boolean>) =>
    call<AiChatReply>('ai_chat', { run, messages, decisions: decisions ?? null, model }),
  aiChatStop: (run: string) => call<void>('ai_chat_stop', { run }),
  /** Saved conversations, latest first. */
  chatList: () => call<ChatSummary[]>('chat_list'),
  chatLoad: (id: string) => call<SavedChat>('chat_load', { id }),
  chatSave: (id: string, title: string, messages: unknown[], pending: AiPendingChange[]) =>
    call<void>('chat_save', { id, title, messages, pending }),
  chatDelete: (id: string) => call<void>('chat_delete', { id }),
  chatRename: (id: string, title: string) => call<void>('chat_rename', { id, title }),
  /** Posts the agreed rows, wearing the Triage label where asked. A row
   *  marked as not affecting the balance is absorbed by the openings it
   *  touches, so recording it moves nothing. */
  commitStatementImport: (accountId: string, rows: ImportCommitRow[]) =>
    call<ImportResult>('commit_statement_import', { accountId, rows }),
  listLabels: () => call<Label[]>('list_labels'),
  saveLabel: (input: LabelInput) => call<Label>('save_label', { input }),
  /** The label goes and comes off every posting; the postings stay. */
  deleteLabel: (id: string) => call<void>('delete_label', { id }),

  /** Everyone the phone's Contacts has told the book about. */
  listPeople: () => call<Person[]>('list_people'),
  /** Found by id, or by name, or made. */
  savePerson: (input: PersonInput) => call<Person>('save_person', { input }),
  /** Many at once, as one change: a refresh from Contacts. */
  savePeople: (inputs: PersonInput[]) => call<Person[]>('save_people', { inputs }),
  /** The link and the face go; debts and postings name them as before. */
  deletePerson: (id: string) => call<void>('delete_person', { id }),

  /** Every folder, with what it holds already added up. */
  listFolders: () => call<Folder[]>('list_folders'),
  saveFolder: (input: FolderInput) => call<Folder>('save_folder', { input }),
  /** The folder goes; every posting it held stays where it was. */
  deleteFolder: (id: string) => call<void>('delete_folder', { id }),
  /** Puts postings in a folder. Answers with how many were not in it already,
   *  so gathering the same run twice reports the truth. */
  addToFolder: (folderId: string, ids: string[]) =>
    call<number>('add_to_folder', { folderId, ids }),
  /** Takes postings back out. They are untouched otherwise. */
  removeFromFolder: (folderId: string, ids: string[]) =>
    call<void>('remove_from_folder', { folderId, ids }),
  /** Pins one label across a selection, or takes it off. Resolves with how
   *  many postings actually changed — one already wearing it is not an edit. */
  labelTransactions: (ids: string[], labelId: string, on: boolean) =>
    call<number>('label_transactions', { ids, labelId, on }),
  /** "Filed right": clears Triage and teaches the importer the filing. */
  confirmTriage: (ids: string[]) => call<number>('confirm_triage', { ids }),

  /** Reads whatever has been dictated into the drop file and files what it
   *  can, writing the phone's word list back out on the way. Safe to call as
   *  often as you like: a line already read is refused by its own digest. */
  syncCaptures: () => call<CaptureSync>('sync_captures'),

  /** Claude reads a typed sentence, an SMS or a picture, and it is posted
   *  (sure, with capture auto mode on) or left in the Inbox. */
  captureIngest: (
    text: string | null,
    image: CaptureImage | null,
    source?: string,
    account?: string | null,
    asked?: CaptureAsked | null,
  ) =>
    call<CaptureIngested>('capture_ingest', {
      text, image, source: source ?? null, account: account ?? null, asked: asked ?? null,
    }),
  /** What the share extension has left, oldest first. Empty off the phone. */
  sharedList: () => call<SharedItem[]>('shared_list'),
  /** Where the app was asked to open to (`flowapp://quick`), taken once. */
  takeOpenUrl: () => call<string | null>('take_open_url'),
  /** Whether this is flow dev, on a copy of the book. See docs/dev.md. */
  isDev: () => call<boolean>('is_dev'),
  /** A chat attachment's picture as a data URL, or null for anything else. */
  filePreview: (path: string) => call<string | null>('file_preview', { path }),
  /** Claude reads one shared picture or PDF as a capture. */
  sharedLogFile: (path: string, note: string | null, account: string | null = null, asked: CaptureAsked | null = null) =>
    call<CaptureIngested>('shared_log_file', { path, note, account, asked }),
  /** Keeps a share's files for a chat in Ask and clears the share. */
  sharedClaim: (id: string) => call<string[]>('shared_claim', { id }),
  /** Clears a share once it has been dealt with. */
  sharedDone: (id: string) => call<void>('shared_done', { id }),
  /** Where the phone's half of the book stands. See docs/companion.md. */
  companionStatus: () => call<CompanionStatus>('companion_status'),
  /** Takes in the phone's changes now and publishes the book. Null when no
   *  companion folder is set. */
  companionSync: () => call<CompanionApplied | null>('companion_sync'),
  /** On a companion: takes in the owner's newer snapshot. Null when there
   *  is nothing newer. */
  companionCatchUp: () => call<CompanionCaughtUp | null>('companion_catch_up'),
  /** On the owner: publishes a last snapshot and becomes a companion. */
  companionHandOver: () => call<CompanionSnapshot>('companion_hand_over'),
  /** Makes the shared folder's snapshot this device's book of record. */
  companionTakeOver: () => call<CompanionCaughtUp>('companion_take_over'),
  /** The phone's changes that were held rather than applied. */
  companionConflicts: () => call<CompanionConflict[]>('companion_conflicts'),
  /** Applies a held change over the row as it is now, or drops it. */
  companionResolve: (id: string, accept: boolean) =>
    call<void>('companion_resolve', { id, accept }),
  /** Wi-Fi sync: who this device is paired with, and where the Mac listens.
   *  See docs/wifi-sync.md. */
  wifiStatus: () => call<WifiStatus>('wifi_status'),
  /** On the Mac: opens a five-minute pairing window and returns its code. */
  wifiStartPairing: () => call<{ code: string; secondsLeft: number }>('wifi_start_pairing'),
  wifiStopPairing: () => call<void>('wifi_stop_pairing'),
  /** On the phone: Macs running flow on this Wi-Fi. Takes a few seconds. */
  wifiBrowse: () => call<WifiFound[]>('wifi_browse'),
  /** On the phone: pairs with the Mac at `target` using its code. */
  wifiPair: (target: string, code: string) => call<string>('wifi_pair', { target, code }),
  /** One round with the paired Mac. */
  wifiSync: (peer?: string) => call<WifiReport>('wifi_sync', { peer: peer ?? null }),
  wifiForget: (id: string) => call<void>('wifi_forget', { id }),
  wifiSetAuto: (on: boolean) => call<void>('wifi_set_auto', { on }),
  /** The captures still waiting for a person, newest first. */
  listCaptures: () => call<Capture[]>('list_captures'),
  /** Everything said out loud that made it into the ledger, newest first.
   *  Each row reads its figures off the posting it became, so correcting a
   *  transaction corrects the record of it. */
  captureHistory: () => call<Capture[]>('capture_history'),
  /** Everyone this book has paid or been paid by, most seen first. Transfers
   *  are left out: their merchant is bookkeeping, not anybody you paid. */
  knownMerchants: () => call<string[]>('known_merchants'),
  /** Writes one waiting capture into the ledger, with whatever the Inbox
   *  filled in for what could not be worked out. */
  postCapture: (id: string, input: TransactionInput) =>
    call<Transaction>('post_capture', { id, input }),
  /** Takes one off the pile without writing anything. */
  dismissCapture: (id: string) => call<void>('dismiss_capture', { id }),

  /** Where a transaction came from, oldest first. See docs/signals.md. */
  signalSources: (id: string) => call<SignalSource[]>('signal_sources', { id }),
  /** Says a waiting capture is about this entry: it is joined to it, and
   *  fills in what the entry was missing. */
  signalLink: (id: string, transactionId: string) => call<void>('signal_link', { id, transactionId }),
  /** Takes it off again, and puts back what it wrote. */
  signalUnlink: (id: string) => call<void>('signal_unlink', { id }),
  /** None of the entries it was offered. */
  signalApart: (id: string) => call<void>('signal_apart', { id }),
  /** Takes one thing a linked capture says over what the entry has. */
  signalTake: (id: string, field: SignalField) => call<void>('signal_take', { id, field }),
  /** Runs the matching over what is already here. Changes nothing. */
  signalDryRun: () => call<SignalDryRun>('signal_dry_run'),

  mailStatus: () => call<MailStatus>('mail_status'),
  /** Signs in, and keeps the mailbox only if that works. */
  mailAdd: (provider: MailProvider, address: string, password: string) =>
    call<void>('mail_add', { provider, address, password }),
  mailRemove: (address: string) => call<void>('mail_remove', { address }),
  mailSetSenders: (senders: string[]) => call<void>('mail_set_senders', { senders }),
  /** Who lately sent something that looks like a receipt. */
  mailSuggest: () => call<MailSuggestion[]>('mail_suggest'),
  mailCheck: () => call<MailChecked>('mail_check'),

  /** Every saved template, what you reach for most at the top. */
  listTemplates: () => call<TxTemplate[]>('list_templates'),
  /** Writes one whole: what it says, its parts, and the labels it pins. */
  saveTemplate: (input: TxTemplateInput) => call<TxTemplate>('save_template', { input }),
  /** The template goes; every posting written from it stays. */
  deleteTemplate: (id: string) => call<void>('delete_template', { id }),
  /** Counts one posting written from a template, so the list keeps what you
   *  actually reach for near the top. Called once the posting is saved. */
  useTemplate: (id: string) => call<void>('use_template', { id }),

  /** Every plan, with what the ledger says each is actually costing. */
  listPlans: () => call<Plan[]>('list_plans'),
  savePlan: (input: PlanInput) => call<Plan>('save_plan', { input }),
  deletePlan: (id: string) => call<void>('delete_plan', { id }),
  setPlanArchived: (id: string, archived: boolean) =>
    call<void>('set_plan_archived', { id, archived }),
  /** Lets the cycle now due go by unpaid — a waived bill, a month off. */
  skipPlan: (id: string) => call<Plan>('skip_plan', { id }),
  /** Writes the posting this cycle was reviewed into and points the plan at
   *  it, in one go. */
  payPlan: (id: string, input: TransactionInput) =>
    call<Transaction>('pay_plan', { id, input }),
  /** Every turn of every live plan between two dates, paid ones included. */
  planCalendar: (from: string, to: string) =>
    call<PlanOccurrence[]>('plan_calendar', { from, to }),
  /** The whole life of one plan, oldest cycle first — paid, let go and
   *  missed alike. What a plan's own page is drawn from. */
  planTimeline: (id: string) => call<PlanOccurrence[]>('plan_timeline', { id }),
  /** Says these postings belong to this plan. Nothing counts for a plan
   *  until it does — a plan never claims a payment on its own. */
  linkPlanPostings: (planId: string, ids: string[]) =>
    call<number>('link_plan_postings', { planId, ids }),
  /** Takes a posting back off a plan. The posting itself is untouched. */
  unlinkPlanPosting: (planId: string, transactionId: string) =>
    call<void>('unlink_plan_posting', { planId, transactionId }),
  /** Which plan each of these postings already backs, by posting id. */
  plansOfPostings: (ids: string[]) =>
    call<Record<string, string>>('plans_of_postings', { ids }),

  listDebts: () => call<Debt[]>('list_debts'),
  saveDebt: (input: DebtInput) => call<void>('save_debt', { input }),
  deleteDebt: (id: string) => call<void>('delete_debt', { id }),
  /** The postings one debt is made of — linked, not guessed at by name. */
  debtEntries: (id: string) => call<Transaction[]>('debt_entries', { id }),
  saveDebtPayment: (input: DebtPaymentInput) =>
    call<void>('save_debt_payment', { input }),
  deleteDebtPayment: (id: string) => call<void>('delete_debt_payment', { id }),
  savePersonRepayment: (input: PersonRepaymentInput) =>
    call<string>('save_person_repayment', { input }),
  deletePersonRepayment: (id: string) => call<void>('delete_person_repayment', { id }),
  saveDebtAddition: (input: DebtAdditionInput) =>
    call<void>('save_debt_addition', { input }),
  deleteDebtAddition: (id: string) => call<void>('delete_debt_addition', { id }),

  listHoldings: () => call<Holding[]>('list_holdings'),
  saveHolding: (input: HoldingInput) => call<void>('save_holding', { input }),
  deleteHolding: (id: string) => call<void>('delete_holding', { id }),
  saveInvestmentLot: (input: InvestmentLotInput) =>
    call<void>('save_investment_lot', { input }),
  deleteInvestmentLot: (id: string) => call<void>('delete_investment_lot', { id }),
  refreshPrices: () => call<void>('refresh_prices'),
  /** One holding's price line. `days` bounds the window; null asks for all. */
  holdingSeries: (id: string, days: number | null) =>
    call<PricePoint[]>('holding_series', { id, days }),
  /** Every holding's line at once, keyed by holding id. */
  holdingSeriesAll: (days: number | null) =>
    call<Record<string, PricePoint[]>>('holding_series_all', { days }),

  /** What one holding of yours has been worth, day by day: the units you held
   *  at each day's price, rather than the scheme's own NAV line. */
  holdingValueSeries: (id: string, days: number | null) =>
    call<ValuePoint[]>('holding_value_series', { id, days }),

  /** The same, for every holding at once. */
  holdingValueSeriesAll: (days: number | null) =>
    call<Record<string, ValuePoint[]>>('holding_value_series_all', { days }),
  /** What the gold held has been worth, day by day. Null counts every piece. */
  goldValueSeries: (days: number | null, purityE4: number | null) =>
    call<ValuePoint[]>('gold_value_series', { days, purityE4 }),

  /** What a gram of gold has gone for, day by day, at a fineness. Null reads
   *  it as 24K. A fact about the market, not about the pieces you hold. */
  goldRateSeries: (days: number | null, purityE4: number | null) =>
    call<PricePoint[]>('gold_rate_series', { days, purityE4 }),

  /** What everything held has been worth, day by day, as one line. */
  portfolioValueSeries: (days: number | null) =>
    call<ValuePoint[]>('portfolio_value_series', { days }),

  /** The same, for one sleeve of it: 'fund', 'gold' or 'deposit'. */
  sleeveValueSeries: (sleeve: InvestmentTab, days: number | null) =>
    call<ValuePoint[]>('sleeve_value_series', { days, sleeve }),
  searchSchemes: (query: string) => call<Scheme[]>('search_schemes', { query }),

  getSetting: (key: string) => call<string | null>('get_setting', { key }),
  listSettings: () => call<Record<string, string>>('list_settings'),
  setSetting: (key: string, value: string) => call<void>('set_setting', { key, value }),

  /** Writes the whole book to a file. Resolves with where it went. */
  exportBook: (to: string) => call<string>('export_book', { to }),
  /** Reads one back over this book. Resolves with where the old one was kept. */
  importBook: (from: string) => call<string>('import_book', { from }),
  /** The daily copies on this device, newest first. */
  backupStatus: () => call<BackupStatus>('backup_status'),
  /** Takes today's copy if it hasn't been taken. Null when it already was. */
  backupIfDue: () => call<Backup | null>('backup_if_due'),
  /** Takes a copy now. */
  backupNow: () => call<Backup>('backup_now'),
  /** Reads a daily copy back over this book. Resolves with where the old one was kept. */
  restoreBackup: (name: string) => call<string>('restore_backup', { name }),
  resetAll: () => call<void>('reset_all'),
};
