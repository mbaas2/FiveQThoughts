/* FiveQThoughts Frontend Application */

// About dialog: "Buy me a coffee" is only offered on Windows (not distributed via an app store).
// Leave empty to hide the link.
const COFFEE_URL = "https://buymeacoffee.com/mbaas";

const URL_PARAMS = new URLSearchParams(window.location.search);
const IS_STANDALONE_EDITOR = URL_PARAMS.get("mode") === "editor";
const STANDALONE_EDIT_ID = URL_PARAMS.get("id") || null;
const STANDALONE_DRAFT_ID = URL_PARAMS.get("draftId") || null;
if (IS_STANDALONE_EDITOR) {
  document.body.classList.add("editor-standalone");
}

const syncChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("fiveq-sync") : null;
const EDITOR_WINDOW_ID = `win_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

function hasNativeHost() {
  return Boolean(
    (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === "function") ||
    (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fiveq)
  );
}

function postNativeMessage(msg) {
  try {
    if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === "function") {
      window.chrome.webview.postMessage(msg);
      return true;
    }
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fiveq) {
      window.webkit.messageHandlers.fiveq.postMessage(msg);
      return true;
    }
  } catch (_) {}
  return false;
}

const state = {
  cards: [],
  allSummaries: [],
  filteredSummaries: [],
  totalCount: 0,
  cardCount: 5,
  currentPage: 1,
  searchQuery: "",
  datePreset: "",
  dateFilterText: "",
  parsedDateFilter: { active: false, valid: true, from: null, to: null, label: "" },
  pageFetchSeq: 0,
  signature: "",
  autoSync: true,
  instantDelete: false,
  confirmingDeleteId: null,
  lightboxImage: null,
  // Config & i18n
  version: "?",
  versionDate: "",
  platform: "",
  hasApiKey: false,
  maskedKey: "",
  hasCloudApiKey: false,
  maskedCloudKey: "",
  connectionMode: "auto", // "auto" | "local" | "cloud"
  activeBackend: "local", // "local" | "cloud"
  theme: "auto", // "auto" | "light" | "dark"
  hotkeyToggle: "Ctrl+Alt+Q",
  hotkeyNewNote: "Ctrl+Alt+N",
  languagePref: "auto", // "auto" | "de" | "en"
  activeLang: "en", // "de" | "en"
  i18n: {},
  // Local autosave drafts & 24h trash
  drafts: [],
  trashedDrafts: [],
  openEditors: new Map(), // windowId -> { thoughtId, draftId, lastSeen }
  // Editor state (Create or Edit)
  editingThoughtId: null, // null = create mode, string = edit mode
  editingDraftId: null, // local draft id once autosaved or opened from draft
  editorBaseMarkdown: "",
  editorBaseLinksStr: "",
  editorBaseModifiedAt: null,
  editorConflictServerCard: null,
  autosaveTimer: null,
  autosaveInFlight: false,
  autosaveDirty: false,
  skipAutosaveOnUnload: false,
  existingFiles: [], // [{id, name, proxyUrl, byteLength}]
  deletedFileIds: [], // string[]
  stagedAttachments: [], // [{id?, name, contentType, dataUrl, byteLength}]
};

const els = {
  versionBadge: document.getElementById("versionBadge"),
  aboutBtn: document.getElementById("aboutBtn"),
  brandTitle: document.getElementById("brandTitle"),
  aboutModal: document.getElementById("aboutModal"),
  aboutTitle: document.getElementById("aboutTitle"),
  aboutVersion: document.getElementById("aboutVersion"),
  aboutAuthorLabel: document.getElementById("aboutAuthorLabel"),
  aboutRepoLink: document.getElementById("aboutRepoLink"),
  aboutCoffeeLink: document.getElementById("aboutCoffeeLink"),
  closeAboutBtn: document.getElementById("closeAboutBtn"),
  okAboutBtn: document.getElementById("okAboutBtn"),
  backendBadge: document.getElementById("backendBadge"),
  statusSubtitle: document.getElementById("statusSubtitle"),
  newThoughtBtn: document.getElementById("newThoughtBtn"),
  autoSyncLabel: document.getElementById("autoSyncLabel"),
  autoSyncToggle: document.getElementById("autoSyncToggle"),
  autoSyncText: document.getElementById("autoSyncText"),
  syncDot: document.getElementById("syncDot"),
  instantDeleteLabel: document.getElementById("instantDeleteLabel"),
  instantDeleteToggle: document.getElementById("instantDeleteToggle"),
  instantDeleteText: document.getElementById("instantDeleteText"),
  refreshBtn: document.getElementById("refreshBtn"),
  trashBtn: document.getElementById("trashBtn"),
  trashBtnText: document.getElementById("trashBtnText"),
  trashCountBadge: document.getElementById("trashCountBadge"),
  langSelect: document.getElementById("langSelect"),
  themeToggleBtn: document.getElementById("themeToggleBtn"),
  themeToggleIcon: document.getElementById("themeToggleIcon"),
  settingsBtn: document.getElementById("settingsBtn"),
  quitAppBtn: document.getElementById("quitAppBtn"),
  errorBanner: document.getElementById("errorBanner"),
  cardsContainer: document.querySelector(".container"),
  cardsGrid: document.getElementById("cardsGrid"),
  // Filter & pagination bar
  filterBar: document.getElementById("filterBar"),
  searchInput: document.getElementById("searchInput"),
  searchClearBtn: document.getElementById("searchClearBtn"),
  datePresetSelect: document.getElementById("datePresetSelect"),
  datePresetAll: document.getElementById("datePresetAll"),
  datePresetToday: document.getElementById("datePresetToday"),
  datePreset7d: document.getElementById("datePreset7d"),
  datePreset14d: document.getElementById("datePreset14d"),
  datePreset30d: document.getElementById("datePreset30d"),
  datePresetOlder30d: document.getElementById("datePresetOlder30d"),
  dateFilterInput: document.getElementById("dateFilterInput"),
  dateClearBtn: document.getElementById("dateClearBtn"),
  dateFilterBadge: document.getElementById("dateFilterBadge"),
  clearFiltersBtn: document.getElementById("clearFiltersBtn"),
  pagerControls: document.getElementById("pagerControls"),
  pagerRangeText: document.getElementById("pagerRangeText"),
  pageFirstBtn: document.getElementById("pageFirstBtn"),
  pagePrevBtn: document.getElementById("pagePrevBtn"),
  pageIndicator: document.getElementById("pageIndicator"),
  pageNextBtn: document.getElementById("pageNextBtn"),
  pageLastBtn: document.getElementById("pageLastBtn"),
  // Editor modal
  editorModal: document.getElementById("editorModal"),
  editorModalTitle: document.getElementById("editorModalTitle"),
  editorAutosaveStatus: document.getElementById("editorAutosaveStatus"),
  editorDiffToggleBtn: document.getElementById("editorDiffToggleBtn"),
  editorConflictBanner: document.getElementById("editorConflictBanner"),
  editorConflictText: document.getElementById("editorConflictText"),
  editorConflictDiffBtn: document.getElementById("editorConflictDiffBtn"),
  editorConflictDiffWrap: document.getElementById("editorConflictDiffWrap"),
  editorConflictOverwriteBtn: document.getElementById("editorConflictOverwriteBtn"),
  editorConflictUseServerBtn: document.getElementById("editorConflictUseServerBtn"),
  editorInlineDiffWrap: document.getElementById("editorInlineDiffWrap"),
  closeEditorBtn: document.getElementById("closeEditorBtn"),
  cancelEditorBtn: document.getElementById("cancelEditorBtn"),
  discardDraftBtn: document.getElementById("discardDraftBtn"),
  // Trash modal
  trashModal: document.getElementById("trashModal"),
  trashTitle: document.getElementById("trashTitle"),
  trashHint: document.getElementById("trashHint"),
  trashList: document.getElementById("trashList"),
  closeTrashBtn: document.getElementById("closeTrashBtn"),
  closeTrashFooterBtn: document.getElementById("closeTrashFooterBtn"),
  emptyTrashBtn: document.getElementById("emptyTrashBtn"),
  // Transfer to Brain modal
  transferModal: document.getElementById("transferModal"),
  transferModalTitle: document.getElementById("transferModalTitle"),
  closeTransferBtn: document.getElementById("closeTransferBtn"),
  transferForm: document.getElementById("transferForm"),
  transferStatusBox: document.getElementById("transferStatusBox"),
  transferNameLabel: document.getElementById("transferNameLabel"),
  transferNameInput: document.getElementById("transferNameInput"),
  transferLabelLabel: document.getElementById("transferLabelLabel"),
  transferLabelInput: document.getElementById("transferLabelInput"),
  transferBrainLabel: document.getElementById("transferBrainLabel"),
  transferBrainSelect: document.getElementById("transferBrainSelect"),
  transferRelationLabel: document.getElementById("transferRelationLabel"),
  transferRelationSelect: document.getElementById("transferRelationSelect"),
  transferRelChildOpt: document.getElementById("transferRelChildOpt"),
  transferRelParentOpt: document.getElementById("transferRelParentOpt"),
  transferRelJumpOpt: document.getElementById("transferRelJumpOpt"),
  transferRelSiblingOpt: document.getElementById("transferRelSiblingOpt"),
  transferRelNoneOpt: document.getElementById("transferRelNoneOpt"),
  transferTargetWrap: document.getElementById("transferTargetWrap"),
  transferTargetLabel: document.getElementById("transferTargetLabel"),
  transferTargetSelect: document.getElementById("transferTargetSelect"),
  transferTargetSearchInput: document.getElementById("transferTargetSearchInput"),
  transferTargetSearchResults: document.getElementById("transferTargetSearchResults"),
  transferTypeLabel: document.getElementById("transferTypeLabel"),
  transferTypeSelect: document.getElementById("transferTypeSelect"),
  transferNewTypeInput: document.getElementById("transferNewTypeInput"),
  transferTagsLabel: document.getElementById("transferTagsLabel"),
  transferTagsList: document.getElementById("transferTagsList"),
  transferNewTagInput: document.getElementById("transferNewTagInput"),
  transferAddTagBtn: document.getElementById("transferAddTagBtn"),
  transferDeleteAfterCheck: document.getElementById("transferDeleteAfterCheck"),
  transferDeleteAfterText: document.getElementById("transferDeleteAfterText"),
  transferActivateAfterWrap: document.getElementById("transferActivateAfterWrap"),
  transferActivateAfterCheck: document.getElementById("transferActivateAfterCheck"),
  transferActivateAfterText: document.getElementById("transferActivateAfterText"),
  transferSummaryLine: document.getElementById("transferSummaryLine"),
  cancelTransferBtn: document.getElementById("cancelTransferBtn"),
  submitTransferBtn: document.getElementById("submitTransferBtn"),
  editorForm: document.getElementById("editorForm"),
  editorNoteLabel: document.getElementById("editorNoteLabel"),
  editorNoteHint: document.getElementById("editorNoteHint"),
  editorMarkdown: document.getElementById("editorMarkdown"),
  editorPreview: document.getElementById("editorPreview"),
  mdToolbar: document.getElementById("mdToolbar"),
  mdCalloutMenuBtn: document.getElementById("mdCalloutMenuBtn"),
  mdCalloutMenu: document.getElementById("mdCalloutMenu"),
  mdPreviewToggleBtn: document.getElementById("mdPreviewToggleBtn"),
  editorLinksLabel: document.getElementById("editorLinksLabel"),
  editorLinks: document.getElementById("editorLinks"),
  pasteClipboardImgBtn: document.getElementById("pasteClipboardImgBtn"),
  chooseFileText: document.getElementById("chooseFileText"),
  editorFileInput: document.getElementById("editorFileInput"),
  pasteInlineLabelWrap: document.getElementById("pasteInlineLabelWrap"),
  pasteInlineToggle: document.getElementById("pasteInlineToggle"),
  pasteInlineText: document.getElementById("pasteInlineText"),
  editorAttachmentsWrap: document.getElementById("editorAttachmentsWrap"),
  transferEditorBtn: document.getElementById("transferEditorBtn"),
  deleteEditorBtn: document.getElementById("deleteEditorBtn"),
  deleteEditorConfirmGroup: document.getElementById("deleteEditorConfirmGroup"),
  deleteEditorConfirmLabel: document.getElementById("deleteEditorConfirmLabel"),
  deleteEditorConfirmYesBtn: document.getElementById("deleteEditorConfirmYesBtn"),
  deleteEditorConfirmNoBtn: document.getElementById("deleteEditorConfirmNoBtn"),
  saveEditorBtn: document.getElementById("saveEditorBtn"),
  // Settings modal
  settingsModal: document.getElementById("settingsModal"),
  settingsTitle: document.getElementById("settingsTitle"),
  closeSettingsBtn: document.getElementById("closeSettingsBtn"),
  cancelSettingsBtn: document.getElementById("cancelSettingsBtn"),
  saveSettingsBtn: document.getElementById("saveSettingsBtn"),
  testConnectionBtn: document.getElementById("testConnectionBtn"),
  testConnectionResult: document.getElementById("testConnectionResult"),
  settingsForm: document.getElementById("settingsForm"),
  settingsModeLabel: document.getElementById("settingsModeLabel"),
  connectionModeSelect: document.getElementById("connectionModeSelect"),
  modeAutoOpt: document.getElementById("modeAutoOpt"),
  modeLocalOpt: document.getElementById("modeLocalOpt"),
  modeCloudOpt: document.getElementById("modeCloudOpt"),
  settingsUrlLabel: document.getElementById("settingsUrlLabel"),
  settingsUrlHint: document.getElementById("settingsUrlHint"),
  baseUrlInput: document.getElementById("baseUrlInput"),
  settingsKeyLabel: document.getElementById("settingsKeyLabel"),
  apiKeyInput: document.getElementById("apiKeyInput"),
  settingsCloudKeyLabel: document.getElementById("settingsCloudKeyLabel"),
  cloudApiKeyInput: document.getElementById("cloudApiKeyInput"),
  currentCloudKeyHint: document.getElementById("currentCloudKeyHint"),
  settingsCountLabel: document.getElementById("settingsCountLabel"),
  cardCountInput: document.getElementById("cardCountInput"),
  settingsThemeSelect: document.getElementById("settingsThemeSelect"),
  settingsThemeLabel: document.getElementById("settingsThemeLabel"),
  themeAutoOpt: document.getElementById("themeAutoOpt"),
  themeLightOpt: document.getElementById("themeLightOpt"),
  themeDarkOpt: document.getElementById("themeDarkOpt"),
  settingsLangLabel: document.getElementById("settingsLangLabel"),
  settingsLangSelect: document.getElementById("settingsLangSelect"),
  settingsLangAutoOpt: document.getElementById("settingsLangAutoOpt"),
  settingsHotkeysSection: document.getElementById("settingsHotkeysSection"),
  settingsHotkeysLabel: document.getElementById("settingsHotkeysLabel"),
  hotkeyToggleLabel: document.getElementById("hotkeyToggleLabel"),
  hotkeyToggleInput: document.getElementById("hotkeyToggleInput"),
  hotkeyToggleClearBtn: document.getElementById("hotkeyToggleClearBtn"),
  hotkeyToggleResetBtn: document.getElementById("hotkeyToggleResetBtn"),
  hotkeyNewNoteLabel: document.getElementById("hotkeyNewNoteLabel"),
  hotkeyNewNoteInput: document.getElementById("hotkeyNewNoteInput"),
  hotkeyNewNoteClearBtn: document.getElementById("hotkeyNewNoteClearBtn"),
  hotkeyNewNoteResetBtn: document.getElementById("hotkeyNewNoteResetBtn"),
  settingsHotkeysHint: document.getElementById("settingsHotkeysHint"),
  currentKeyHint: document.getElementById("currentKeyHint"),
  // Share & Handoff
  copyForIosBtn: document.getElementById("copyForIosBtn"),
  showQrBtn: document.getElementById("showQrBtn"),
  pasteFromIosBtn: document.getElementById("pasteFromIosBtn"),
  shareStatusHint: document.getElementById("shareStatusHint"),
  qrModal: document.getElementById("qrModal"),
  closeQrModalBtn: document.getElementById("closeQrModalBtn"),
  qrImage: document.getElementById("qrImage"),
  copySetupUrlBtn: document.getElementById("copySetupUrlBtn"),
  // Lightbox
  lightboxModal: document.getElementById("lightboxModal"),
  lightboxTitle: document.getElementById("lightboxTitle"),
  lightboxImg: document.getElementById("lightboxImg"),
  lightboxPdfWrap: document.getElementById("lightboxPdfWrap"),
  lightboxCopyBtn: document.getElementById("lightboxCopyBtn"),
  lightboxOpenBtn: document.getElementById("lightboxOpenBtn"),
  lightboxDownloadBtn: document.getElementById("lightboxDownloadBtn"),
  lightboxDeleteBtn: document.getElementById("lightboxDeleteBtn"),
  lightboxDeleteConfirm: document.getElementById("lightboxDeleteConfirm"),
  lightboxDeleteQuestion: document.getElementById("lightboxDeleteQuestion"),
  lightboxDeleteYes: document.getElementById("lightboxDeleteYes"),
  lightboxDeleteNo: document.getElementById("lightboxDeleteNo"),
  closeLightboxBtn: document.getElementById("closeLightboxBtn"),
  lightboxBox: document.querySelector("#lightboxModal .lightbox-content"),
  lightboxResize: document.getElementById("lightboxResize"),
  toast: document.getElementById("toast"),
};

let toastTimer = null;
let pollIntervalId = null;

/* --- i18n Engine --- */

function detectSystemLanguage() {
  const navLangs = navigator.languages?.length ? navigator.languages : [navigator.language || "en"];
  for (const raw of navLangs) {
    const code = String(raw || "").toLowerCase().slice(0, 2);
    if (code === "de") return "de";
    if (code === "en") return "en";
  }
  return "en";
}

function resolveLanguage(pref) {
  if (pref === "de" || pref === "en") return pref;
  return detectSystemLanguage();
}

function t(keyPath, vars = {}) {
  const parts = keyPath.split(".");
  let val = state.i18n;
  for (const p of parts) {
    val = val?.[p];
  }
  if (typeof val !== "string") return keyPath;
  return val.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : `{${k}}`));
}

async function loadTranslations(langPref) {
  state.languagePref = langPref || "auto";
  const resolved = resolveLanguage(state.languagePref);
  state.activeLang = resolved;

  try {
    const resp = await fetch(`/i18n/${resolved}.json`);
    if (resp.ok) {
      state.i18n = await resp.json();
    }
  } catch (err) {
    console.warn("Could not load i18n JSON:", err);
  }

  document.documentElement.lang = state.activeLang;
  if (els.langSelect) {
    els.langSelect.value = state.activeLang;
  }
  if (els.settingsLangSelect) {
    els.settingsLangSelect.value = state.languagePref;
  }
  applyStaticTranslations();
}

function applyStaticTranslations() {
  // Topbar
  els.newThoughtBtn.textContent = t("topbar.newBtn");
  els.newThoughtBtn.title = t("topbar.newBtnTitle");
  els.autoSyncText.textContent = t("topbar.liveSync");
  els.autoSyncLabel.title = t("topbar.liveSyncTitle");
  els.instantDeleteText.textContent = t("topbar.instantDelete");
  els.instantDeleteLabel.title = t("topbar.instantDeleteTitle");
  els.refreshBtn.textContent = t("topbar.refreshBtn");
  els.refreshBtn.title = t("topbar.refreshBtnTitle");
  if (els.trashBtn) {
    els.trashBtn.title = t("topbar.trashBtnTitle");
  }
  if (els.trashBtnText) {
    els.trashBtnText.textContent = t("topbar.trashBtn");
  }
  els.settingsBtn.textContent = t("topbar.settingsBtn");
  els.settingsBtn.title = t("topbar.settingsBtnTitle");
  if (els.quitAppBtn) {
    const quitHint = state.platform === "Darwin" ? " (⌘Q)" : " (Ctrl+Q)";
    els.quitAppBtn.title = `${t("topbar.quitBtnTitle")}${quitHint}`;
    els.quitAppBtn.setAttribute("aria-label", t("topbar.quitBtnTitle"));
  }
  if (els.langSelect) {
    els.langSelect.title = t("topbar.languageTitle");
  }

  // Editor modal
  els.editorModalTitle.textContent = state.editingThoughtId
    ? t("editor.titleEdit")
    : t("editor.titleCreate");
  if (IS_STANDALONE_EDITOR) {
    document.title = `${els.editorModalTitle.textContent} — FiveQThoughts`;
  }
  els.closeEditorBtn.setAttribute("aria-label", t("editor.closeAria"));
  els.editorNoteLabel.textContent = t("editor.noteLabel");
  els.editorNoteHint.innerHTML = t("editor.noteHintHtml");
  els.editorMarkdown.placeholder = t("editor.notePlaceholder");
  els.editorLinksLabel.innerHTML = t("editor.linksLabelHtml");
  els.editorLinks.placeholder = t("editor.linksPlaceholder");
  els.pasteClipboardImgBtn.textContent = t("editor.pasteClipboardBtn");
  els.chooseFileText.textContent = t("editor.chooseFileBtn");
  els.pasteInlineText.textContent = t("editor.pasteInlineLabel");
  els.pasteInlineLabelWrap.title = t("editor.pasteInlineTitle");
  els.cancelEditorBtn.textContent = t("editor.cancelBtn");
  els.saveEditorBtn.textContent = t("editor.saveBtn");
  if (els.discardDraftBtn) {
    els.discardDraftBtn.textContent = t("editor.discardDraftBtn");
  }
  if (els.editorConflictText) {
    els.editorConflictText.textContent = t("editor.conflictMessage");
  }
  if (els.editorConflictDiffBtn) {
    const isOpen = els.editorConflictDiffWrap && !els.editorConflictDiffWrap.classList.contains("hidden");
    els.editorConflictDiffBtn.textContent = isOpen ? t("editor.diffHideBtn") : t("editor.diffShowBtn");
  }
  if (els.editorDiffToggleBtn) {
    els.editorDiffToggleBtn.textContent = t("editor.diffBtn");
    els.editorDiffToggleBtn.title = t("editor.diffBtnTitle");
  }
  if (els.editorConflictOverwriteBtn) {
    els.editorConflictOverwriteBtn.textContent = t("editor.conflictOverwriteBtn");
  }
  if (els.editorConflictUseServerBtn) {
    els.editorConflictUseServerBtn.textContent = t("editor.conflictUseServerBtn");
  }
  if (els.trashTitle) els.trashTitle.textContent = t("drafts.trashTitle");
  if (els.trashHint) els.trashHint.textContent = t("drafts.trashHint");
  if (els.emptyTrashBtn) els.emptyTrashBtn.textContent = t("drafts.trashEmptyBtn");
  if (els.closeTrashFooterBtn) els.closeTrashFooterBtn.textContent = t("drafts.trashCloseBtn");
  if (els.closeTrashBtn) els.closeTrashBtn.setAttribute("aria-label", t("editor.closeAria"));
  if (els.transferModalTitle) setBrainIconLabel(els.transferModalTitle, t("transfer.title"));
  if (els.closeTransferBtn) els.closeTransferBtn.setAttribute("aria-label", t("editor.closeAria"));
  if (els.transferNameLabel) els.transferNameLabel.textContent = t("transfer.nameLabel");
  if (els.transferNameInput) els.transferNameInput.placeholder = t("transfer.namePlaceholder");
  if (els.transferLabelLabel) els.transferLabelLabel.textContent = t("transfer.labelLabel");
  if (els.transferLabelInput) els.transferLabelInput.placeholder = t("transfer.labelPlaceholder");
  if (els.transferBrainLabel) els.transferBrainLabel.textContent = t("transfer.brainLabel");
  if (els.transferRelationLabel) els.transferRelationLabel.textContent = t("transfer.relationLabel");
  if (els.transferRelChildOpt) els.transferRelChildOpt.textContent = t("transfer.relationChild");
  if (els.transferRelParentOpt) els.transferRelParentOpt.textContent = t("transfer.relationParent");
  if (els.transferRelJumpOpt) els.transferRelJumpOpt.textContent = t("transfer.relationJump");
  if (els.transferRelSiblingOpt) els.transferRelSiblingOpt.textContent = t("transfer.relationSibling");
  if (els.transferRelNoneOpt) els.transferRelNoneOpt.textContent = t("transfer.relationNone");
  if (els.transferTargetLabel) els.transferTargetLabel.textContent = t("transfer.targetLabel");
  if (els.transferTargetSearchInput) els.transferTargetSearchInput.placeholder = t("transfer.targetSearchPlaceholder");
  if (els.transferTypeLabel) els.transferTypeLabel.textContent = t("transfer.typeLabel");
  if (els.transferNewTypeInput) els.transferNewTypeInput.placeholder = t("transfer.newTypePlaceholder");
  if (els.transferTagsLabel) els.transferTagsLabel.textContent = t("transfer.tagsLabel");
  if (els.transferNewTagInput) els.transferNewTagInput.placeholder = t("transfer.newTagPlaceholder");
  if (els.transferDeleteAfterText) els.transferDeleteAfterText.textContent = t("transfer.deleteAfterLabel");
  if (els.transferActivateAfterText) els.transferActivateAfterText.textContent = t("transfer.activateAfterLabel");
  if (els.cancelTransferBtn) els.cancelTransferBtn.textContent = t("transfer.cancelBtn");
  if (els.submitTransferBtn && !els.submitTransferBtn.disabled) {
    setBrainIconLabel(els.submitTransferBtn, t("transfer.submitBtn"));
  }
  if (els.transferEditorBtn) {
    setBrainIconLabel(els.transferEditorBtn, t("cards.transferBtn"));
    els.transferEditorBtn.title = t("cards.transferBtnTitle");
  }
  if (els.deleteEditorBtn) {
    els.deleteEditorBtn.textContent = t("cards.deleteBtn");
  }
  if (els.deleteEditorConfirmLabel) {
    els.deleteEditorConfirmLabel.textContent = t("cards.deleteConfirmQuestion");
  }
  if (els.deleteEditorConfirmYesBtn) {
    els.deleteEditorConfirmYesBtn.textContent = t("cards.deleteConfirmYes");
  }
  if (els.deleteEditorConfirmNoBtn) {
    els.deleteEditorConfirmNoBtn.textContent = t("cards.deleteConfirmNo");
  }

  // About modal
  els.aboutBtn.title = t("about.title");
  els.aboutBtn.setAttribute("aria-label", t("about.title"));
  els.brandTitle.title = t("about.title");
  els.aboutTitle.textContent = t("about.title");
  els.aboutAuthorLabel.textContent = t("about.author");
  els.aboutRepoLink.textContent = t("about.sourceCode");
  els.aboutCoffeeLink.textContent = t("about.coffee");
  els.closeAboutBtn.setAttribute("aria-label", t("editor.closeAria"));
  updateAboutVersion();

  // Settings modal
  els.settingsTitle.textContent = t("settings.title");
  els.closeSettingsBtn.setAttribute("aria-label", t("editor.closeAria"));
  if (els.settingsModeLabel) {
    els.settingsModeLabel.textContent = t("settings.connectionModeLabel");
    els.modeAutoOpt.textContent = t("settings.modeAuto");
    els.modeLocalOpt.textContent = t("settings.modeLocal");
    els.modeCloudOpt.textContent = t("settings.modeCloud");
  }
  els.settingsUrlLabel.textContent = t("settings.serverUrlLabel");
  els.settingsUrlHint.innerHTML = t("settings.serverUrlHintHtml");
  els.settingsKeyLabel.textContent = t("settings.apiKeyLabel");
  if (els.settingsCloudKeyLabel) {
    els.settingsCloudKeyLabel.textContent = t("settings.cloudApiKeyLabel");
  }
  els.settingsCountLabel.textContent = t("settings.cardCountLabel");
  if (els.settingsThemeLabel) {
    els.settingsThemeLabel.textContent = t("settings.themeLabel");
    if (els.themeAutoOpt) els.themeAutoOpt.textContent = t("settings.themeAuto");
    if (els.themeLightOpt) els.themeLightOpt.textContent = t("settings.themeLight");
    if (els.themeDarkOpt) els.themeDarkOpt.textContent = t("settings.themeDark");
  }
  if (els.themeToggleBtn) {
    const effective = getEffectiveTheme(state.theme);
    const suffix = state.theme === "auto" ? ` (Auto: ${effective === "dark" ? "Dark" : "Light"})` : state.theme === "light" ? ` (${t("settings.themeLight") || "Hell"})` : ` (${t("settings.themeDark") || "Dunkel"})`;
    els.themeToggleBtn.setAttribute("title", `${t("topbar.themeToggleTitle")}${suffix}`);
  }
  els.settingsLangLabel.textContent = t("settings.languageLabel");
  els.settingsLangAutoOpt.textContent = t("settings.languageAuto");
  if (els.settingsHotkeysLabel) {
    els.settingsHotkeysLabel.textContent = t("settings.hotkeysLabel");
    els.hotkeyToggleLabel.textContent = t("settings.hotkeyToggleLabel");
    els.hotkeyNewNoteLabel.textContent = t("settings.hotkeyNewNoteLabel");
    els.settingsHotkeysHint.innerHTML = t("settings.hotkeysHintHtml");
    els.hotkeyToggleInput.placeholder = t("settings.hotkeyDisabled");
    els.hotkeyNewNoteInput.placeholder = t("settings.hotkeyDisabled");
    els.hotkeyToggleClearBtn.title = t("settings.hotkeyClearTitle");
    els.hotkeyNewNoteClearBtn.title = t("settings.hotkeyClearTitle");
    els.hotkeyToggleResetBtn.title = t("settings.hotkeyResetTitle");
    els.hotkeyNewNoteResetBtn.title = t("settings.hotkeyResetTitle");
    renderHotkeyInput(els.hotkeyToggleInput, els.hotkeyToggleInput.dataset.hotkey ?? state.hotkeyToggle);
    renderHotkeyInput(els.hotkeyNewNoteInput, els.hotkeyNewNoteInput.dataset.hotkey ?? state.hotkeyNewNote);
  }
  els.cancelSettingsBtn.textContent = t("settings.cancelBtn");
  els.saveSettingsBtn.textContent = t("settings.saveBtn");
  if (els.testConnectionBtn && !els.testConnectionBtn.disabled) {
    els.testConnectionBtn.textContent = t("settings.testBtn");
  }
  updateKeyHintText();
  updateBackendBadge();

  // Lightbox
  els.lightboxCopyBtn.textContent = t("lightbox.copyBtn");
  if (els.lightboxOpenBtn) els.lightboxOpenBtn.textContent = t("lightbox.openFileBtn");
  if (els.lightboxDownloadBtn) els.lightboxDownloadBtn.textContent = t("lightbox.downloadFileBtn");
  els.lightboxDeleteBtn.textContent = t("lightbox.deleteBtn");
  els.lightboxDeleteQuestion.textContent = t("lightbox.deleteQuestion");
  els.lightboxDeleteYes.textContent = t("cards.deleteConfirmYes");
  els.lightboxDeleteNo.textContent = t("cards.deleteConfirmNo");
  if (els.lightboxResize) els.lightboxResize.title = t("lightbox.resize");
  els.closeLightboxBtn.textContent = t("lightbox.closeBtn");

  // Filter & pagination bar
  const isMac = state.platform === "Darwin";
  if (els.searchInput) {
    const searchPh = t("filter.searchPlaceholder");
    els.searchInput.placeholder = isMac ? searchPh.replace("Ctrl+F", "⌘F") : searchPh;
  }
  if (els.searchClearBtn) {
    els.searchClearBtn.title = t("filter.clearSearch");
    els.searchClearBtn.setAttribute("aria-label", t("filter.clearSearch"));
  }
  if (els.datePresetAll) els.datePresetAll.textContent = t("filter.presetAll");
  if (els.datePresetToday) els.datePresetToday.textContent = t("filter.presetToday");
  if (els.datePreset7d) els.datePreset7d.textContent = t("filter.preset7d");
  if (els.datePreset14d) els.datePreset14d.textContent = t("filter.preset14d");
  if (els.datePreset30d) els.datePreset30d.textContent = t("filter.preset30d");
  if (els.datePresetOlder30d) els.datePresetOlder30d.textContent = t("filter.presetOlder30d");
  if (els.dateFilterInput) {
    els.dateFilterInput.placeholder = t("filter.datePlaceholder");
    els.dateFilterInput.title = t("filter.dateInputTitle");
  }
  if (els.dateClearBtn) {
    els.dateClearBtn.title = t("filter.clearDate");
    els.dateClearBtn.setAttribute("aria-label", t("filter.clearDate"));
  }
  if (els.clearFiltersBtn) {
    els.clearFiltersBtn.textContent = t("filter.resetAll");
    els.clearFiltersBtn.title = t("filter.resetAllTitle");
  }
  if (els.pageFirstBtn) {
    els.pageFirstBtn.title = t("pager.firstTitle");
    els.pageFirstBtn.setAttribute("aria-label", t("pager.firstTitle"));
  }
  if (els.pagePrevBtn) {
    const prevTitle = isMac ? t("pager.prevTitle").replace("Alt+", "⌥") : t("pager.prevTitle");
    els.pagePrevBtn.title = prevTitle;
    els.pagePrevBtn.setAttribute("aria-label", prevTitle);
  }
  if (els.pageNextBtn) {
    const nextTitle = isMac ? t("pager.nextTitle").replace("Alt+", "⌥") : t("pager.nextTitle");
    els.pageNextBtn.title = nextTitle;
    els.pageNextBtn.setAttribute("aria-label", nextTitle);
  }
  if (els.pageLastBtn) {
    els.pageLastBtn.title = t("pager.lastTitle");
    els.pageLastBtn.setAttribute("aria-label", t("pager.lastTitle"));
  }

  if (state.allSummaries.length > 0 || state.cards.length > 0 || state.totalCount > 0) {
    state.parsedDateFilter = parseDateFilter(state.dateFilterText, state.datePreset);
    updateDateFilterBadge();
    updatePagerUI();
    updateSubtitle();
    renderCards();
  }
}

function updateBackendBadge() {
  if (!els.backendBadge) return;
  if (state.activeBackend === "cloud") {
    els.backendBadge.textContent = t("topbar.backendCloud");
    els.backendBadge.title = t("topbar.backendCloudTitle");
    els.backendBadge.classList.add("cloud");
  } else {
    els.backendBadge.textContent = t("topbar.backendLocal");
    els.backendBadge.title = t("topbar.backendLocalTitle");
    els.backendBadge.classList.remove("cloud");
  }
}

function updateKeyHintText() {
  if (els.apiKeyInput) {
    els.apiKeyInput.placeholder = t(
      state.hasApiKey ? "settings.apiKeyPlaceholder" : "settings.apiKeyPlaceholderEmpty"
    );
  }
  if (state.hasApiKey) {
    els.currentKeyHint.innerHTML = t("settings.activeKeyHintHtml", {
      maskedKey: escapeHtml(state.maskedKey),
    });
  } else {
    els.currentKeyHint.innerHTML = t("settings.noKeyHintHtml");
  }
  if (els.cloudApiKeyInput) {
    els.cloudApiKeyInput.placeholder = t(
      state.hasCloudApiKey ? "settings.cloudApiKeyPlaceholder" : "settings.cloudApiKeyPlaceholderEmpty"
    );
  }
  if (els.currentCloudKeyHint) {
    if (state.hasCloudApiKey) {
      els.currentCloudKeyHint.innerHTML = t("settings.activeCloudKeyHintHtml", {
        maskedKey: escapeHtml(state.maskedCloudKey),
      });
    } else {
      els.currentCloudKeyHint.innerHTML = t("settings.noCloudKeyHintHtml");
    }
  }
}

function showToast(msg, isError = false) {
  els.toast.textContent = msg;
  els.toast.style.borderColor = isError ? "#ef4444" : "#10b981";
  els.toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add("hidden");
  }, 2600);
}

/* --- Appearance & Theme Engine --- */

function getEffectiveTheme(theme) {
  if (theme === "light" || theme === "dark") return theme;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applyTheme(theme, persist = false) {
  state.theme = theme || "auto";
  const effective = getEffectiveTheme(state.theme);

  if (state.theme === "auto") {
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.setAttribute("data-theme", effective);
    if (els.themeToggleIcon) els.themeToggleIcon.textContent = "🌗";
    if (els.themeToggleBtn) {
      els.themeToggleBtn.title = `${t("topbar.themeToggleTitle")} (Auto: ${effective === "dark" ? "Dark" : "Light"})`;
    }
  } else if (state.theme === "light") {
    document.documentElement.setAttribute("data-theme", "light");
    if (els.themeToggleIcon) els.themeToggleIcon.textContent = "☀️";
    if (els.themeToggleBtn) {
      els.themeToggleBtn.title = `${t("topbar.themeToggleTitle")} (${t("settings.themeLight") || "Hell"})`;
    }
  } else {
    document.documentElement.setAttribute("data-theme", "dark");
    if (els.themeToggleIcon) els.themeToggleIcon.textContent = "🌙";
    if (els.themeToggleBtn) {
      els.themeToggleBtn.title = `${t("topbar.themeToggleTitle")} (${t("settings.themeDark") || "Dunkel"})`;
    }
  }

  if (els.settingsThemeSelect) {
    els.settingsThemeSelect.value = state.theme;
  }

  try {
    localStorage.setItem("fiveq_theme", state.theme);
  } catch (_) {}

  if (persist) {
    saveThemePreference(state.theme);
    if (syncChannel && !IS_STANDALONE_EDITOR) {
      syncChannel.postMessage({ type: "config-changed", theme: state.theme });
    }
  }
}

async function saveThemePreference(theme) {
  try {
    await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        theme: theme,
        themeOnly: true,
      }),
    });
  } catch (_) {}
}

/* --- Dynamic Full-Space Responsive Grid Layout --- */

function updateGridLayout() {
  const grid = els.cardsGrid;
  if (!grid) return;
  const container = grid.parentElement || els.cardsContainer;
  if (!container) return;

  const count = els.cardsGrid ? els.cardsGrid.querySelectorAll(".thought-card").length : state.cards.length;
  if (count === 0) {
    grid.style.gridTemplateColumns = "1fr";
    grid.style.gridTemplateRows = "1fr";
    grid.style.overflowY = "hidden";
    return;
  }

  // Fit the actual visible cards cleanly (don't reserve 30 empty slots for 2 search results)
  const targetCount = hasActiveFilter() || state.currentPage > 1
    ? count
    : Math.max(count, Math.min(state.cardCount || 5, state.totalCount || count));

  const containerRect = container.getBoundingClientRect();
  const gap = 12;
  // Account for container padding (14px * 2 horizontal, 12px * 2 vertical)
  const availableWidth = Math.max(200, containerRect.width - 28);
  const availableHeight = Math.max(200, containerRect.height - 24);

  const minCardWidth = 260;
  const minCardHeight = 200;

  let bestCols = 1;
  let bestRows = targetCount;
  let bestScore = Infinity;

  const maxCols = Math.min(targetCount, 8);
  for (let cols = 1; cols <= maxCols; cols++) {
    const rows = Math.ceil(targetCount / cols);
    const cellW = (availableWidth - (cols - 1) * gap) / cols;
    const cellH = (availableHeight - (rows - 1) * gap) / rows;

    if (cellW < minCardWidth && cols > 1) {
      continue;
    }

    // Compare against ideal card aspect ratio (~1.25)
    const ratio = cellW / Math.max(1, cellH);
    const idealRatio = 1.25;
    let score = Math.abs(ratio - idealRatio);

    if (cellH < minCardHeight) {
      score += 15 + (minCardHeight - cellH) / 10;
    }

    if (score < bestScore) {
      bestScore = score;
      bestCols = cols;
      bestRows = rows;
    }
  }

  const computedCellH = (availableHeight - (bestRows - 1) * gap) / bestRows;
  if (computedCellH >= minCardHeight) {
    grid.style.gridTemplateColumns = `repeat(${bestCols}, minmax(0, 1fr))`;
    grid.style.gridTemplateRows = `repeat(${bestRows}, minmax(0, 1fr))`;
    grid.style.overflowY = "hidden";
  } else {
    // If window is very short, keep equal columns and minimum height, enabling smooth internal scrolling
    grid.style.gridTemplateColumns = `repeat(${bestCols}, minmax(0, 1fr))`;
    grid.style.gridTemplateRows = `repeat(${bestRows}, minmax(${minCardHeight}px, 1fr))`;
    grid.style.overflowY = "auto";
  }
}

function showError(msg) {
  if (!msg) {
    els.errorBanner.classList.add("hidden");
    els.errorBanner.textContent = "";
    return;
  }
  els.errorBanner.textContent = msg;
  els.errorBanner.classList.remove("hidden");
}

function formatDate(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return isoStr;
  const now = new Date();
  const diffSec = Math.round((now - d) / 1000);
  let rel = "";
  if (diffSec >= 0 && diffSec < 60) rel = t("time.justNow");
  else if (diffSec >= 60 && diffSec < 3600)
    rel = t("time.minutesAgo", { n: Math.floor(diffSec / 60) });
  else if (diffSec >= 3600 && diffSec < 86400)
    rel = t("time.hoursAgo", { n: Math.floor(diffSec / 3600) });
  else if (diffSec >= 86400 && diffSec < 86400 * 7)
    rel = t("time.daysAgo", { n: Math.floor(diffSec / 86400) });

  const locale = state.i18n?.meta?.dateLocale || (state.activeLang === "de" ? "de-DE" : "en-US");
  const abs = d.toLocaleString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return rel ? `${rel} (${abs})` : abs;
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function shortDevice(deviceName) {
  if (!deviceName) return "";
  return deviceName
    .replace("TheBrain on Apple ", "")
    .replace(/\s*\|.*$/, "")
    .trim();
}

function getCleanNoteText(card) {
  const md = (card.markdown || "").trim();
  return md.replace(/!\[[^\]]*\]\([^)]+\)/g, "").trim();
}

function getCopyableText(card) {
  const md = (card.markdown || "").trim();
  const links = (card.links || []).map((l) => (l.title ? `${l.title}: ${l.url}` : l.url)).join("\n");
  if (md && links && !md.includes(card.links[0].url)) {
    return `${md}\n\n${links}`;
  }
  if (md) return md;
  if (links) return links;
  return card.title || "";
}

async function copyTextAction(card, buttonEl) {
  const text = getCopyableText(card);
  if (!text) {
    showToast(t("toasts.noTextToCopy"), true);
    return;
  }

  const origLabel = buttonEl ? buttonEl.innerHTML : "";
  try {
    const resp = await fetch("/api/clipboard/text", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!resp.ok) {
      await navigator.clipboard.writeText(text);
    }
    if (buttonEl) {
      buttonEl.classList.add("btn-success");
      buttonEl.innerHTML = t("toasts.textCopiedBtn");
      setTimeout(() => {
        buttonEl.classList.remove("btn-success");
        buttonEl.innerHTML = origLabel;
      }, 1500);
    }
    showToast(t("toasts.textCopied"));
  } catch (err) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(t("toasts.textCopied"));
    } catch (_) {
      showToast(t("toasts.copyFailed", { error: err.message }), true);
    }
  }
}

async function copyImageAction(thoughtId, imgItem, buttonEl) {
  if (!imgItem) return;
  const origLabel = buttonEl ? buttonEl.innerHTML : "";
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.innerHTML = t("toasts.copyingBtn");
  }

  try {
    const resp = await fetch("/api/clipboard/image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        thoughtId: thoughtId,
        sourceKind: imgItem.sourceKind,
        fileId: imgItem.id,
        fileName: imgItem.fileName || imgItem.name || "image.png",
        url: imgItem.rawSrc || imgItem.proxyUrl || "",
      }),
    });

    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${resp.status}`);
    }

    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.classList.add("btn-success");
      buttonEl.innerHTML = t("toasts.imageCopiedBtn");
      setTimeout(() => {
        buttonEl.classList.remove("btn-success");
        buttonEl.innerHTML = origLabel;
      }, 1600);
    }
    showToast(t("toasts.imageCopied", { name: imgItem.name || t("cards.imageDefaultName") }));
  } catch (err) {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.innerHTML = origLabel;
    }
    showToast(t("toasts.imageCopyFailed", { error: err.message }), true);
  }
}

async function deleteThoughtAction(thoughtId) {
  const cardEl = document.querySelector(`.thought-card[data-id="${thoughtId}"]`);
  if (cardEl) {
    cardEl.classList.add("removing");
  }

  try {
    const resp = await fetch(`/api/thoughts/${encodeURIComponent(thoughtId)}`, {
      method: "DELETE",
    });
    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${resp.status}`);
    }

    if (IS_STANDALONE_EDITOR) {
      if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
      return true;
    }

    state.cards = state.cards.filter((c) => c.id !== thoughtId);
    state.allSummaries = state.allSummaries.filter((s) => s.id !== thoughtId);
    state.totalCount = Math.max(0, state.totalCount - 1);
    state.confirmingDeleteId = null;
    await loadDrafts();

    recomputeFilteredSummaries(false);
    await loadCurrentPageCards();
    showToast(t("toasts.thoughtDeletedAndLoaded"));
    return true;
  } catch (err) {
    if (cardEl) {
      cardEl.classList.remove("removing");
    }
    showToast(t("toasts.deleteFailed", { error: err.message }), true);
  }
}

/* --- Create & Edit Quick Thought Modal --- */

function formatLinksForTextarea(links) {
  if (!links || !links.length) return "";
  return links
    .map((l) => {
      if (l.title && l.title !== l.url) {
        return `${l.title} | ${l.url}`;
      }
      return l.url;
    })
    .join("\n");
}

function parseLinksFromTextarea(raw) {
  const lines = (raw || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const result = [];
  for (const line of lines) {
    if (line.includes("|")) {
      const [titlePart, urlPart] = line.split("|", 2).map((s) => s.trim());
      if (urlPart) {
        result.push({ title: titlePart || null, url: urlPart });
      }
    } else {
      result.push({ title: null, url: line });
    }
  }
  return result;
}

function openEditorWindow(thoughtId = null, draftId = null) {
  let url = "/?mode=editor";
  if (thoughtId) {
    url = `/?mode=editor&id=${encodeURIComponent(thoughtId)}`;
    if (draftId) url += `&draftId=${encodeURIComponent(draftId)}`;
  } else if (draftId) {
    url = `/?mode=editor&draftId=${encodeURIComponent(draftId)}`;
  }
  const win = window.open(url, "_blank", "width=720,height=640,resizable=yes,scrollbars=yes");
  return Boolean(win);
}

/* --- Local Autosave Drafts & 24h Trash --- */

function announceEditorPresence(isOpen = true) {
  if (!IS_STANDALONE_EDITOR || !syncChannel) return;
  syncChannel.postMessage({
    type: isOpen ? "editor-open" : "editor-close",
    windowId: EDITOR_WINDOW_ID,
    thoughtId: state.editingThoughtId || STANDALONE_EDIT_ID || null,
    draftId: state.editingDraftId || STANDALONE_DRAFT_ID || null,
  });
}

function pruneStaleOpenEditors() {
  const now = Date.now();
  let changed = false;
  for (const [winId, info] of state.openEditors.entries()) {
    if (now - info.lastSeen > 8000) {
      state.openEditors.delete(winId);
      changed = true;
    }
  }
  return changed;
}

function isDraftCurrentlyOpenInEditor(draft) {
  if (!draft) return false;
  // Check inline modal in same window
  if (!IS_STANDALONE_EDITOR && !els.editorModal.classList.contains("hidden")) {
    if (state.editingDraftId && state.editingDraftId === draft.id) return true;
    if (draft.thoughtId && state.editingThoughtId && state.editingThoughtId === draft.thoughtId) return true;
  }
  // Check standalone editor windows
  pruneStaleOpenEditors();
  for (const info of state.openEditors.values()) {
    if (info.draftId && info.draftId === draft.id) return true;
    if (draft.thoughtId && info.thoughtId && info.thoughtId === draft.thoughtId) return true;
  }
  return false;
}

function formatClockTime(isoStr) {
  try {
    const dt = isoStr ? new Date(isoStr) : new Date();
    return dt.toLocaleTimeString(state.activeLang === "de" ? "de-DE" : "en-US", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch (_) {
    return "";
  }
}

function formatRemainingTrashTime(expiresAtIso) {
  if (!expiresAtIso) return "24h";
  const ms = new Date(expiresAtIso).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "< 1 Min.";
  const totalMins = Math.max(1, Math.round(ms / 60000));
  if (totalMins < 60) {
    return state.activeLang === "de" ? `${totalMins} Min.` : `${totalMins}m`;
  }
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (state.activeLang === "de") {
    return mins > 0 ? `${hours} Std. ${mins} Min.` : `${hours} Std.`;
  }
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function setAutosaveStatus(mode, timeStr = "") {
  if (!els.editorAutosaveStatus) return;
  els.editorAutosaveStatus.classList.remove("hidden", "saving", "error");
  if (!mode) {
    els.editorAutosaveStatus.classList.add("hidden");
    els.editorAutosaveStatus.textContent = "";
    return;
  }
  if (mode === "saving") {
    els.editorAutosaveStatus.classList.add("saving");
    els.editorAutosaveStatus.textContent = t("editor.autosaveSaving");
  } else if (mode === "saved") {
    els.editorAutosaveStatus.textContent = t("editor.autosaveSaved", { time: timeStr || formatClockTime() });
  } else if (mode === "error") {
    els.editorAutosaveStatus.classList.add("error");
    els.editorAutosaveStatus.textContent = t("editor.autosaveError");
  }
}

function normalizeLineEndings(str) {
  return String(str || "").replace(/\r\n?/g, "\n");
}

function computeLineDiff(oldText, newText) {
  const a = normalizeLineEndings(oldText).split("\n");
  const b = normalizeLineEndings(newText).split("\n");
  // Trim common prefix/suffix to keep LCS fast even on long notes
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const result = [];

  for (let i = 0; i < prefix; i++) {
    result.push({ type: "ctx", text: a[i] });
  }

  if (midA.length * midB.length <= 250000) {
    const m = midA.length;
    const n = midB.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        result.push({ type: "ctx", text: midA[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        result.push({ type: "del", text: midA[i] });
        i++;
      } else {
        result.push({ type: "add", text: midB[j] });
        j++;
      }
    }
    while (i < m) result.push({ type: "del", text: midA[i++] });
    while (j < n) result.push({ type: "add", text: midB[j++] });
  } else {
    midA.forEach((line) => result.push({ type: "del", text: line }));
    midB.forEach((line) => result.push({ type: "add", text: line }));
  }

  for (let i = a.length - suffix; i < a.length; i++) {
    result.push({ type: "ctx", text: a[i] });
  }
  return result;
}

function renderDiffInto(containerEl, serverText, localText) {
  if (!containerEl) return;
  const ops = computeLineDiff(serverText, localText);
  const hasAnyDiff = ops.some((o) => o.type !== "ctx");
  if (!hasAnyDiff) {
    containerEl.innerHTML = `<div class="diff-empty">${escapeHtml(t("editor.diffNoTextDiff"))}</div>`;
    return;
  }
  const linesHtml = ops
    .map((o) => {
      const prefix = o.type === "del" ? "−" : o.type === "add" ? "+" : " ";
      const display = o.text === "" ? " " : escapeHtml(o.text);
      return `<div class="diff-line ${o.type}"><span class="diff-line-prefix">${prefix}</span><span>${display}</span></div>`;
    })
    .join("");
  containerEl.innerHTML = `
    <div class="diff-legend">
      <span class="diff-legend-del">− ${escapeHtml(t("editor.diffServerLabel"))}</span>
      <span class="diff-legend-add">+ ${escapeHtml(t("editor.diffLocalLabel"))}</span>
    </div>
    <div class="diff-lines">${linesHtml}</div>
  `;
}

function updateEditorDiffControls() {
  const canDiff = Boolean(state.editingThoughtId && hasUnsavedEditorChanges());
  if (els.editorDiffToggleBtn) {
    els.editorDiffToggleBtn.classList.toggle("hidden", !canDiff);
    if (!canDiff && els.editorInlineDiffWrap) {
      els.editorInlineDiffWrap.classList.add("hidden");
      els.editorDiffToggleBtn.classList.remove("active");
    }
  }
  if (els.editorInlineDiffWrap && !els.editorInlineDiffWrap.classList.contains("hidden")) {
    renderDiffInto(els.editorInlineDiffWrap, state.editorBaseMarkdown, els.editorMarkdown.value);
  }
  if (els.editorConflictDiffWrap && !els.editorConflictDiffWrap.classList.contains("hidden")) {
    const serverMd = state.editorConflictServerCard?.markdown ?? state.editorBaseMarkdown;
    renderDiffInto(els.editorConflictDiffWrap, serverMd, els.editorMarkdown.value);
  }
}

function showConflictBanner(serverCard) {
  state.editorConflictServerCard = serverCard || null;
  if (!els.editorConflictBanner) return;
  if (serverCard) {
    if (els.editorConflictText) els.editorConflictText.textContent = t("editor.conflictMessage");
    if (els.editorConflictDiffWrap) els.editorConflictDiffWrap.classList.add("hidden");
    if (els.editorConflictDiffBtn) els.editorConflictDiffBtn.textContent = t("editor.diffShowBtn");
    els.editorConflictBanner.classList.remove("hidden");
  } else {
    els.editorConflictBanner.classList.add("hidden");
    if (els.editorConflictDiffWrap) els.editorConflictDiffWrap.classList.add("hidden");
  }
}

function updateDiscardDraftButton() {
  if (!els.discardDraftBtn) return;
  if (state.editingDraftId) {
    els.discardDraftBtn.classList.remove("hidden");
  } else {
    els.discardDraftBtn.classList.add("hidden");
  }
}

function updateTrashButton() {
  if (!els.trashBtn) return;
  const count = state.trashedDrafts.length;
  if (els.trashCountBadge) els.trashCountBadge.textContent = String(count);
  if (count > 0) {
    els.trashBtn.classList.remove("hidden");
  } else {
    els.trashBtn.classList.add("hidden");
  }
}

async function loadDrafts() {
  try {
    const resp = await fetch("/api/drafts");
    if (!resp.ok) return;
    const data = await resp.json();
    state.drafts = Array.isArray(data.drafts) ? data.drafts : [];
    state.trashedDrafts = Array.isArray(data.trashed) ? data.trashed : [];
    updateTrashButton();
    if (!IS_STANDALONE_EDITOR && els.trashModal && !els.trashModal.classList.contains("hidden")) {
      renderTrashList();
    }
  } catch (_) {
    // Non-fatal
  }
}

function hasUnsavedEditorChanges() {
  const md = normalizeLineEndings(els.editorMarkdown ? els.editorMarkdown.value : "");
  const linksStr = normalizeLineEndings(els.editorLinks ? els.editorLinks.value : "");
  if (state.editingThoughtId) {
    return (
      md !== normalizeLineEndings(state.editorBaseMarkdown) ||
      linksStr.trim() !== normalizeLineEndings(state.editorBaseLinksStr).trim() ||
      state.deletedFileIds.length > 0 ||
      state.stagedAttachments.length > 0
    );
  }
  return Boolean(md.trim() || linksStr.trim() || state.stagedAttachments.length > 0);
}

function buildDraftPayload(lastError = null) {
  const markdown = els.editorMarkdown ? els.editorMarkdown.value : "";
  const links = parseLinksFromTextarea(els.editorLinks ? els.editorLinks.value : "");
  const firstLine = (markdown.split(/\r?\n/).find((l) => l.trim()) || "").replace(/^#+\s*/, "").trim();
  const payload = {
    id: state.editingDraftId || undefined,
    kind: state.editingThoughtId ? "edit" : "new",
    thoughtId: state.editingThoughtId || null,
    title: firstLine.slice(0, 80),
    markdown,
    links,
    deletedFileIds: state.deletedFileIds,
    stagedAttachments: state.stagedAttachments.map((att, idx) => ({
      id: att.id || `att_${idx}_${Date.now()}`,
      name: att.name,
      contentType: att.contentType,
      byteLength: att.byteLength || 0,
      dataUrl: att.dataUrl || "",
    })),
    baseMarkdown: state.editingThoughtId ? state.editorBaseMarkdown : null,
    baseModifiedAt: state.editingThoughtId ? state.editorBaseModifiedAt : null,
    lastError: lastError,
  };
  return payload;
}

function scheduleAutosave(immediate = false) {
  if (els.editorModal.classList.contains("hidden") && !IS_STANDALONE_EDITOR) return;
  state.autosaveDirty = true;
  clearTimeout(state.autosaveTimer);
  if (immediate) {
    flushAutosave();
    return;
  }
  state.autosaveTimer = setTimeout(() => {
    flushAutosave();
  }, 1200);
}

async function flushAutosave({ lastError = null, force = false } = {}) {
  clearTimeout(state.autosaveTimer);
  if (state.skipAutosaveOnUnload && !force) return null;
  if (els.editorModal.classList.contains("hidden") && !IS_STANDALONE_EDITOR) return null;

  const changed = hasUnsavedEditorChanges();
  if (!changed && !force) {
    state.autosaveDirty = false;
    if (state.editingDraftId && !lastError) {
      // User reverted all edits back to clean state: remove empty draft silently
      try {
        await fetch(`/api/drafts/${encodeURIComponent(state.editingDraftId)}`, { method: "DELETE" });
        state.editingDraftId = null;
        updateDiscardDraftButton();
        setAutosaveStatus(null);
        if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
        if (!IS_STANDALONE_EDITOR) {
          await loadDrafts();
          renderCards();
        }
      } catch (_) {}
    }
    return null;
  }

  state.autosaveInFlight = true;
  setAutosaveStatus("saving");
  try {
    const payload = buildDraftPayload(lastError);
    const resp = await fetch("/api/drafts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const saved = await resp.json();
    if (!resp.ok) throw new Error(saved.error || `HTTP ${resp.status}`);
    state.editingDraftId = saved.id;
    state.autosaveDirty = false;
    // Persist assigned attachment IDs back to state
    if (Array.isArray(saved.stagedAttachments)) {
      saved.stagedAttachments.forEach((meta, idx) => {
        if (state.stagedAttachments[idx]) {
          state.stagedAttachments[idx].id = meta.id;
        }
      });
    }
    updateDiscardDraftButton();
    setAutosaveStatus("saved", formatClockTime(saved.updatedAt));
    announceEditorPresence(true);
    if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
    if (!IS_STANDALONE_EDITOR) {
      await loadDrafts();
      renderCards();
    }
    return saved;
  } catch (_) {
    setAutosaveStatus("error");
    return null;
  } finally {
    state.autosaveInFlight = false;
  }
}

function flushAutosaveKeepalive() {
  if (state.skipAutosaveOnUnload) return;
  if (els.editorModal.classList.contains("hidden") && !IS_STANDALONE_EDITOR) return;
  if (!state.autosaveDirty && !hasUnsavedEditorChanges()) return;
  if (!hasUnsavedEditorChanges()) return;
  try {
    const payload = buildDraftPayload(null);
    fetch("/api/drafts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch (_) {}
}

async function trashDraftById(draftId) {
  if (!draftId) return false;
  try {
    const resp = await fetch(`/api/drafts/${encodeURIComponent(draftId)}/trash`, { method: "POST" });
    if (!resp.ok) return false;
    if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
    if (!IS_STANDALONE_EDITOR) {
      await loadDrafts();
      renderCards();
    }
    showToast(t("drafts.toastDraftMovedToTrash"));
    return true;
  } catch (err) {
    showToast(t("toasts.genericError", { error: err.message }), true);
    return false;
  }
}

async function restoreDraftById(draftId) {
  if (!draftId) return;
  try {
    const resp = await fetch(`/api/drafts/${encodeURIComponent(draftId)}/restore`, { method: "POST" });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
    await loadDrafts();
    if (data.restoredKind === "deleted_thought") {
      await loadThoughts(false);
      renderTrashList();
      showToast(t("drafts.toastThoughtRestored"));
    } else {
      renderCards();
      renderTrashList();
      showToast(t("drafts.toastDraftRestored"));
    }
  } catch (err) {
    showToast(t("toasts.genericError", { error: err.message }), true);
  }
}

async function deleteDraftPermanent(draftId) {
  if (!draftId) return;
  try {
    await fetch(`/api/drafts/${encodeURIComponent(draftId)}`, { method: "DELETE" });
    if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
    await loadDrafts();
    renderCards();
    renderTrashList();
    showToast(t("drafts.toastDraftDeletedForever"));
  } catch (err) {
    showToast(t("toasts.genericError", { error: err.message }), true);
  }
}

async function emptyTrashAction() {
  try {
    await fetch("/api/drafts/trash/empty", { method: "POST" });
    if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
    await loadDrafts();
    renderTrashList();
    showToast(t("drafts.toastTrashEmptied"));
  } catch (err) {
    showToast(t("toasts.genericError", { error: err.message }), true);
  }
}

async function openDraftEditor(draftSummary) {
  if (!draftSummary) return;
  if (draftSummary.kind === "edit" && draftSummary.thoughtId) {
    const card = state.cards.find((c) => c.id === draftSummary.thoughtId);
    if (!IS_STANDALONE_EDITOR && openEditorWindow(draftSummary.thoughtId, draftSummary.id)) {
      return;
    }
    if (card) {
      await openEditModalWithDraft(card, draftSummary.id);
    }
    return;
  }
  if (!IS_STANDALONE_EDITOR && openEditorWindow(null, draftSummary.id)) {
    return;
  }
  try {
    const resp = await fetch(`/api/drafts/${encodeURIComponent(draftSummary.id)}`);
    const fullDraft = await resp.json();
    populateCreateModal(resp.ok ? fullDraft : draftSummary);
  } catch (_) {
    populateCreateModal(draftSummary);
  }
}

async function syncDraftNow(draftSummary, btnEl = null) {
  if (!draftSummary) return;
  const origText = btnEl ? btnEl.textContent : "";
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = t("drafts.syncingBtn");
  }
  try {
    const dResp = await fetch(`/api/drafts/${encodeURIComponent(draftSummary.id)}`);
    if (!dResp.ok) throw new Error(`HTTP ${dResp.status}`);
    const fullDraft = await dResp.json();

    if (fullDraft.kind === "edit" && fullDraft.thoughtId) {
      // Conflict check against current server state
      try {
        const curResp = await fetch(`/api/thoughts/${encodeURIComponent(fullDraft.thoughtId)}`);
        if (curResp.ok) {
          const curCard = await curResp.json();
          if (
            fullDraft.baseMarkdown !== null &&
            fullDraft.baseMarkdown !== undefined &&
            normalizeLineEndings(curCard.markdown || "") !== normalizeLineEndings(fullDraft.baseMarkdown)
          ) {
            // Open editor so user can resolve the conflict cleanly
            await openEditModalWithDraft(curCard, fullDraft.id);
            return;
          }
        }
      } catch (_) {}

      const resp = await fetch(`/api/thoughts/${encodeURIComponent(fullDraft.thoughtId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          markdown: fullDraft.markdown || "",
          links: fullDraft.links || [],
          newAttachments: fullDraft.stagedAttachments || [],
          deleteFileIds: fullDraft.deletedFileIds || [],
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    } else {
      const resp = await fetch("/api/thoughts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          markdown: fullDraft.markdown || "",
          links: fullDraft.links || [],
          attachments: fullDraft.stagedAttachments || [],
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    }

    await fetch(`/api/drafts/${encodeURIComponent(fullDraft.id)}`, { method: "DELETE" });
    if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
    showToast(t("drafts.toastDraftSynced"));
    await loadDrafts();
    await loadThoughts(false);
  } catch (err) {
    // Keep draft and record error message
    try {
      await fetch("/api/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: draftSummary.id, thoughtId: draftSummary.thoughtId, lastError: err.message }),
      });
      await loadDrafts();
      renderCards();
    } catch (_) {}
    showToast(t("toasts.saveError", { error: err.message }), true);
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = origText;
    }
  }
}

function openTrashModal() {
  if (!els.trashModal) return;
  loadDrafts().then(() => {
    renderTrashList();
    els.trashModal.classList.remove("hidden");
  });
}

function closeTrashModal() {
  if (!els.trashModal) return;
  els.trashModal.classList.add("hidden");
}

function renderTrashList() {
  if (!els.trashList) return;
  els.trashList.innerHTML = "";
  const items = state.trashedDrafts || [];
  if (els.emptyTrashBtn) {
    els.emptyTrashBtn.classList.toggle("hidden", items.length === 0);
  }
  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "trash-empty";
    empty.textContent = t("drafts.trashEmpty");
    els.trashList.appendChild(empty);
    return;
  }

  items.forEach((d) => {
    const row = document.createElement("div");
    row.className = "trash-item";
    const kindText =
      d.kind === "deleted_thought"
        ? t("drafts.trashKindDeletedThought")
        : d.kind === "edit"
          ? t("drafts.trashKindEdit")
          : t("drafts.trashKindNew");
    const expiresText = t("drafts.trashExpiresIn", { remaining: formatRemainingTrashTime(d.expiresAt) });
    const preview = (d.markdown || "").trim() || d.title || (d.links && d.links[0]?.url) || t("cards.noNoteText");

    row.innerHTML = `
      <div class="trash-item-head">
        <span class="trash-item-kind">${escapeHtml(kindText)}</span>
        <span class="trash-item-expires">${escapeHtml(expiresText)}</span>
      </div>
      <div class="trash-item-preview">${escapeHtml(preview.slice(0, 260))}</div>
      <div class="diff-viewer trash-item-diff hidden"></div>
      <div class="trash-item-actions"></div>
    `;
    const diffWrap = row.querySelector(".trash-item-diff");
    const actions = row.querySelector(".trash-item-actions");

    if (d.kind === "edit" && d.thoughtId) {
      const diffBtn = document.createElement("button");
      diffBtn.type = "button";
      diffBtn.className = "btn btn-ghost btn-sm";
      diffBtn.textContent = t("editor.diffShowBtn");
      diffBtn.addEventListener("click", async () => {
        const willShow = diffWrap.classList.contains("hidden");
        if (!willShow) {
          diffWrap.classList.add("hidden");
          diffBtn.textContent = t("editor.diffShowBtn");
          return;
        }
        diffBtn.disabled = true;
        try {
          let currentMd = null;
          const card = state.cards.find((c) => c.id === d.thoughtId);
          if (card) {
            currentMd = card.markdown || "";
          } else {
            try {
              const resp = await fetch(`/api/thoughts/${encodeURIComponent(d.thoughtId)}`);
              if (resp.ok) {
                const fetched = await resp.json();
                currentMd = fetched.markdown || "";
              }
            } catch (_) {}
          }
          if (currentMd === null) {
            currentMd = d.baseMarkdown || "";
          }
          renderDiffInto(diffWrap, currentMd, d.markdown || "");
          diffWrap.classList.remove("hidden");
          diffBtn.textContent = t("editor.diffHideBtn");
        } finally {
          diffBtn.disabled = false;
        }
      });
      actions.appendChild(diffBtn);
    }

    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.className = "btn btn-secondary btn-sm";
    restoreBtn.textContent = t("drafts.trashRestoreBtn");
    restoreBtn.addEventListener("click", () => restoreDraftById(d.id));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-danger btn-sm";
    delBtn.textContent = t("drafts.trashDeleteForeverBtn");
    delBtn.addEventListener("click", () => deleteDraftPermanent(d.id));

    actions.appendChild(restoreBtn);
    actions.appendChild(delBtn);
    els.trashList.appendChild(row);
  });
}

function populateCreateModal(draft = null) {
  clearTimeout(state.autosaveTimer);
  state.skipAutosaveOnUnload = false;
  state.editingThoughtId = null;
  state.editingCard = null;
  state.editingDraftId = draft?.id || null;
  state.editorBaseMarkdown = "";
  state.editorBaseLinksStr = "";
  state.editorBaseModifiedAt = null;
  state.autosaveDirty = false;
  showConflictBanner(null);

  state.existingFiles = [];
  state.deletedFileIds = [];
  state.stagedAttachments = Array.isArray(draft?.stagedAttachments)
    ? draft.stagedAttachments.map((a) => ({ ...a }))
    : [];

  els.editorModalTitle.textContent = t("editor.titleCreate");
  if (IS_STANDALONE_EDITOR) {
    document.title = `${els.editorModalTitle.textContent} — FiveQThoughts`;
  }
  els.editorMarkdown.value = draft?.markdown || "";
  setEditorPreviewMode(false);
  els.editorLinks.value = formatLinksForTextarea(draft?.links || []);
  if (els.transferEditorBtn) els.transferEditorBtn.classList.add("hidden");
  if (els.deleteEditorBtn) els.deleteEditorBtn.classList.add("hidden");
  if (els.deleteEditorConfirmGroup) els.deleteEditorConfirmGroup.classList.add("hidden");
  updateDiscardDraftButton();
  setAutosaveStatus(draft ? "saved" : null, draft?.updatedAt ? formatClockTime(draft.updatedAt) : "");
  if (els.editorInlineDiffWrap) els.editorInlineDiffWrap.classList.add("hidden");
  if (els.editorDiffToggleBtn) els.editorDiffToggleBtn.classList.remove("active");
  updateEditorDiffControls();
  renderEditorAttachments();
  els.editorModal.classList.remove("hidden");
  setTimeout(() => els.editorMarkdown.focus(), 50);
}

function populateEditModal(card, draft = null) {
  clearTimeout(state.autosaveTimer);
  state.skipAutosaveOnUnload = false;
  state.editingThoughtId = card.id;
  state.editingCard = card;
  state.editingDraftId = draft?.id || null;
  state.editorBaseMarkdown = card.markdown || "";
  state.editorBaseLinksStr = formatLinksForTextarea(card.links || []);
  state.editorBaseModifiedAt = card.modifiedAt || card.capturedAt || null;
  state.autosaveDirty = false;

  const hasConflict = Boolean(
    draft &&
    draft.baseMarkdown !== null &&
    draft.baseMarkdown !== undefined &&
    normalizeLineEndings(draft.baseMarkdown) !== normalizeLineEndings(card.markdown || "")
  );
  showConflictBanner(hasConflict ? card : null);

  state.existingFiles = [...(card.attachedImages || []), ...(card.otherFiles || [])];
  state.deletedFileIds = Array.isArray(draft?.deletedFileIds) ? [...draft.deletedFileIds] : [];
  state.stagedAttachments = Array.isArray(draft?.stagedAttachments)
    ? draft.stagedAttachments.map((a) => ({ ...a }))
    : [];

  els.editorModalTitle.textContent = t("editor.titleEdit");
  if (IS_STANDALONE_EDITOR) {
    document.title = `${els.editorModalTitle.textContent} — FiveQThoughts`;
  }
  els.editorMarkdown.value = draft ? (draft.markdown || "") : (card.markdown || "");
  setEditorPreviewMode(false);
  els.editorLinks.value = draft
    ? formatLinksForTextarea(draft.links || [])
    : formatLinksForTextarea(card.links || []);
  if (els.transferEditorBtn) els.transferEditorBtn.classList.remove("hidden");
  if (els.deleteEditorBtn) els.deleteEditorBtn.classList.remove("hidden");
  if (els.deleteEditorConfirmGroup) els.deleteEditorConfirmGroup.classList.add("hidden");
  updateDiscardDraftButton();
  setAutosaveStatus(draft ? "saved" : null, draft?.updatedAt ? formatClockTime(draft.updatedAt) : "");
  if (els.editorInlineDiffWrap) els.editorInlineDiffWrap.classList.add("hidden");
  if (els.editorDiffToggleBtn) els.editorDiffToggleBtn.classList.remove("active");
  updateEditorDiffControls();
  renderEditorAttachments();
  els.editorModal.classList.remove("hidden");
  setTimeout(() => els.editorMarkdown.focus(), 50);
}

async function openEditModalWithDraft(card, draftId = null) {
  let fullDraft = null;
  const existingSummary =
    (draftId ? state.drafts.find((d) => d.id === draftId) : null) ||
    state.drafts.find((d) => d.kind === "edit" && d.thoughtId === card.id);
  const targetId = draftId || existingSummary?.id || null;
  if (targetId) {
    try {
      const resp = await fetch(`/api/drafts/${encodeURIComponent(targetId)}`);
      if (resp.ok) fullDraft = await resp.json();
    } catch (_) {}
  }
  populateEditModal(card, fullDraft);
}

function openCreateModal() {
  if (!IS_STANDALONE_EDITOR && openEditorWindow(null, null)) {
    return;
  }
  populateCreateModal(null);
}

function openEditModal(card) {
  const existingSummary = state.drafts.find((d) => d.kind === "edit" && d.thoughtId === card?.id);
  if (!IS_STANDALONE_EDITOR && card?.id && openEditorWindow(card.id, existingSummary?.id || null)) {
    return;
  }
  openEditModalWithDraft(card, existingSummary?.id || null);
}

async function closeEditorModal(skipAutosave = false) {
  clearTimeout(state.autosaveTimer);
  if (skipAutosave) {
    state.skipAutosaveOnUnload = true;
    state.autosaveDirty = false;
  } else if (hasUnsavedEditorChanges()) {
    await flushAutosave();
  }
  if (IS_STANDALONE_EDITOR) {
    announceEditorPresence(false);
    window.close();
    return;
  }
  els.editorModal.classList.add("hidden");
  state.editingThoughtId = null;
  state.editingCard = null;
  state.editingDraftId = null;
  state.autosaveDirty = false;
  showConflictBanner(null);
  setAutosaveStatus(null);
  updateDiscardDraftButton();
  if (els.transferEditorBtn) els.transferEditorBtn.classList.add("hidden");
  if (els.deleteEditorBtn) els.deleteEditorBtn.classList.add("hidden");
  if (els.deleteEditorConfirmGroup) els.deleteEditorConfirmGroup.classList.add("hidden");
}

const IMAGE_FILE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".svg",
  ".tiff",
  ".heic",
]);

function getFileExtension(name) {
  const n = String(name || "").trim();
  const dot = n.lastIndexOf(".");
  return dot >= 0 ? n.slice(dot).toLowerCase() : "";
}

function isImageFileMeta(file) {
  if (!file) return false;
  const ct = (file.contentType || "").toLowerCase();
  if (ct.startsWith("image/")) return true;
  return IMAGE_FILE_EXTENSIONS.has(getFileExtension(file.name || file.fileName));
}

function isPdfFileMeta(file) {
  if (!file) return false;
  if (file.isPdf) return true;
  const ct = (file.contentType || "").split(";")[0].trim().toLowerCase();
  if (ct === "application/pdf") return true;
  return getFileExtension(file.name || file.fileName) === ".pdf";
}

function buildFileDownloadUrl(url) {
  if (!url) return "";
  if (/[?&]download=1(?:&|$)/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}download=1`;
}

function triggerFileDownload(url, fileName) {
  if (!url) return;
  const dlUrl = buildFileDownloadUrl(url);
  const a = document.createElement("a");
  a.href = dlUrl;
  a.download = fileName || "attachment";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 100);
}

async function openAttachmentExternally({ thoughtId, fileId, draftId, attachmentId, fileName, fallbackUrl }) {
  try {
    const resp = await fetch("/api/open-file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        thoughtId: thoughtId || "",
        fileId: fileId || "",
        draftId: draftId || "",
        attachmentId: attachmentId || "",
        fileName: fileName || "attachment",
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    showToast(t("toasts.fileOpened", { name: fileName || "attachment" }));
  } catch (err) {
    if (fallbackUrl) {
      window.open(fallbackUrl, "_blank", "noopener,noreferrer");
    } else {
      showToast(t("toasts.fileOpenFailed", { error: err.message }), true);
    }
  }
}

const PDF_THUMB_CACHE = new Map(); // url -> { dataUrl, numPages }
let pdfLightboxRenderToken = 0;

function getPdfJsLib() {
  const lib = window.pdfjsLib;
  if (!lib) return null;
  if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) {
    lib.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.js";
  }
  return lib;
}

async function renderPdfCardThumbnail(fileUrl, wrapEl, badgeEl) {
  const applyThumb = ({ dataUrl, numPages }) => {
    if (!wrapEl.isConnected) return;
    const img = document.createElement("img");
    img.className = "pdf-preview-img";
    img.src = dataUrl;
    img.alt = "PDF";
    const loading = wrapEl.querySelector(".pdf-preview-loading");
    if (loading) loading.replaceWith(img);
    else wrapEl.prepend(img);
    if (badgeEl && numPages > 1) {
      badgeEl.textContent = `${t("cards.badgePdf")} · ${numPages}`;
    }
  };

  if (PDF_THUMB_CACHE.has(fileUrl)) {
    applyThumb(PDF_THUMB_CACHE.get(fileUrl));
    return;
  }

  const pdfjsLib = getPdfJsLib();
  if (!pdfjsLib) return;

  try {
    const loadingTask = pdfjsLib.getDocument({ url: fileUrl });
    const pdf = await loadingTask.promise;
    const page = await pdf.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetWidth = 480;
    const scale = Math.min(2, Math.max(0.5, targetWidth / (baseViewport.width || 600)));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;
    const entry = {
      dataUrl: canvas.toDataURL("image/jpeg", 0.88),
      numPages: pdf.numPages || 1,
    };
    PDF_THUMB_CACHE.set(fileUrl, entry);
    try {
      await pdf.destroy();
    } catch (_) {}
    applyThumb(entry);
  } catch (err) {
    if (!wrapEl.isConnected) return;
    const loading = wrapEl.querySelector(".pdf-preview-loading");
    if (loading) {
      loading.innerHTML = `<span class="pdf-preview-loading-icon">📄</span><span>PDF</span>`;
    }
  }
}

async function renderPdfLightboxPages(fileUrl, token) {
  const container = els.lightboxPdfWrap;
  if (!container) return;
  container.innerHTML = `<div class="lightbox-pdf-status">📄 …</div>`;

  const pdfjsLib = getPdfJsLib();
  if (!pdfjsLib) {
    container.innerHTML = `<div class="lightbox-pdf-status">PDF viewer unavailable</div>`;
    return;
  }

  try {
    const loadingTask = pdfjsLib.getDocument({ url: fileUrl });
    const pdf = await loadingTask.promise;
    if (token !== pdfLightboxRenderToken) {
      try { await pdf.destroy(); } catch (_) {}
      return;
    }

    container.innerHTML = "";
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const availWidth = Math.max(480, (container.clientWidth || 760) - 36);

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      if (token !== pdfLightboxRenderToken) break;
      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const cssScale = Math.min(2.0, availWidth / (baseViewport.width || 600));
      const viewport = page.getViewport({ scale: cssScale * dpr });

      const pageBox = document.createElement("div");
      pageBox.className = "lightbox-pdf-page-box";

      const canvas = document.createElement("canvas");
      canvas.className = "lightbox-pdf-page";
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = `${Math.round(viewport.width / dpr)}px`;

      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      pageBox.appendChild(canvas);
      if (pdf.numPages > 1) {
        const lbl = document.createElement("span");
        lbl.className = "lightbox-pdf-page-label";
        lbl.textContent = `${pageNum} / ${pdf.numPages}`;
        pageBox.appendChild(lbl);
      }
      container.appendChild(pageBox);

      await page.render({ canvasContext: ctx, viewport }).promise;
    }

    try {
      await pdf.destroy();
    } catch (_) {}
  } catch (err) {
    if (token !== pdfLightboxRenderToken) return;
    container.innerHTML = `<div class="lightbox-pdf-status">⚠️ ${escapeHtml(err.message || "PDF preview failed")}</div>`;
  }
}

function createAttachmentElement(file, { thoughtId = null, draftId = null } = {}) {
  const fileName = file.name || file.fileName || "attachment";
  const sizeInfo = file.byteLength ? ` · ${formatBytes(file.byteLength)}` : "";
  const fileUrl = file.proxyUrl || "";
  const downloadUrl = file.downloadUrl || buildFileDownloadUrl(fileUrl);
  const openOpts = {
    thoughtId,
    fileId: thoughtId ? file.id : "",
    draftId,
    attachmentId: draftId ? file.id : "",
    fileName,
    fallbackUrl: fileUrl,
  };

  if (isPdfFileMeta(file) && fileUrl) {
    const pdfCard = document.createElement("div");
    pdfCard.className = "pdf-card";

    const header = document.createElement("div");
    header.className = "pdf-card-header";
    const badgeEl = document.createElement("span");
    badgeEl.className = "pdf-badge";
    badgeEl.textContent = t("cards.badgePdf");
    header.appendChild(badgeEl);

    const nameEl = document.createElement("span");
    nameEl.className = "image-name";
    nameEl.title = fileName;
    nameEl.textContent = `${fileName}${sizeInfo}`;
    header.appendChild(nameEl);

    const actions = document.createElement("div");
    actions.className = "pdf-card-actions";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "btn btn-secondary btn-sm";
    openBtn.textContent = t("cards.openFileBtn");
    openBtn.title = t("cards.openFileTitle");
    openBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openAttachmentExternally(openOpts);
    });
    actions.appendChild(openBtn);

    const downloadBtn = document.createElement("a");
    downloadBtn.className = "btn btn-secondary btn-sm";
    downloadBtn.href = downloadUrl;
    downloadBtn.download = fileName;
    downloadBtn.textContent = t("cards.downloadFileBtn");
    downloadBtn.title = t("cards.downloadFileTitle");
    downloadBtn.addEventListener("click", (e) => {
      e.stopPropagation();
    });
    actions.appendChild(downloadBtn);

    header.appendChild(actions);

    const previewWrap = document.createElement("div");
    previewWrap.className = "pdf-preview-wrap";
    previewWrap.title = t("cards.pdfPreviewTitle");

    const loadingEl = document.createElement("div");
    loadingEl.className = "pdf-preview-loading";
    loadingEl.innerHTML = `<span class="pdf-preview-loading-icon">📄</span><span>PDF …</span>`;
    previewWrap.appendChild(loadingEl);

    const overlay = document.createElement("div");
    overlay.className = "pdf-preview-overlay";
    overlay.innerHTML = `<span class="pdf-preview-hint">🔍 ${escapeHtml(t("cards.clickToEnlarge"))}</span>`;
    previewWrap.appendChild(overlay);

    previewWrap.addEventListener("click", () => {
      openPdfLightbox(file, { thoughtId, draftId });
    });

    pdfCard.appendChild(header);
    pdfCard.appendChild(previewWrap);

    // Render crisp page-1 preview via PDF.js without Chromium PDF plugin overflow issues
    renderPdfCardThumbnail(fileUrl, previewWrap, badgeEl);
    return pdfCard;
  }

  const row = document.createElement("div");
  row.className = "file-chip-row";

  const label = document.createElement("span");
  label.className = "file-chip-name";
  label.title = fileName;
  label.textContent = `📎 ${fileName}${file.byteLength ? ` (${formatBytes(file.byteLength)})` : ""}`;
  row.appendChild(label);

  const actions = document.createElement("div");
  actions.className = "file-chip-actions";

  if (fileUrl) {
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "btn btn-secondary btn-sm";
    openBtn.textContent = t("cards.openFileBtn");
    openBtn.title = t("cards.openFileTitle");
    openBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openAttachmentExternally(openOpts);
    });
    actions.appendChild(openBtn);

    const downloadBtn = document.createElement("a");
    downloadBtn.className = "btn btn-secondary btn-sm";
    downloadBtn.href = downloadUrl;
    downloadBtn.download = fileName;
    downloadBtn.textContent = t("cards.downloadFileBtn");
    downloadBtn.title = t("cards.downloadFileTitle");
    downloadBtn.addEventListener("click", (e) => {
      e.stopPropagation();
    });
    actions.appendChild(downloadBtn);
  }

  row.appendChild(actions);
  return row;
}

function renderEditorAttachments() {
  const remainingExisting = state.existingFiles.filter(
    (f) => !state.deletedFileIds.includes(f.id)
  );
  const total = remainingExisting.length + state.stagedAttachments.length;

  if (total === 0) {
    els.editorAttachmentsWrap.classList.add("hidden");
    els.editorAttachmentsWrap.innerHTML = "";
    return;
  }

  els.editorAttachmentsWrap.classList.remove("hidden");
  els.editorAttachmentsWrap.innerHTML = "";

  remainingExisting.forEach((f) => {
    const item = document.createElement("div");
    item.className = "editor-att-item";
    const isImg = isImageFileMeta(f);
    const isPdf = isPdfFileMeta(f);
    const previewHtml = isImg
      ? `<img src="${escapeAttr(f.proxyUrl)}" alt="${escapeAttr(f.name)}" />`
      : `<div class="editor-att-file-preview"><span class="editor-att-file-glyph">${isPdf ? "📄" : "📎"}</span><span>${isPdf ? "PDF" : escapeHtml(getFileExtension(f.name).replace(".", "").toUpperCase() || "FILE")}</span></div>`;
    item.innerHTML = `
      ${previewHtml}
      <div class="editor-att-meta">
        <span class="editor-att-name" title="${escapeAttr(f.name)}">${escapeHtml(f.name)}</span>
        <button type="button" class="editor-att-remove" title="${escapeAttr(t("editor.removeAttachmentTitle"))}">✕</button>
      </div>
    `;
    item.querySelector(".editor-att-remove").addEventListener("click", () => {
      state.deletedFileIds.push(f.id);
      renderEditorAttachments();
      scheduleAutosave(true);
    });
    els.editorAttachmentsWrap.appendChild(item);
  });

  state.stagedAttachments.forEach((att, idx) => {
    const item = document.createElement("div");
    item.className = "editor-att-item";
    const isImg = isImageFileMeta(att);
    const isPdf = isPdfFileMeta(att);
    const imgSrc = att.dataUrl || att.proxyUrl || "";
    const previewHtml =
      isImg && imgSrc
        ? `<img src="${escapeAttr(imgSrc)}" alt="${escapeAttr(att.name)}" />`
        : `<div class="editor-att-file-preview"><span class="editor-att-file-glyph">${isPdf ? "📄" : "📎"}</span><span>${isPdf ? "PDF" : escapeHtml(getFileExtension(att.name).replace(".", "").toUpperCase() || "FILE")}</span></div>`;
    item.innerHTML = `
      ${previewHtml}
      <div class="editor-att-meta">
        <span class="editor-att-name" title="${escapeAttr(att.name)}">🆕 ${escapeHtml(att.name)}</span>
        <button type="button" class="editor-att-remove" title="${escapeAttr(t("editor.removeStagedTitle"))}">✕</button>
      </div>
    `;
    item.querySelector(".editor-att-remove").addEventListener("click", () => {
      state.stagedAttachments.splice(idx, 1);
      renderEditorAttachments();
      scheduleAutosave(true);
    });
    els.editorAttachmentsWrap.appendChild(item);
  });
}

function addImageToEditor({ name, contentType, dataUrl, byteLength }) {
  const isImg = isImageFileMeta({ name, contentType });
  if (isImg && els.pasteInlineToggle.checked) {
    // Insert as inline markdown data URI at cursor position
    const ta = els.editorMarkdown;
    const mdImg = `\n![${name || t("cards.imageDefaultName")}](${dataUrl})\n`;
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? ta.value.length;
    ta.value = ta.value.slice(0, start) + mdImg + ta.value.slice(end);
    showToast(t("toasts.inlineImageInserted"));
    scheduleAutosave(true);
  } else {
    state.stagedAttachments.push({
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name: name || `Clipboard-${Date.now()}.png`,
      contentType: contentType || (isImg ? "image/png" : "application/octet-stream"),
      dataUrl,
      byteLength: byteLength || 0,
    });
    renderEditorAttachments();
    showToast(
      isImg
        ? t("toasts.attachmentAdded", { name })
        : t("toasts.fileAttachmentAdded", { name })
    );
    scheduleAutosave(true);
  }
}

async function fetchImageFromOsClipboard() {
  els.pasteClipboardImgBtn.disabled = true;
  const orig = els.pasteClipboardImgBtn.innerHTML;
  els.pasteClipboardImgBtn.innerHTML = t("editor.readingClipboardBtn");
  try {
    const resp = await fetch("/api/clipboard/image");
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || t("toasts.noImageInClipboard"));
    }
    addImageToEditor({
      name: data.name,
      contentType: data.contentType,
      dataUrl: data.dataUrl,
      byteLength: data.byteLength,
    });
  } catch (err) {
    showToast(err.message, true);
  } finally {
    els.pasteClipboardImgBtn.disabled = false;
    els.pasteClipboardImgBtn.innerHTML = orig;
  }
}

function handleFileInputList(fileList) {
  Array.from(fileList || []).forEach((file) => {
    const reader = new FileReader();
    reader.onload = () => {
      addImageToEditor({
        name: file.name || `Clipboard-${Date.now()}.png`,
        contentType: file.type || "application/octet-stream",
        dataUrl: reader.result,
        byteLength: file.size || 0,
      });
    };
    reader.readAsDataURL(file);
  });
}

async function saveEditorSubmit(e) {
  if (e) e.preventDefault();
  clearTimeout(state.autosaveTimer);
  const markdown = els.editorMarkdown.value;
  const links = parseLinksFromTextarea(els.editorLinks.value);

  els.saveEditorBtn.disabled = true;
  const origText = els.saveEditorBtn.textContent;
  els.saveEditorBtn.textContent = t("editor.savingBtn");

  try {
    if (state.editingThoughtId) {
      const resp = await fetch(`/api/thoughts/${encodeURIComponent(state.editingThoughtId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          markdown,
          links,
          newAttachments: state.stagedAttachments,
          deleteFileIds: state.deletedFileIds,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      if (state.editingDraftId) {
        await fetch(`/api/drafts/${encodeURIComponent(state.editingDraftId)}`, { method: "DELETE" }).catch(() => {});
        state.editingDraftId = null;
        if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
      }
      state.skipAutosaveOnUnload = true;
      state.autosaveDirty = false;
      if (IS_STANDALONE_EDITOR) {
        announceEditorPresence(false);
        if (syncChannel) syncChannel.postMessage({ type: "thoughts-changed", action: "updated" });
        window.close();
        return;
      }
      await closeEditorModal(true);
      showToast(t("toasts.thoughtUpdated"));
      await loadDrafts();
      await loadThoughts(false);
    } else {
      if (!markdown.trim() && links.length === 0 && state.stagedAttachments.length === 0) {
        throw new Error(t("toasts.emptyThoughtError"));
      }
      const resp = await fetch("/api/thoughts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          markdown,
          links,
          attachments: state.stagedAttachments,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      if (state.editingDraftId) {
        await fetch(`/api/drafts/${encodeURIComponent(state.editingDraftId)}`, { method: "DELETE" }).catch(() => {});
        state.editingDraftId = null;
        if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
      }
      state.skipAutosaveOnUnload = true;
      state.autosaveDirty = false;
      if (IS_STANDALONE_EDITOR) {
        announceEditorPresence(false);
        if (syncChannel) syncChannel.postMessage({ type: "thoughts-changed", action: "created" });
        window.close();
        return;
      }
      await closeEditorModal(true);
      showToast(t("toasts.thoughtCreated"));
      await loadDrafts();
      await loadThoughts(false);
    }
  } catch (err) {
    // Keep all edits safely in local draft store when API fails
    if (hasUnsavedEditorChanges()) {
      await flushAutosave({ lastError: err.message, force: true });
      showToast(t("drafts.toastDraftSavedOnError"), true);
    } else {
      showToast(t("toasts.saveError", { error: err.message }), true);
    }
  } finally {
    els.saveEditorBtn.disabled = false;
    els.saveEditorBtn.textContent = origText;
  }
}

/* --- Lightbox --- */

const LIGHTBOX_SIZE_KEY = "fiveq_lightbox_size";

function clampLightboxSize(w, h) {
  const maxW = window.innerWidth - 32;
  const maxH = window.innerHeight - 32;
  return {
    w: Math.max(Math.min(320, maxW), Math.min(w, maxW)),
    h: Math.max(Math.min(200, maxH), Math.min(h, maxH)),
  };
}

function applyLightboxSize(w, h) {
  const size = clampLightboxSize(w, h);
  els.lightboxBox.style.width = size.w + "px";
  els.lightboxBox.style.height = size.h + "px";
  return size;
}

function initLightboxSize() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(LIGHTBOX_SIZE_KEY) || "null"); } catch (_) {}
  if (saved && saved.w > 0 && saved.h > 0) {
    applyLightboxSize(saved.w, saved.h);
  } else {
    applyLightboxSize(window.innerWidth * 0.8, window.innerHeight * 0.8);
  }
}

function setupLightboxResize() {
  const grip = els.lightboxResize;
  if (!grip) return;
  let start = null;
  grip.addEventListener("pointerdown", (e) => {
    const r = els.lightboxBox.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, w: r.width, h: r.height };
    grip.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  grip.addEventListener("pointermove", (e) => {
    if (!start) return;
    // dialog is centered: each edge moves by half of the size change → 2x delta keeps the corner under the cursor
    applyLightboxSize(start.w + 2 * (e.clientX - start.x), start.h + 2 * (e.clientY - start.y));
  });
  const end = () => {
    if (!start) return;
    start = null;
    const r = els.lightboxBox.getBoundingClientRect();
    try { localStorage.setItem(LIGHTBOX_SIZE_KEY, JSON.stringify({ w: Math.round(r.width), h: Math.round(r.height) })); } catch (_) {}
  };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
  window.addEventListener("resize", () => {
    if (!els.lightboxModal.classList.contains("hidden")) {
      const r = els.lightboxBox.getBoundingClientRect();
      applyLightboxSize(r.width, r.height);
    }
  });
}
setupLightboxResize();

function openLightbox(thoughtId, imgItem) {
  pdfLightboxRenderToken += 1;
  state.lightboxImage = { kind: "image", thoughtId, imgItem };
  initLightboxSize();
  els.lightboxTitle.textContent = imgItem.name || imgItem.fileName || t("cards.imageDefaultName");
  els.lightboxImg.src = imgItem.proxyUrl;
  els.lightboxImg.classList.remove("hidden");
  if (els.lightboxPdfWrap) {
    els.lightboxPdfWrap.innerHTML = "";
    els.lightboxPdfWrap.classList.add("hidden");
  }
  els.lightboxCopyBtn.classList.remove("hidden");
  if (els.lightboxOpenBtn) els.lightboxOpenBtn.classList.add("hidden");
  if (els.lightboxDownloadBtn) els.lightboxDownloadBtn.classList.add("hidden");
  els.lightboxDeleteConfirm.classList.add("hidden");
  if (thoughtId) {
    els.lightboxDeleteBtn.classList.remove("hidden");
  } else {
    els.lightboxDeleteBtn.classList.add("hidden");
  }
  els.lightboxModal.classList.remove("hidden");
}

function openPdfLightbox(fileItem, { thoughtId = null, draftId = null } = {}) {
  const fileName = fileItem.name || fileItem.fileName || "document.pdf";
  const fileUrl = fileItem.proxyUrl || "";
  const downloadUrl = fileItem.downloadUrl || buildFileDownloadUrl(fileUrl);
  pdfLightboxRenderToken += 1;
  const myToken = pdfLightboxRenderToken;
  state.lightboxImage = { kind: "pdf", thoughtId, draftId, fileItem };
  initLightboxSize();
  els.lightboxTitle.textContent = fileName;
  els.lightboxImg.src = "";
  els.lightboxImg.classList.add("hidden");
  if (els.lightboxPdfWrap) {
    els.lightboxPdfWrap.classList.remove("hidden");
  }
  els.lightboxCopyBtn.classList.add("hidden");
  if (els.lightboxOpenBtn) els.lightboxOpenBtn.classList.remove("hidden");
  if (els.lightboxDownloadBtn) {
    els.lightboxDownloadBtn.href = downloadUrl;
    els.lightboxDownloadBtn.download = fileName;
    els.lightboxDownloadBtn.classList.remove("hidden");
  }
  els.lightboxDeleteConfirm.classList.add("hidden");
  if (thoughtId) {
    els.lightboxDeleteBtn.classList.remove("hidden");
  } else {
    els.lightboxDeleteBtn.classList.add("hidden");
  }
  els.lightboxModal.classList.remove("hidden");
  renderPdfLightboxPages(fileUrl, myToken);
}

function closeLightbox() {
  pdfLightboxRenderToken += 1;
  els.lightboxDeleteConfirm.classList.add("hidden");
  els.lightboxDeleteBtn.classList.remove("hidden");
  els.lightboxModal.classList.add("hidden");
  els.lightboxImg.src = "";
  els.lightboxImg.classList.remove("hidden");
  if (els.lightboxPdfWrap) {
    els.lightboxPdfWrap.innerHTML = "";
    els.lightboxPdfWrap.classList.add("hidden");
  }
  els.lightboxCopyBtn.classList.remove("hidden");
  if (els.lightboxOpenBtn) els.lightboxOpenBtn.classList.add("hidden");
  if (els.lightboxDownloadBtn) els.lightboxDownloadBtn.classList.add("hidden");
  state.lightboxImage = null;
}

function updateSubtitle() {
  const filteredTotal = state.filteredSummaries.length;
  if (hasActiveFilter()) {
    els.statusSubtitle.textContent = t("topbar.subtitleFiltered", {
      shown: state.cards.length,
      filtered: filteredTotal,
      total: state.totalCount,
    });
  } else {
    els.statusSubtitle.textContent = t("topbar.subtitleCount", {
      shown: state.cards.length,
      total: state.totalCount,
    });
  }
}

function buildDraftStatusBar(draft, isNewDraft) {
  const bar = document.createElement("div");
  bar.className = `draft-status-bar${draft.lastError ? " is-error" : ""}`;

  const badgeText = isNewDraft
    ? (draft.lastError ? t("drafts.badgeNewFailed") : t("drafts.badgeNew"))
    : (draft.lastError ? t("drafts.badgeEditedFailed") : t("drafts.badgeEdited"));
  const timeText = draft.updatedAt ? t("drafts.savedAt", { time: formatClockTime(draft.updatedAt) }) : "";

  const left = document.createElement("div");
  left.className = "draft-status-left";
  left.innerHTML = `
    <span class="draft-badge">● ${escapeHtml(badgeText)}</span>
    ${timeText ? `<span class="draft-time">${escapeHtml(timeText)}</span>` : ""}
    ${draft.lastError ? `<div class="draft-error-msg">${escapeHtml(draft.lastError)}</div>` : ""}
  `;

  const actions = document.createElement("div");
  actions.className = "draft-status-actions";

  if (isDraftCurrentlyOpenInEditor(draft)) {
    const editingPill = document.createElement("span");
    editingPill.className = "draft-editing-pill";
    editingPill.textContent = t("drafts.editingInWindow");
    actions.appendChild(editingPill);
  } else {
    const syncBtn = document.createElement("button");
    syncBtn.type = "button";
    syncBtn.className = "btn btn-primary btn-sm";
    syncBtn.textContent = isNewDraft ? t("drafts.sendNowBtn") : t("drafts.syncNowBtn");
    syncBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      syncDraftNow(draft, syncBtn);
    });

    const discardBtn = document.createElement("button");
    discardBtn.type = "button";
    discardBtn.className = "btn btn-ghost btn-sm";
    discardBtn.textContent = t("drafts.discardBtn");
    discardBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      trashDraftById(draft.id);
    });

    actions.appendChild(syncBtn);
    actions.appendChild(discardBtn);
  }

  bar.appendChild(left);
  bar.appendChild(actions);
  return bar;
}

function renderNewDraftCard(draft) {
  const cardEl = document.createElement("article");
  cardEl.className = `thought-card is-draft-card${draft.lastError ? " has-draft-error" : ""}`;
  cardEl.dataset.draftId = draft.id;

  const cleanNote = (draft.markdown || "").trim();
  const links = draft.links || [];
  const staged = draft.stagedAttachments || [];
  const stagedImgs = staged.filter((a) => (a.contentType || "").startsWith("image/"));
  const stagedOther = staged.filter((a) => !(a.contentType || "").startsWith("image/"));
  const displayTitle =
    draft.title ||
    (cleanNote ? cleanNote.split(/\r?\n/)[0].replace(/^#+\s*/, "").slice(0, 55) : staged[0]?.name || t("cards.untitled"));

  const headerEl = document.createElement("div");
  headerEl.className = "card-header";
  headerEl.innerHTML = `
    <div class="card-title-group">
      <div class="card-meta-top">
        <span class="card-index">✎</span>
        <span class="card-time">${escapeHtml(formatDate(draft.updatedAt || draft.createdAt))}</span>
      </div>
      <h3 class="card-title">${escapeHtml(displayTitle)}</h3>
    </div>
  `;
  cardEl.appendChild(headerEl);

  const bodyEl = document.createElement("div");
  bodyEl.className = "card-body";
  bodyEl.appendChild(buildDraftStatusBar(draft, true));

  if (links.length > 0) {
    const linksWrap = document.createElement("div");
    linksWrap.className = "card-links";
    links.forEach((lnk) => {
      const chip = document.createElement("div");
      chip.className = "link-chip";
      chip.innerHTML = `
        <span>🔗</span>
        <a href="${escapeAttr(lnk.url)}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(lnk.url)}">
          ${escapeHtml(lnk.title || lnk.url)}
        </a>
      `;
      linksWrap.appendChild(chip);
    });
    bodyEl.appendChild(linksWrap);
  }

  if (cleanNote) {
    const noteEl = document.createElement("div");
    noteEl.className = "note-content note-markdown note-editable";
    noteEl.innerHTML = renderMarkdown(cleanNote);
    noteEl.title = t("cards.clickToEdit");
    noteEl.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (e.target.closest("a, summary, button, input, select, textarea")) return;
      const sel = window.getSelection();
      if (sel && sel.toString().length > 0) return;
      openDraftEditor(draft);
    });
    bodyEl.appendChild(noteEl);
  } else if (staged.length === 0 && links.length === 0) {
    const emptyNote = document.createElement("div");
    emptyNote.className = "note-empty note-editable";
    emptyNote.textContent = t("cards.noNoteText");
    emptyNote.addEventListener("click", () => openDraftEditor(draft));
    bodyEl.appendChild(emptyNote);
  }

  if (stagedImgs.length > 0) {
    const imgsWrap = document.createElement("div");
    imgsWrap.className = "images-section";
    stagedImgs.forEach((imgItem) => {
      const imgCard = document.createElement("div");
      imgCard.className = "image-card";
      const sizeInfo = imgItem.byteLength ? ` · ${formatBytes(imgItem.byteLength)}` : "";
      imgCard.innerHTML = `
        <div class="image-card-header">
          <span class="image-badge">${escapeHtml(t("cards.badgeAttachment"))}</span>
          <span class="image-name" title="${escapeAttr(imgItem.name || "")}">${escapeHtml(imgItem.name || t("cards.imageDefaultName"))}${escapeHtml(sizeInfo)}</span>
        </div>
        <div class="image-preview-wrap">
          <img src="${escapeAttr(imgItem.proxyUrl)}" alt="${escapeAttr(imgItem.name || "")}" loading="lazy" />
        </div>
      `;
      imgsWrap.appendChild(imgCard);
    });
    bodyEl.appendChild(imgsWrap);
  }

  if (stagedOther.length > 0) {
    const filesWrap = document.createElement("div");
    filesWrap.className = "other-files";
    stagedOther.forEach((f) => {
      filesWrap.appendChild(createAttachmentElement(f, { draftId: draft.id }));
    });
    bodyEl.appendChild(filesWrap);
  }

  cardEl.appendChild(bodyEl);

  const footerEl = document.createElement("div");
  footerEl.className = "card-footer";
  const leftActions = document.createElement("div");
  leftActions.className = "card-footer-left";

  const contBtn = document.createElement("button");
  contBtn.type = "button";
  contBtn.className = "btn btn-secondary btn-sm";
  contBtn.textContent = t("drafts.continueBtn");
  contBtn.addEventListener("click", () => openDraftEditor(draft));
  leftActions.appendChild(contBtn);

  footerEl.appendChild(leftActions);
  cardEl.appendChild(footerEl);
  return cardEl;
}

function renderCards() {
  els.cardsGrid.innerHTML = "";

  const newDrafts = (state.drafts || []).filter((d) => d.kind === "new");
  const editDraftByThoughtId = new Map();
  (state.drafts || []).forEach((d) => {
    if (d.kind === "edit" && d.thoughtId) {
      editDraftByThoughtId.set(d.thoughtId, d);
    }
  });

  const showNewDrafts = !hasActiveFilter() && state.currentPage === 1;
  const visibleNewDrafts = showNewDrafts ? newDrafts : [];

  visibleNewDrafts.forEach((draft) => {
    els.cardsGrid.appendChild(renderNewDraftCard(draft));
  });

  if (!state.cards.length && visibleNewDrafts.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = hasActiveFilter() ? t("cards.emptyFiltered") : t("cards.emptyState");
    els.cardsGrid.appendChild(empty);
    updateGridLayout();
    return;
  }

  const pageOffset = (state.currentPage - 1) * state.cardCount;

  state.cards.forEach((card, idx) => {
    const editDraft = editDraftByThoughtId.get(card.id) || null;
    const cardEl = document.createElement("article");
    cardEl.className = `thought-card${editDraft ? " has-unsaved-draft" : ""}${editDraft?.lastError ? " has-draft-error" : ""}`;
    cardEl.dataset.id = card.id;

    const cleanNote = editDraft ? (editDraft.markdown || "").trim() : getCleanNoteText(card);
    const allImages = card.allImages || [];
    const links = editDraft ? (editDraft.links || []) : (card.links || []);
    const otherFiles = card.otherFiles || [];
    const displayTitle =
      (editDraft && editDraft.title) ||
      card.title ||
      (cleanNote ? cleanNote.slice(0, 55) : allImages[0]?.name || t("cards.untitled"));

    // Header
    const headerEl = document.createElement("div");
    headerEl.className = "card-header";
    const timeStr = formatDate(card.capturedAt || card.createdAt || card.modifiedAt);
    const devStr = shortDevice(card.deviceName);

    headerEl.innerHTML = `
      <div class="card-title-group">
        <div class="card-meta-top">
          <span class="card-index">#${pageOffset + idx + 1}</span>
          <span class="card-time">${escapeHtml(timeStr)}</span>
          ${devStr ? `<span class="card-device" title="${escapeHtml(card.deviceName || "")}">${escapeHtml(devStr)}</span>` : ""}
        </div>
        <h3 class="card-title">${escapeHtml(displayTitle)}</h3>
      </div>
    `;
    cardEl.appendChild(headerEl);

    // Body
    const bodyEl = document.createElement("div");
    bodyEl.className = "card-body";

    if (editDraft) {
      bodyEl.appendChild(buildDraftStatusBar(editDraft, false));
    }

    // Links
    if (links.length > 0) {
      const linksWrap = document.createElement("div");
      linksWrap.className = "card-links";
      links.forEach((lnk) => {
        const chip = document.createElement("div");
        chip.className = "link-chip";
        chip.innerHTML = `
          <span>🔗</span>
          <a href="${escapeAttr(lnk.url)}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(lnk.url)}">
            ${escapeHtml(lnk.title || lnk.url)}
          </a>
        `;
        linksWrap.appendChild(chip);
      });
      bodyEl.appendChild(linksWrap);
    }

    // Note Text (rendered Markdown)
    if (cleanNote) {
      const noteEl = document.createElement("div");
      noteEl.className = "note-content note-markdown note-editable";
      noteEl.innerHTML = renderMarkdown(cleanNote);
      noteEl.title = t("cards.clickToEdit");
      noteEl.addEventListener("click", (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (e.target.closest("a, summary, button, input, select, textarea")) return;
        const sel = window.getSelection();
        if (sel && sel.toString().length > 0) return;
        openEditModal(card);
      });
      bodyEl.appendChild(noteEl);
    } else if (allImages.length === 0 && otherFiles.length === 0 && links.length === 0) {
      const emptyNote = document.createElement("div");
      emptyNote.className = "note-empty note-editable";
      emptyNote.textContent = t("cards.noNoteText");
      emptyNote.title = t("cards.clickToEdit");
      emptyNote.addEventListener("click", (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        openEditModal(card);
      });
      bodyEl.appendChild(emptyNote);
    }

    // Images (Inline + Attached)
    if (allImages.length > 0) {
      const imgsWrap = document.createElement("div");
      imgsWrap.className = "images-section";

      allImages.forEach((imgItem) => {
        const imgCard = document.createElement("div");
        imgCard.className = "image-card";

        const isInline = imgItem.origin === "inline";
        const badgeText = isInline ? t("cards.badgeInline") : t("cards.badgeAttachment");
        const sizeInfo = imgItem.byteLength ? ` · ${formatBytes(imgItem.byteLength)}` : "";

        const imgHeader = document.createElement("div");
        imgHeader.className = "image-card-header";
        imgHeader.innerHTML = `
          <span class="image-badge ${isInline ? "inline" : ""}">${escapeHtml(badgeText)}</span>
          <span class="image-name" title="${escapeAttr(imgItem.name || "")}">${escapeHtml(imgItem.name || t("cards.imageDefaultName"))}${escapeHtml(sizeInfo)}</span>
        `;

        const copyImgMiniBtn = document.createElement("button");
        copyImgMiniBtn.type = "button";
        copyImgMiniBtn.className = "btn btn-secondary btn-sm";
        copyImgMiniBtn.innerHTML = t("cards.copyImageBtn");
        copyImgMiniBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          copyImageAction(card.id, imgItem, copyImgMiniBtn);
        });
        imgHeader.appendChild(copyImgMiniBtn);

        const previewWrap = document.createElement("div");
        previewWrap.className = "image-preview-wrap";
        previewWrap.title = t("cards.clickToEnlarge");
        const imgEl = document.createElement("img");
        imgEl.src = imgItem.proxyUrl;
        imgEl.alt = imgItem.name || t("cards.imageDefaultName");
        imgEl.loading = "lazy";
        previewWrap.appendChild(imgEl);
        previewWrap.addEventListener("click", () => openLightbox(card.id, imgItem));

        imgCard.appendChild(imgHeader);
        imgCard.appendChild(previewWrap);
        imgsWrap.appendChild(imgCard);
      });

      bodyEl.appendChild(imgsWrap);
    }

    // Non-image files (PDF preview cards + open/download actions for all attachments)
    if (otherFiles.length > 0) {
      const filesWrap = document.createElement("div");
      filesWrap.className = "other-files";
      otherFiles.forEach((f) => {
        filesWrap.appendChild(createAttachmentElement(f, { thoughtId: card.id }));
      });
      bodyEl.appendChild(filesWrap);
    }

    cardEl.appendChild(bodyEl);

    // Card Footer Actions
    const footerEl = document.createElement("div");
    footerEl.className = "card-footer";

    const leftActions = document.createElement("div");
    leftActions.className = "card-footer-left";

    // Copy Text Button
    const copyTextBtn = document.createElement("button");
    copyTextBtn.type = "button";
    copyTextBtn.className = "btn btn-secondary btn-sm";
    copyTextBtn.innerHTML = t("cards.copyTextBtn");
    copyTextBtn.title = t("cards.copyTextTitle");
    copyTextBtn.addEventListener("click", () => copyTextAction(card, copyTextBtn));
    leftActions.appendChild(copyTextBtn);

    // Primary Copy Image Button in Footer if the card has at least one image
    if (allImages.length > 0) {
      const copyImgFooterBtn = document.createElement("button");
      copyImgFooterBtn.type = "button";
      copyImgFooterBtn.className = "btn btn-secondary btn-sm";
      copyImgFooterBtn.innerHTML =
        allImages.length === 1
          ? t("cards.copyImageFooterSingle")
          : t("cards.copyImageFooterMulti", { count: allImages.length });
      copyImgFooterBtn.title = t("cards.copyImageFooterTitle");
      copyImgFooterBtn.addEventListener("click", () =>
        copyImageAction(card.id, allImages[0], copyImgFooterBtn)
      );
      leftActions.appendChild(copyImgFooterBtn);
    }

    // Edit Button
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn btn-secondary btn-sm";
    editBtn.innerHTML = t("cards.editBtn");
    editBtn.title = t("cards.editBtnTitle");
    editBtn.addEventListener("click", () => openEditModal(card));
    leftActions.appendChild(editBtn);

    // Transfer to Brain Button
    const transferBtn = document.createElement("button");
    transferBtn.type = "button";
    transferBtn.className = "btn btn-secondary btn-sm";
    setBrainIconLabel(transferBtn, t("cards.transferBtn"));
    transferBtn.title = t("cards.transferBtnTitle");
    transferBtn.addEventListener("click", () => openTransferModal(card));
    leftActions.appendChild(transferBtn);

    const rightActions = document.createElement("div");
    rightActions.className = "card-footer-right";

    if (state.confirmingDeleteId === card.id) {
      const confirmGroup = document.createElement("div");
      confirmGroup.className = "confirm-group";

      const lbl = document.createElement("span");
      lbl.className = "confirm-label";
      lbl.textContent = t("cards.deleteConfirmQuestion");

      const yesBtn = document.createElement("button");
      yesBtn.type = "button";
      yesBtn.className = "btn btn-danger btn-sm";
      yesBtn.textContent = t("cards.deleteConfirmYes");
      yesBtn.addEventListener("click", () => deleteThoughtAction(card.id));

      const noBtn = document.createElement("button");
      noBtn.type = "button";
      noBtn.className = "btn btn-ghost btn-sm";
      noBtn.textContent = t("cards.deleteConfirmNo");
      noBtn.addEventListener("click", () => {
        state.confirmingDeleteId = null;
        renderCards();
      });

      confirmGroup.appendChild(lbl);
      confirmGroup.appendChild(yesBtn);
      confirmGroup.appendChild(noBtn);
      rightActions.appendChild(confirmGroup);
    } else {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger btn-sm";
      delBtn.innerHTML = t("cards.deleteBtn");
      delBtn.addEventListener("click", () => {
        if (state.instantDelete) {
          deleteThoughtAction(card.id);
        } else {
          state.confirmingDeleteId = card.id;
          renderCards();
        }
      });
      rightActions.appendChild(delBtn);
    }

    footerEl.appendChild(leftActions);
    footerEl.appendChild(rightActions);
    cardEl.appendChild(footerEl);

    els.cardsGrid.appendChild(cardEl);
  });

  updateGridLayout();
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(str) {
  return escapeHtml(str);
}

function isSafeUrl(url) {
  const trimmed = String(url || "").trim();
  return /^(https?:\/\/|mailto:|brain:\/\/|#)/i.test(trimmed);
}

const SAFE_CSS_COLOR_RE =
  /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\(\s*\d{1,3}\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-z]{3,20})$/i;
const SAFE_CSS_FONT_FAMILY_RE = /^[a-zA-Z0-9\s,'"-]{1,120}$/;
const SAFE_CSS_FONT_SIZE_RE =
  /^(?:\d+(?:\.\d+)?(?:px|em|rem|%|pt)|xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger)$/i;

function normalizeTbColor(val) {
  const v = String(val || "").trim();
  if (!SAFE_CSS_COLOR_RE.test(v)) return "";
  return v;
}

function parseCssDeclarations(str) {
  const props = {};
  const raw = String(str || "").replace(/\\-/g, "-");
  // Split on semicolons outside quotes
  const parts = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === "\\" && i + 1 < raw.length) {
        cur += raw[++i];
      } else if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ";") {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());

  for (const part of parts) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (key && val) props[key] = val;
  }
  return props;
}

function sanitizeInlineStyle(styleStr) {
  const decls = parseCssDeclarations(styleStr);
  const safe = [];
  if (decls.color) {
    const c = normalizeTbColor(decls.color);
    if (c) safe.push(`color:${c}`);
  }
  if (decls["background-color"]) {
    const bg = normalizeTbColor(decls["background-color"]);
    if (bg) safe.push(`background-color:${bg}`);
  }
  if (decls["font-family"] && SAFE_CSS_FONT_FAMILY_RE.test(decls["font-family"])) {
    safe.push(`font-family:${decls["font-family"]}`);
  }
  if (decls["font-size"] && SAFE_CSS_FONT_SIZE_RE.test(decls["font-size"])) {
    safe.push(`font-size:${decls["font-size"]}`);
  }
  return safe.join(";");
}

function parseTbComment(line) {
  const m = String(line || "").match(/^\s*<!--\s*tb:([a-zA-Z0-9_-]+)\s+([\s\S]*?)-->\s*$/);
  if (!m) return null;
  return {
    kind: m[1].toLowerCase(),
    props: parseCssDeclarations(m[2]),
  };
}

function extractLineDirection(text) {
  let s = String(text || "");
  const m = s.match(/^([\u200F\u200E\u061C]+)/);
  if (!m) return { dir: "auto", text: s };
  const first = m[1][0];
  s = s.slice(m[1].length);
  return {
    dir: first === "\u200E" ? "ltr" : "rtl",
    text: s,
  };
}

function slugifyHeading(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

const LATEX_SYMBOLS = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε",
  zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ",
  lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ",
  sigma: "σ", tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ",
  psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
  Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  pm: "±", mp: "∓", times: "×", cdot: "·", div: "÷",
  le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠",
  approx: "≈", equiv: "≡", sim: "∼", propto: "∝",
  infty: "∞", sum: "∑", prod: "∏", int: "∫", oint: "∮",
  partial: "∂", nabla: "∇",
  to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔",
  Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔",
  in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", supset: "⊃",
  cup: "∪", cap: "∩", empty: "∅", varnothing: "∅",
  forall: "∀", exists: "∃", neg: "¬", land: "∧", lor: "∨",
  ldots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱",
  degree: "°", angle: "∠", perp: "⊥", parallel: "∥",
};

function renderLatexMath(tex, isDisplay) {
  let s = escapeHtml(String(tex || "").trim());

  // Strip \left and \right sizing prefixes
  s = s.replace(/\\(?:left|right)\s*([()[\]{}|.]|\\[{}|])/g, (_, d) => {
    if (d === ".") return "";
    return d.replace(/^\\/, "");
  });

  // \frac{a}{b} and \binom{n}{k} (iterate up to 3 levels for nested expressions)
  for (let pass = 0; pass < 3; pass++) {
    s = s.replace(
      /\\frac\{([^{}]+)\}\{([^{}]+)\}/g,
      '<span class="md-math-frac"><span class="md-math-num">$1</span><span class="md-math-den">$2</span></span>'
    );
    s = s.replace(
      /\\binom\{([^{}]+)\}\{([^{}]+)\}/g,
      '(<span class="md-math-frac md-math-binom"><span class="md-math-num">$1</span><span class="md-math-den">$2</span></span>)'
    );
    s = s.replace(
      /\\sqrt(?:\[([^\]]+)\])?\{([^{}]+)\}/g,
      (_, idx, body) =>
        `${idx ? `<sup class="md-math-root">${idx}</sup>` : ""}√<span class="md-math-sqrt">${body}</span>`
    );
  }

  // Known symbols
  s = s.replace(/\\([a-zA-Z]+)/g, (full, name) => (LATEX_SYMBOLS[name] !== undefined ? LATEX_SYMBOLS[name] : full));

  // Superscripts and subscripts: ^{...}, _{...}, ^x, _x
  s = s.replace(/\^\{([^{}]+)\}/g, "<sup>$1</sup>");
  s = s.replace(/_\{([^{}]+)\}/g, "<sub>$1</sub>");
  s = s.replace(/\^([a-zA-Z0-9+-])/g, "<sup>$1</sup>");
  s = s.replace(/_([a-zA-Z0-9+-])/g, "<sub>$1</sub>");

  if (isDisplay) {
    return `<div class="md-math-block" dir="ltr">${s}</div>`;
  }
  return `<span class="md-math-inline" dir="ltr">${s}</span>`;
}

function renderInlineMarkdown(rawText, ctx = null) {
  // Extract protected spans first so their contents are not altered
  const tokens = [];
  const stash = (html) => {
    const idx = tokens.length;
    tokens.push(html);
    return `\u0000TOK${idx}\u0000`;
  };

  let s = String(rawText || "");

  // 1. Inline code: `...`
  s = s.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));

  // 2. Escaped dollar sign \$ (must precede inline math)
  s = s.replace(/\\\$/g, () => stash("$"));

  // 3. Inline math: $...$ (single line, not starting/ending with space, not $$)
  s = s.replace(/(?<!\$)\$(?!\$|\s)([^$\n]*?[^\s$\\])\$(?!\$)/g, (_, expr) =>
    stash(renderLatexMath(expr, false))
  );

  // 4. Legacy TheBrain styled span: :{text:(style=...):}:
  s = s.replace(/:\{([\s\S]*?):\(style=([^)]*)\):\}:\s*/g, (_, inner, styleStr) => {
    const safeStyle = sanitizeInlineStyle(styleStr);
    const rendered = renderInlineMarkdown(inner, ctx);
    return stash(safeStyle ? `<span style="${escapeAttr(safeStyle)}">${rendered}</span>` : rendered);
  });

  // 5. Allowed inline HTML tags from TheBrain docs: <br>, <u>, <sup>, <sub>, <span style="...">
  s = s.replace(/<br\s*\/?>/gi, () => stash("<br />"));
  s = s.replace(
    /<span\s+style=(?:"([^"]*)"|'([^']*)')\s*>([\s\S]*?)<\/span>/gi,
    (_, dStyle, sStyle, inner) => {
      const safeStyle = sanitizeInlineStyle(dStyle !== undefined ? dStyle : sStyle);
      const rendered = renderInlineMarkdown(inner, ctx);
      return stash(safeStyle ? `<span style="${escapeAttr(safeStyle)}">${rendered}</span>` : rendered);
    }
  );
  s = s.replace(/<(u|sup|sub)>([\s\S]*?)<\/\1>/gi, (_, tag, inner) => {
    const t = tag.toLowerCase();
    return stash(`<${t}>${renderInlineMarkdown(inner, ctx)}</${t}>`);
  });

  // 6. Footnote references: [^label]
  s = s.replace(/\[\^([^\]]+)\]/g, (full, label) => {
    const key = label.trim();
    if (!key) return full;
    if (ctx && ctx.footnotes && ctx.footnotes.has(key)) {
      const num = ctx.footnotes.get(key).index;
      return stash(`<sup class="md-fn-ref" title="${escapeAttr(key)}">[${num}]</sup>`);
    }
    return stash(`<sup class="md-fn-ref">[${escapeHtml(key)}]</sup>`);
  });

  // 7. Markdown links: [label](url) — supports http(s), mailto, brain://, #anchor
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (full, label, url) => {
    if (!isSafeUrl(url)) return full;
    const isBrain = /^brain:\/\//i.test(url.trim());
    const isAnchor = url.trim().startsWith("#");
    const extraAttrs = isBrain
      ? ' class="md-brain-link"'
      : isAnchor
      ? ' class="md-anchor-link"'
      : ' target="_blank" rel="noopener noreferrer"';
    return stash(`<a href="${escapeAttr(url)}"${extraAttrs}>${renderInlineMarkdown(label, ctx)}</a>`);
  });

  // 8. Bare URLs: https://... or http://...
  s = s.replace(/(^|[\s(>])(https?:\/\/[^\s<)]+)/g, (full, prefix, url) => {
    const m = url.match(/^(.*?)([.,;:!?]+)?$/);
    const cleanUrl = m ? m[1] : url;
    const trailing = (m && m[2]) || "";
    if (!isSafeUrl(cleanUrl)) return full;
    return `${prefix}${stash(
      `<a href="${escapeAttr(cleanUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(cleanUrl)}</a>`
    )}${trailing}`;
  });

  // 9. Escape remaining HTML
  s = escapeHtml(s);

  // 10. CommonMark backslash escapes for ASCII punctuation (e.g. \## -> ##, \* -> *)
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!>~|=])/g, "$1");

  // 11. Highlight, Bold, Italic, Strikethrough, Legacy Underline / Strike / Sup / Sub
  s = s.replace(/==([^=\n]+)==/g, "<mark>$1</mark>");
  s = s.replace(/\*\*\*([^*\n]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  s = s.replace(/\_\{([^}\n]+)\}\_/g, "<u>$1</u>");
  s = s.replace(/-\{([^}\n]+)\}-/g, "<del>$1</del>");
  s = s.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, "$1<em>$2</em>");
  s = s.replace(/(^|[^\w_])_([^_\n]+)_(?=[^\w_]|$)/g, "$1<em>$2</em>");
  s = s.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  s = s.replace(/\^([^^\s][^^\n]*?[^^\s]|[^^\s])\^/g, "<sup>$1</sup>");
  s = s.replace(/~([^~\s][^~\n]*?[^~\s]|[^~\s])~/g, "<sub>$1</sub>");

  // 12. Restore stashed tokens
  return s.replace(/\u0000TOK(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] || "");
}

const CALLOUT_META = {
  note: { label: "Note", icon: "ℹ" },
  abstract: { label: "Abstract", icon: "📋" },
  info: { label: "Info", icon: "ℹ" },
  todo: { label: "Todo", icon: "☑" },
  tip: { label: "Tip", icon: "💡" },
  success: { label: "Success", icon: "✓" },
  question: { label: "Question", icon: "?" },
  warning: { label: "Warning", icon: "⚠" },
  failure: { label: "Failure", icon: "✕" },
  danger: { label: "Danger", icon: "⚡" },
  bug: { label: "Bug", icon: "🐞" },
  example: { label: "Example", icon: "📑" },
  quote: { label: "Quote", icon: "❝" },
};

const CALLOUT_ALIASES = {
  important: "tip",
  hint: "tip",
  caution: "warning",
  attention: "warning",
  summary: "abstract",
  tldr: "abstract",
  check: "success",
  done: "success",
  help: "question",
  faq: "question",
  fail: "failure",
  missing: "failure",
  error: "danger",
  cite: "quote",
};

function buildTableStyleAttrs(tbProps) {
  if (!tbProps) return { wrapStyle: "", tableStyle: "", colWidths: [] };
  const wrapStyles = [];
  const tableStyles = [];
  const bg = normalizeTbColor(tbProps["background-color"]);
  const fg = normalizeTbColor(tbProps["foreground-color"]);
  const line = normalizeTbColor(tbProps["line-color"]);
  if (bg) tableStyles.push(`--md-table-bg:${bg};background-color:${bg}`);
  if (fg) tableStyles.push(`color:${fg}`);
  if (line) tableStyles.push(`--md-table-border:${line}`);
  const align = (tbProps.align || "").toLowerCase();
  if (align === "center") wrapStyles.push("display:flex;justify-content:center");
  else if (align === "right") wrapStyles.push("display:flex;justify-content:flex-end");

  const colWidths = [];
  const cw = tbProps["col-widths"] || tbProps["column-widths"] || "";
  if (cw) {
    for (const part of cw.split(",")) {
      const n = Number(part.trim());
      colWidths.push(Number.isFinite(n) && n > 0 ? Math.min(n, 1200) : -1);
    }
  }
  return {
    wrapStyle: wrapStyles.join(";"),
    tableStyle: tableStyles.join(";"),
    colWidths,
  };
}

const ALLOWED_TABLE_HTML_TAGS = new Set([
  "table", "thead", "tbody", "tfoot", "tr", "th", "td",
  "p", "div", "span", "br", "hr",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "ul", "ol", "li", "blockquote", "pre", "code",
  "strong", "b", "em", "i", "u", "del", "s", "mark", "sup", "sub",
  "a", "input",
]);

function sanitizeHtmlTable(htmlStr, tbProps) {
  const { wrapStyle, tableStyle } = buildTableStyleAttrs(tbProps);
  if (typeof DOMParser === "undefined") {
    return `<pre><code>${escapeHtml(htmlStr)}</code></pre>`;
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlStr, "text/html");
  const table = doc.body.querySelector("table");
  if (!table) return `<pre><code>${escapeHtml(htmlStr)}</code></pre>`;

  function serializeNode(node) {
    if (node.nodeType === 3) {
      return escapeHtml(node.nodeValue || "");
    }
    if (node.nodeType !== 1) return "";
    const tag = node.tagName.toLowerCase();
    if (!ALLOWED_TABLE_HTML_TAGS.has(tag)) {
      return Array.from(node.childNodes).map(serializeNode).join("");
    }
    if (tag === "br") return "<br />";
    if (tag === "hr") return "<hr />";
    if (tag === "input") {
      if ((node.getAttribute("type") || "").toLowerCase() !== "checkbox") return "";
      const checked = node.hasAttribute("checked") ? " checked" : "";
      return `<input type="checkbox" class="md-task-checkbox" disabled${checked} />`;
    }

    const attrs = [];
    if (tag === "table" && tableStyle) {
      attrs.push(`style="${escapeAttr(tableStyle)}"`);
    } else if (node.hasAttribute("style")) {
      const safe = sanitizeInlineStyle(node.getAttribute("style"));
      if (safe) attrs.push(`style="${escapeAttr(safe)}"`);
    }
    if ((tag === "td" || tag === "th") && node.hasAttribute("colspan")) {
      const cs = parseInt(node.getAttribute("colspan"), 10);
      if (cs > 1 && cs <= 20) attrs.push(`colspan="${cs}"`);
    }
    if ((tag === "td" || tag === "th") && node.hasAttribute("rowspan")) {
      const rs = parseInt(node.getAttribute("rowspan"), 10);
      if (rs > 1 && rs <= 50) attrs.push(`rowspan="${rs}"`);
    }
    if (tag === "a") {
      const href = node.getAttribute("href") || "";
      if (isSafeUrl(href)) {
        attrs.push(`href="${escapeAttr(href)}"`);
        if (!/^brain:\/\//i.test(href) && !href.startsWith("#")) {
          attrs.push('target="_blank" rel="noopener noreferrer"');
        }
      }
    }
    const inner = Array.from(node.childNodes).map(serializeNode).join("");
    const attrStr = attrs.length ? " " + attrs.join(" ") : "";
    return `<${tag}${attrStr}>${inner}</${tag}>`;
  }

  const wrapAttr = wrapStyle ? ` style="${escapeAttr(wrapStyle)}"` : "";
  return `<div class="md-table-wrap"${wrapAttr}>${serializeNode(table)}</div>`;
}

function splitPipeRow(line) {
  let s = String(line || "").trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (s[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += s[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parsePipeTableAlignments(sepLine) {
  if (!/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(sepLine) &&
      !/^\s*\|\s*:?-{3,}:?\s*\|\s*$/.test(sepLine)) {
    return null;
  }
  const cells = splitPipeRow(sepLine);
  if (!cells.length) return null;
  const aligns = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) aligns.push("center");
    else if (right) aligns.push("right");
    else if (left) aligns.push("left");
    else aligns.push("");
  }
  return aligns;
}

function parseListLine(line) {
  const m = String(line || "").match(/^([ \t]*)(?:([-*+])|(\d+)\.)[ \t]+(.*)$/);
  if (!m) return null;
  const indentStr = m[1].replace(/\t/g, "  ");
  const indent = indentStr.length;
  const bullet = m[2] || null;
  const ordered = !bullet;
  let content = m[4];
  let task = null; // null | "checked" | "unchecked"

  if (bullet) {
    const tm = content.match(/^\[([ xX])\](?:[ \t]+(.*))?$/);
    if (tm) {
      task = tm[1].toLowerCase() === "x" ? "checked" : "unchecked";
      content = tm[2] || "";
    }
  }

  return { indent, bullet, ordered, task, content };
}

function renderListBlock(rawItems, ctx) {
  // Legacy TheBrain checklist heuristic: if a list block uses `+ item` (without `[x]`),
  // treat `+ ` as checked todo and sibling `- ` items in that same list as unchecked todos.
  const hasStdTask = rawItems.some((it) => it.task !== null);
  const hasLegacyPlus = rawItems.some((it) => it.bullet === "+" && it.task === null);
  const items = rawItems.map((it) => {
    if (!hasStdTask && hasLegacyPlus && it.task === null) {
      if (it.bullet === "+") return { ...it, task: "checked" };
      if (it.bullet === "-") return { ...it, task: "unchecked" };
    }
    return it;
  });

  function buildLevel(startIdx, minIndent) {
    if (startIdx >= items.length) return { html: "", nextIdx: startIdx };
    const first = items[startIdx];
    const isOrdered = first.ordered;
    const tag = isOrdered ? "ol" : "ul";
    const liParts = [];
    let hasTaskItem = false;
    let i = startIdx;

    while (i < items.length) {
      const it = items[i];
      if (it.indent < minIndent) break;
      if (it.indent === minIndent && it.ordered !== isOrdered) break;

      const { dir, text } = extractLineDirection(it.content);
      const dirAttr = dir !== "auto" ? ` dir="${dir}"` : ' dir="auto"';
      let itemHtml = "";
      let liClass = "";

      if (it.task !== null) {
        hasTaskItem = true;
        const checked = it.task === "checked";
        liClass = ` class="md-task-item ${checked ? "md-task-checked" : "md-task-unchecked"}"`;
        itemHtml = `<label class="md-task-label"><input type="checkbox" class="md-task-checkbox" disabled${
          checked ? " checked" : ""
        } /><span class="md-task-text">${renderInlineMarkdown(text, ctx)}</span></label>`;
      } else {
        itemHtml = renderInlineMarkdown(text, ctx);
      }

      i++;
      // Nested child lists (greater indentation)
      let nestedHtml = "";
      while (i < items.length && items[i].indent > minIndent) {
        const sub = buildLevel(i, items[i].indent);
        nestedHtml += sub.html;
        i = sub.nextIdx;
      }

      liParts.push(`<li${liClass}${dirAttr}>${itemHtml}${nestedHtml}</li>`);
    }

    const listClass = !isOrdered && hasTaskItem ? ' class="md-task-list"' : "";
    return { html: `<${tag}${listClass}>${liParts.join("")}</${tag}>`, nextIdx: i };
  }

  const out = [];
  let idx = 0;
  while (idx < items.length) {
    const res = buildLevel(idx, items[idx].indent);
    out.push(res.html);
    idx = res.nextIdx;
  }
  return out.join("");
}

function renderMarkdown(rawMd, opts = null) {
  const isRoot = !opts || !opts.nested;
  let text = String(rawMd || "").replace(/\r\n?/g, "\n");

  // 1. Strip YAML frontmatter (Note Properties) at top of root note
  if (isRoot) {
    const fmMatch = text.match(/^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/);
    if (fmMatch) {
      text = text.slice(fmMatch[0].length);
    }
  }

  text = text.trim();
  if (!text) return "";

  const rawLines = text.split("\n");

  // 2. Pre-pass at root: extract footnote definitions `[^label]: content`
  const ctx = (opts && opts.ctx) || { footnotes: new Map() };
  let lines = rawLines;
  if (isRoot) {
    lines = [];
    let inFence = false;
    let fnIdx = 0;
    for (let k = 0; k < rawLines.length; k++) {
      const l = rawLines[k];
      if (/^\s*```/.test(l)) {
        inFence = !inFence;
        lines.push(l);
        continue;
      }
      if (!inFence) {
        const fnMatch = l.match(/^\[\^([^\]]+)\]:[ \t]*(.*)$/);
        if (fnMatch) {
          const key = fnMatch[1].trim();
          const bodyParts = [fnMatch[2]];
          while (k + 1 < rawLines.length && /^(?: {2,}|\t)/.test(rawLines[k + 1])) {
            k++;
            bodyParts.push(rawLines[k].replace(/^(?: {2,}|\t)/, ""));
          }
          if (key && !ctx.footnotes.has(key)) {
            fnIdx++;
            ctx.footnotes.set(key, { index: fnIdx, key, content: bodyParts.join("\n").trim() });
          }
          continue;
        }
      }
      lines.push(l);
    }
  }

  const out = [];
  let i = 0;
  let pendingBlockAlign = "";
  let pendingTableProps = null;

  const consumeBlockAlign = () => {
    const a = pendingBlockAlign;
    pendingBlockAlign = "";
    return a;
  };

  const buildAlignDirAttrs = (dir, align) => {
    const attrs = [];
    if (dir) attrs.push(`dir="${dir}"`);
    if (align) attrs.push(`style="text-align:${align}"`);
    return attrs.length ? " " + attrs.join(" ") : "";
  };

  while (i < lines.length) {
    const line = lines[i];

    // Blank line: resets block alignment, preserves pendingTableProps (per TheBrain spec)
    if (!line.trim()) {
      pendingBlockAlign = "";
      i++;
      continue;
    }

    // TheBrain comment tags: <!--tb:block ...--> / <!--tb:table ...-->
    const tbComment = parseTbComment(line);
    if (tbComment) {
      if (tbComment.kind === "block") {
        const al = (tbComment.props.align || "").toLowerCase();
        if (al === "left" || al === "center" || al === "right" || al === "justify") {
          pendingBlockAlign = al;
        }
      } else if (tbComment.kind === "table") {
        pendingTableProps = tbComment.props;
      }
      i++;
      continue;
    }

    // TOC markers & other HTML comments (invisible in Markdown)
    if (/^\s*<!--/.test(line)) {
      if (/-->\s*$/.test(line)) {
        i++;
        continue;
      }
      while (i < lines.length && !/-->/.test(lines[i])) i++;
      if (i < lines.length) i++;
      continue;
    }

    // Page break div
    if (/^\s*<div\s+style=["']\s*page-break-after\s*:\s*always\s*;?\s*["']\s*>\s*<\/div>\s*$/i.test(line)) {
      out.push('<div class="md-page-break" aria-label="Page break"></div>');
      pendingBlockAlign = "";
      pendingTableProps = null;
      i++;
      continue;
    }

    // Fenced code block ```
    const fenceMatch = line.match(/^\s*```(.*)$/);
    if (fenceMatch) {
      const lang = (fenceMatch[1] || "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
      const codeLines = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const langClass = lang ? ` class="language-${escapeAttr(lang)}"` : "";
      out.push(`<pre dir="ltr"><code${langClass}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      pendingBlockAlign = "";
      pendingTableProps = null;
      continue;
    }

    // Display math block: $$...$$ or Legacy $$$...$$
    const singleMathMatch = line.match(/^\s*\${2,3}(.+?)\$\$\s*$/);
    if (singleMathMatch) {
      out.push(renderLatexMath(singleMathMatch[1], true));
      pendingBlockAlign = "";
      pendingTableProps = null;
      i++;
      continue;
    }
    if (/^\s*\${2,3}\s*$/.test(line)) {
      const mathLines = [];
      i++;
      while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i])) {
        mathLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(renderLatexMath(mathLines.join("\n"), true));
      pendingBlockAlign = "";
      pendingTableProps = null;
      continue;
    }

    // HTML Table block (TheBrain "Fully Formatted Table Cells")
    if (/^\s*<table[\s>]/i.test(line)) {
      const tblLines = [line];
      let depth = (line.match(/<table[\s>]/gi) || []).length - (line.match(/<\/table>/gi) || []).length;
      i++;
      while (i < lines.length && depth > 0) {
        tblLines.push(lines[i]);
        depth += (lines[i].match(/<table[\s>]/gi) || []).length - (lines[i].match(/<\/table>/gi) || []).length;
        i++;
      }
      out.push(sanitizeHtmlTable(tblLines.join("\n"), pendingTableProps));
      pendingBlockAlign = "";
      pendingTableProps = null;
      continue;
    }

    // ATX Heading (# .. ###### followed by space/tab or end of line)
    const headingMatch = line.match(/^\s*(#{1,6})(?:\s+(.*))?$/);
    if (headingMatch && (headingMatch[2] !== undefined || line.trim().length === headingMatch[1].length)) {
      const level = headingMatch[1].length;
      const rawContent = (headingMatch[2] || "").replace(/\s+#+\s*$/, "").trim();
      const { dir, text: cleanHeading } = extractLineDirection(rawContent);
      const align = consumeBlockAlign();
      const slug = slugifyHeading(cleanHeading);
      const idAttr = slug ? ` id="${escapeAttr(slug)}"` : "";
      out.push(`<h${level}${idAttr}${buildAlignDirAttrs(dir, align)}>${renderInlineMarkdown(cleanHeading, ctx)}</h${level}>`);
      pendingTableProps = null;
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      out.push("<hr />");
      pendingBlockAlign = "";
      pendingTableProps = null;
      i++;
      continue;
    }

    // Blockquote / Callout
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      pendingBlockAlign = "";
      pendingTableProps = null;

      const calloutMatch = quoteLines[0].match(/^\s*\[!([A-Za-z]+)\]([+-])?(?:\s+(.*))?$/);
      if (calloutMatch) {
        const rawType = calloutMatch[1].toLowerCase();
        const canonical = CALLOUT_META[rawType] ? rawType : CALLOUT_ALIASES[rawType] || "note";
        const meta = CALLOUT_META[canonical];
        const fold = calloutMatch[2] || "";
        const customTitle = (calloutMatch[3] || "").trim();
        const titleHtml = customTitle ? renderInlineMarkdown(customTitle, ctx) : escapeHtml(meta.label);
        const bodyMd = quoteLines.slice(1).join("\n").trim();
        const bodyHtml = bodyMd ? `<div class="md-callout-body">${renderMarkdown(bodyMd, { nested: true, ctx })}</div>` : "";

        if (fold) {
          const openAttr = fold === "+" ? " open" : "";
          out.push(
            `<details class="md-callout md-callout-${canonical}"${openAttr}>` +
              `<summary class="md-callout-title"><span class="md-callout-icon">${meta.icon}</span><span>${titleHtml}</span></summary>` +
              `${bodyHtml}</details>`
          );
        } else {
          out.push(
            `<div class="md-callout md-callout-${canonical}">` +
              `<div class="md-callout-title"><span class="md-callout-icon">${meta.icon}</span><span>${titleHtml}</span></div>` +
              `${bodyHtml}</div>`
          );
        }
      } else {
        out.push(`<blockquote>${renderMarkdown(quoteLines.join("\n"), { nested: true, ctx })}</blockquote>`);
      }
      continue;
    }

    // GFM Pipe Table
    if (line.includes("|") && i + 1 < lines.length) {
      const alignments = parsePipeTableAlignments(lines[i + 1]);
      if (alignments) {
        const headerCells = splitPipeRow(line);
        const bodyRows = [];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
          bodyRows.push(splitPipeRow(lines[i]));
          i++;
        }
        const { wrapStyle, tableStyle, colWidths } = buildTableStyleAttrs(pendingTableProps);
        pendingBlockAlign = "";
        pendingTableProps = null;

        const renderCell = (raw) => renderInlineMarkdown(String(raw || "").replace(/\{nl\}/g, "<br>"), ctx);
        const colCount = Math.max(headerCells.length, alignments.length);

        const ths = [];
        for (let c = 0; c < colCount; c++) {
          const st = [];
          if (alignments[c]) st.push(`text-align:${alignments[c]}`);
          if (colWidths[c] && colWidths[c] > 0) st.push(`width:${colWidths[c]}px`);
          const stAttr = st.length ? ` style="${escapeAttr(st.join(";"))}"` : "";
          ths.push(`<th${stAttr}>${renderCell(headerCells[c] || "")}</th>`);
        }

        const trs = bodyRows.map((row) => {
          const tds = [];
          for (let c = 0; c < colCount; c++) {
            const stAttr = alignments[c] ? ` style="text-align:${alignments[c]}"` : "";
            tds.push(`<td${stAttr}>${renderCell(row[c] || "")}</td>`);
          }
          return `<tr>${tds.join("")}</tr>`;
        });

        const wrapAttr = wrapStyle ? ` style="${escapeAttr(wrapStyle)}"` : "";
        const tblAttr = tableStyle ? ` style="${escapeAttr(tableStyle)}"` : "";
        out.push(
          `<div class="md-table-wrap"${wrapAttr}><table${tblAttr}><thead><tr>${ths.join("")}</tr></thead>` +
            (trs.length ? `<tbody>${trs.join("")}</tbody>` : "") +
            `</table></div>`
        );
        continue;
      }
    }

    // Lists (unordered, ordered, nested, and task/checkbox lists)
    if (parseListLine(line)) {
      const listItems = [];
      while (i < lines.length) {
        const parsed = parseListLine(lines[i]);
        if (!parsed) break;
        listItems.push(parsed);
        i++;
      }
      pendingBlockAlign = "";
      pendingTableProps = null;
      out.push(renderListBlock(listItems, ctx));
      continue;
    }

    // Legacy line alignment prefix: :-- (left), :-: (center), --: (right)
    const legacyAlignMatch = line.match(/^\s*(:--|:-:|--:)[ \t]+(.*)$/);
    if (legacyAlignMatch) {
      const map = { ":--": "left", ":-:": "center", "--:": "right" };
      const align = map[legacyAlignMatch[1]] || "";
      const { dir, text: cleanText } = extractLineDirection(legacyAlignMatch[2]);
      out.push(`<p${buildAlignDirAttrs(dir, align)}>${renderInlineMarkdown(cleanText, ctx)}</p>`);
      pendingBlockAlign = "";
      pendingTableProps = null;
      i++;
      continue;
    }

    // Paragraph (collect consecutive non-block lines)
    pendingTableProps = null;
    const blockAlign = consumeBlockAlign();
    // If a tb:block alignment comment was given, apply it to this single line (per TheBrain spec)
    if (blockAlign) {
      const { dir, text: cleanLine } = extractLineDirection(line);
      out.push(`<p${buildAlignDirAttrs(dir, blockAlign)}>${renderInlineMarkdown(cleanLine, ctx)}</p>`);
      i++;
      continue;
    }

    const paraLines = [];
    let paraDir = "auto";
    while (i < lines.length) {
      const cur = lines[i];
      if (
        !cur.trim() ||
        /^\s*<!--/.test(cur) ||
        /^\s*```/.test(cur) ||
        /^\s*\${2,3}/.test(cur) ||
        /^\s*<table[\s>]/i.test(cur) ||
        /^\s*<div\s+style=["']\s*page-break-after/i.test(cur) ||
        /^\s*#{1,6}(?:\s+|$)/.test(cur) ||
        /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(cur) ||
        /^\s*>\s?/.test(cur) ||
        /^\s*(:--|:-:|--:)[ \t]+/.test(cur) ||
        parseListLine(cur) ||
        (cur.includes("|") && i + 1 < lines.length && parsePipeTableAlignments(lines[i + 1]))
      ) {
        break;
      }
      const { dir, text: cleanCur } = extractLineDirection(cur);
      if (paraLines.length === 0 && dir !== "auto") paraDir = dir;
      paraLines.push(renderInlineMarkdown(cleanCur, ctx));
      i++;
    }
    if (paraLines.length > 0) {
      out.push(`<p dir="${paraDir}">${paraLines.join("<br />")}</p>`);
    }
  }

  // 3. Append Footnotes section at bottom of root note
  if (isRoot && ctx.footnotes.size > 0) {
    const fnItems = [];
    for (const fn of ctx.footnotes.values()) {
      fnItems.push(
        `<li><span class="md-fn-label">${escapeHtml(fn.key)}:</span> ${renderInlineMarkdown(fn.content, ctx)}</li>`
      );
    }
    out.push(`<section class="md-footnotes"><hr /><ol>${fnItems.join("")}</ol></section>`);
  }

  return out.join("");
}

async function loadConfig() {
  const resp = await fetch("/api/config");
  if (!resp.ok) return;
  const cfg = await resp.json();
  if (cfg.version && els.versionBadge) {
    state.version = cfg.version;
    els.versionBadge.textContent = `v${cfg.version}`;
    document.title = `FiveQThoughts v${cfg.version} – TheBrain Quick Thoughts`;
  }
  state.versionDate = cfg.versionDate || "";
  state.platform = cfg.platform || "";
  updateAboutVersion();
  state.cardCount = cfg.cardCount || 5;
  state.hasApiKey = Boolean(cfg.hasApiKey);
  state.maskedKey = cfg.maskedKey || "";
  state.hasCloudApiKey = Boolean(cfg.hasCloudApiKey);
  state.maskedCloudKey = cfg.maskedCloudKey || "";
  state.connectionMode = cfg.connectionMode || "auto";
  if (cfg.activeBackend) {
    state.activeBackend = cfg.activeBackend;
  }
  els.baseUrlInput.value = cfg.baseUrl || "http://localhost:11524";
  els.cardCountInput.value = state.cardCount;
  if (els.connectionModeSelect) {
    els.connectionModeSelect.value = state.connectionMode;
  }
  state.hotkeyToggle = typeof cfg.hotkeyToggle === "string" ? cfg.hotkeyToggle : "Ctrl+Alt+Q";
  state.hotkeyNewNote = typeof cfg.hotkeyNewNote === "string" ? cfg.hotkeyNewNote : "Ctrl+Alt+N";
  if (els.hotkeyToggleInput) renderHotkeyInput(els.hotkeyToggleInput, state.hotkeyToggle);
  if (els.hotkeyNewNoteInput) renderHotkeyInput(els.hotkeyNewNoteInput, state.hotkeyNewNote);
  syncHotkeysToHost();

  const savedTheme = localStorage.getItem("fiveq_theme");
  const themePref = cfg.theme || savedTheme || "auto";
  applyTheme(themePref, false);

  const savedLang = localStorage.getItem("fiveq_lang");
  const pref = cfg.language && cfg.language !== "auto" ? cfg.language : savedLang || "auto";
  await loadTranslations(pref);
}

async function switchLanguage(newLangPref) {
  localStorage.setItem("fiveq_lang", newLangPref);
  await loadTranslations(newLangPref);
  if (syncChannel && !IS_STANDALONE_EDITOR) {
    syncChannel.postMessage({ type: "config-changed", language: newLangPref });
  }
  try {
    await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        language: newLangPref,
        languageOnly: true,
      }),
    });
  } catch (_) {
    // Non-fatal if backend save fails
  }
}

/* --- Search, Date Filter & Pagination --- */

function hasActiveFilter() {
  return Boolean(
    (state.searchQuery && state.searchQuery.trim()) ||
    state.datePreset ||
    (state.dateFilterText && state.dateFilterText.trim())
  );
}

function startOfLocalDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function endOfLocalDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function formatShortLocalDate(d) {
  const locale = (state.i18n && state.i18n.meta && state.i18n.meta.dateLocale) || (state.activeLang === "de" ? "de-DE" : "en-US");
  try {
    return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
  } catch (_) {
    return d.toLocaleDateString();
  }
}

function parseSingleLocalDate(raw, now = new Date()) {
  const s = (raw || "").trim();
  if (!s) return null;

  // ISO: YYYY-MM-DD
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    const year = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    const d = new Date(year, month - 1, day);
    if (d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day) {
      return d;
    }
    return null;
  }

  // European: D.M.YYYY, D.M.YY, D.M. or D.M
  m = s.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4})?)?$/);
  if (m) {
    const day = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    let year = now.getFullYear();
    if (m[3]) {
      year = parseInt(m[3], 10);
      if (m[3].length === 2) {
        year += year >= 70 ? 1900 : 2000;
      }
    }
    const d = new Date(year, month - 1, day);
    if (d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day) {
      return d;
    }
    return null;
  }

  return null;
}

function subtractRelativeDuration(now, amount, rawUnit) {
  const unit = (rawUnit || "").toLowerCase().replace(/\.$/, "");
  const d = new Date(now.getTime());
  if (/^(h|std|stunde|stunden|hour|hours|hr|hrs)$/.test(unit)) {
    d.setTime(d.getTime() - amount * 3600 * 1000);
    return d;
  }
  if (/^(d|t|tg|tag|tage|tagen|day|days)$/.test(unit)) {
    d.setTime(d.getTime() - amount * 86400 * 1000);
    return d;
  }
  if (/^(w|wo|woche|wochen|week|weeks|wk|wks)$/.test(unit)) {
    d.setTime(d.getTime() - amount * 7 * 86400 * 1000);
    return d;
  }
  if (/^(m|mo|mon|monat|monate|monaten|month|months)$/.test(unit)) {
    d.setMonth(d.getMonth() - amount);
    return d;
  }
  if (/^(y|j|jr|jahr|jahre|jahren|year|years|yr|yrs)$/.test(unit)) {
    d.setFullYear(d.getFullYear() - amount);
    return d;
  }
  return null;
}

function parseDateFilter(rawExpr, preset, now = new Date()) {
  const expr = (rawExpr || "").trim();

  if (!expr) {
    if (!preset) {
      return { active: false, valid: true, from: null, to: null, label: "" };
    }
    if (preset === "today") {
      return {
        active: true,
        valid: true,
        from: startOfLocalDay(now),
        to: endOfLocalDay(now),
        label: formatShortLocalDate(now),
      };
    }
    if (preset === "7d" || preset === "14d" || preset === "30d") {
      const days = parseInt(preset, 10);
      const from = subtractRelativeDuration(now, days, "d");
      return {
        active: true,
        valid: true,
        from,
        to: null,
        label: t("filter.badgeFrom", { date: formatShortLocalDate(from) }),
      };
    }
    if (preset === "older30d") {
      const to = subtractRelativeDuration(now, 30, "d");
      return {
        active: true,
        valid: true,
        from: null,
        to,
        label: t("filter.badgeUntil", { date: formatShortLocalDate(to) }),
      };
    }
    return { active: false, valid: true, from: null, to: null, label: "" };
  }

  const lower = expr.toLowerCase().replace(/\s+/g, " ");

  // 1. Keywords
  if (lower === "heute" || lower === "today") {
    return {
      active: true,
      valid: true,
      from: startOfLocalDay(now),
      to: endOfLocalDay(now),
      label: formatShortLocalDate(now),
    };
  }
  if (lower === "gestern" || lower === "yesterday") {
    const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    return {
      active: true,
      valid: true,
      from: startOfLocalDay(y),
      to: endOfLocalDay(y),
      label: formatShortLocalDate(y),
    };
  }
  if (lower === "diese woche" || lower === "this week") {
    const dayOfWeek = (now.getDay() + 6) % 7; // Monday = 0
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek);
    return {
      active: true,
      valid: true,
      from: startOfLocalDay(monday),
      to: null,
      label: t("filter.badgeFrom", { date: formatShortLocalDate(monday) }),
    };
  }
  if (lower === "dieser monat" || lower === "this month") {
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    return {
      active: true,
      valid: true,
      from: startOfLocalDay(first),
      to: null,
      label: t("filter.badgeFrom", { date: formatShortLocalDate(first) }),
    };
  }

  // 2. Relative "newer than / last / < N unit"
  let m = lower.match(/^(?:jünger\s+als|juenger\s+als|newer\s+than|letzte[rn]?|last|<=?)\s*(\d+)\s*([a-zäöü]+)\.?$/i);
  if (m) {
    const n = parseInt(m[1], 10);
    const cutoff = subtractRelativeDuration(now, n, m[2]);
    if (cutoff && n > 0) {
      return {
        active: true,
        valid: true,
        from: cutoff,
        to: null,
        label: t("filter.badgeFrom", { date: formatShortLocalDate(cutoff) }),
      };
    }
  }

  // 3. Relative "older than / > N unit"
  m = lower.match(/^(?:älter\s+als|aelter\s+als|older\s+than|vor\s+mehr\s+als|>=?)\s*(\d+)\s*([a-zäöü]+)\.?$/i);
  if (m) {
    const n = parseInt(m[1], 10);
    const cutoff = subtractRelativeDuration(now, n, m[2]);
    if (cutoff && n > 0) {
      return {
        active: true,
        valid: true,
        from: null,
        to: cutoff,
        label: t("filter.badgeUntil", { date: formatShortLocalDate(cutoff) }),
      };
    }
  }

  // 4. Date range: "1.12.-6.12.2026", "1.12.2026 - 6.12.2026", "2026-12-01..2026-12-06", "1.12. bis 6.12."
  m = expr.match(/^(\d{1,4}[.-]\d{1,2}(?:[.-]\d{1,4})?\.?)\s*(?:\.\.|\s+bis\s+|\s+to\s+|–|—|\s*-\s*)\s*(\d{1,4}[.-]\d{1,2}(?:[.-]\d{1,4})?\.?)$/i);
  if (m) {
    const d1 = parseSingleLocalDate(m[1], now);
    const d2 = parseSingleLocalDate(m[2], now);
    if (d1 && d2) {
      const first = d1 <= d2 ? d1 : d2;
      const second = d1 <= d2 ? d2 : d1;
      return {
        active: true,
        valid: true,
        from: startOfLocalDay(first),
        to: endOfLocalDay(second),
        label: `${formatShortLocalDate(first)} – ${formatShortLocalDate(second)}`,
      };
    }
  }

  // 5. From / Since / After single date
  m = lower.match(/^(ab|seit|from|since|>=|nach|after|>)\s*(.+)$/i);
  if (m) {
    const op = m[1];
    const d = parseSingleLocalDate(m[2], now);
    if (d) {
      const strict = op === "nach" || op === "after" || op === ">";
      const from = strict
        ? startOfLocalDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1))
        : startOfLocalDay(d);
      return {
        active: true,
        valid: true,
        from,
        to: null,
        label: t("filter.badgeFrom", { date: formatShortLocalDate(from) }),
      };
    }
  }

  // 6. Until / Before single date
  m = lower.match(/^(bis|until|<=|vor|before|<)\s*(.+)$/i);
  if (m) {
    const op = m[1];
    const d = parseSingleLocalDate(m[2], now);
    if (d) {
      const strict = op === "vor" || op === "before" || op === "<";
      const to = strict
        ? endOfLocalDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1))
        : endOfLocalDay(d);
      return {
        active: true,
        valid: true,
        from: null,
        to,
        label: t("filter.badgeUntil", { date: formatShortLocalDate(to) }),
      };
    }
  }

  // 7. Exact single date
  const exact = parseSingleLocalDate(expr, now);
  if (exact) {
    return {
      active: true,
      valid: true,
      from: startOfLocalDay(exact),
      to: endOfLocalDay(exact),
      label: formatShortLocalDate(exact),
    };
  }

  return {
    active: true,
    valid: false,
    from: null,
    to: null,
    label: t("filter.dateInvalid"),
  };
}

function updateDateFilterBadge() {
  if (!els.dateFilterBadge) return;
  const f = state.parsedDateFilter;
  if (!f || !f.active || !f.label) {
    els.dateFilterBadge.classList.add("hidden");
    els.dateFilterBadge.classList.remove("is-invalid");
    els.dateFilterBadge.textContent = "";
  } else {
    els.dateFilterBadge.textContent = f.label;
    els.dateFilterBadge.classList.remove("hidden");
    els.dateFilterBadge.classList.toggle("is-invalid", !f.valid);
  }
  if (els.dateFilterInput) {
    els.dateFilterInput.classList.toggle("is-invalid", Boolean(f && f.active && !f.valid));
  }
  if (els.searchClearBtn) {
    els.searchClearBtn.classList.toggle("hidden", !state.searchQuery);
  }
  if (els.dateClearBtn) {
    els.dateClearBtn.classList.toggle("hidden", !state.dateFilterText);
  }
  if (els.clearFiltersBtn) {
    els.clearFiltersBtn.classList.toggle("hidden", !hasActiveFilter());
  }
}

function getTotalPages() {
  const count = state.filteredSummaries.length;
  return Math.max(1, Math.ceil(count / Math.max(1, state.cardCount)));
}

function updatePagerUI() {
  if (!els.pagerControls) return;
  const filteredTotal = state.filteredSummaries.length;
  const totalPages = getTotalPages();
  const page = Math.min(Math.max(1, state.currentPage), totalPages);

  if (els.pageIndicator) {
    els.pageIndicator.textContent = `${page} / ${totalPages}`;
  }
  if (els.pagerRangeText) {
    if (filteredTotal === 0) {
      els.pagerRangeText.textContent = hasActiveFilter()
        ? t("pager.rangeZeroFiltered", { total: state.totalCount })
        : t("pager.rangeZero");
    } else {
      const start = (page - 1) * state.cardCount + 1;
      const end = Math.min(filteredTotal, page * state.cardCount);
      els.pagerRangeText.textContent = hasActiveFilter()
        ? t("pager.rangeFiltered", { start, end, filtered: filteredTotal, total: state.totalCount })
        : t("pager.range", { start, end, total: filteredTotal });
    }
  }

  const atFirst = page <= 1;
  const atLast = page >= totalPages;
  if (els.pageFirstBtn) els.pageFirstBtn.disabled = atFirst;
  if (els.pagePrevBtn) els.pagePrevBtn.disabled = atFirst;
  if (els.pageNextBtn) els.pageNextBtn.disabled = atLast;
  if (els.pageLastBtn) els.pageLastBtn.disabled = atLast;
}

function recomputeFilteredSummaries(resetToFirstPage = false) {
  state.parsedDateFilter = parseDateFilter(state.dateFilterText, state.datePreset);
  updateDateFilterBadge();

  const tokens = (state.searchQuery || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const dateFilter = state.parsedDateFilter;
  const useDate = Boolean(dateFilter.active && dateFilter.valid);
  const fromMs = useDate && dateFilter.from ? dateFilter.from.getTime() : null;
  const toMs = useDate && dateFilter.to ? dateFilter.to.getTime() : null;

  state.filteredSummaries = (state.allSummaries || []).filter((s) => {
    if (tokens.length > 0) {
      const haystack = `${s.title || ""} ${s.preview || ""}`.toLowerCase();
      for (const tok of tokens) {
        if (!haystack.includes(tok)) return false;
      }
    }
    if (useDate) {
      const rawTs = s.capturedAt || s.createdAt || s.modifiedAt;
      const ts = rawTs ? new Date(rawTs).getTime() : NaN;
      if (Number.isNaN(ts)) return false;
      if (fromMs !== null && ts < fromMs) return false;
      if (toMs !== null && ts > toMs) return false;
    }
    return true;
  });

  if (resetToFirstPage) {
    state.currentPage = 1;
  } else {
    const totalPages = getTotalPages();
    if (state.currentPage > totalPages) {
      state.currentPage = totalPages;
    }
    if (state.currentPage < 1) {
      state.currentPage = 1;
    }
  }
  updatePagerUI();
}

async function loadCurrentPageCards() {
  const seq = ++state.pageFetchSeq;
  const offset = (state.currentPage - 1) * state.cardCount;
  const pageItems = state.filteredSummaries.slice(offset, offset + state.cardCount);

  if (pageItems.length === 0) {
    state.cards = [];
    renderCards();
    updateSubtitle();
    updatePagerUI();
    return;
  }

  try {
    const resp = await fetch("/api/thoughts/details", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: pageItems }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    if (seq !== state.pageFetchSeq) return; // Stale response

    state.cards = data.cards || [];
    if (data.activeBackend) {
      state.activeBackend = data.activeBackend;
      updateBackendBadge();
    }
    state.confirmingDeleteId = null;
    renderCards();
    updateSubtitle();
    updatePagerUI();
  } catch (err) {
    if (seq !== state.pageFetchSeq) return;
    showError(err.message);
  }
}

function goToPage(targetPage) {
  const totalPages = getTotalPages();
  const clamped = Math.min(Math.max(1, targetPage), totalPages);
  if (clamped === state.currentPage) return;
  state.currentPage = clamped;
  updatePagerUI();
  loadCurrentPageCards();
}

async function loadThoughts(showLoadingStatus = true) {
  els.refreshBtn.disabled = true;
  if (showLoadingStatus) {
    els.statusSubtitle.textContent = t("topbar.loading");
  }
  showError("");

  try {
    await loadDrafts();
    const filtered = hasActiveFilter();
    const offset = filtered ? 0 : (state.currentPage - 1) * state.cardCount;
    const reqLimit = filtered ? 0 : state.cardCount;
    const resp = await fetch(`/api/thoughts?limit=${reqLimit}&offset=${offset}`);
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }

    state.allSummaries = data.allSummaries || [];
    state.totalCount = data.totalCount || state.allSummaries.length;
    state.signature = data.signature || "";
    if (data.activeBackend) {
      state.activeBackend = data.activeBackend;
      updateBackendBadge();
    }
    state.confirmingDeleteId = null;

    recomputeFilteredSummaries(false);

    if (filtered) {
      await loadCurrentPageCards();
    } else {
      state.cards = data.cards || [];
      if (typeof data.offset === "number" && state.cardCount > 0) {
        state.currentPage = Math.floor(data.offset / state.cardCount) + 1;
      }
      renderCards();
      updateSubtitle();
      updatePagerUI();
    }
  } catch (err) {
    showError(err.message);
    els.statusSubtitle.textContent = t("topbar.connectionError");
    await loadDrafts();
    renderCards();
    if (String(err.message).includes("API Key") || String(err.message).includes("401")) {
      els.settingsModal.classList.remove("hidden");
    }
  } finally {
    els.refreshBtn.disabled = false;
  }
}

async function pollForUpdates() {
  if (!state.autoSync) return;
  // Don't interrupt user if a modal or delete confirmation is active
  if (
    !els.editorModal.classList.contains("hidden") ||
    !els.settingsModal.classList.contains("hidden") ||
    state.confirmingDeleteId
  ) {
    return;
  }

  try {
    const offset = (state.currentPage - 1) * state.cardCount;
    const resp = await fetch(`/api/thoughts/poll?limit=${state.cardCount}&offset=${offset}`);
    if (!resp.ok) return;
    const data = await resp.json();
    if (data.activeBackend && data.activeBackend !== state.activeBackend) {
      state.activeBackend = data.activeBackend;
      updateBackendBadge();
    }
    if (state.signature && data.signature && data.signature !== state.signature) {
      await loadThoughts(false);
      showToast(t("toasts.autoSynced"));
    }
  } catch (_) {
    // Silent background poll error
  }
}

function startPolling() {
  clearInterval(pollIntervalId);
  pollIntervalId = setInterval(pollForUpdates, 5000);
}

// Event Listeners
els.newThoughtBtn.addEventListener("click", openCreateModal);
els.closeEditorBtn.addEventListener("click", () => closeEditorModal(false));
els.cancelEditorBtn.addEventListener("click", () => closeEditorModal(false));
els.editorForm.addEventListener("submit", saveEditorSubmit);

// Autosave listeners in editor
els.editorMarkdown.addEventListener("input", () => {
  updateEditorDiffControls();
  scheduleAutosave(false);
});
els.editorLinks.addEventListener("input", () => {
  updateEditorDiffControls();
  scheduleAutosave(false);
});

if (els.editorDiffToggleBtn) {
  els.editorDiffToggleBtn.addEventListener("click", () => {
    if (!els.editorInlineDiffWrap) return;
    const willShow = els.editorInlineDiffWrap.classList.contains("hidden");
    els.editorInlineDiffWrap.classList.toggle("hidden", !willShow);
    els.editorDiffToggleBtn.classList.toggle("active", willShow);
    if (willShow) {
      renderDiffInto(els.editorInlineDiffWrap, state.editorBaseMarkdown, els.editorMarkdown.value);
    }
  });
}

if (els.editorConflictDiffBtn) {
  els.editorConflictDiffBtn.addEventListener("click", () => {
    if (!els.editorConflictDiffWrap) return;
    const willShow = els.editorConflictDiffWrap.classList.contains("hidden");
    els.editorConflictDiffWrap.classList.toggle("hidden", !willShow);
    els.editorConflictDiffBtn.textContent = willShow ? t("editor.diffHideBtn") : t("editor.diffShowBtn");
    if (willShow) {
      const serverMd = state.editorConflictServerCard?.markdown ?? state.editorBaseMarkdown;
      renderDiffInto(els.editorConflictDiffWrap, serverMd, els.editorMarkdown.value);
    }
  });
}
function flushEditorBeforeClose() {
  flushAutosaveKeepalive();
  state.skipAutosaveOnUnload = true;
  announceEditorPresence(false);
}
window.flushEditorBeforeClose = flushEditorBeforeClose;
window.addEventListener("beforeunload", flushEditorBeforeClose);
window.addEventListener("pagehide", flushEditorBeforeClose);

if (els.discardDraftBtn) {
  els.discardDraftBtn.addEventListener("click", async () => {
    if (!state.editingDraftId) return;
    const idToTrash = state.editingDraftId;
    state.skipAutosaveOnUnload = true;
    state.editingDraftId = null;
    state.autosaveDirty = false;
    clearTimeout(state.autosaveTimer);
    await trashDraftById(idToTrash);
    await closeEditorModal(true);
  });
}

if (els.editorConflictOverwriteBtn) {
  els.editorConflictOverwriteBtn.addEventListener("click", () => {
    showConflictBanner(null);
    saveEditorSubmit();
  });
}

if (els.editorConflictUseServerBtn) {
  els.editorConflictUseServerBtn.addEventListener("click", async () => {
    const serverCard = state.editorConflictServerCard;
    if (!serverCard) return;
    if (state.editingDraftId) {
      await trashDraftById(state.editingDraftId);
    }
    populateEditModal(serverCard, null);
  });
}

// Trash Modal listeners
if (els.trashBtn) els.trashBtn.addEventListener("click", openTrashModal);
if (els.closeTrashBtn) els.closeTrashBtn.addEventListener("click", closeTrashModal);
if (els.closeTrashFooterBtn) els.closeTrashFooterBtn.addEventListener("click", closeTrashModal);
if (els.emptyTrashBtn) els.emptyTrashBtn.addEventListener("click", emptyTrashAction);
if (els.trashModal) {
  els.trashModal.addEventListener("click", (e) => {
    if (e.target === els.trashModal) closeTrashModal();
  });
}

async function deleteFromEditor(idToDelete) {
  state.skipAutosaveOnUnload = true;
  state.autosaveDirty = false;
  clearTimeout(state.autosaveTimer);
  if (state.editingDraftId) {
    await fetch(`/api/drafts/${encodeURIComponent(state.editingDraftId)}`, { method: "DELETE" }).catch(() => {});
    state.editingDraftId = null;
    if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
  }
  if (IS_STANDALONE_EDITOR) {
    const ok = await deleteThoughtAction(idToDelete);
    if (ok) {
      announceEditorPresence(false);
      if (syncChannel) syncChannel.postMessage({ type: "thoughts-changed", action: "deleted" });
      window.close();
    } else {
      state.skipAutosaveOnUnload = false;
    }
  } else {
    await closeEditorModal(true);
    await deleteThoughtAction(idToDelete);
  }
}

async function openTransferFromEditor() {
  if (!state.editingThoughtId) return;
  const thoughtId = state.editingThoughtId;
  let card = state.editingCard || state.cards.find((c) => c.id === thoughtId);

  if (hasUnsavedEditorChanges()) {
    clearTimeout(state.autosaveTimer);
    if (els.transferEditorBtn) els.transferEditorBtn.disabled = true;
    try {
      const markdown = els.editorMarkdown.value;
      const links = parseLinksFromTextarea(els.editorLinks.value);
      const resp = await fetch(`/api/thoughts/${encodeURIComponent(thoughtId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          markdown,
          links,
          newAttachments: state.stagedAttachments,
          deleteFileIds: state.deletedFileIds,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      if (state.editingDraftId) {
        await fetch(`/api/drafts/${encodeURIComponent(state.editingDraftId)}`, { method: "DELETE" }).catch(() => {});
        state.editingDraftId = null;
        if (syncChannel) syncChannel.postMessage({ type: "drafts-changed" });
      }
      state.editorBaseMarkdown = markdown;
      state.editorBaseLinksStr = formatLinksForTextarea(links);
      state.stagedAttachments = [];
      state.deletedFileIds = [];
      state.autosaveDirty = false;
      setAutosaveStatus(null);
      updateDiscardDraftButton();
      showConflictBanner(null);
      await loadDrafts();
      await loadThoughts(false);
      card = state.cards.find((c) => c.id === thoughtId) || {
        ...(card || { id: thoughtId }),
        markdown,
        links,
      };
      state.editingCard = card;
    } catch (err) {
      if (hasUnsavedEditorChanges()) {
        await flushAutosave({ lastError: err.message, force: true });
        showToast(t("drafts.toastDraftSavedOnError"), true);
      } else {
        showToast(t("toasts.saveError", { error: err.message }), true);
      }
      return;
    } finally {
      if (els.transferEditorBtn) els.transferEditorBtn.disabled = false;
    }
  }

  if (!card) {
    card = {
      id: thoughtId,
      markdown: els.editorMarkdown.value,
      links: parseLinksFromTextarea(els.editorLinks.value),
      attachedImages: [],
      otherFiles: [],
      files: [],
    };
  }
  await openTransferModal(card);
}

if (els.transferEditorBtn) {
  els.transferEditorBtn.addEventListener("click", openTransferFromEditor);
}

if (els.deleteEditorBtn) {
  els.deleteEditorBtn.addEventListener("click", async () => {
    if (!state.editingThoughtId) return;
    if (state.instantDelete) {
      await deleteFromEditor(state.editingThoughtId);
    } else {
      if (els.transferEditorBtn) els.transferEditorBtn.classList.add("hidden");
      els.deleteEditorBtn.classList.add("hidden");
      els.deleteEditorConfirmGroup.classList.remove("hidden");
    }
  });
}

if (els.deleteEditorConfirmYesBtn) {
  els.deleteEditorConfirmYesBtn.addEventListener("click", async () => {
    if (!state.editingThoughtId) return;
    await deleteFromEditor(state.editingThoughtId);
  });
}

if (els.deleteEditorConfirmNoBtn) {
  els.deleteEditorConfirmNoBtn.addEventListener("click", () => {
    els.deleteEditorConfirmGroup.classList.add("hidden");
    if (els.transferEditorBtn) els.transferEditorBtn.classList.remove("hidden");
    els.deleteEditorBtn.classList.remove("hidden");
  });
}

els.pasteClipboardImgBtn.addEventListener("click", fetchImageFromOsClipboard);
els.editorFileInput.addEventListener("change", (e) => {
  handleFileInputList(e.target.files);
  e.target.value = "";
});

// Support pasting images directly via Cmd+V / Ctrl+V inside the Editor Modal
els.editorModal.addEventListener("paste", (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  const imageItems = Array.from(items).filter((item) => item.type.startsWith("image/"));
  if (imageItems.length > 0) {
    e.preventDefault();
    imageItems.forEach((item) => {
      const blob = item.getAsFile();
      if (blob) handleFileInputList([blob]);
    });
  }
});

// Markdown Editor Toolbar Actions & Live Preview
function closeCalloutMenu() {
  if (!els.mdCalloutMenu) return;
  els.mdCalloutMenu.classList.add("hidden");
  if (els.mdCalloutMenuBtn) els.mdCalloutMenuBtn.setAttribute("aria-expanded", "false");
}

function setEditorPreviewMode(enabled) {
  if (!els.editorPreview || !els.mdPreviewToggleBtn) return;
  closeCalloutMenu();
  if (enabled) {
    const raw = els.editorMarkdown.value || "";
    els.editorPreview.innerHTML = raw.trim()
      ? renderMarkdown(raw)
      : `<div class="note-empty">${escapeHtml(t("cards.noNoteText"))}</div>`;
    els.editorMarkdown.classList.add("hidden");
    els.editorPreview.classList.remove("hidden");
    els.mdPreviewToggleBtn.classList.add("active");
    els.mdPreviewToggleBtn.setAttribute("aria-pressed", "true");
  } else {
    els.editorPreview.classList.add("hidden");
    els.editorMarkdown.classList.remove("hidden");
    els.mdPreviewToggleBtn.classList.remove("active");
    els.mdPreviewToggleBtn.setAttribute("aria-pressed", "false");
  }
}

function replaceTextareaRange(ta, start, end, text, selStartOffset, selEndOffset) {
  ta.focus();
  ta.setSelectionRange(start, end);
  // Prefer execCommand('insertText') so browser undo history is preserved
  let usedExec = false;
  try {
    usedExec = document.execCommand("insertText", false, text);
  } catch (_) {}
  if (!usedExec) {
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(end);
    ta.value = before + text + after;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
  ta.setSelectionRange(start + selStartOffset, start + selEndOffset);
}

function applyMarkdownToolbarAction(action, calloutType = null) {
  const ta = els.editorMarkdown;
  if (!ta) return;
  setEditorPreviewMode(false);

  const val = ta.value;
  const start = ta.selectionStart ?? val.length;
  const end = ta.selectionEnd ?? val.length;
  const selected = val.slice(start, end);

  const wrapInline = (prefix, suffix, placeholder) => {
    const inner = selected || placeholder;
    const inserted = `${prefix}${inner}${suffix}`;
    replaceTextareaRange(ta, start, end, inserted, prefix.length, prefix.length + inner.length);
  };

  const prefixSelectedLines = (prefixFn) => {
    const lineStart = val.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    let lineEnd = val.indexOf("\n", end);
    if (lineEnd === -1) lineEnd = val.length;
    const block = val.slice(lineStart, lineEnd);
    const lines = block.split("\n");
    const transformed = lines.map((l, idx) => prefixFn(l, idx)).join("\n");
    replaceTextareaRange(ta, lineStart, lineEnd, transformed, transformed.length, transformed.length);
  };

  switch (action) {
    case "bold":
      wrapInline("**", "**", "Text");
      break;
    case "italic":
      wrapInline("*", "*", "Text");
      break;
    case "underline":
      wrapInline("<u>", "</u>", "Text");
      break;
    case "strike":
      wrapInline("~~", "~~", "Text");
      break;
    case "highlight":
      wrapInline("==", "==", "Text");
      break;
    case "code":
      wrapInline("`", "`", "code");
      break;
    case "heading":
      prefixSelectedLines((l) => {
        const m = l.match(/^(#{1,3})\s+(.*)$/);
        if (!m) return `# ${l}`;
        if (m[1].length < 3) return `${m[1]}# ${m[2]}`;
        return m[2];
      });
      break;
    case "todo":
      prefixSelectedLines((l) => (/^\s*-\s+\[[ xX]\]\s+/.test(l) ? l : `- [ ] ${l}`));
      break;
    case "ul":
      prefixSelectedLines((l) => (/^\s*-\s+/.test(l) ? l : `- ${l}`));
      break;
    case "ol":
      prefixSelectedLines((l, idx) => (/^\s*\d+\.\s+/.test(l) ? l : `${idx + 1}. ${l}`));
      break;
    case "quote":
      prefixSelectedLines((l) => `> ${l}`);
      break;
    case "codeblock": {
      const needsLead = start > 0 && val[start - 1] !== "\n" ? "\n" : "";
      const body = selected || "code";
      const inserted = `${needsLead}\`\`\`\n${body}\n\`\`\`\n`;
      const bodyStart = needsLead.length + 4;
      replaceTextareaRange(ta, start, end, inserted, bodyStart, bodyStart + body.length);
      break;
    }
    case "table": {
      const needsLead = start > 0 && val[start - 1] !== "\n" ? "\n\n" : "";
      const tbl = `${needsLead}| Spalte 1 | Spalte 2 |\n| --- | --- |\n| Wert 1 | Wert 2 |\n`;
      const firstCellStart = needsLead.length + 2;
      replaceTextareaRange(ta, start, end, tbl, firstCellStart, firstCellStart + 8);
      break;
    }
    case "link": {
      const label = selected || "Linktext";
      const inserted = `[${label}](https://)`;
      const urlStart = label.length + 3;
      replaceTextareaRange(ta, start, end, inserted, urlStart, inserted.length - 1);
      break;
    }
    case "hr": {
      const needsLead = start > 0 && val[start - 1] !== "\n" ? "\n\n" : "";
      const inserted = `${needsLead}***\n\n`;
      replaceTextareaRange(ta, start, end, inserted, inserted.length, inserted.length);
      break;
    }
    case "callout": {
      const type = String(calloutType || "NOTE").toUpperCase();
      const needsLead = start > 0 && val[start - 1] !== "\n" ? "\n\n" : "";
      const bodyLines = (selected || "Hinweis")
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
      const header = `${needsLead}> [!${type}]\n`;
      const inserted = `${header}${bodyLines}\n`;
      const bodyStart = header.length + 2;
      replaceTextareaRange(ta, start, end, inserted, bodyStart, inserted.length - 1);
      break;
    }
    default:
      break;
  }
}

if (els.mdToolbar) {
  // Prevent mousedown from stealing focus/selection from textarea
  els.mdToolbar.addEventListener("mousedown", (e) => {
    if (e.target.closest("button")) e.preventDefault();
  });

  els.mdToolbar.addEventListener("click", (e) => {
    const actionBtn = e.target.closest("[data-md-action]");
    if (actionBtn) {
      closeCalloutMenu();
      applyMarkdownToolbarAction(actionBtn.dataset.mdAction);
      return;
    }
    const calloutOpt = e.target.closest("[data-callout]");
    if (calloutOpt) {
      closeCalloutMenu();
      applyMarkdownToolbarAction("callout", calloutOpt.dataset.callout);
      return;
    }
  });
}

if (els.mdCalloutMenuBtn && els.mdCalloutMenu) {
  els.mdCalloutMenuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isHidden = els.mdCalloutMenu.classList.toggle("hidden");
    els.mdCalloutMenuBtn.setAttribute("aria-expanded", String(!isHidden));
  });
  document.addEventListener("click", (e) => {
    if (!els.mdCalloutMenu.classList.contains("hidden") && !e.target.closest(".md-callout-picker")) {
      closeCalloutMenu();
    }
  });
}

if (els.mdPreviewToggleBtn) {
  els.mdPreviewToggleBtn.addEventListener("click", () => {
    const isPreview = els.mdPreviewToggleBtn.classList.contains("active");
    setEditorPreviewMode(!isPreview);
  });
}

els.editorMarkdown.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
    saveEditorSubmit(e);
    return;
  }
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
    const k = e.key.toLowerCase();
    if (k === "b") {
      e.preventDefault();
      applyMarkdownToolbarAction("bold");
    } else if (k === "i") {
      e.preventDefault();
      applyMarkdownToolbarAction("italic");
    } else if (k === "u") {
      e.preventDefault();
      applyMarkdownToolbarAction("underline");
    }
  }
});

els.autoSyncToggle.addEventListener("change", () => {
  state.autoSync = els.autoSyncToggle.checked;
  els.syncDot.classList.toggle("off", !state.autoSync);
});

els.instantDeleteToggle.addEventListener("change", () => {
  state.instantDelete = els.instantDeleteToggle.checked;
  try {
    localStorage.setItem("fiveq_instant_delete", state.instantDelete ? "1" : "0");
  } catch (_) {}
  if (syncChannel) {
    syncChannel.postMessage({ type: "config-changed", instantDelete: state.instantDelete });
  }
  state.confirmingDeleteId = null;
  renderCards();
});

els.refreshBtn.addEventListener("click", () => loadThoughts(true));

if (els.langSelect) {
  els.langSelect.addEventListener("change", (e) => {
    switchLanguage(e.target.value);
  });
}

// Settings can be opened from anywhere (top bar, native app/tray menu, ⌘, / Ctrl+,),
// also on top of an open editor — the editor keeps its unsaved content.
async function openSettingsModal() {
  if (!els.settingsModal.classList.contains("hidden")) {
    els.apiKeyInput.focus();
    return;
  }
  await loadConfig();
  els.apiKeyInput.value = "";
  if (els.cloudApiKeyInput) els.cloudApiKeyInput.value = "";
  clearTestResult();
  els.settingsModal.classList.remove("hidden");
  setTimeout(() => els.apiKeyInput.focus(), 50);
}

function closeSettingsModal() {
  const wasOpen = !els.settingsModal.classList.contains("hidden");
  els.settingsModal.classList.add("hidden");
  // Return focus to the editor if it is still open underneath
  if (wasOpen && !els.editorModal.classList.contains("hidden")) {
    setTimeout(() => els.editorMarkdown.focus(), 50);
  }
}

// Called by the native hosts (macOS app menu, Windows tray menu)
window.showSettings = openSettingsModal;

// "Test connection": checks the values currently entered (not yet saved)
// against every backend the selected connection mode uses.
function clearTestResult() {
  if (!els.testConnectionResult) return;
  els.testConnectionResult.classList.add("hidden");
  els.testConnectionResult.innerHTML = "";
}

function describeTestResult(r) {
  switch (r.kind) {
    case "ok": return t("settings.testOk");
    case "noKey": return t("settings.testNoKey");
    case "unauthorized": return t("settings.testUnauthorized", { status: r.status });
    case "unreachable": return t("settings.testUnreachable", { error: r.message });
    default: return t("settings.testError", { error: r.message || `HTTP ${r.status}` });
  }
}

function showTestResults(lines) {
  const box = els.testConnectionResult;
  box.innerHTML = "";
  lines.forEach(({ ok, label, text }) => {
    const row = document.createElement("div");
    row.className = `test-result-row ${ok ? "ok" : "fail"}`;
    if (label) {
      const strong = document.createElement("strong");
      strong.textContent = `${label}: `;
      row.appendChild(strong);
    }
    row.appendChild(document.createTextNode(text));
    box.appendChild(row);
  });
  box.classList.remove("hidden");
}

async function testConnection() {
  const btn = els.testConnectionBtn;
  btn.disabled = true;
  btn.textContent = t("settings.testingBtn");
  clearTestResult();
  try {
    const resp = await fetch("/api/config/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl: els.baseUrlInput.value.trim(),
        apiKey: els.apiKeyInput.value.trim(),
        cloudApiKey: els.cloudApiKeyInput ? els.cloudApiKeyInput.value.trim() : "",
        connectionMode: els.connectionModeSelect ? els.connectionModeSelect.value : state.connectionMode,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    showTestResults(
      data.results.map((r) => ({
        ok: r.ok,
        label: t(r.target === "cloud" ? "settings.targetCloud" : "settings.targetLocal"),
        text: describeTestResult(r),
      }))
    );
  } catch (err) {
    showTestResults([{ ok: false, label: "", text: t("settings.testFailed", { error: err.message }) }]);
  } finally {
    btn.disabled = false;
    btn.textContent = t("settings.testBtn");
  }
}

if (els.testConnectionBtn) {
  els.testConnectionBtn.addEventListener("click", testConnection);
  // A changed input invalidates a previous test result
  [els.baseUrlInput, els.apiKeyInput, els.cloudApiKeyInput, els.connectionModeSelect]
    .filter(Boolean)
    .forEach((el) => el.addEventListener("input", clearTestResult));
}

els.settingsBtn.addEventListener("click", openSettingsModal);
els.closeSettingsBtn.addEventListener("click", closeSettingsModal);
els.cancelSettingsBtn.addEventListener("click", closeSettingsModal);

els.settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const selectedLang = els.settingsLangSelect ? els.settingsLangSelect.value : state.languagePref;
  const selectedTheme = els.settingsThemeSelect ? els.settingsThemeSelect.value : state.theme;
  const selectedMode = els.connectionModeSelect ? els.connectionModeSelect.value : state.connectionMode;
  const payload = {
    baseUrl: els.baseUrlInput.value.trim(),
    apiKey: els.apiKeyInput.value.trim(),
    cloudApiKey: els.cloudApiKeyInput ? els.cloudApiKeyInput.value.trim() : "",
    connectionMode: selectedMode,
    cardCount: parseInt(els.cardCountInput.value, 10) || 5,
    language: selectedLang,
    theme: selectedTheme,
    hotkeyToggle: els.hotkeyToggleInput ? (els.hotkeyToggleInput.dataset.hotkey ?? state.hotkeyToggle) : state.hotkeyToggle,
    hotkeyNewNote: els.hotkeyNewNoteInput ? (els.hotkeyNewNoteInput.dataset.hotkey ?? state.hotkeyNewNote) : state.hotkeyNewNote,
  };
  try {
    const resp = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    state.cardCount = data.cardCount || 5;
    if (data.activeBackend) {
      state.activeBackend = data.activeBackend;
    }
    state.hotkeyToggle = typeof data.hotkeyToggle === "string" ? data.hotkeyToggle : payload.hotkeyToggle;
    state.hotkeyNewNote = typeof data.hotkeyNewNote === "string" ? data.hotkeyNewNote : payload.hotkeyNewNote;
    syncHotkeysToHost();
    applyTheme(data.theme || selectedTheme, false);
    localStorage.setItem("fiveq_lang", selectedLang);
    await loadTranslations(selectedLang);
    closeSettingsModal();
    showToast(t("toasts.settingsSaved"));
    await loadThoughts(true);
    updateGridLayout();
  } catch (err) {
    showToast(t("toasts.genericError", { error: err.message }), true);
  }
});

// Key Sharing & Handoff
let currentSetupUrl = "";

if (els.copyForIosBtn) {
  els.copyForIosBtn.addEventListener("click", async () => {
    try {
      const resp = await fetch("/api/share/copy", { method: "POST" });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Fehler beim Kopieren");
      if (els.shareStatusHint) {
        els.shareStatusHint.textContent = "✓ In macOS-Zwischenablage kopiert! Tippe in FiveQ am iPhone auf 'Vom Mac einfügen'.";
        els.shareStatusHint.style.display = "block";
        setTimeout(() => { if (els.shareStatusHint) els.shareStatusHint.style.display = "none"; }, 5000);
      }
      showToast("Schlüssel kopiert (Handoff bereit)");
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

if (els.qrImage) {
  els.qrImage.addEventListener("error", () => showToast("Konnte QR-Code nicht laden", true));
}

if (els.showQrBtn) {
  els.showQrBtn.addEventListener("click", async () => {
    try {
      const resp = await fetch("/api/share/info");
      const info = await resp.json();
      if (!info.hasKey) {
        showToast("Bitte zuerst einen Cloud-Key eingeben und speichern", true);
        return;
      }
      currentSetupUrl = info.setupUrl;
      els.qrImage.src = `/api/share/qr?t=${Date.now()}`;
      els.qrModal.classList.remove("hidden");
    } catch (err) {
      showToast("Konnte QR-Code nicht laden", true);
    }
  });
}

if (els.closeQrModalBtn) {
  els.closeQrModalBtn.addEventListener("click", () => els.qrModal.classList.add("hidden"));
}
if (els.qrModal) {
  els.qrModal.addEventListener("click", (e) => {
    if (e.target === els.qrModal) els.qrModal.classList.add("hidden");
  });
}

if (els.copySetupUrlBtn) {
  els.copySetupUrlBtn.addEventListener("click", () => {
    if (currentSetupUrl) {
      navigator.clipboard.writeText(currentSetupUrl);
      showToast("Setup-Link kopiert!");
    }
  });
}

if (els.pasteFromIosBtn) {
  els.pasteFromIosBtn.addEventListener("click", async () => {
    try {
      const text = await navigator.clipboard.readText();
      const trimmed = (text || "").trim();
      if (!trimmed) {
        showToast("Zwischenablage ist leer", true);
        return;
      }
      // If it is a deep link, extract the key
      let key = trimmed;
      if (trimmed.startsWith("fiveq://")) {
        try {
          const u = new URL(trimmed);
          key = u.searchParams.get("key") || trimmed;
        } catch (_) {}
      }
      if (els.cloudApiKeyInput) {
        els.cloudApiKeyInput.value = key;
        showToast("Schlüssel aus Zwischenablage eingefügt!");
      }
    } catch (err) {
      showToast("Konnte nicht aus Zwischenablage lesen (Berechtigung fehlt)", true);
    }
  });
}

els.lightboxDeleteBtn.addEventListener("click", () => {
  els.lightboxDeleteBtn.classList.add("hidden");
  els.lightboxDeleteConfirm.classList.remove("hidden");
});
els.lightboxDeleteNo.addEventListener("click", () => {
  els.lightboxDeleteConfirm.classList.add("hidden");
  els.lightboxDeleteBtn.classList.remove("hidden");
});
els.lightboxDeleteYes.addEventListener("click", async () => {
  if (!state.lightboxImage) return;
  const thoughtId = state.lightboxImage.thoughtId;
  els.lightboxDeleteYes.disabled = true;
  try {
    const deleted = await deleteThoughtAction(thoughtId);
    if (deleted && state.lightboxImage?.thoughtId === thoughtId) closeLightbox();
  } finally {
    els.lightboxDeleteYes.disabled = false;
  }
});
els.closeLightboxBtn.addEventListener("click", closeLightbox);
els.lightboxModal.addEventListener("click", (e) => {
  if (e.target === els.lightboxModal) closeLightbox();
});
els.lightboxCopyBtn.addEventListener("click", () => {
  if (state.lightboxImage && state.lightboxImage.kind !== "pdf") {
    copyImageAction(
      state.lightboxImage.thoughtId,
      state.lightboxImage.imgItem,
      els.lightboxCopyBtn
    );
  }
});
if (els.lightboxOpenBtn) {
  els.lightboxOpenBtn.addEventListener("click", () => {
    const item = state.lightboxImage;
    if (!item || item.kind !== "pdf" || !item.fileItem) return;
    openAttachmentExternally({
      thoughtId: item.thoughtId,
      fileId: item.thoughtId ? item.fileItem.id : "",
      draftId: item.draftId,
      attachmentId: item.draftId ? item.fileItem.id : "",
      fileName: item.fileItem.name || item.fileItem.fileName || "document.pdf",
      fallbackUrl: item.fileItem.proxyUrl || "",
    });
  });
}

// About dialog
function updateAboutVersion() {
  if (!els.aboutVersion) return;
  let text = `${t("about.version")} ${state.version}`;
  if (state.versionDate) {
    const d = new Date(`${state.versionDate}T12:00:00`);
    const locale = t("meta.dateLocale");
    const dateStr = isNaN(d) ? state.versionDate : d.toLocaleDateString(locale === "meta.dateLocale" ? undefined : locale);
    text += ` (${dateStr})`;
  }
  els.aboutVersion.textContent = text;
}

function openAboutModal() {
  updateAboutVersion();
  const showCoffee = state.platform === "Windows" && COFFEE_URL;
  els.aboutCoffeeLink.classList.toggle("hidden", !showCoffee);
  if (showCoffee) els.aboutCoffeeLink.href = COFFEE_URL;
  els.aboutModal.classList.remove("hidden");
  els.okAboutBtn.focus();
}

function closeAboutModal() {
  els.aboutModal.classList.add("hidden");
}

// Called by the native hosts (macOS app menu, Windows tray menu)
window.showAbout = openAboutModal;

els.aboutBtn.addEventListener("click", openAboutModal);
els.brandTitle.addEventListener("click", openAboutModal);
els.closeAboutBtn.addEventListener("click", closeAboutModal);
els.okAboutBtn.addEventListener("click", closeAboutModal);
els.aboutModal.addEventListener("click", (e) => {
  if (e.target === els.aboutModal) closeAboutModal();
});

document.addEventListener("keydown", (e) => {
  const activeTag = document.activeElement?.tagName;
  const inInput = activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT";
  const modalOpen =
    !els.editorModal.classList.contains("hidden") ||
    !els.settingsModal.classList.contains("hidden") ||
    (els.trashModal && !els.trashModal.classList.contains("hidden")) ||
    (els.transferModal && !els.transferModal.classList.contains("hidden")) ||
    !els.aboutModal.classList.contains("hidden") ||
    !els.lightboxModal.classList.contains("hidden");

  if ((e.metaKey || e.ctrlKey) && (e.key === "f" || e.key === "F")) {
    if (!IS_STANDALONE_EDITOR && !modalOpen && els.searchInput) {
      e.preventDefault();
      els.searchInput.focus();
      els.searchInput.select();
    }
    return;
  }

  if ((e.metaKey || e.ctrlKey) && e.key === ",") {
    if (!IS_STANDALONE_EDITOR) {
      e.preventDefault();
      openSettingsModal();
    }
    return;
  }

  if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "q" || e.key === "Q") && hasNativeHost()) {
    e.preventDefault();
    postNativeMessage("quit");
    return;
  }

  if (e.key === "Escape") {
    // If focused in search/date filter input, clear or blur first
    if (document.activeElement === els.searchInput) {
      if (state.searchQuery) {
        els.searchInput.value = "";
        state.searchQuery = "";
        recomputeFilteredSummaries(true);
        loadCurrentPageCards();
      } else {
        els.searchInput.blur();
      }
      return;
    }
    if (document.activeElement === els.dateFilterInput) {
      if (state.dateFilterText) {
        els.dateFilterInput.value = "";
        state.dateFilterText = "";
        recomputeFilteredSummaries(true);
        loadCurrentPageCards();
      } else {
        els.dateFilterInput.blur();
      }
      return;
    }
    // Settings may sit on top of the editor: close only the settings then,
    // so an unsaved thought is not lost.
    if (!els.settingsModal.classList.contains("hidden")) {
      closeSettingsModal();
      return;
    }
    if (els.trashModal && !els.trashModal.classList.contains("hidden")) {
      closeTrashModal();
      return;
    }
    if (els.transferModal && !els.transferModal.classList.contains("hidden")) {
      closeTransferModal();
      return;
    }
    closeAboutModal();
    closeLightbox();
    closeEditorModal(false);
    if (state.confirmingDeleteId) {
      state.confirmingDeleteId = null;
      renderCards();
    }
  } else if (!IS_STANDALONE_EDITOR && !modalOpen && e.altKey && !e.ctrlKey && !e.metaKey) {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      goToPage(state.currentPage - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      goToPage(state.currentPage + 1);
    }
  } else if (!IS_STANDALONE_EDITOR && !modalOpen && !inInput && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (e.key === "r" || e.key === "R") {
      loadThoughts(true);
    } else if (e.key === "n" || e.key === "N") {
      e.preventDefault();
      openCreateModal();
    } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
      e.preventDefault();
      goToPage(state.currentPage - 1);
    } else if (e.key === "ArrowRight" || e.key === "PageDown") {
      e.preventDefault();
      goToPage(state.currentPage + 1);
    }
  }
});

// Filter & Pager event listeners
let filterDebounceTimer = null;
function scheduleFilterRefresh() {
  clearTimeout(filterDebounceTimer);
  recomputeFilteredSummaries(true);
  filterDebounceTimer = setTimeout(() => {
    loadCurrentPageCards();
  }, 160);
}

if (els.searchInput) {
  els.searchInput.addEventListener("input", () => {
    state.searchQuery = els.searchInput.value;
    scheduleFilterRefresh();
  });
}
if (els.searchClearBtn) {
  els.searchClearBtn.addEventListener("click", () => {
    if (els.searchInput) els.searchInput.value = "";
    state.searchQuery = "";
    recomputeFilteredSummaries(true);
    loadCurrentPageCards();
    if (els.searchInput) els.searchInput.focus();
  });
}
if (els.datePresetSelect) {
  els.datePresetSelect.addEventListener("change", () => {
    state.datePreset = els.datePresetSelect.value;
    if (state.datePreset && state.dateFilterText) {
      state.dateFilterText = "";
      if (els.dateFilterInput) els.dateFilterInput.value = "";
    }
    recomputeFilteredSummaries(true);
    loadCurrentPageCards();
  });
}
if (els.dateFilterInput) {
  els.dateFilterInput.addEventListener("input", () => {
    state.dateFilterText = els.dateFilterInput.value;
    if (state.dateFilterText.trim() && state.datePreset) {
      state.datePreset = "";
      if (els.datePresetSelect) els.datePresetSelect.value = "";
    }
    scheduleFilterRefresh();
  });
}
if (els.dateClearBtn) {
  els.dateClearBtn.addEventListener("click", () => {
    if (els.dateFilterInput) els.dateFilterInput.value = "";
    state.dateFilterText = "";
    recomputeFilteredSummaries(true);
    loadCurrentPageCards();
    if (els.dateFilterInput) els.dateFilterInput.focus();
  });
}
if (els.clearFiltersBtn) {
  els.clearFiltersBtn.addEventListener("click", () => {
    state.searchQuery = "";
    state.datePreset = "";
    state.dateFilterText = "";
    if (els.searchInput) els.searchInput.value = "";
    if (els.datePresetSelect) els.datePresetSelect.value = "";
    if (els.dateFilterInput) els.dateFilterInput.value = "";
    recomputeFilteredSummaries(true);
    loadCurrentPageCards();
  });
}
if (els.pageFirstBtn) {
  els.pageFirstBtn.addEventListener("click", () => goToPage(1));
}
if (els.pagePrevBtn) {
  els.pagePrevBtn.addEventListener("click", () => goToPage(state.currentPage - 1));
}
if (els.pageNextBtn) {
  els.pageNextBtn.addEventListener("click", () => goToPage(state.currentPage + 1));
}
if (els.pageLastBtn) {
  els.pageLastBtn.addEventListener("click", () => goToPage(getTotalPages()));
}

// Theme toggle button
if (els.themeToggleBtn) {
  els.themeToggleBtn.addEventListener("click", () => {
    let nextTheme = "auto";
    if (state.theme === "auto") nextTheme = "light";
    else if (state.theme === "light") nextTheme = "dark";
    else nextTheme = "auto";
    applyTheme(nextTheme, true);
    const themeName =
      nextTheme === "auto"
        ? t("settings.themeAuto") || "Auto"
        : nextTheme === "light"
        ? t("settings.themeLight") || "Hell"
        : t("settings.themeDark") || "Dunkel";
    showToast(`${t("settings.themeLabel") || "Design"}: ${themeName}`);
  });
}

// OS system appearance listener
if (window.matchMedia) {
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (state.theme === "auto") {
      applyTheme("auto", false);
    }
  });
}

// Global hotkey recorder & host sync
function formatHotkeyForDisplay(spec) {
  if (!spec) return "";
  if (state.platform === "Darwin") {
    const map = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘", Space: "Space" };
    return spec.split("+").map((p) => map[p] || p).join("");
  }
  return spec.replace(/\bMeta\b/g, "Win");
}

function renderHotkeyInput(inputEl, spec) {
  if (!inputEl) return;
  const clean = (spec || "").trim();
  inputEl.dataset.hotkey = clean;
  inputEl.value = clean ? formatHotkeyForDisplay(clean) : "";
}

function syncHotkeysToHost() {
  if (!IS_STANDALONE_EDITOR && hasNativeHost()) {
    postNativeMessage(`hotkeys:${state.hotkeyToggle || ""}|${state.hotkeyNewNote || ""}`);
  }
}

function keyCodeToCanonicalKey(code) {
  if (!code) return null;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  const special = {
    Space: "Space",
    Tab: "Tab",
    Enter: "Enter",
    Insert: "Insert",
    Delete: "Delete",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
  };
  return special[code] || null;
}

function setupHotkeyRecorder(inputEl, clearBtn, resetBtn, defaultSpec, otherInputEl) {
  if (!inputEl) return;
  inputEl.addEventListener("focus", () => {
    inputEl.placeholder = t("settings.hotkeyListening");
  });
  inputEl.addEventListener("blur", () => {
    inputEl.placeholder = t("settings.hotkeyDisabled");
  });
  inputEl.addEventListener("keydown", (e) => {
    // Allow Tab navigation without modifiers
    if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();

    if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
      inputEl.blur();
      return;
    }
    if ((e.key === "Backspace" || e.key === "Delete") && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
      renderHotkeyInput(inputEl, "");
      return;
    }

    const key = keyCodeToCanonicalKey(e.code);
    if (!key) return; // modifier-only press
    const mods = [];
    if (e.ctrlKey) mods.push("Ctrl");
    if (e.altKey) mods.push("Alt");
    if (e.shiftKey) mods.push("Shift");
    if (e.metaKey) mods.push("Meta");
    if (mods.length === 0) return; // require at least one modifier for global hotkeys

    const spec = [...mods, key].join("+");
    renderHotkeyInput(inputEl, spec);
    if (otherInputEl && otherInputEl.dataset.hotkey === spec) {
      renderHotkeyInput(otherInputEl, "");
    }
    inputEl.blur();
  });

  if (clearBtn) {
    clearBtn.addEventListener("click", () => renderHotkeyInput(inputEl, ""));
  }
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      renderHotkeyInput(inputEl, defaultSpec);
      if (otherInputEl && otherInputEl.dataset.hotkey === defaultSpec) {
        renderHotkeyInput(otherInputEl, "");
      }
    });
  }
}

setupHotkeyRecorder(els.hotkeyToggleInput, els.hotkeyToggleClearBtn, els.hotkeyToggleResetBtn, "Ctrl+Alt+Q", els.hotkeyNewNoteInput);
setupHotkeyRecorder(els.hotkeyNewNoteInput, els.hotkeyNewNoteClearBtn, els.hotkeyNewNoteResetBtn, "Ctrl+Alt+N", els.hotkeyToggleInput);

// Quit app button (only visible when running inside the native Windows/macOS host)
if (els.quitAppBtn && !IS_STANDALONE_EDITOR && hasNativeHost()) {
  els.quitAppBtn.classList.remove("hidden");
  els.quitAppBtn.addEventListener("click", () => {
    postNativeMessage("quit");
  });
}

// Cross-window sync (main window <-> standalone editor windows)
if (syncChannel) {
  syncChannel.onmessage = async (event) => {
    const msg = event.data || {};
    if (!IS_STANDALONE_EDITOR && msg.type === "thoughts-changed") {
      if (msg.action === "created") showToast(t("toasts.thoughtCreated"));
      else if (msg.action === "updated") showToast(t("toasts.thoughtUpdated"));
      else if (msg.action === "deleted") showToast(t("toasts.thoughtDeletedAndLoaded"));
      await loadThoughts(false);
    } else if (!IS_STANDALONE_EDITOR && msg.type === "drafts-changed") {
      await loadDrafts();
      renderCards();
    } else if (!IS_STANDALONE_EDITOR && msg.type === "editor-open" && msg.windowId) {
      const prev = state.openEditors.get(msg.windowId);
      const changed = !prev || prev.thoughtId !== msg.thoughtId || prev.draftId !== msg.draftId;
      state.openEditors.set(msg.windowId, {
        thoughtId: msg.thoughtId || null,
        draftId: msg.draftId || null,
        lastSeen: Date.now(),
      });
      if (changed) renderCards();
    } else if (!IS_STANDALONE_EDITOR && msg.type === "editor-close" && msg.windowId) {
      if (state.openEditors.delete(msg.windowId)) {
        renderCards();
      }
    } else if (IS_STANDALONE_EDITOR && msg.type === "editor-ping") {
      announceEditorPresence(true);
    } else if (IS_STANDALONE_EDITOR && msg.type === "config-changed") {
      if (msg.theme) applyTheme(msg.theme, false);
      if (msg.language) await loadTranslations(msg.language);
      if (typeof msg.instantDelete === "boolean") state.instantDelete = msg.instantDelete;
    }
  };
}

// Window resize & ResizeObserver for dynamic full-space grid tiles
window.addEventListener("resize", () => {
  if (!IS_STANDALONE_EDITOR) updateGridLayout();
});

if (window.ResizeObserver && els.cardsContainer && !IS_STANDALONE_EDITOR) {
  const resizeObserver = new ResizeObserver(() => {
    updateGridLayout();
  });
  resizeObserver.observe(els.cardsContainer);
}

// Initialize
(async function init() {
  try {
    const savedInstant = localStorage.getItem("fiveq_instant_delete");
    if (savedInstant === "1") {
      state.instantDelete = true;
      if (els.instantDeleteToggle) els.instantDeleteToggle.checked = true;
    }
  } catch (_) {}

  await loadConfig();

  if (IS_STANDALONE_EDITOR) {
    let loadedDraft = null;
    if (STANDALONE_DRAFT_ID) {
      try {
        const dResp = await fetch(`/api/drafts/${encodeURIComponent(STANDALONE_DRAFT_ID)}`);
        if (dResp.ok) loadedDraft = await dResp.json();
      } catch (_) {}
    }
    if (STANDALONE_EDIT_ID) {
      try {
        if (!loadedDraft) {
          await loadDrafts();
          const match = state.drafts.find((d) => d.kind === "edit" && d.thoughtId === STANDALONE_EDIT_ID);
          if (match) {
            const dResp = await fetch(`/api/drafts/${encodeURIComponent(match.id)}`);
            if (dResp.ok) loadedDraft = await dResp.json();
          }
        }
        const resp = await fetch(`/api/thoughts/${encodeURIComponent(STANDALONE_EDIT_ID)}`);
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data.error || `HTTP ${resp.status}`);
        }
        populateEditModal(data, loadedDraft);
      } catch (err) {
        if (loadedDraft) {
          populateEditModal(
            { id: STANDALONE_EDIT_ID, markdown: loadedDraft.baseMarkdown || "", links: [], attachedImages: [], otherFiles: [] },
            loadedDraft
          );
        } else {
          populateCreateModal(null);
        }
        showToast(t("toasts.genericError", { error: err.message }), true);
      }
    } else {
      populateCreateModal(loadedDraft);
    }
    announceEditorPresence(true);
    setInterval(() => announceEditorPresence(true), 3000);
    return;
  }

  if (syncChannel) {
    syncChannel.postMessage({ type: "editor-ping" });
  }
  setInterval(() => {
    if (pruneStaleOpenEditors()) renderCards();
  }, 4000);
  await loadThoughts(true);
  updateGridLayout();
  startPolling();
})();


/* --- Transfer Quick Thought to Brain --- */

function setBrainIconLabel(el, text) {
  if (!el) return;
  const iconSvg =
    '<svg class="brain-transfer-icon" viewBox="0 0 34 22" fill="none" aria-hidden="true">' +
    '<path d="M1.5 8.4H6.8V5.3L12.3 11L6.8 16.7V13.6H1.5Z" fill="currentColor"/>' +
    '<rect x="13" y="1" width="20" height="20" rx="5" fill="#071d54" stroke="rgba(255,255,255,0.22)" stroke-width="0.9"/>' +
    '<rect x="15.3" y="8.9" width="4.2" height="4.2" rx="2.1" stroke="#ffffff" stroke-width="1.5"/>' +
    '<path d="M25.2 6.2A2 2 0 1 0 23.2 8.2Q26.2 11 23.2 13.8A2 2 0 1 0 25.2 15.8Q25.2 13 28.2 13A2 2 0 1 0 28.2 9Q25.2 9 25.2 6.2Z" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round"/>' +
    "</svg>";
  el.innerHTML = `${iconSvg}<span>${escapeHtml(text)}</span>`;
}

async function apiRequest(url, options = {}) {
  const fetchOpts = { ...options };
  if (fetchOpts.body && !(fetchOpts.body instanceof FormData)) {
    fetchOpts.headers = {
      "Content-Type": "application/json",
      ...(fetchOpts.headers || {}),
    };
  }
  const resp = await fetch(url, fetchOpts);
  const text = await resp.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (_) {
      data = { error: text };
    }
  }
  if (!resp.ok) {
    throw new Error(data.error || data.message || `HTTP ${resp.status}`);
  }
  return data;
}

const transferState = {
  card: null,
  brains: [],
  appState: null,
  isLocal: false,
  selectedBrainId: "",
  targets: [],
  types: [],
  tags: [],
  selectedTagIds: new Set(),
  newTagNames: [],
  searchTimer: null,
  submitting: false,
};

function deriveThoughtNameFromCard(card) {
  if (!card) return "";
  const rawTitle = (card.title || "").trim();
  if (rawTitle) return rawTitle.slice(0, 180);
  const md = (card.markdown || "").trim();
  if (md) {
    for (const line of md.split(/\r?\n/)) {
      const cleaned = line
        .replace(/^#+\s*/, "")
        .replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, "")
        .replace(/[*_`~]/g, "")
        .trim();
      if (cleaned) return cleaned.slice(0, 180);
    }
  }
  const firstLink = (card.links || [])[0];
  if (firstLink) {
    return ((firstLink.title || "").trim() || (firstLink.url || "").trim()).slice(0, 180);
  }
  return "Quick Thought";
}

function setTransferStatus(msg, isError = false) {
  if (!els.transferStatusBox) return;
  if (!msg) {
    els.transferStatusBox.classList.add("hidden");
    els.transferStatusBox.classList.remove("error");
    els.transferStatusBox.textContent = "";
    return;
  }
  els.transferStatusBox.textContent = msg;
  els.transferStatusBox.classList.toggle("error", isError);
  els.transferStatusBox.classList.remove("hidden");
}

function updateTransferTargetVisibility() {
  if (!els.transferTargetWrap || !els.transferRelationSelect) return;
  const isUnlinked = els.transferRelationSelect.value === "0";
  els.transferTargetWrap.classList.toggle("hidden", isUnlinked);
}

function renderTransferTargets() {
  if (!els.transferTargetSelect) return;
  els.transferTargetSelect.innerHTML = "";
  for (const tgt of transferState.targets) {
    const opt = document.createElement("option");
    opt.value = tgt.id;
    let prefix = "";
    if (tgt.source === "active") prefix = t("transfer.targetActivePrefix");
    else if (tgt.source === "pin") prefix = t("transfer.targetPinPrefix");
    else if (tgt.source === "home") prefix = t("transfer.targetHomePrefix");
    else if (tgt.source === "search") prefix = t("transfer.targetSearchPrefix");
    opt.textContent = `${prefix}${tgt.name || tgt.id}`;
    els.transferTargetSelect.appendChild(opt);
  }
}

function renderTransferTags() {
  if (!els.transferTagsList) return;
  els.transferTagsList.innerHTML = "";
  const rawQuery = (els.transferNewTagInput?.value || "").trim();
  const query = rawQuery.toLowerCase();

  const matchingTags = query
    ? transferState.tags
        .filter((tag) => (tag.name || "").toLowerCase().includes(query))
        .sort((a, b) => {
          const an = (a.name || "").toLowerCase();
          const bn = (b.name || "").toLowerCase();
          const aStarts = an.startsWith(query) ? 0 : 1;
          const bStarts = bn.startsWith(query) ? 0 : 1;
          if (aStarts !== bStarts) return aStarts - bStarts;
          return an.localeCompare(bn);
        })
    : transferState.tags;

  const matchingNewNames = query
    ? transferState.newTagNames.filter((n) => n.toLowerCase().includes(query))
    : transferState.newTagNames;

  const hasExactMatch =
    Boolean(query) &&
    (transferState.tags.some((tg) => (tg.name || "").trim().toLowerCase() === query) ||
      transferState.newTagNames.some((n) => n.trim().toLowerCase() === query));

  if (!matchingTags.length && !matchingNewNames.length && !rawQuery) {
    const empty = document.createElement("span");
    empty.className = "transfer-search-empty";
    empty.textContent = t("transfer.noTags");
    els.transferTagsList.appendChild(empty);
    return;
  }

  for (const tag of matchingTags) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "transfer-tag-chip" + (transferState.selectedTagIds.has(tag.id) ? " selected" : "");
    btn.textContent = tag.name || tag.id;
    btn.addEventListener("click", () => {
      if (transferState.selectedTagIds.has(tag.id)) {
        transferState.selectedTagIds.delete(tag.id);
      } else {
        transferState.selectedTagIds.add(tag.id);
      }
      renderTransferTags();
    });
    els.transferTagsList.appendChild(btn);
  }

  for (const newName of matchingNewNames) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "transfer-tag-chip selected new-tag";
    btn.textContent = `＋ ${newName} ✕`;
    btn.addEventListener("click", () => {
      transferState.newTagNames = transferState.newTagNames.filter((n) => n !== newName);
      renderTransferTags();
    });
    els.transferTagsList.appendChild(btn);
  }

  if (rawQuery && !hasExactMatch) {
    const createBtn = document.createElement("button");
    createBtn.type = "button";
    createBtn.className = "transfer-tag-chip new-tag";
    createBtn.textContent = t("transfer.createTagChip", { name: rawQuery });
    createBtn.addEventListener("click", () => {
      addNewTransferTagFromInput();
    });
    els.transferTagsList.appendChild(createBtn);
  }
}

function addNewTransferTagFromInput() {
  if (!els.transferNewTagInput) return;
  const raw = els.transferNewTagInput.value.trim();
  if (!raw) return;
  const existing = transferState.tags.find((tg) => (tg.name || "").trim().toLowerCase() === raw.toLowerCase());
  if (existing) {
    transferState.selectedTagIds.add(existing.id);
  } else if (!transferState.newTagNames.some((n) => n.toLowerCase() === raw.toLowerCase())) {
    transferState.newTagNames.push(raw);
  }
  els.transferNewTagInput.value = "";
  renderTransferTags();
}

async function loadTransferBrainMetadata(brainId) {
  transferState.selectedBrainId = brainId;
  transferState.targets = [];
  transferState.types = [];
  transferState.tags = [];
  transferState.selectedTagIds = new Set();
  transferState.newTagNames = [];
  if (els.transferTargetSearchResults) {
    els.transferTargetSearchResults.classList.add("hidden");
    els.transferTargetSearchResults.innerHTML = "";
  }
  if (els.transferTargetSearchInput) els.transferTargetSearchInput.value = "";

  if (!brainId) {
    renderTransferTargets();
    renderTransferTags();
    return;
  }

  const brainInfo = transferState.brains.find((b) => b.id === brainId);
  const homeId = brainInfo?.homeThoughtId || "";
  const qs = homeId ? `?homeThoughtId=${encodeURIComponent(homeId)}` : "";

  try {
    const meta = await apiRequest(`/api/brains/${encodeURIComponent(brainId)}/metadata${qs}`);
    const targets = [];
    const seen = new Set();

    // 1. Active Thought from Local Desktop AppState (if open in a tab)
    const tabs = transferState.appState?.tabs || [];
    const matchingTab = tabs.find((tb) => tb.brainId === brainId && tb.activeThoughtId);
    if (matchingTab) {
      targets.push({
        id: matchingTab.activeThoughtId,
        name: matchingTab.activeThoughtName || "Active Thought",
        source: "active",
      });
      seen.add(matchingTab.activeThoughtId);
    } else if (
      transferState.appState?.currentBrainId === brainId &&
      transferState.appState?.activeThoughtId
    ) {
      targets.push({
        id: transferState.appState.activeThoughtId,
        name: transferState.appState.activeThoughtName || "Active Thought",
        source: "active",
      });
      seen.add(transferState.appState.activeThoughtId);
    }

    // 2. Pinned Thoughts
    for (const pin of meta.pins || []) {
      if (!pin?.id || seen.has(pin.id)) continue;
      targets.push({ id: pin.id, name: pin.name || pin.id, source: "pin" });
      seen.add(pin.id);
    }

    // 3. Home Thought
    if (homeId && !seen.has(homeId)) {
      targets.push({
        id: homeId,
        name: meta.homeThought?.name || "Home",
        source: "home",
      });
      seen.add(homeId);
    }

    transferState.targets = targets;
    transferState.types = (meta.types || []).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    transferState.tags = (meta.tags || []).sort((a, b) => (a.name || "").localeCompare(b.name || ""));

    renderTransferTargets();

    if (els.transferTypeSelect) {
      els.transferTypeSelect.innerHTML = "";
      const noneOpt = document.createElement("option");
      noneOpt.value = "";
      noneOpt.textContent = t("transfer.typeNone");
      els.transferTypeSelect.appendChild(noneOpt);
      for (const tp of transferState.types) {
        const opt = document.createElement("option");
        opt.value = tp.id;
        opt.textContent = tp.name || tp.id;
        els.transferTypeSelect.appendChild(opt);
      }
    }
    if (els.transferNewTypeInput) els.transferNewTypeInput.value = "";
    renderTransferTags();
  } catch (err) {
    setTransferStatus(err.message, true);
  }
}

async function openTransferModal(card) {
  if (!els.transferModal || !card) return;
  transferState.card = card;
  transferState.submitting = false;

  els.transferNameInput.value = deriveThoughtNameFromCard(card);
  els.transferLabelInput.value = "";
  if (els.transferNewTypeInput) els.transferNewTypeInput.value = "";
  if (els.transferNewTagInput) els.transferNewTagInput.value = "";
  if (els.transferTargetSearchInput) els.transferTargetSearchInput.value = "";
  if (els.transferTargetSearchResults) {
    els.transferTargetSearchResults.classList.add("hidden");
    els.transferTargetSearchResults.innerHTML = "";
  }

  // Restore saved preferences
  try {
    const savedRel = localStorage.getItem("fiveq_transfer_relation");
    if (savedRel && ["0", "1", "2", "3", "4"].includes(savedRel)) {
      els.transferRelationSelect.value = savedRel;
    } else {
      els.transferRelationSelect.value = "1";
    }
    const savedDel = localStorage.getItem("fiveq_transfer_delete_after");
    els.transferDeleteAfterCheck.checked = savedDel === null ? true : savedDel === "1";
    const savedAct = localStorage.getItem("fiveq_transfer_activate_after");
    els.transferActivateAfterCheck.checked = savedAct === null ? true : savedAct === "1";
  } catch (_) {}

  updateTransferTargetVisibility();

  // Build summary line
  const parts = [];
  if ((card.markdown || "").trim()) parts.push(t("transfer.summaryNote"));
  const linkCount = (card.links || []).length;
  if (linkCount > 0) parts.push(t("transfer.summaryLinks", { count: linkCount }));
  const fileCount = (card.files || []).length + (card.attachedImages || []).length + (card.otherFiles || []).length;
  const uniqueFileCount = (card.files || []).length || ((card.attachedImages || []).length + (card.otherFiles || []).length);
  if (uniqueFileCount > 0) parts.push(t("transfer.summaryFiles", { count: uniqueFileCount }));
  els.transferSummaryLine.textContent = parts.length ? `${t("transfer.summaryPrefix")}${parts.join(" · ")}` : "";

  els.submitTransferBtn.disabled = false;
  setBrainIconLabel(els.submitTransferBtn, t("transfer.submitBtn"));
  setTransferStatus(t("transfer.loadingBrains"), false);
  els.transferModal.classList.remove("hidden");
  setTimeout(() => {
    els.transferNameInput.focus();
    els.transferNameInput.select();
  }, 40);

  try {
    const data = await apiRequest("/api/brains");
    transferState.brains = (data.brains || []).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    transferState.appState = data.appState || null;
    transferState.isLocal = Boolean(data.isLocal);

    if (els.transferActivateAfterWrap) {
      els.transferActivateAfterWrap.classList.toggle("hidden", !transferState.isLocal);
    }

    els.transferBrainSelect.innerHTML = "";
    if (!transferState.brains.length) {
      setTransferStatus(t("transfer.noBrains"), true);
      return;
    }
    setTransferStatus("");

    for (const b of transferState.brains) {
      const opt = document.createElement("option");
      opt.value = b.id;
      opt.textContent = b.name || b.id;
      els.transferBrainSelect.appendChild(opt);
    }

    let preferredBrain = "";
    try {
      preferredBrain = localStorage.getItem("fiveq_transfer_brain_id") || "";
    } catch (_) {}
    if (!preferredBrain || !transferState.brains.some((b) => b.id === preferredBrain)) {
      if (
        transferState.appState?.currentBrainId &&
        transferState.brains.some((b) => b.id === transferState.appState.currentBrainId)
      ) {
        preferredBrain = transferState.appState.currentBrainId;
      } else {
        preferredBrain = transferState.brains[0].id;
      }
    }

    els.transferBrainSelect.value = preferredBrain;
    await loadTransferBrainMetadata(preferredBrain);
  } catch (err) {
    setTransferStatus(err.message, true);
  }
}

function closeTransferModal() {
  if (!els.transferModal) return;
  els.transferModal.classList.add("hidden");
  transferState.card = null;
  clearTimeout(transferState.searchTimer);
}

if (els.closeTransferBtn) {
  els.closeTransferBtn.addEventListener("click", closeTransferModal);
}
if (els.cancelTransferBtn) {
  els.cancelTransferBtn.addEventListener("click", closeTransferModal);
}
if (els.transferModal) {
  els.transferModal.addEventListener("click", (e) => {
    if (e.target === els.transferModal) closeTransferModal();
  });
}
if (els.transferBrainSelect) {
  els.transferBrainSelect.addEventListener("change", () => {
    const bid = els.transferBrainSelect.value;
    try {
      localStorage.setItem("fiveq_transfer_brain_id", bid);
    } catch (_) {}
    loadTransferBrainMetadata(bid);
  });
}
if (els.transferRelationSelect) {
  els.transferRelationSelect.addEventListener("change", () => {
    try {
      localStorage.setItem("fiveq_transfer_relation", els.transferRelationSelect.value);
    } catch (_) {}
    updateTransferTargetVisibility();
  });
}
if (els.transferDeleteAfterCheck) {
  els.transferDeleteAfterCheck.addEventListener("change", () => {
    try {
      localStorage.setItem("fiveq_transfer_delete_after", els.transferDeleteAfterCheck.checked ? "1" : "0");
    } catch (_) {}
  });
}
if (els.transferActivateAfterCheck) {
  els.transferActivateAfterCheck.addEventListener("change", () => {
    try {
      localStorage.setItem("fiveq_transfer_activate_after", els.transferActivateAfterCheck.checked ? "1" : "0");
    } catch (_) {}
  });
}
if (els.transferAddTagBtn) {
  els.transferAddTagBtn.addEventListener("click", addNewTransferTagFromInput);
}
if (els.transferNewTagInput) {
  els.transferNewTagInput.addEventListener("input", () => {
    renderTransferTags();
  });
  els.transferNewTagInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addNewTransferTagFromInput();
    }
  });
}
if (els.transferTargetSearchInput) {
  els.transferTargetSearchInput.addEventListener("input", () => {
    clearTimeout(transferState.searchTimer);
    const q = els.transferTargetSearchInput.value.trim();
    if (q.length < 2 || !transferState.selectedBrainId) {
      els.transferTargetSearchResults.classList.add("hidden");
      els.transferTargetSearchResults.innerHTML = "";
      return;
    }
    els.transferTargetSearchResults.innerHTML = `<div class="transfer-search-empty">${escapeHtml(t("transfer.searching"))}</div>`;
    els.transferTargetSearchResults.classList.remove("hidden");

    transferState.searchTimer = setTimeout(async () => {
      try {
        const res = await apiRequest(
          `/api/brains/${encodeURIComponent(transferState.selectedBrainId)}/search?q=${encodeURIComponent(q)}`
        );
        const items = res.results || [];
        els.transferTargetSearchResults.innerHTML = "";
        if (!items.length) {
          els.transferTargetSearchResults.innerHTML = `<div class="transfer-search-empty">${escapeHtml(t("transfer.noSearchResults"))}</div>`;
          return;
        }
        for (const item of items) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "transfer-search-item";
          const nameSpan = document.createElement("span");
          nameSpan.textContent = item.name || item.id;
          btn.appendChild(nameSpan);
          if (item.label) {
            const lblSpan = document.createElement("span");
            lblSpan.className = "transfer-search-item-label";
            lblSpan.textContent = item.label;
            btn.appendChild(lblSpan);
          }
          btn.addEventListener("click", () => {
            if (!transferState.targets.some((tItem) => tItem.id === item.id)) {
              transferState.targets.unshift({ id: item.id, name: item.name || item.id, source: "search" });
              renderTransferTargets();
            }
            els.transferTargetSelect.value = item.id;
            els.transferTargetSearchInput.value = "";
            els.transferTargetSearchResults.classList.add("hidden");
          });
          els.transferTargetSearchResults.appendChild(btn);
        }
      } catch (err) {
        els.transferTargetSearchResults.innerHTML = `<div class="transfer-search-empty">${escapeHtml(err.message)}</div>`;
      }
    }, 260);
  });
}
if (els.transferForm) {
  els.transferForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (transferState.submitting || !transferState.card) return;

    const name = els.transferNameInput.value.trim();
    const brainId = els.transferBrainSelect.value;
    const relation = parseInt(els.transferRelationSelect.value, 10);
    const targetThoughtId = relation === 0 ? "" : els.transferTargetSelect.value;

    if (!name) {
      setTransferStatus(t("transfer.errorNoName"), true);
      els.transferNameInput.focus();
      return;
    }
    if (!brainId) {
      setTransferStatus(t("transfer.errorNoBrain"), true);
      return;
    }
    if (relation !== 0 && !targetThoughtId) {
      setTransferStatus(t("transfer.errorNoTarget"), true);
      return;
    }

    if (els.transferNewTagInput && els.transferNewTagInput.value.trim()) {
      addNewTransferTagFromInput();
    }

    transferState.submitting = true;
    els.submitTransferBtn.disabled = true;
    els.submitTransferBtn.textContent = t("transfer.submitting");
    setTransferStatus("");

    try {
      const payload = {
        quickThoughtId: transferState.card.id,
        brainId,
        targetThoughtId: targetThoughtId || null,
        relation,
        name,
        label: els.transferLabelInput.value.trim(),
        typeId: els.transferTypeSelect.value || null,
        newTypeName: els.transferNewTypeInput.value.trim() || null,
        tagIds: Array.from(transferState.selectedTagIds),
        newTagNames: transferState.newTagNames,
        deleteAfter: els.transferDeleteAfterCheck.checked,
        activateAfter: transferState.isLocal && els.transferActivateAfterCheck.checked,
      };

      const res = await apiRequest("/api/brains/transfer", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      const transferredCardId = transferState.card.id;
      closeTransferModal();
      const warnings = res.warnings || [];
      if (warnings.length > 0) {
        showToast(t("transfer.successWithWarnings", { warnings: warnings.join("; ") }), true);
      } else if (res.deletedQuickThought) {
        showToast(t("transfer.successMoved", { name: res.thoughtName || name }));
      } else {
        showToast(t("transfer.successCopied", { name: res.thoughtName || name }));
      }

      if (res.deletedQuickThought) {
        if (state.editingThoughtId === transferredCardId) {
          await closeEditorModal(true);
        }
        if (syncChannel) syncChannel.postMessage({ type: "thoughts-changed" });
        await loadThoughts(true);
      }
    } catch (err) {
      setTransferStatus(err.message, true);
    } finally {
      transferState.submitting = false;
      els.submitTransferBtn.disabled = false;
      setBrainIconLabel(els.submitTransferBtn, t("transfer.submitBtn"));
    }
  });
}
