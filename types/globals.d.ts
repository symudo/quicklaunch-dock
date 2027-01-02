interface QLDockUrlValidationResult {
  valid: boolean;
  url?: string;
  scheme?: string;
  kind?: 'web' | 'custom';
  reason?: string;
}

interface QLDockBadgeInfo {
  char: string;
  gradient: string;
}

type QLDockIconType = 'auto' | 'emoji' | 'image';

interface QLDockItem {
  id: string;
  name: string;
  url: string;
  iconType: QLDockIconType;
  iconValue: string;
}

interface QLDockItemInput {
  id?: string;
  name?: string;
  url?: string;
  iconType?: string;
  iconValue?: string;
}

interface QLDockSettings {
  side: 'right' | 'left';
  topPercent: number;
  hoverOpen: boolean;
  layout: 'grid' | 'list';
  theme: 'auto' | 'light' | 'dark';
  launchMode: 'direct' | 'relay';
  autoFavicon: boolean;
  hiddenHosts: string[];
}

interface QLDockUsageRecord {
  count: number;
  lastUsedAt: string | number | Date;
}

interface QLDockChangeDelta {
  items?: QLDockItem[];
  settings?: QLDockSettings;
  faviconGranted?: boolean;
  usage?: Record<string, QLDockUsageRecord>;
}

interface QLDockExportPayload {
  app: string;
  version: number;
  exportedAt: string;
  settings: QLDockSettings;
  items: QLDockItem[];
}

interface QLDockImportResult {
  items: QLDockItem[];
  settings: QLDockSettings | null;
}

interface QLDockOpenLinkResponse {
  ok: boolean;
  kind?: 'web' | 'custom';
  error?: string;
}

interface QLDockProtocolApi {
  validateUrl(rawUrl: unknown): QLDockUrlValidationResult;
  validateImageUrl(rawUrl: unknown): boolean;
  takeGraphemes(text: unknown, count?: number): string;
  getBadgeInfo(name?: string, url?: string): QLDockBadgeInfo;
}

interface QLDockStoreApi {
  STORAGE_KEY_ITEMS: string;
  STORAGE_KEY_SETTINGS: string;
  STORAGE_KEY_KNOWN_SCHEMES: string;
  STORAGE_KEY_FAVICON_GRANTED: string;
  STORAGE_KEY_USAGE: string;
  DEFAULT_SETTINGS: QLDockSettings;
  SAMPLE_ITEMS: QLDockItemInput[];
  normalizeItem(raw: unknown): QLDockItem | null;
  normalizeSettings(raw: unknown): QLDockSettings;
  normalizeUsageMap(raw: unknown): Record<string, QLDockUsageRecord>;
  isHostHidden(settings: QLDockSettings | null | undefined, hostname: string): boolean;
  loadItems(): Promise<QLDockItem[]>;
  loadSettings(): Promise<QLDockSettings>;
  loadUsage(): Promise<Record<string, QLDockUsageRecord>>;
  loadAll(): Promise<{
    items: QLDockItem[];
    settings: QLDockSettings;
    faviconGranted: boolean;
    usage: Record<string, QLDockUsageRecord>;
  }>;
  getFaviconPermissionGranted(): Promise<boolean>;
  setFaviconPermissionGranted(granted: boolean): Promise<boolean>;
  saveSettings(partial: Partial<QLDockSettings>): Promise<QLDockSettings>;
  toggleHiddenHost(hostname: string, forceHidden?: boolean): Promise<QLDockSettings>;
  getKnownSchemes(): Promise<Record<string, boolean>>;
  markSchemeKnown(scheme: string): Promise<Record<string, boolean>>;
  removeKnownScheme(scheme: string): Promise<Record<string, boolean>>;
  clearKnownSchemes(): Promise<Record<string, boolean>>;
  addItem(rawItem: QLDockItemInput): Promise<{ item: QLDockItem; items: QLDockItem[] }>;
  addItemsBatch(rawItems: QLDockItemInput[]): Promise<{ added: QLDockItem[]; items: QLDockItem[] }>;
  updateItem(id: string, patch: QLDockItemInput): Promise<{ item: QLDockItem; items: QLDockItem[] }>;
  removeItem(id: string): Promise<QLDockItem[]>;
  recordUsage(id: string, now?: string | number | Date | null): Promise<Record<string, QLDockUsageRecord>>;
  clearUsage(): Promise<Record<string, QLDockUsageRecord>>;
  moveItem(id: string, direction: number): Promise<QLDockItem[]>;
  reorderItems(fromId: string, toId: string): Promise<QLDockItem[]>;
  addSampleItems(): Promise<QLDockItem[]>;
  buildExportPayload(items: QLDockItem[], settings: Partial<QLDockSettings>): QLDockExportPayload;
  parseImportPayload(jsonText: string): QLDockImportResult;
  importFromJson(jsonText: string): Promise<{ items: QLDockItem[]; settings: QLDockSettings }>;
  onChange(callback: (delta: QLDockChangeDelta) => void | Promise<void>): () => void;
  onSettingsChange(callback: (settings: QLDockSettings) => void | Promise<void>): () => void;
  openLink(item: Pick<QLDockItem, 'name' | 'url'>): Promise<QLDockOpenLinkResponse>;
}

interface QLDockRegProtocolEntry {
  scheme: string;
  url: string;
  name: string;
  description: string;
  command: string;
  scope: string;
  iconType: QLDockIconType;
  iconValue: string;
}

interface QLDockRegParseResult {
  protocols: QLDockRegProtocolEntry[];
  skippedKeys: number;
}

interface QLDockRegParserApi {
  decodeRegBytes(input: string | ArrayBuffer | Uint8Array): string;
  parseRegText(text: string): QLDockRegParseResult;
  parseRegBuffer(bufferOrBytes: string | ArrayBuffer | Uint8Array): QLDockRegParseResult;
  deriveDisplayName(scheme: string, description: string, command: string): string;
  suggestIconForScheme(scheme: string): { iconType: QLDockIconType; iconValue: string };
}

interface QLDockRuntimeLike {
  getURL?: (path: string) => string;
  getManifest?: () => { permissions?: string[]; optional_permissions?: string[] } | null | undefined;
}

interface QLDockPermissionsLike {
  contains?: (
    permissions: chrome.permissions.Permissions,
    callback?: (result: boolean) => void
  ) => void | Promise<boolean>;
  request?: (
    permissions: chrome.permissions.Permissions,
    callback?: (granted: boolean) => void
  ) => void | Promise<boolean>;
}

interface QLDockFaviconOptions {
  enabled?: boolean;
  granted?: boolean;
}

interface QLDockFormDraft {
  name?: string;
  url?: string;
  iconType?: QLDockIconType | string;
  iconDraft?: {
    emoji?: string;
    image?: string;
  };
  createdAt?: number;
}

interface QLDockCurrentPageInput {
  title?: string;
  url?: string;
}

interface QLDockCurrentPageCapture {
  capturable: boolean;
  name: string;
  url: string;
  host: string;
  reason: string;
}

interface QLDockPanelOptions {
  mode?: 'dock' | 'popup' | 'tab';
  initialView?: string;
  initialEditingId?: string | null;
  initialFormDraft?: QLDockFormDraft | null;
  currentHostname?: string;
  getCurrentPage?: () => QLDockCurrentPageInput | null | Promise<QLDockCurrentPageInput | null>;
  onLockChange?: (locked: boolean) => void;
  onSettingsChange?: (settings: QLDockSettings) => void;
  onReady?: () => void;
  onRender?: () => void;
  onLaunched?: (item: QLDockItem) => void;
}

interface QLDockPanelApi {
  handleEscape(): boolean;
  focusPrimary(): void;
  canDismissOnEscape(): boolean;
  destroy(): void;
  getSettings(): QLDockSettings;
}

interface QLDockNamespace {
  protocol?: QLDockProtocolApi;
  store?: QLDockStoreApi;
  regParser?: QLDockRegParserApi;
  PANEL_CSS?: string;
  mountPanel?: (container: HTMLElement, options?: QLDockPanelOptions) => QLDockPanelApi;
  resolveAutoFaviconUrl?: (
    rawUrl: string,
    protocol: QLDockProtocolApi,
    runtime?: QLDockRuntimeLike | null,
    options?: QLDockFaviconOptions
  ) => string | null;
  resolveCurrentPageCapture?: (
    rawPage: QLDockCurrentPageInput | null | undefined,
    protocol: QLDockProtocolApi
  ) => QLDockCurrentPageCapture;
  supportsOptionalFaviconSetting?: (runtime?: QLDockRuntimeLike | null) => boolean;
  computeFrecencyBonus?: (record: QLDockUsageRecord | null | undefined, nowMs?: number) => number;
  scoreShortcutItem?: (
    item: QLDockItem,
    query: string,
    usageRecordOrMap?: QLDockUsageRecord | Record<string, QLDockUsageRecord> | null,
    nowMs?: number
  ) => number;
  filterAndRankItems?: (
    items: QLDockItem[],
    query: string,
    usageMap?: Record<string, QLDockUsageRecord> | null,
    nowMs?: number
  ) => QLDockItem[];
  FORM_DRAFT_STORAGE_PREFIX?: string;
  FORM_DRAFT_TTL_MS?: number;
}

interface QLDockBrowserNamespace {
  runtime?: typeof chrome.runtime;
  permissions?: typeof chrome.permissions;
}

declare var QLDock: QLDockNamespace | undefined;
declare var browser: QLDockBrowserNamespace | undefined;
declare function importScripts(...urls: string[]): void;

interface Window {
  QLDock?: QLDockNamespace;
  browser?: QLDockBrowserNamespace;
}
