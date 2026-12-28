/**
 * ═══════════════════════════════════════════════════════════════
 * UNIVERSITY COURSE SCHEDULER - MAIN SCRIPT
 * ═══════════════════════════════════════════════════════════════
 *
 * Data flow:
 * - Default dataset is read from data/courses.txt (portal HTML table)
 *   on EVERY page load (no cache).
 * - data/last-update.txt holds a manually-edited label shown in header.
 * - User can paste a new HTML table ("دیتای دلخواه" modal); it becomes
 *   the active dataset and the default one is disabled (greyed out).
 * - Time conflicts are blocked; >20 units shows a warning (allowed).
 */

// ═══════════════════════════════════════════════════════════════
// CONFIGURATION
// ═══════════════════════════════════════════════════════════════

const CONFIG = {
    // Footer configuration - easily editable
    FOOTER_TEXT: 'سیستم پیش‌انتخاب واحد دانشگاهی - در صورت مشاهده باگ به آدرس زیر مراجعه کنید',
    FOOTER_LINK: 'https://AmousaviNezhod.github.io/links',
    FOOTER_LINK_TEXT: 'ساخته شده توسط سید امیرحسین موسوی نژاد',

    // Data sources (read fresh on every page load)
    COURSES_FILE: 'data/courses.txt',
    FALLBACK_COURSES_FILE: 'example.txt',
    LAST_UPDATE_FILE: 'data/last-update.txt',
    PRICES_FILE: 'data/couresPrice.html',

    // LocalStorage keys
    STORAGE_KEY: 'university_scheduler_selected_courses',
    CUSTOM_DATA_KEY: 'university_scheduler_custom_data',
    DEGREE_KEY: 'university_scheduler_degree',
    PRICES_KEY: 'university_scheduler_prices',
    SCHEDULES_KEY: 'university_scheduler_schedules',
    VALIDATIONS_KEY: 'university_scheduler_validation_overrides',
    FUTURE_VALIDATIONS_KEY: 'university_scheduler_future_validations',

    // Schedule settings
    DAYS: ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه'],
    HOURS: Array.from({ length: 14 }, (_, i) => i + 7), // 7 to 20

    // Units
    MAX_UNITS: 20,

    // Multi-schedule tabs
    MAX_SCHEDULES: 5,

    // Search settings
    INITIAL_COURSE_COUNT: 10,

    // Course identity palette: each course gets its own hue so blocks,
    // panel cards and list rows are instantly tell-apart. Colors are tuned
    // to sit comfortably on BOTH dark (#0a0a0a) and light (#f5f5f5) gray UI,
    // with dark ink (#0a0a0a) on top of the chip.
    PALETTE: [
        '#f5a623', '#5b8def', '#40c4aa', '#e05c8a', '#9b7bf3',
        '#67b6f0', '#e3b341', '#6fc26f', '#e0785c', '#c288e0',
        '#4fb8c9', '#d98f3e'
    ],

    // Toast duration
    TOAST_DURATION: 2000,
    TOAST_WARNING_DURATION: 5000 // warnings stay longer — user must read them
};

// ═══════════════════════════════════════════════════════════════
// STATE MANAGEMENT
// ═══════════════════════════════════════════════════════════════

/**
 * Validation overrides — which built-in rules the user has switched off.
 * true = rule enforced (default); false = rule bypassed.
 * Stored PER SCHEDULE TAB (in each tab entry) + persisted to VALIDATIONS_KEY.
 */
const DEFAULT_VALIDATIONS = Object.freeze({
    capacity: true,    // Block courses whose capacity is full
    duplicate: true,   // Block taking the same course (code) more than once
    conflict: true,    // Calculate/block time conflicts between courses
    units: true        // Show the over-limit (>۲۰ units) warning
});

const state = {
    defaultCourses: [],     // From data/courses.txt
    customCourses: [],      // From user-pasted HTML table
    customActive: false,    // True when custom dataset is active
    selectedCourses: [],    // Selected course IDs (code-group) of the ACTIVE schedule
    pendingConflict: null,  // {courseId, conflicts, conflictIds, replaceIds} while the conflict modal is open
    schedules: [],          // [{ id, name, courses: [] }] — one entry per tab
    activeScheduleId: '',   // Currently shown schedule tab
    overlaySchedule: null,  // { name, ids, color, source: 'tab'|'friend' } — ghost comparison layer on the table
    pendingShareValidations: null, // Validation overrides carried by a share link
    futureValidationOverrides: null, // Overrides auto-applied to newly created tabs
    history: {},            // Per-tab undo/redo stacks: { tabId: { stack: [ids[]], pointer } }
    prices: {},             // Course code -> unit price (from data/couresPrice.html)
    currentModalCourse: null,
    currentHours: CONFIG.HOURS, // Hours currently rendered on grid
    // Courses intentionally KEPT in tabs although the active dataset no
    // longer contains them (per tab). Each entry carries the full course
    // snapshot so rendering/validation keeps working.
    datasetExceptions: {},  // { tabId: [courseSnapshot, ...] }
    // Where each tab's courses came from: 'dataset' (default) | 'share'
    courseOrigins: {},      // { tabId: { courseId: true } }
    pendingShareInvalidIds: [], // share ids absent from BOTH datasets
    gridDays: CONFIG.DAYS,
    currentTransposed: false, // True while the fit-mode transposed grid is rendered
    unitsWarned: false,     // To avoid repeating the >20 units toast
    degree: '',             // Selected degree level (مقطع); '' = all degrees
    filters: {              // Advanced filters (shared panel + mobile)
        days: new Set(),        // Empty set = all days
        startHour: null,        // Course sessions must start >= this hour
        endHour: null,          // Course sessions must end <= this hour
        exactHour: null,        // Only courses running at this exact hour
        professor: '',          // Selected professor (dropdown)
        units: null,            // Exact unit count, or '3plus' for 3+
        group: '',              // Substring match (e.g. "40")
        hasTime: false,         // Only courses with fixed class time
        onlyAvailable: false,   // Only courses with free capacity
        onlyFull: false,        // Only courses whose capacity is full
        timeMode: 'range',      // Which time pane is open: 'range' | 'exact'
        sortAsc: null           // null | 'asc' | 'desc' — sort results by name
    }
};

/** Active dataset (custom overrides default), narrowed by the degree (مقطع) choice */
function getActiveCourses() {
    const all = state.customActive ? state.customCourses : state.defaultCourses;
    return state.degree ? all.filter(c => c.degree === state.degree) : all;
}

/** Courses listed in pickers: only the active dataset (custom fully replaces default) */
function getListCourses() {
    return getActiveCourses();
}

/** Distinct degree levels present in the full (unfiltered) dataset */
function getDegreeOptions() {
    const all = state.customActive ? state.customCourses : state.defaultCourses;
    const set = new Set();
    all.forEach(c => { if (c.degree) set.add(c.degree); });
    return [...set].sort((a, b) => a.localeCompare(b, 'fa'));
}

/**
 * Degree select in the freshness modal: refill options from the dataset and
 * restore the saved choice (kept only if still present in the data).
 */
function populateDegreeSelect() {
    const select = elements.degreeSelect;
    if (!select) return;
    const current = state.degree;
    select.innerHTML = '<option value="">همه مقاطع</option>' +
        getDegreeOptions().map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
    select.value = getDegreeOptions().includes(current) ? current : '';
    state.degree = select.value;
    saveDegree(select.value);
}

function saveDegree(degree) {
    try {
        if (degree) localStorage.setItem(CONFIG.DEGREE_KEY, degree);
        else localStorage.removeItem(CONFIG.DEGREE_KEY);
    } catch (error) {
        console.error('Error saving degree:', error);
    }
}

function loadSavedDegree() {
    try {
        return localStorage.getItem(CONFIG.DEGREE_KEY) || '';
    } catch (error) {
        return '';
    }
}

/** Active tab's validation overrides (never null) */
function getValidationOverrides() {
    const tab = getActiveSchedule();
    if (!tab) return { ...DEFAULT_VALIDATIONS };
    const v = tab.validationOverrides;
    return { ...DEFAULT_VALIDATIONS, ...(v && typeof v === 'object' ? v : {}) };
}

/** Is a rule currently enforced on the active tab? */
function isValidationEnabled(key) {
    return getValidationOverrides()[key] !== false;
}

/** Number of rules the active tab has switched off (tab chip badge) */
function countDisabledValidations(tab = null) {
    const source = tab || getActiveSchedule();
    if (!source || !source.validationOverrides) return 0;
    return Object.values(source.validationOverrides).filter(v => v === false).length;
}

/** Apply `patch` to the active tab's overrides, persist and refresh the UI
 *  (course cards must re-render so e.g. full courses become pickable LIVE) */
function setValidationOverrides(patch) {
    const tab = getActiveSchedule();
    if (!tab) return;
    tab.validationOverrides = { ...getValidationOverrides(), ...patch };
    saveSchedules();
    updateUnitsFlag();
    renderScheduleTabs();
    refreshLists();
}

/** Reset the active tab's overrides back to all-on */
function resetValidationOverrides() {
    const tab = getActiveSchedule();
    if (!tab) return;
    delete tab.validationOverrides;
    saveSchedules();
    updateUnitsFlag();
    renderScheduleTabs();
    refreshLists();
}

/** Copy `overrides` onto a target tab (share link / bulk apply), defaulting to active */
function applyValidationsToTab(tabId, overrides) {
    const tab = state.schedules.find(t => t.id === tabId);
    if (!tab) return;
    if (!overrides || Object.keys(overrides).length === 0) {
        delete tab.validationOverrides;
    } else {
        tab.validationOverrides = { ...DEFAULT_VALIDATIONS, ...overrides };
    }
    saveSchedules();
    if (tab.id === state.activeScheduleId) {
        updateUnitsFlag();
        renderScheduleTabs();
        refreshLists();
    }
}

/** Load the persisted overrides map { tabId: {...} } (or null) */
function loadValidationOverrides() {
    try {
        const raw = localStorage.getItem(CONFIG.VALIDATIONS_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object') ? parsed : null;
    } catch (error) {
        console.error('Error loading validation overrides:', error);
        return null;
    }
}

/** Persist the overrides map { tabId: {...} } */
function saveValidationOverrides() {
    try {
        const map = {};
        state.schedules.forEach(tab => {
            if (tab.validationOverrides) map[tab.id] = tab.validationOverrides;
        });
        localStorage.setItem(CONFIG.VALIDATIONS_KEY, JSON.stringify(map));
    } catch (error) {
        console.error('Error saving validation overrides:', error);
    }
}

/** Is a course selectable? Capacity-full courses are locked (unless already selected) */
function isSelectable(course) {
    if (isValidationEnabled('capacity') && !isCapacityAvailable(course)) return false;
    if (course.isException) return true; // kept exception rows are always valid
    return state.customActive
        ? findCourseById(getCourseId(course)) === course
        : true;
}

/** True when the course still has free seats (or capacity is unknown/0-capped custom rows) */
function isCapacityAvailable(course) {
    if (!course) return true;
    // capacity 0 = ظرفیت نامشخص (e.g. کاراموزی/پروژه) — treat as available
    if (course.capacity === 0) return true;
    return course.registered < course.capacity;
}

// ═══════════════════════════════════════════════════════════════
// DOM ELEMENTS
// ═══════════════════════════════════════════════════════════════

const elements = {
    // Header / last update
    dataUpdate: document.getElementById('dataUpdate'),
    lastUpdateValue: document.getElementById('lastUpdateValue'),

    // Custom-data active banner

    // Mobile search
    searchSection: document.getElementById('searchSection'),
    searchInput: document.getElementById('searchInput'),
    searchClear: document.getElementById('searchClear'),
    searchResults: document.getElementById('searchResults'),
    resultsCount: document.getElementById('resultsCount'),
    resultsList: document.getElementById('resultsList'),

    // Desktop panel
    panelSearch: document.getElementById('panelSearch'),
    panelSearchClear: document.getElementById('panelSearchClear'),
    panelList: document.getElementById('panelList'),
    panelCount: document.getElementById('panelCount'),

    // Summary
    selectedCount: document.getElementById('selectedCount'),
    totalUnits: document.getElementById('totalUnits'),
    limitUnits: document.getElementById('limitUnits'),

    // Units warning flag
    unitsFlag: document.getElementById('unitsFlag'),
    unitsFlagText: document.getElementById('unitsFlagText'),

    // Cost (هزینه) summary + modal
    costSummaryItem: document.getElementById('costSummaryItem'),
    totalCost: document.getElementById('totalCost'),
    btnCost: document.getElementById('btnCost'),
    btnCostM: document.getElementById('btnCostM'),
    costModal: document.getElementById('costModal'),
    costModalBody: document.getElementById('costModalBody'),
    costScriptBox: document.getElementById('costScriptBox'),
    btnCopyCostScript: document.getElementById('btnCopyCostScript'),
    closeCostModal: document.getElementById('closeCostModal'),
    btnCloseCostModal: document.getElementById('btnCloseCostModal'),

    // Controls
    btnAiPlan: document.getElementById('btnAiPlan'),
    btnViewList: document.getElementById('btnViewList'),
    btnCopyTable: document.getElementById('btnCopyTable'),
    btnExportPDF: document.getElementById('btnExportPDF'),
    btnCustomData: document.getElementById('btnCustomData'),
    btnShareLink: document.getElementById('btnShareLink'),
    btnReset: document.getElementById('btnReset'),
    btnFitTable: document.getElementById('btnFitTable'),
    btnIo: document.getElementById('btnIo'),
    btnUndo: document.getElementById('btnUndo'),
    btnRedo: document.getElementById('btnRedo'),
    btnUndoM: document.getElementById('btnUndoM'),
    btnRedoM: document.getElementById('btnRedoM'),

    // Mobile bottom action bar (phone-only mirror of the controls above)
    mobileActionBar: document.getElementById('mobileActionBar'),
    dockFab: document.getElementById('dockFab'),
    dockSheet: document.getElementById('dockSheet'),
    dockBackdrop: document.getElementById('dockBackdrop'),
    btnAiPlanM: document.getElementById('btnAiPlanM'),
    btnViewListM: document.getElementById('btnViewListM'),
    btnCustomDataM: document.getElementById('btnCustomDataM'),
    btnShareLinkM: document.getElementById('btnShareLinkM'),
    btnResetM: document.getElementById('btnResetM'),

    // Schedule
    scheduleBody: document.getElementById('scheduleBody'),
    scheduleTable: document.getElementById('scheduleTable'),
    scheduleContainer: document.getElementById('scheduleContainer'),
    scheduleTabs: document.getElementById('scheduleTabs'),

    // Theme
    themeToggle: document.getElementById('themeToggle'),

    // Footer
    footerText: document.getElementById('footerText'),
    footerLink: document.getElementById('footerLink'),

    // Course info modal
    courseModal: document.getElementById('courseModal'),
    courseModalBody: document.getElementById('courseModalBody'),
    closeCourseModal: document.getElementById('closeCourseModal'),
    btnCloseCourseModal: document.getElementById('btnCloseCourseModal'),
    btnRemoveCourse: document.getElementById('btnRemoveCourse'),

    // List modal
    listModal: document.getElementById('listModal'),
    selectedList: document.getElementById('selectedList'),
    closeListModal: document.getElementById('closeListModal'),
    btnCloseListModal: document.getElementById('btnCloseListModal'),

    // Custom data modal
    customDataModal: document.getElementById('customDataModal'),
    customDataInput: document.getElementById('customDataInput'),
    customDataStatus: document.getElementById('customDataStatus'),
    closeCustomDataModal: document.getElementById('closeCustomDataModal'),
    btnLoadCustomData: document.getElementById('btnLoadCustomData'),
    btnRestoreDefault: document.getElementById('btnRestoreDefault'),
    tabDataImport: document.getElementById('tabDataImport'),
    tabDataGuide: document.getElementById('tabDataGuide'),
    paneDataImport: document.getElementById('paneDataImport'),
    paneDataGuide: document.getElementById('paneDataGuide'),
    btnGuideVideo: document.getElementById('btnGuideVideo'),
    guideVideoWrap: document.getElementById('guideVideoWrap'),
    guideVideoFrame: document.getElementById('guideVideoFrame'),

    // Advanced filters (rendered into mobile bar + desktop drawer)
    filterDrawerBar: document.getElementById('filterDrawerBar'),

    // Mobile search modal
    searchTrigger: document.getElementById('searchTrigger'),
    scheduleSection: document.querySelector('.schedule-section'),
    summaryControls: document.querySelector('.summary-controls'),
    // Mobile courses page + header view dock + filter sheet + custom-data info
    coursesPage: document.getElementById('coursesPage'),
    viewDock: document.getElementById('viewDock'),
    viewDockIndicator: document.getElementById('viewDockIndicator'),
    viewBtnSchedule: document.getElementById('viewBtnSchedule'),
    viewBtnCourses: document.getElementById('viewBtnCourses'),
    viewDockBadge: document.getElementById('viewDockBadge'),
    btnOpenFilters: document.getElementById('btnOpenFilters'),
    filtersModal: document.getElementById('filtersModal'),
    closeFiltersModal: document.getElementById('closeFiltersModal'),
    filtersModalBody: document.getElementById('filtersModalBody'),
    filterBarSheet: document.getElementById('filterBarSheet'),
    btnFiltersApply: document.getElementById('btnFiltersApply'),
    btnFiltersClear: document.getElementById('btnFiltersClear'),
    customDataFlag: document.getElementById('customDataFlag'),
    customDataInfoModal: document.getElementById('customDataInfoModal'),
    closeCustomDataInfo: document.getElementById('closeCustomDataInfo'),
    cdiDesc: document.getElementById('cdiDesc'),
    btnCdiClose: document.getElementById('btnCdiClose'),
    btnCdiRestoreDefault: document.getElementById('btnCdiRestoreDefault'),

    // Desktop filter drawer
    panelFilterToggle: document.getElementById('panelFilterToggle'),
    panelFilterBadge: document.getElementById('panelFilterBadge'),
    filterDrawer: document.getElementById('filterDrawer'),
    filterDrawerClose: document.getElementById('filterDrawerClose'),

    // Conflict modal
    conflictModal: document.getElementById('conflictModal'),
    conflictMessage: document.getElementById('conflictMessage'),
    conflictGroups: document.getElementById('conflictGroups'),
    conflictNote: document.getElementById('conflictNote'),
    btnForceAddConflict: document.getElementById('btnForceAddConflict'),
    closeConflictModal: document.getElementById('closeConflictModal'),
    btnCloseConflictModal: document.getElementById('btnCloseConflictModal'),

    // Dataset report modal (گزارش تطبیق دیتا)
    datasetReportModal: document.getElementById('datasetReportModal'),
    datasetReportTitle: document.getElementById('datasetReportTitle'),
    datasetReportBody: document.getElementById('datasetReportBody'),
    btnDatasetReportApply: document.getElementById('btnDatasetReportApply'),
    btnDatasetReportCancel: document.getElementById('btnDatasetReportCancel'),
    closeDatasetReport: document.getElementById('closeDatasetReport'),

    // Validation settings modal (تنظیمات ولیدیشن)
    btnValidations: document.getElementById('btnValidations'),
    btnValidationsM: document.getElementById('btnValidationsM'),
    validationModal: document.getElementById('validationModal'),
    validationModalTitle: document.getElementById('validationModalTitle'),
    validationRulesList: document.getElementById('validationRulesList'),
    validationApplyList: document.getElementById('validationApplyList'),
    validationSummary: document.getElementById('validationSummary'),
    btnValidationsApply: document.getElementById('btnValidationsApply'),
    btnValidationsReset: document.getElementById('btnValidationsReset'),
    btnValidationsClose: document.getElementById('btnValidationsClose'),

    // Share-link landing modal
    shareLandingModal: document.getElementById('shareLandingModal'),
    shareLandingMessage: document.getElementById('shareLandingMessage'),
    shareDestinationList: document.getElementById('shareDestinationList'),
    shareKeepSection: document.getElementById('shareKeepSection'),
    shareKeepTitle: document.getElementById('shareKeepTitle'),
    shareKeepList: document.getElementById('shareKeepList'),
    shareKeepAll: document.getElementById('shareKeepAll'),
    shareKeepNone: document.getElementById('shareKeepNone'),
    closeShareLanding: document.getElementById('closeShareLanding'),
    btnApplyShareLanding: document.getElementById('btnApplyShareLanding'),
    btnDismissShareLanding: document.getElementById('btnDismissShareLanding'),
    landingShareLink: document.getElementById('landingShareLink'),
    landingExportPDF: document.getElementById('landingExportPDF'),
    landingCopyText: document.getElementById('landingCopyText'),
    landingExportJson: document.getElementById('landingExportJson'),

    // Data-freshness notice (page-load modal)
    freshnessModal: document.getElementById('freshnessModal'),
    closeFreshnessModal: document.getElementById('closeFreshnessModal'),
    btnCloseFreshness: document.getElementById('btnCloseFreshness'),
    btnOpenCustomDataFreshness: document.getElementById('btnOpenCustomDataFreshness'),
    freshnessLastUpdate: document.getElementById('freshnessLastUpdate'),
    degreeSelect: document.getElementById('degreeSelect'),

    // Import/Export modal (ورود و خروجی برنامه)
    ioModal: document.getElementById('ioModal'),
    closeIoModal: document.getElementById('closeIoModal'),
    tabIoExport: document.getElementById('tabIoExport'),
    tabIoImport: document.getElementById('tabIoImport'),
    paneIoExport: document.getElementById('paneIoExport'),
    paneIoImport: document.getElementById('paneIoImport'),
    ioExportBox: document.getElementById('ioExportBox'),
    btnIoCopy: document.getElementById('btnIoCopy'),
    btnIoDownload: document.getElementById('btnIoDownload'),
    ioFileInput: document.getElementById('ioFileInput'),
    ioPasteBox: document.getElementById('ioPasteBox'),
    btnIoValidate: document.getElementById('btnIoValidate'),
    ioPreview: document.getElementById('ioPreview'),
    ioImportFooter: document.getElementById('ioImportFooter'),
    ioModeRow: document.getElementById('ioModeRow'),
    ioModeAdd: document.getElementById('ioModeAdd'),
    ioModeReplace: document.getElementById('ioModeReplace'),
    btnIoApply: document.getElementById('btnIoApply'),

    // AI planner modal (برنامه‌ریزی با هوش مصنوعی)
    aiPlanModal: document.getElementById('aiPlanModal'),
    compareModal: document.getElementById('compareModal'),
    compareGrid: document.getElementById('compareGrid'),
    syncModal: document.getElementById('syncModal'),
    syncInput: document.getElementById('syncInput'),
    syncResult: document.getElementById('syncResult'),
    exportsModal: document.getElementById('exportsModal'),
    overlayModal: document.getElementById('overlayModal'),
    overlayPickerList: document.getElementById('overlayPickerList'),
    overlayLegend: document.getElementById('overlayLegend'),
    overlayLegendName: document.getElementById('overlayLegendName'),
    closeAiPlanModal: document.getElementById('closeAiPlanModal'),
    btnCloseAiPlanFooter: document.getElementById('btnCloseAiPlanFooter'),
    aiPassedSearch: document.getElementById('aiPassedSearch'),
    aiPassedResults: document.getElementById('aiPassedResults'),
    aiPassedChips: document.getElementById('aiPassedChips'),
    aiPrereqToggle: document.getElementById('aiPrereqToggle'),
    aiPrereqNote: document.getElementById('aiPrereqNote'),
    aiPriorities: document.getElementById('aiPriorities'),
    aiMinUnits: document.getElementById('aiMinUnits'),
    aiMaxUnits: document.getElementById('aiMaxUnits'),
    aiPlanCount: document.getElementById('aiPlanCount'),
    aiPromptBox: document.getElementById('aiPromptBox'),
    btnAiCopyPrompt: document.getElementById('btnAiCopyPrompt'),

    // Toast
    toastContainer: document.getElementById('toastContainer')
};

// ═══════════════════════════════════════════════════════════════
// UTILITY FUNCTIONS
// ═══════════════════════════════════════════════════════════════

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// ── Shared perf helpers ────────────────────────────────────────
/** Trailing debounce (default 120ms): fires once after the burst ends */
function debounceFn(fn, wait = 120) {
    let t = null;
    const wrapped = (...args) => {
        clearTimeout(t);
        t = setTimeout(() => { t = null; fn(...args); }, wait);
    };
    wrapped.cancel = () => { clearTimeout(t); t = null; };
    return wrapped;
}

/** Coalesce bursts (resize/scroll) into one call per animation frame */
function rafThrottle(fn) {
    let queued = false, lastArgs = null;
    return (...args) => {
        lastArgs = args;
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            fn(...lastArgs);
        });
    };
}

/** Parse "10:30" -> 10.5 */
function parseTime(timeStr) {
    const [hours, minutes = 0] = timeStr.split(':').map(Number);
    return hours + (minutes / 60);
}

/** Minutes since midnight -> "HH:MM" */
function minutesToTime(totalMinutes) {
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${h}:${m.toString().padStart(2, '0')}`;
}

/** Check if two time ranges overlap */
function hasTimeOverlap(start1, end1, start2, end2) {
    const s1 = parseTime(start1), e1 = parseTime(end1);
    const s2 = parseTime(start2), e2 = parseTime(end2);
    return s1 < e2 && s2 < e1;
}

/**
 * Two overlapping sessions conflict only when they occupy the SAME week
 * parity. A weekly session occupies both parities; a biweekly one occupies
 * just its own (زوج/فرد) — so "مباحث ویژه (زوج)" and "چندرسانه‌ای (فرد)"
 * can share شنبه 14-16 without clashing.
 */
function slotsConflict(slot1, slot2) {
    if (slot1.day !== slot2.day) return false;
    if (!hasTimeOverlap(slot1.start, slot1.end, slot2.start, slot2.end)) return false;
    const p1 = slot1.cadence === 'biweekly' ? (slot1.parity || 'both') : 'both';
    const p2 = slot2.cadence === 'biweekly' ? (slot2.parity || 'both') : 'both';
    // 'both' overlaps everything; even+odd never meet
    if (p1 === 'both' || p2 === 'both') return true;
    return p1 === p2;
}

/** Check if two courses have schedule conflicts */
function checkConflict(course1, course2) {
    for (const slot1 of course1.schedule) {
        for (const slot2 of course2.schedule) {
            if (slotsConflict(slot1, slot2)) {
                return {
                    hasConflict: true,
                    day: slot1.day,
                    time1: `${slot1.start}-${slot1.end}`,
                    time2: `${slot2.start}-${slot2.end}`
                };
            }
        }
    }
    return { hasConflict: false };
}

/**
 * EVERY slot-vs-slot clash between `course` and the courses already in the
 * program — one entry per clashing pair, so a two-session course reports all
 * of its clashes (شنبه AND یکشنبه) instead of only the first one.
 *
 * Each entry: { other, day, newSlot (درس جدید), oldSlot (از قبل در برنامه) }
 */
function collectConflicts(course, againstCourses) {
    const conflicts = [];
    const courseId = getCourseId(course);
    (againstCourses || []).forEach(other => {
        if (!other || getCourseId(other) === courseId) return;
        const newSlots = course.schedule || [];
        const oldSlots = other.schedule || [];
        newSlots.forEach(newSlot => {
            oldSlots.forEach(oldSlot => {
                if (!slotsConflict(newSlot, oldSlot)) return;
                conflicts.push({ other, day: newSlot.day, newSlot, oldSlot });
            });
        });
    });
    return conflicts;
}

/** Group conflict pairs by the already-selected course they clash with */
function groupConflicts(conflicts) {
    const groups = [];
    const index = new Map();
    (conflicts || []).forEach(cf => {
        const id = getCourseId(cf.other);
        if (!index.has(id)) {
            const group = { id, course: cf.other, pairs: [] };
            index.set(id, group);
            groups.push(group);
        }
        index.get(id).pairs.push(cf);
    });
    return groups;
}

/** Unique ids of the courses blocking `conflicts`, in first-seen order */
function blockedCourseIds(conflicts) {
    const ids = [];
    const seen = new Set();
    (conflicts || []).forEach(cf => {
        const id = getCourseId(cf.other);
        if (seen.has(id)) return;
        seen.add(id);
        ids.push(id);
    });
    return ids;
}

/** "شنبه ۱۰:۳۰-۱۲:۰۰ (فرد)" — one readable class slot */
function formatSlotLabel(slot) {
    if (!slot) return '';
    const parity = slotParityLabel(slot);
    const range = `${toPersianTime(slot.start)}-${toPersianTime(slot.end)}`;
    return `${slot.day} ${range}${parity ? ` (${parity})` : ''}`;
}

/** Persian label for a slot's week parity (زوج/فرد) — null when none */
function slotParityLabel(slot) {
    if (!slot || slot.cadence !== 'biweekly') return null;
    if (slot.parity === 'even') return 'زوج';
    if (slot.parity === 'odd') return 'فرد';
    return null;
}

/** Unique course ID: code-group */
function getCourseId(course) {
    return `${course.code}-${course.group}`;
}

// O(1) lookup indexes, rebuilt only when the underlying dataset changes
// (NOT on every call — the old linear .find() ran inside hot loops).
let courseIndexById = new Map();     // active dataset (custom or default)
let indexedCourses = null;

function rebuildCourseIndex() {
    // Degree limits the catalogue only. A saved plan can span several degrees.
    const courses = state.customActive ? state.customCourses : state.defaultCourses;
    if (indexedCourses === courses) return;
    courseIndexById = new Map(courses.map(c => [getCourseId(c), c]));
    indexedCourses = courses;
}

function findCourseById(courseId) {
    rebuildCourseIndex();
    const hit = courseIndexById.get(courseId);
    if (hit) return hit;
    // Fall back to the active tab's kept exceptions (old-dataset courses)
    const tabId = state.activeScheduleId;
    if (tabId) {
        const ex = getTabExceptions(tabId).find(c => getCourseId(c) === courseId);
        if (ex) return { ...ex, isException: true };
    }
    // Snapshots carried by a pending share link (landing modal not applied yet)
    if (pendingShareSnapshots && pendingShareSnapshots[courseId]) {
        return { ...pendingShareSnapshots[courseId] };
    }
    return null;
}

/** Resolve an id inside a SPECIFIC tab (dataset first, then its exceptions) */
function findCourseInTabById(tabId, courseId) {
    const active = state.customActive
        ? state.customCourses.find(c => getCourseId(c) === courseId)
        : state.defaultCourses.find(c => getCourseId(c) === courseId);
    if (active) return active;
    const ex = getTabExceptions(tabId).find(c => getCourseId(c) === courseId);
    return ex ? { ...ex, isException: true } : null;
}

function findInListCourses(courseId) {
    return getListCourses().find(c => getCourseId(c) === courseId);
}

// ── Dataset exceptions: courses kept from an older dataset ──
// These are NOT in the active dataset anymore but the user chose to
// keep them in a tab. They render, validate and export like any course.

/** Snapshot a course object for the exceptions store */
function snapshotCourse(course) {
    return { ...course, schedule: course.schedule.map(sl => ({ ...sl })) };
}

/** Get the exception course list of one tab */
function getTabExceptions(tabId) {
    return state.datasetExceptions[tabId] || [];
}

/** Persist exceptions + origins next to the schedules */
function saveDatasetMeta() {
    try {
        localStorage.setItem('unisel_dataset_exceptions', JSON.stringify(state.datasetExceptions));
        localStorage.setItem('unisel_course_origins', JSON.stringify(state.courseOrigins));
    } catch (e) { console.error('Error saving dataset meta:', e); }
}

/** Load persisted exceptions + origins */
function loadDatasetMeta() {
    try {
        const ex = JSON.parse(localStorage.getItem('unisel_dataset_exceptions') || 'null');
        if (ex && typeof ex === 'object') state.datasetExceptions = ex;
        const or = JSON.parse(localStorage.getItem('unisel_course_origins') || 'null');
        if (or && typeof or === 'object') state.courseOrigins = or;
    } catch (e) { /* corrupt storage → ignore */ }
}

/** Prune exceptions whose course NOW exists in the active dataset (it healed) */
function pruneHealedExceptions(tab) {
    const ex = getTabExceptions(tab.id);
    if (!ex.length) return;
    // Check the DATASET itself — findCourseById falls back to this very tab's
    // exceptions and would otherwise mark every kept course as "healed".
    // Degree-filtered: heal only when the row is actually visible/listable.
    const healed = ex.filter(c => findInListCourses(getCourseId(c)));
    if (!healed.length) return;
    // Heal: real dataset rows replace the snapshot inside the tab's courses
    const healedIds = new Set(healed.map(c => getCourseId(c)));
    tab.courses = tab.courses.map(id => healedIds.has(id) ? id : id);
    state.datasetExceptions[tab.id] = ex.filter(c => !healedIds.has(getCourseId(c)));
    if (!state.datasetExceptions[tab.id].length) delete state.datasetExceptions[tab.id];
}

/** Deterministic gray-blue accent for exception courses (visually distinct) */
function colorForException(course) {
    const h = [...getCourseId(course)].reduce((a, ch) => a + ch.charCodeAt(0), 0);
    return '#8a94a6'; // quiet slate — clearly "not from the current dataset"
}

/** Format number with Persian digits */
function toPersianNumber(num) {
    const persianDigits = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
    return String(num).replace(/\d/g, d => persianDigits[parseInt(d)]);
}

/** Convert "10:30" to Persian digits (keeps the colon) */
function toPersianTime(timeStr) {
    return toPersianNumber(timeStr);
}

/** Units may arrive as "2.00" -> display ۲ (or ۲٫۵ for fractions) */
function formatUnits(units) {
    return toPersianNumber(Number.isInteger(units) ? units : units.toFixed(1).replace('.', '٫'));
}

// ═══════════════════════════════════════════════════════════════
// DATA LOADING & PARSING (portal HTML table format)
// ═══════════════════════════════════════════════════════════════

/**
 * Normalize Persian day names to CONFIG.DAYS spelling
 */
function normalizeDay(raw) {
    const day = raw.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c]+/g, '‌'); // spaces + ZWNJ -> ZWNJ
    if (day.includes('جمعه')) return 'جمعه';
    if (day.includes('یک')) return 'یکشنبه';
    if (day.includes('چهار')) return 'چهارشنبه';
    if (day.includes('پنج')) return 'پنجشنبه';
    if (day.includes('سه')) return 'سه‌شنبه';
    if (day.includes('دو')) return 'دوشنبه';
    return 'شنبه';
}

/**
 * Parse a single session chunk like:
 *   "شنبه ساعت 12(هر هفته به مدت 180 دقیقه در کلاس 0)"
 *   "دو شنبه ساعت 8 تا 10" / "یکشنبه ساعت 8-10" / "سه‌شنبه ساعت 10:30 به مدت 90 دقیقه"
 * Returns null when day/start/end cannot be determined (e.g. مدت 0)
 */
function parseSessionChunk(chunk) {
    if (!chunk) return null;

    chunk = faDigitsToLatin(chunk).replace(/ي/g, 'ی').replace(/ك/g, 'ک');
    const dayMatch = chunk.match(/(?:سه|یک|چهار|پنج|دو)?\s*[‌\s]?\s*شنبه|جمعه/);
    if (!dayMatch) return null;

    const rangeMatch = chunk.match(/ساعت\s*(\d{1,2})(?::(\d{2}))?\s*(?:[-–—]|تا)\s*(\d{1,2})(?::(\d{2}))?/);
    const startMatch = chunk.match(/ساعت\s*(\d{1,2})(?::(\d{2}))?/);
    const durMatch = chunk.match(/به\s*مدت\s*(\d+)\s*دقیقه/);

    let startMin = null, endMin = null;

    if (rangeMatch) {
        startMin = parseInt(rangeMatch[1], 10) * 60 + parseInt(rangeMatch[2] || 0, 10);
        endMin = parseInt(rangeMatch[3], 10) * 60 + parseInt(rangeMatch[4] || 0, 10);
    } else if (startMatch) {
        startMin = parseInt(startMatch[1], 10) * 60 + parseInt(startMatch[2] || 0, 10);
        if (durMatch) endMin = startMin + parseInt(durMatch[1], 10);
    }

    if (startMin == null || endMin == null || endMin <= startMin) return null;

    // Portal marks biweekly sessions inside the chunk:
    //   "(هفته در میان به مدت 120 دقیقه در کلاس 0) شروع زوج" — even weeks
    //   "(هفته در میان به مدت 120 دقیقه در کلاس 0) شروع فرد" — odd weeks
    const cadence = /هفته\s*در\s*میان/.test(chunk) ? 'biweekly' : 'weekly';
    const parity = /شروع\s*زوج\s*و\s*فرد/.test(chunk) ? 'both'
        : /شروع\s*زوج/.test(chunk) ? 'even'
        : /شروع\s*فرد/.test(chunk) ? 'odd' : null;

    return { day: normalizeDay(dayMatch[0]), start: minutesToTime(startMin), end: minutesToTime(endMin), cadence, parity };
}

/**
 * Extract weekly sessions from the info tooltip.
 * Portal format (one per session):
 *   "<b>جلسه اول روز:</b> شنبه ساعت 12(هر هفته به مدت 180 دقیقه در کلاس 0)"
 * Handles جلسه اول / دوم / سوم ... individually.
 * "ساعت 6 (به مدت 0 دقیقه)" => no fixed class time (project/internship)
 * Biweekly sessions carry "هفته در میان" + "شروع زوج/فرد" — kept on the slot
 * as cadence/parity so two opposite-parity courses may share the same hour.
 */
function parseScheduleFromInfo(title) {
    if (!title) return [];
    const slots = [];

    const sessionRe = /جلسه\s*[^:<]*روز\s*:?\s*<\/b>\s*([^<]+)/g;
    let m;
    while ((m = sessionRe.exec(title)) !== null) {
        const slot = parseSessionChunk(m[1]);
        if (slot) slots.push(slot);
    }

    // Fallback for plain-text formats without <b> markers
    if (!slots.length) {
        const slot = parseSessionChunk(title);
        if (slot) slots.push(slot);
    }

    return slots;
}

/**
 * Extract weekly sessions from the course-detail tooltip of a row.
 * Rows with co-professors (اساتید همکار) carry a second img[title] tooltip
 * without any جلسه info; prefer the one that actually parses.
 */
function getCourseSchedule(row) {
    const titles = Array.from(row.querySelectorAll('img[title]'))
        .map(img => img.getAttribute('title'));
    for (const title of titles) {
        const slots = parseScheduleFromInfo(title);
        if (slots.length) return slots;
    }
    // Fall back to the detail tooltip (course with no fixed class time)
    for (const title of titles) {
        if (title && title.includes('coursedetail')) return parseScheduleFromInfo(title);
    }
    return [];
}

/** Extract the degree level (مقطع) from the course-detail tooltip, e.g. "كارشناسي" */
function getCourseDegree(row) {
    for (const img of row.querySelectorAll('img[title]')) {
        const title = img.getAttribute('title') || '';
        if (!title.includes('مقطع')) continue;
        const m = title.match(/مقطع:?\s*(?:<\/b>)?\s*([^<&]+?)(?:<br|$)/);
        if (m) return m[1].replace(/&lt;br&gt;.*$/, '').trim();
    }
    return '';
}

/**
 * Parse the portal HTML table (see example.txt) into course objects
 */
function parseTableData(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const rows = doc.querySelectorAll('tr');
    const courses = [];
    const seen = new Set();

    rows.forEach(row => {
        const cells = row.querySelectorAll('td');
        if (cells.length < 5) return;

        const code = cells[1].textContent.trim();
        const group = cells[2].textContent.trim();
        const name = cells[3].textContent.trim();
        if (!code || !name) return;

        const units = parseFloat(cells[4].textContent.trim().replace(/[^\d.]/g, '')) || 0;

        // Professor cell may embed a co-professor tooltip <img>/<font> (اساتید همکار);
        // strip them so the name stays clean
        let professor = '';
        if (cells[8]) {
            const profClone = cells[8].cloneNode(true);
            profClone.querySelectorAll('img, font').forEach(el => el.remove());
            professor = profClone.textContent.replace(/\u00a0/g, ' ').trim();
        }
        professor = professor.replace(/^-\s*/, '').trim() || 'نامعلوم';

        const capacity = cells[6] ? parseInt(cells[6].textContent.trim(), 10) || 0 : 0;
        const registered = cells[5] ? parseInt(cells[5].textContent.trim(), 10) || 0 : 0;

        // Pick the course-detail tooltip, not the co-professor one (first img[title]
        // in the row may be the "اساتید همکار" tooltip inside the professor cell)
        const schedule = getCourseSchedule(row);
        const degree = getCourseDegree(row);

        const id = `${code}-${group}`;
        if (seen.has(id)) return;
        seen.add(id);

        courses.push({
            code,
            group,
            name,
            units,
            professor,
            capacity,
            registered,
            schedule,
            degree,
            color: CONFIG.PALETTE[courses.length % CONFIG.PALETTE.length]
        });
    });

    return courses;
}

/** Detect format and parse accordingly (HTML table expected) */
function parseCourses(text) {
    if (/<\s*tr[\s>]/i.test(text) || /<\s*table/i.test(text)) {
        return parseTableData(text);
    }
    return [];
}

/** Load default courses from file - fresh on every page request */
async function loadCourses() {
    const candidates = [CONFIG.COURSES_FILE, CONFIG.FALLBACK_COURSES_FILE];
    for (const url of candidates) {
        try {
            const response = await fetch(url, { cache: 'no-store' });
            if (!response.ok) continue;
            const text = await response.text();
            const courses = parseCourses(text);
            if (courses.length > 0) {
                state.defaultCourses = courses;
                invalidateCourseIndex();
                console.log(`Loaded ${courses.length} courses from ${url}`);
                return;
            }
        } catch (error) {
            console.warn(`Could not load ${url}:`, error);
        }
    }
    state.defaultCourses = [];
    invalidateCourseIndex();
    showToast('خطا در بارگذاری فایل دیتا. صفحه را از طریق وب‌سرور باز کنید (نه file://)', 'error');
}

/** Load the manually-maintained "last update" label */
async function loadLastUpdate() {
    try {
        const response = await fetch(CONFIG.LAST_UPDATE_FILE, { cache: 'no-store' });
        if (!response.ok) throw new Error('http ' + response.status);
        const text = (await response.text()).trim();
        if (text) {
            elements.lastUpdateValue.textContent = toPersianNumber(text);
            return;
        }
    } catch (error) {
        console.warn('Could not load last-update file:', error);
    }
    elements.lastUpdateValue.textContent = '—';
}

// ═══════════════════════════════════════════════════════════════
// ADVANCED FILTERS UI
// ═══════════════════════════════════════════════════════════════

const FILTER_HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

/** List of distinct professors in the active dataset (for the dropdown) */
function getProfessorOptions() {
    const names = new Set();
    getListCourses().forEach(c => {
        if (c.professor && c.professor !== 'نامعلوم') names.add(c.professor);
    });
    return [...names].sort((a, b) => a.localeCompare(b, 'fa'));
}

/** Shared fields (used by both mobile bar and desktop drawer) */
function buildFilterFieldsHtml() {
    const hourOpts = FILTER_HOURS.map(h =>
        `<option value="${h}">${toPersianNumber(h)}:۰۰</option>`
    ).join('');

    const icon = (path) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${path}</svg>`;
    const IC = {
        degree:  icon('<path d="M22 10L12 5 2 10l10 5 10-5z"></path><path d="M6 12v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5"></path>'),
        clock:   icon('<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>'),
        prof:    icon('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle>'),
        group:   icon('<line x1="4" y1="9" x2="20" y2="9"></line><line x1="4" y1="15" x2="20" y2="15"></line><line x1="10" y1="3" x2="8" y2="21"></line><line x1="16" y1="3" x2="14" y2="21"></line>'),
        units:   icon('<path d="M12 3v18M5 7l7-4 7 4M5 12l7-4 7 4M5 17l7-4 7 4"></path>'),
        sort:    icon('<path d="M3 6h13M3 12h9M3 18h5"></path>'),
        chevron: icon('<polyline points="6 9 12 15 18 9"></polyline>')
    };

    const hourSelect = (kind, label) => `
        <select class="filter-slider-select" data-filter="${kind}" aria-label="${label}">
            <option value="">—</option>${hourOpts}
        </select>`;

    const clockPath = '<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>';
    const clockSvg = (cls) => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${clockPath}</svg>`;

    // Dual-thumb range slider + hour pills; the native selects stay hidden
    // in the DOM so syncFilterBar()/bindFilterBar() keep working unchanged.
    const timeRangePane = `
        <div class="filter-time-pane" data-role="timeRange">
            <div class="filter-slider" data-role="rangeSlider">
                <input type="range" min="7" max="20" step="1" data-slider="lo" aria-label="از ساعت">
                <input type="range" min="7" max="20" step="1" data-slider="hi" aria-label="تا ساعت">
            </div>
            <div class="filter-slider-outputs">
                <span class="filter-slider-out" data-role="outLo">${clockSvg()}<span data-role="outLoVal">—</span></span>
                <span class="filter-slider-out" data-role="outHi">${clockSvg()}<span data-role="outHiVal">—</span></span>
            </div>
            ${hourSelect('startHour', 'از ساعت')}
            ${hourSelect('endHour', 'تا ساعت')}
        </div>`;

    const timeExactPane = `
        <div class="filter-time-pane" data-role="timeExact" hidden>
            <div class="filter-slider single" data-role="exactSlider">
                <input type="range" min="7" max="20" step="1" data-slider="exact" aria-label="ساعت مشخص">
            </div>
            <div class="filter-slider-outputs">
                <span class="filter-slider-out" data-role="outExact">${clockSvg()}<span data-role="outExactVal">—</span></span>
            </div>
            ${hourSelect('exactHour', 'ساعت مشخص')}
        </div>`;

    const unitSeg = [1, 2, 3, 4].map(u =>
        `<button type="button" class="filter-seg" data-filter="unitSeg" data-value="${u}">${toPersianNumber(u)}</button>`
    ).join('');

    return `
        <div class="filter-groups">
            <section class="filter-group">
                <h5 class="filter-group-title">${IC.clock} بازه‌ی زمانی کلاس</h5>
                <div class="filter-time-modes" role="group" aria-label="حالت فیلتر زمان">
                    <button type="button" class="filter-seg filter-time-mode" data-time-mode="range">بازه‌ی ساعت</button>
                    <button type="button" class="filter-seg filter-time-mode" data-time-mode="exact">ساعت مشخص</button>
                </div>
                ${timeRangePane}
                ${timeExactPane}
            </section>

            <section class="filter-group">
                <h5 class="filter-group-title">${IC.prof} استاد، مقطع و گروه</h5>
                <div class="filter-detail-grid">
                    <label class="filter-field">
                        <span>مقطع</span>
                        <span class="filter-select-wrap">
                            ${IC.degree}
                            <select data-filter="degree"><option value="">همه مقاطع</option>
                                ${getDegreeOptions().map(d =>
                                    `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('')}
                            </select>
                            ${IC.chevron}
                        </span>
                    </label>
                    <label class="filter-field">
                        <span>استاد</span>
                        <span class="filter-select-wrap">
                            ${IC.prof}
                            <select data-filter="professor"><option value="">همه</option>
                                ${getProfessorOptions().map(p =>
                                    `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('')}
                            </select>
                            ${IC.chevron}
                        </span>
                    </label>
                    <label class="filter-field">
                        <span>شماره گروه</span>
                        <span class="filter-select-wrap">
                            ${IC.group}
                            <input type="text" inputmode="numeric" data-filter="group" placeholder="مثلاً ۴۰">
                        </span>
                    </label>
                </div>
            </section>

            <section class="filter-group">
                <h5 class="filter-group-title">${IC.units} تعداد واحد</h5>
                <div class="filter-unit-seg" role="group" aria-label="تعداد واحد">
                    <button type="button" class="filter-seg" data-filter="unitSeg" data-value="">همه</button>
                    ${unitSeg}
                    <button type="button" class="filter-seg" data-filter="unitSeg" data-value="3plus">۳+</button>
                </div>
            </section>

            <section class="filter-group">
                <h5 class="filter-group-title">${IC.sort} ظرفیت</h5>
                <div class="filter-row filter-capacity-row">
                    <button type="button" class="filter-chip" data-filter="onlyAvailable">ظرفیت آزاد</button>
                    <button type="button" class="filter-chip" data-filter="onlyFull">ظرفیت پر</button>
                </div>
            </section>
        </div>
    `;
}

/** Shared week-strip markup (mobile bar + desktop drawer) */
const WEEK_STRIP_HTML = () =>
    `<div class="filter-week" role="group" aria-label="روزهای هفته">${
        CONFIG.DAYS.map(d =>
            `<button type="button" class="filter-chip" data-filter="day" data-value="${d}">${d}</button>`
        ).join('')
    }</div>`;

/**
 * Build the filter bar markup (identical for panel + mobile).
 * Structure: toggle row (chips for days / time / professor / units / group /
 * availability) + collapsible detail area for time/professor/units inputs.
 */
function buildFilterBarHtml() {
    const dayChips = catalogueDays().map(d =>
        `<button type="button" class="filter-chip" data-filter="day" data-value="${d}">${d}</button>`
    ).join('');


    return `
        <div class="filter-row filter-row-main">
            ${WEEK_STRIP_HTML()}
            <div class="filter-unit-seg filter-sort-seg" role="group" aria-label="مرتب‌سازی نتایج">
                <button type="button" class="filter-seg" data-filter="sortSeg" data-value="">پیش‌فرض</button>
                <button type="button" class="filter-seg" data-filter="sortSeg" data-value="asc">نام ↑</button>
                <button type="button" class="filter-seg" data-filter="sortSeg" data-value="desc">نام ↓</button>
            </div>
            <button type="button" class="filter-chip filter-clear hidden" data-filter="clear">
                حذف فیلترها
                <span class="filter-badge hidden" data-role="badge">۰</span>
            </button>
        </div>

        <div class="filter-details open" data-role="details">
            ${buildFilterFieldsHtml()}
        </div>
    `;
}

/** Reflect state.filters onto the bar's chips/inputs */
function syncFilterBar(bar) {
    if (!bar) return;
    const f = state.filters;

    bar.querySelectorAll('[data-filter="day"]').forEach(btn => {
        btn.classList.toggle('active', f.days.has(btn.dataset.value));
    });
    bar.querySelector('[data-filter="hasTime"]')?.classList.toggle('active', f.hasTime);
    bar.querySelector('[data-filter="onlyAvailable"]')?.classList.toggle('active', f.onlyAvailable);
    bar.querySelector('[data-filter="onlyFull"]')?.classList.toggle('active', f.onlyFull);

    // Sort chip cycles: none → asc → desc → none
    const sortBtn = bar.querySelector('[data-filter="sort"]');
    if (sortBtn) {
        sortBtn.classList.toggle('active', f.sortAsc != null);
        const label = sortBtn.querySelector('[data-role="sort-label"]');
        if (label) {
            label.textContent = f.sortAsc === 'asc' ? 'صعودی' : f.sortAsc === 'desc' ? 'نزولی' : 'مرتب‌سازی';
        }
        sortBtn.dataset.sortState = f.sortAsc || '';
    }

    const n = countActiveFilters();
    const badge = bar.querySelector('[data-role="badge"]');
    if (badge) {
        badge.textContent = toPersianNumber(n);
        badge.classList.toggle('hidden', n === 0);
    }

    bar.querySelector('[data-filter="clear"]')?.classList.toggle('hidden', n === 0);

    const setVal = (sel, val) => {
        const el = bar.querySelector(sel);
        if (el) el.value = val == null ? '' : String(val);
    };
    setVal('[data-filter="startHour"]', f.startHour);
    setVal('[data-filter="endHour"]', f.endHour);
    setVal('[data-filter="exactHour"]', f.exactHour);
    setVal('[data-filter="unitsMin"]', f.units);

    // Range slider: thumbs + filled track + hour pills mirror the state
    const loInput = bar.querySelector('[data-slider="lo"]');
    const hiInput = bar.querySelector('[data-slider="hi"]');
    if (loInput && hiInput) {
        const sliderBox = loInput.closest('.filter-slider');
        const lo = f.startHour != null ? f.startHour : 7;
        const hi = f.endHour != null ? f.endHour : 20;
        if (document.activeElement !== loInput) loInput.value = lo;
        if (document.activeElement !== hiInput) hiInput.value = hi;
        if (sliderBox) {
            sliderBox.style.setProperty('--lo', String(((lo - 7) / 13) * 100));
            sliderBox.style.setProperty('--hi', String(((hi - 7) / 13) * 100));
        }
        const outLo = bar.querySelector('[data-role="outLo"]');
        const outHi = bar.querySelector('[data-role="outHi"]');
        const loVal = bar.querySelector('[data-role="outLoVal"]');
        const hiVal = bar.querySelector('[data-role="outHiVal"]');
        const loSet = f.startHour != null;
        const hiSet = f.endHour != null;
        if (loVal) loVal.textContent = loSet ? `${toPersianNumber(lo)}:۰۰` : '—';
        if (hiVal) hiVal.textContent = hiSet ? `${toPersianNumber(hi)}:۰۰` : '—';
        outLo?.classList.toggle('is-empty', !loSet);
        outHi?.classList.toggle('is-empty', !hiSet);
    }

    // Exact-hour slider
    const exInput = bar.querySelector('[data-slider="exact"]');
    if (exInput) {
        const exBox = exInput.closest('.filter-slider');
        if (document.activeElement !== exInput) exInput.value = f.exactHour != null ? f.exactHour : 7;
        if (exBox) {
            const v = f.exactHour != null ? f.exactHour : 7;
            exBox.style.setProperty('--hi', String(((v - 7) / 13) * 100));
        }
        const exVal = bar.querySelector('[data-role="outExactVal"]');
        if (exVal) exVal.textContent = f.exactHour != null ? `${toPersianNumber(f.exactHour)}:۰۰` : '—';
        bar.querySelector('[data-role="outExact"]')?.classList.toggle('is-empty', f.exactHour == null);
    }

    // Segmented units control: highlight the active pill
    bar.querySelectorAll('[data-filter="unitSeg"]').forEach(seg => {
        seg.classList.toggle('active', String(f.units ?? '') === seg.dataset.value);
    });

    // Sort segmented control
    bar.querySelectorAll('[data-filter="sortSeg"]').forEach(seg => {
        seg.classList.toggle('active', (f.sortAsc || '') === seg.dataset.value);
    });

    // Time mode: range vs exact — active pill + which pane is visible
    const exactActive = f.exactHour != null || f.timeMode === 'exact';
    bar.querySelectorAll('[data-time-mode]').forEach(seg => {
        seg.classList.toggle('active', exactActive === (seg.dataset.timeMode === 'exact'));
    });
    const rangePane = bar.querySelector('[data-role="timeRange"]');
    const exactPane = bar.querySelector('[data-role="timeExact"]');
    if (rangePane) rangePane.hidden = exactActive;
    if (exactPane) exactPane.hidden = !exactActive;
    // Degree is a global (state.degree), not part of state.filters
    const deg = bar.querySelector('[data-filter="degree"]');
    if (deg && document.activeElement !== deg) deg.value = state.degree;
    const prof = bar.querySelector('[data-filter="professor"]');
    if (prof && document.activeElement !== prof) prof.value = f.professor;
    const grp = bar.querySelector('[data-filter="group"]');
    if (grp && document.activeElement !== grp) grp.value = f.group;
}

function syncFilterBars() {
    document.getElementById('quickAvailable').setAttribute('aria-pressed', String(state.filters.onlyAvailable));
    syncFilterBar(elements.filterDrawerBar);
    syncFilterBar(elements.filterBarSheet);

    // Filters button badge (courses page header)
    if (elements.btnOpenFilters) {
        const btnBadge = elements.btnOpenFilters.querySelector('[data-role="badge"]');
        const n = countActiveFilters();
        if (btnBadge) {
            btnBadge.textContent = toPersianNumber(n);
            btnBadge.classList.toggle('hidden', n === 0);
        }
    }
    // Header badge on the panel filter button
    if (elements.panelFilterBadge) {
        const n = countActiveFilters();
        elements.panelFilterBadge.textContent = toPersianNumber(n);
        elements.panelFilterBadge.classList.toggle('hidden', n === 0);
    }
}

/** Drawer variant of the filter UI: details always expanded, no toggle chip */
function buildFilterDrawerHtml() {
    const dayChips = catalogueDays().map(d =>
        `<button type="button" class="filter-chip" data-filter="day" data-value="${d}">${d}</button>`
    ).join('');

    return `
        ${WEEK_STRIP_HTML()}
        <div class="filter-row">
            <div class="filter-unit-seg filter-sort-seg" role="group" aria-label="مرتب‌سازی نتایج">
                <button type="button" class="filter-seg" data-filter="sortSeg" data-value="">پیش‌فرض</button>
                <button type="button" class="filter-seg" data-filter="sortSeg" data-value="asc">نام ↑</button>
                <button type="button" class="filter-seg" data-filter="sortSeg" data-value="desc">نام ↓</button>
            </div>
            <button type="button" class="filter-chip filter-clear hidden" data-filter="clear">حذف فیلترها ✕</button>
        </div>
        <div class="filter-details" data-role="details">
            ${buildFilterFieldsHtml()}
        </div>
    `;
}

/** Rebuild both filter bars (used on init and when the dataset changes) */
function catalogueDays() {
    const courses = state.customActive ? state.customCourses : state.defaultCourses;
    return courses.some(course => course.schedule.some(s => s.day === 'جمعه'))
        ? [...CONFIG.DAYS, 'جمعه'] : CONFIG.DAYS;
}

function rebuildFilterBars() {
    elements.filterDrawerBar.innerHTML = buildFilterDrawerHtml();
    elements.filterBarSheet.innerHTML = buildFilterBarHtml();
    bindFilterBar(elements.filterDrawerBar);
    bindFilterBar(elements.filterBarSheet);
    syncFilterBars();
}

/** Open/close the desktop filter drawer (inline grid column, pushes schedule) */
function setFilterDrawerOpen(open) {    elements.filterDrawer.classList.toggle('open', open);
    document.querySelector('.workspace').classList.toggle('drawer-open', open);
    elements.filterDrawer.setAttribute('aria-hidden', String(!open));
    elements.panelFilterToggle.classList.toggle('active', open);
}

function isFilterDrawerOpen() {
    return elements.filterDrawer.classList.contains('open');
}

/** One shared debounced refresher for the group-number text input */
const debouncedGroupRefresh = debounceFn(() => refreshLists(), 160);

/** Wire events on a filter bar container (called once per bar) */
/** Reset every filter to defaults (shared by bar chips + sheet button) */
function clearAllFilters() {
    state.filters = {
        days: new Set(), startHour: null, endHour: null,
        exactHour: null, professor: '', units: null,
        group: '', hasTime: false, onlyAvailable: false, onlyFull: false,
        timeMode: 'range', sortAsc: null
    };
}

function bindFilterBar(bar) {
    // Rebuilding the fields keeps the container and its delegated listeners.
    if (!bar || bar.dataset.bound) return;
    bar.dataset.bound = '1';

    bar.addEventListener('click', e => {
        const btn = e.target.closest('[data-filter], [data-time-mode]');
        if (!btn) return;
        const kind = btn.dataset.filter;
        if (btn.matches('input, select')) return;

        if (kind === 'toggle') {
            bar.querySelector('[data-role="details"]').classList.toggle('open');
            btn.classList.toggle('open');
            return;
        }

        if (kind === 'clear') {
            clearAllFilters();
            syncFilterBars();
            refreshLists();
            return;
        }

        if (kind === 'unitSeg') {
            // Segmented units pill: '', '1'..'4', '3plus'
            const v = btn.dataset.value;
            state.filters.units = v === '' ? null : v === '3plus' ? '3plus' : parseInt(v, 10);
        } else if (kind === 'sortSeg') {
            state.filters.sortAsc = btn.dataset.value || null;
        } else if (kind === 'timeMode' || btn.dataset.timeMode) {
            // Switching time mode clears the other mode's values (they were exclusive anyway)
            const wantExact = btn.dataset.timeMode === 'exact';
            state.filters.timeMode = wantExact ? 'exact' : 'range';
            if (wantExact) {
                state.filters.startHour = null;
                state.filters.endHour = null;
            } else {
                state.filters.exactHour = null;
            }
            bar.querySelectorAll('[data-time-mode]').forEach(seg =>
                seg.classList.toggle('active', seg === btn));
            const rangePane = bar.querySelector('[data-role="timeRange"]');
            const exactPane = bar.querySelector('[data-role="timeExact"]');
            if (rangePane) rangePane.hidden = wantExact;
            if (exactPane) exactPane.hidden = !wantExact;
            syncFilterBars();
            refreshLists();
            return;
        } else if (kind === 'day') {
            const d = btn.dataset.value;
            state.filters.days.has(d) ? state.filters.days.delete(d) : state.filters.days.add(d);
        } else if (kind === 'hasTime') {
            state.filters.hasTime = !state.filters.hasTime;
        } else if (kind === 'onlyAvailable') {
            state.filters.onlyAvailable = !state.filters.onlyAvailable;
            // ظرفیت آزاد / ظرفیت پر are mutually exclusive
            if (state.filters.onlyAvailable) state.filters.onlyFull = false;
        } else if (kind === 'onlyFull') {
            state.filters.onlyFull = !state.filters.onlyFull;
            if (state.filters.onlyFull) state.filters.onlyAvailable = false;
        } else if (kind === 'sort') {
            // Cycle: none → asc → desc → none
            state.filters.sortAsc = state.filters.sortAsc === 'asc'
                ? 'desc' : state.filters.sortAsc === 'desc' ? null : 'asc';
        }

        syncFilterBars();
        refreshLists();
    });

    bar.addEventListener('change', e => {
        const el = e.target.closest('[data-filter]');
        if (!el) return;
        const kind = el.dataset.filter;
        const raw = el.value.trim();
        const num = raw === '' ? null : parseInt(raw, 10);

        if (kind === 'startHour') {
            state.filters.startHour = num;
            // Range and exact-hour filters are mutually exclusive
            if (num != null) {
                state.filters.exactHour = null;
                syncFilterBars();
            }
        }
        else if (kind === 'endHour') {
            state.filters.endHour = num;
            if (num != null) {
                state.filters.exactHour = null;
                syncFilterBars();
            }
        }
        else if (kind === 'exactHour') {
            state.filters.exactHour = num;
            if (num != null) {
                state.filters.startHour = null;
                state.filters.endHour = null;
                syncFilterBars();
            }
        }
        else if (kind === 'unitsMin') {
            // "3plus" = 3 units or more, otherwise an exact count
            state.filters.units = raw === '3plus' ? '3plus' : num;
        }
        else if (kind === 'professor') state.filters.professor = el.value;
        else if (kind === 'degree') {
            // Same data source as the freshness-modal select — keep both in sync
            state.degree = raw;
            state.filters.professor = '';
            invalidateCourseIndex();
            saveDegree(state.degree);
            elements.degreeSelect.value = state.degree;
            rebuildFilterBars(); // professor dropdown + degree options follow
        }

        syncFilterBars();
        refreshLists();
    });

    // Range slider: one handler drives both thumbs (crossover swaps roles)
    bar.addEventListener('input', e => {
        const sl = e.target.closest('[data-slider="lo"], [data-slider="hi"]');
        if (!sl) return;
        const box = sl.closest('.filter-slider');
        const loInput = bar.querySelector('[data-slider="lo"]');
        const hiInput = bar.querySelector('[data-slider="hi"]');
        const toState = v => v === 20 ? null : v; // full span = no filter
        const paint = () => {
            let lo = parseInt(loInput.value, 10);
            let hi = parseInt(hiInput.value, 10);
            // Clamp: the dragged thumb stops at the other one (no crossing)
            if (sl === loInput && lo > hi) { loInput.value = hi; lo = hi; }
            else if (sl === hiInput && hi < lo) { hiInput.value = lo; hi = lo; }
            box.style.setProperty('--lo', String(((lo - 7) / 13) * 100));
            box.style.setProperty('--hi', String(((hi - 7) / 13) * 100));
            const loVal = bar.querySelector('[data-role="outLoVal"]');
            const hiVal = bar.querySelector('[data-role="outHiVal"]');
            if (loVal) loVal.textContent = `${toPersianNumber(lo)}:۰۰`;
            if (hiVal) hiVal.textContent = `${toPersianNumber(hi)}:۰۰`;
            bar.querySelector('[data-role="outLo"]')?.classList.remove('is-empty');
            bar.querySelector('[data-role="outHi"]')?.classList.remove('is-empty');
            state.filters.startHour = lo === 7 ? null : lo;  // rightmost = no bound
            state.filters.endHour = toState(hi);
        };
        paint();
        syncFilterBars();
        refreshLists();
    });

    // Exact slider: paint thumb + pill live, commit via the hidden select
    bar.addEventListener('input', e => {
        const sl = e.target.closest('[data-slider="exact"]');
        if (!sl) return;
        const box = sl.closest('.filter-slider');
        const v = parseInt(sl.value, 10);
        box.style.setProperty('--hi', String(((v - 7) / 13) * 100));
        const exVal = bar.querySelector('[data-role="outExactVal"]');
        if (exVal) exVal.textContent = `${toPersianNumber(v)}:۰۰`;
        bar.querySelector('[data-role="outExact"]')?.classList.remove('is-empty');
        const twin = bar.querySelector('select[data-filter="exactHour"]');
        const wanted = v === 7 ? '' : String(v); // leftmost = no filter
        if (twin && twin.value !== wanted) {
            twin.value = wanted;
            twin.dispatchEvent(new Event('change', { bubbles: true }));
        }
    });

    bar.addEventListener('input', e => {
        const el = e.target.closest('[data-filter]');
        if (!el) return;
        const kind = el.dataset.filter;

        if (kind !== 'group') return;
        state.filters.group = el.value;
        syncFilterBars();
        debouncedGroupRefresh();
    });
}

// ═══════════════════════════════════════════════════════════════
// LOCAL STORAGE
// ═══════════════════════════════════════════════════════════════

function saveToStorage() {
    try {
        localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(state.selectedCourses));
    } catch (error) {
        console.error('Error saving to storage:', error);
    }
}

function saveCustomData(text) {
    try {
        localStorage.setItem(CONFIG.CUSTOM_DATA_KEY, text);
    } catch (error) {
        console.error('Error saving custom data:', error);
    }
}

function loadCustomData() {
    try {
        return localStorage.getItem(CONFIG.CUSTOM_DATA_KEY);
    } catch (error) {
        return null;
    }
}

function clearCustomData() {
    try {
        localStorage.removeItem(CONFIG.CUSTOM_DATA_KEY);
    } catch (error) { /* noop */ }
}

/** Keep only selections that exist in a given course list */
function pruneSelections(courses) {
    const valid = new Set(courses.map(getCourseId));
    state.selectedCourses = state.selectedCourses.filter(id => valid.has(id));
    saveSchedules();
}

// ═══════════════════════════════════════════════════════════════
// MULTI-SCHEDULE TABS (حالت برنامه چندتایی)
// state.selectedCourses always mirrors the ACTIVE tab; the full tab
// list lives in state.schedules and persists to SCHEDULES_KEY.
// The active tab is also mirrored to STORAGE_KEY so old features
// (share links, combo.js) keep working unchanged.
// ═══════════════════════════════════════════════════════════════

/** Load schedule tabs; first run seeds one tab from the old single-selection key */
function loadSchedules() {
    const overridesMap = loadValidationOverrides();
    try {
        const saved = localStorage.getItem(CONFIG.SCHEDULES_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed.tabs) && parsed.tabs.length) {
                state.schedules = parsed.tabs.filter(t => t && typeof t.id === 'string');
                state.activeScheduleId = state.schedules.some(t => t.id === parsed.activeId)
                    ? parsed.activeId
                    : state.schedules[0].id;
                state.selectedCourses = [...(getActiveSchedule()?.courses || [])];
                // Re-attach the per-tab validation overrides
                state.schedules.forEach(tab => {
                    const o = overridesMap && overridesMap[tab.id];
                    if (o && typeof o === 'object') tab.validationOverrides = { ...DEFAULT_VALIDATIONS, ...o };
                });
                return;
            }
        }
    } catch (error) {
        console.error('Error loading schedules:', error);
    }
    // First run (or corrupt data): migrate the legacy selection into tab 1
    let legacy = [];
    try {
        legacy = JSON.parse(localStorage.getItem(CONFIG.STORAGE_KEY) || '[]');
        if (!Array.isArray(legacy)) legacy = [];
    } catch (e) { legacy = []; }
    state.schedules = [{ id: 'tab1', name: 'برنامه ۱', courses: legacy }];
    state.activeScheduleId = 'tab1';
    state.selectedCourses = [...legacy];
}

/** Persist the tab list; the active tab's courses are also mirrored to
 *  STORAGE_KEY (share-link restore + combo.js write there). Per-tab
 *  validation overrides ride along to VALIDATIONS_KEY. */
function saveSchedules() {
    const tab = getActiveSchedule();
    if (tab) tab.courses = [...state.selectedCourses];
    try {
        localStorage.setItem(CONFIG.SCHEDULES_KEY, JSON.stringify({
            tabs: state.schedules,
            activeId: state.activeScheduleId
        }));
        localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(state.selectedCourses));
        saveValidationOverrides();
    } catch (error) {
        console.error('Error saving schedules:', error);
    }
}

// ── Undo / Redo (per tab) ──────────────────────────────────────

const UNDO_LIMIT = 50;

/** One history entry per change: [ids before, ids after, trail slots of removed groups] */
function pushHistory(prevIds, trailBlocks = null) {
    const tabId = state.activeScheduleId;
    if (!tabId) return;
    let h = state.history[tabId];
    if (!h) h = state.history[tabId] = { stack: [], pointer: -1 };
    // New change always branches: drop any redo tail
    h.stack = h.stack.slice(0, h.pointer + 1);
    h.stack.push({
        before: [...prevIds],
        after: [...state.selectedCourses],
        trail: trailBlocks // [{day, hour, color}] — where removed/old groups sat
    });
    if (h.stack.length > UNDO_LIMIT) h.stack.shift();
    h.pointer = h.stack.length - 1;
    updateUndoRedoButtons();
}

/** Return true when the change is NOT a duplicate of the top history entry */
function historyWouldRecord(prevIds) {
    const h = state.history[state.activeScheduleId];
    return !h || !h.stack.length || h.pointer < 0 ||
        JSON.stringify(h.stack[h.pointer].after) !== JSON.stringify(prevIds);
}

/** Undo/redo a schedule change (course list swap + animation replay).
 *  Pointer = index of the last APPLIED entry; state == stack[pointer].after. */
function undoRedo(direction) {
    const h = state.history[state.activeScheduleId];
    if (!h) return false;
    if (direction < 0) {
        // Undo: roll back the last applied entry to its "before" state
        if (h.pointer < 0) return false;
        const entry = h.stack[h.pointer];
        applyHistoryState(entry.before, -1, entry.trail || []);
        h.pointer -= 1;
    } else {
        // Redo: apply the next entry's "after" state
        if (h.pointer >= h.stack.length - 1) return false;
        const entry = h.stack[h.pointer + 1];
        applyHistoryState(entry.after, 1);
        h.pointer += 1;
    }
    updateUndoRedoButtons();
    return true;
}

/** Set the selection to `ids` + standard refresh cascade + move animation */
function applyHistoryState(ids, direction, trail) {
    const prev = [...state.selectedCourses];
    const added = ids.filter(id => !prev.includes(id));
    const removed = prev.filter(id => !ids.includes(id));

    state.selectedCourses = [...ids];
    state.unitsWarned = false;
    saveSchedules();
    updateSummary();
    [...added, ...removed].forEach(patchCardSelectionState);
    renderSchedule();
    renderScheduleTabs();

    if (added.length) {
        // Undoing a removal (or redoing an add): shine the returned courses,
        // trail on the cells they came from
        const ghost = removed.length ? slotsOfCourses(removed) : (trail || []);
        shineCourses(added, ghost);
    } else if (removed.length) {
        ghostTrail(slotsOfCourses(removed), []);
    }
    showToast(direction < 0 ? 'برگشت به عقب' : 'انجام مجدد', 'info');
}

function undoSchedule() { undoRedo(-1); }
function redoSchedule() { undoRedo(1); }

function updateUndoRedoButtons() {
    const h = state.history[state.activeScheduleId];
    const canUndo = !!h && h.pointer >= 0;
    const canRedo = !!h && h.pointer < h.stack.length - 1;
    [elements.btnUndo, elements.btnUndoM].forEach(b => { if (b) b.disabled = !canUndo; });
    [elements.btnRedo, elements.btnRedoM].forEach(b => { if (b) b.disabled = !canRedo; });
    const dockUndo = document.getElementById('dockUndo');
    const dockRedo = document.getElementById('dockRedo');
    if (dockUndo) dockUndo.disabled = !canUndo;
    if (dockRedo) dockRedo.disabled = !canRedo;
}

/** Slots of the removed group → ghost trail blocks (chess-like "came from") */
function slotsOfCourses(ids) {
    const slots = [];
    ids.forEach(id => {
        const c = findCourseById(id);
        if (!c) return;
        c.schedule.forEach(s => {
            const start = Math.floor(parseTime(s.start));
            const end = parseTime(s.end);
            for (let h = start; h < end && h < 24; h++) slots.push({ day: s.day, hour: h, color: c.color });
        });
    });
    return slots;
}

/** Faint trail highlight on the OLD cells (chess move origin) */
function ghostTrail(oldSlots, newSlots) {
    elements.scheduleBody.querySelectorAll('.ghost-trail').forEach(el => el.remove());
    oldSlots.forEach(s => {
        const cell = elements.scheduleBody.querySelector(
            `tr[data-day="${s.day}"] td[data-hour="${s.hour}"]`);
        if (!cell || cell.querySelector('.course-block')) return;
        const ghost = document.createElement('div');
        ghost.className = 'ghost-trail';
        ghost.style.setProperty('--trail-color', s.color || 'var(--accent)');
        cell.appendChild(ghost);
    });
    scheduleTrailCleanup();
}

/** Shine sweep on newly-added blocks + ghost trail where the old group was */
function shineCourses(ids, oldSlots) {
    ids.forEach(id => {
        elements.scheduleBody.querySelectorAll(`.course-block[data-course-id="${id}"]`)
            .forEach(el => {
                el.classList.remove('shine');
                void el.offsetWidth; // restart animation
                el.classList.add('shine');
            });
    });
    ghostTrail(oldSlots || [], []);
    // keep trail visible for ~3s, then fade
}

function scheduleTrailCleanup() {
    setTimeout(() => {
        elements.scheduleBody.querySelectorAll('.ghost-trail').forEach(el => {
            el.classList.add('fade-out');
            setTimeout(() => el.remove(), 400);
        });
    }, 3000);
}

function getActiveSchedule() {
    return state.schedules.find(t => t.id === state.activeScheduleId) || null;
}

/** Sync every tab's courses from its stored copy EXCEPT the active one */
function syncSchedulesFromState() {
    const tab = getActiveSchedule();
    if (tab) tab.courses = [...state.selectedCourses];
}

/** Create a new empty schedule tab (up to CONFIG.MAX_SCHEDULES) */
function createSchedule() {
    if (state.schedules.length >= CONFIG.MAX_SCHEDULES) {
        showToast(`حداکثر ${toPersianNumber(CONFIG.MAX_SCHEDULES)} برنامه می‌توان داشته باشید`, 'warning');
        return;
    }
    // unique id
    let id = 'tab' + Date.now();
    while (state.schedules.some(t => t.id === id)) id = 'tab' + Date.now() + Math.floor(Math.random() * 100);
    const name = `برنامه ${toPersianNumber(state.schedules.length + 1)}`;
    state.schedules.push({ id, name, courses: [] });
    // "Future tabs" bulk option: new tabs inherit the saved validation overrides
    if (state.futureValidationOverrides) {
        state.schedules[state.schedules.length - 1].validationOverrides = { ...state.futureValidationOverrides };
    }
    switchSchedule(id);
    showToast(`"${name}" ساخته شد`, 'success');
}

/** Duplicate a tab into a new one (courses copied); the copy becomes active */
function duplicateSchedule(id) {
    if (state.schedules.length >= CONFIG.MAX_SCHEDULES) {
        showToast(`حداکثر ${toPersianNumber(CONFIG.MAX_SCHEDULES)} برنامه می‌توان داشته باشید`, 'warning');
        return;
    }
    const tab = state.schedules.find(t => t.id === id);
    if (!tab) return;
    let newId = 'tab' + Date.now();
    while (state.schedules.some(t => t.id === newId)) newId = 'tab' + Date.now() + Math.floor(Math.random() * 100);
    const copy = { id: newId, name: `${tab.name} (کپی)`.slice(0, 40), courses: [...tab.courses] };
    if (tab.validationOverrides) copy.validationOverrides = { ...tab.validationOverrides };
    state.schedules.push(copy);
    if (state.datasetExceptions[id]) state.datasetExceptions[newId] = getTabExceptions(id).map(snapshotCourse);
    if (state.courseOrigins[id]) state.courseOrigins[newId] = { ...state.courseOrigins[id] };
    saveDatasetMeta();
    switchSchedule(newId);
    renderScheduleTabs();
    syncOverlayAfterSchedulesChange();
    showToast(`"${tab.name}" کپی شد → "${copy.name}" (${toPersianNumber(copy.courses.length)} درس)`, 'success');
}

/** Switch the active tab: stash current selection, load the target's */
function switchSchedule(id) {
    if (id === state.activeScheduleId) return;
    const target = state.schedules.find(t => t.id === id);
    if (!target) return;

    // stash the outgoing selection, then swap
    syncSchedulesFromState();
    state.activeScheduleId = id;
    lastRenderWasStructural = true;
    state.selectedCourses = [...target.courses];
    state.unitsWarned = false;
    saveSchedules();

    // same cascade as add/remove course
    updateSummary();
    refreshLists();
    renderSchedule();
    renderScheduleTabs();
    updateUndoRedoButtons();
    if (window.Motion) Motion.tabSwap(elements.scheduleBody);
}

/** Delete a tab; never the last one; switch to the first remaining when needed */
function deleteSchedule(id) {
    if (state.schedules.length <= 1) {
        showToast('حداقل یک برنامه باید باقی بماند', 'warning');
        return;
    }
    const tab = state.schedules.find(t => t.id === id);
    if (!tab) return;
    const count = tab.courses.length;
    if (!confirm(`برنامه "${tab.name}" با ${toPersianNumber(count)} درس حذف شود؟`)) return;

    state.schedules = state.schedules.filter(t => t.id !== id);
    delete state.history[id];
    delete state.datasetExceptions[id];
    delete state.courseOrigins[id];
    saveDatasetMeta();
    if (id === state.activeScheduleId) {
        // switch to the first remaining tab without the confirm dance
        const next = state.schedules[0];
        state.activeScheduleId = next.id;
        state.selectedCourses = [...next.courses];
        state.unitsWarned = false;
        updateSummary();
        refreshLists();
        renderSchedule();
    }
    saveSchedules();
    renderScheduleTabs();
    updateUndoRedoButtons();
    syncOverlayAfterSchedulesChange();
    showToast(`"${tab.name}" حذف شد`, 'info');
}

/** Keep the overlay layer pointing at the live data: re-resolve its tab,
 *  drop it when the tab was deleted, refresh ids + name + color */
function syncOverlayAfterSchedulesChange() {
    if (!state.overlaySchedule) return;
    if (state.overlaySchedule.source !== 'tab') return; // friend overlay: static snapshot
    const tab = state.schedules.find(t => t.id === state.overlaySchedule.tabId);
    if (!tab) {
        exitOverlayMode();
        showToast('برنامه‌ی مقایسه حذف شد — مقایسه روی جدول پایان یافت', 'info');
        return;
    }
    state.overlaySchedule.name = tab.name;
    state.overlaySchedule.ids = [...tab.courses];
    state.overlaySchedule.color = OVERLAY_PALETTE[state.schedules.indexOf(tab) % OVERLAY_PALETTE.length];
    lastRenderWasStructural = true;
    renderSchedule();
    updateOverlayLegend();
}

/** Rename a tab via prompt */
function renameSchedule(id) {
    const tab = state.schedules.find(t => t.id === id);
    if (!tab) return;
    const name = prompt('نام برنامه:', tab.name);
    if (name === null) return; // cancelled
    const trimmed = name.trim();
    if (!trimmed || trimmed === tab.name) return;
    tab.name = trimmed.slice(0, 40);
    saveSchedules();
    renderScheduleTabs();
    updateUndoRedoButtons();
    syncOverlayAfterSchedulesChange();
}

// ── Tab context menu (right-click on desktop, long-press on mobile) ──

let tabMenuEl = null;          // singleton menu element
let tabMenuTabId = null;       // tab the menu is acting on
let tabMenuLongPressTimer = null;
let tabMenuSuppressNextClick = false; // swallow the click after a long-press

const TAB_MENU_LONG_PRESS_MS = 500;

/** Build the singleton context menu once */
function ensureTabMenuEl() {
    if (tabMenuEl) return tabMenuEl;
    tabMenuEl = document.createElement('div');
    tabMenuEl.className = 'tab-context-menu';
    tabMenuEl.setAttribute('role', 'menu');
    tabMenuEl.innerHTML = `
        <button type="button" role="menuitem" data-action="rename">✏️ تغییر نام</button>
        <button type="button" role="menuitem" data-action="duplicate">⧉ کپی در برنامه جدید</button>`;
    document.body.appendChild(tabMenuEl);

    tabMenuEl.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        const id = tabMenuTabId;
        hideTabMenu();
        if (!btn || !id) return;
        if (btn.dataset.action === 'rename') renameSchedule(id);
        else if (btn.dataset.action === 'duplicate') duplicateSchedule(id);
    });

    // Dismiss: any click outside the menu (the long-press click is swallowed first)
    document.addEventListener('click', (e) => {
        if (tabMenuSuppressNextClick) {
            tabMenuSuppressNextClick = false;
            return;
        }
        if (isTabMenuOpen() && !tabMenuEl.contains(e.target)) hideTabMenu();
    });
    window.addEventListener('scroll', hideTabMenu, true);
    window.addEventListener('resize', hideTabMenu);

    return tabMenuEl;
}

function isTabMenuOpen() {
    return tabMenuEl && tabMenuEl.classList.contains('visible');
}

function hideTabMenu() {
    if (!tabMenuEl) return;
    tabMenuEl.classList.remove('visible');
    tabMenuTabId = null;
}

/** Open the menu for `tabId` at viewport coords, clamped to the screen */
function showTabMenu(tabId, x, y) {
    const el = ensureTabMenuEl();
    tabMenuTabId = tabId;
    el.classList.add('visible');
    el.style.visibility = 'hidden';
    // Measure, then clamp inside the viewport (8px margin)
    const rect = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = '';
}

function clearTabMenuPressTimer() {
    if (tabMenuLongPressTimer) {
        clearTimeout(tabMenuLongPressTimer);
        tabMenuLongPressTimer = null;
    }
}

/** Wire right-click + long-press onto a tab chip */
function bindTabContextMenu(chip, tabId) {
    // Desktop: right-click opens the menu (blocks the browser's own)
    chip.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showTabMenu(tabId, e.clientX, e.clientY);
    });

    // Mobile: hold the tab ~500ms to open the menu at the finger
    chip.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        const touch = e.touches[0];
        clearTabMenuPressTimer();
        chip.classList.add('pressing');
        tabMenuLongPressTimer = setTimeout(() => {
            tabMenuLongPressTimer = null;
            chip.classList.remove('pressing');
            showTabMenu(tabId, touch.clientX, touch.clientY);
            // The touchend that follows must not also switch tabs / close the menu
            tabMenuSuppressNextClick = true;
        }, TAB_MENU_LONG_PRESS_MS);
    }, { passive: true });
    const cancelPress = () => {
        chip.classList.remove('pressing');
        clearTabMenuPressTimer();
    };
    chip.addEventListener('touchmove', cancelPress, { passive: true });
    chip.addEventListener('touchend', cancelPress, { passive: true });
    chip.addEventListener('touchcancel', cancelPress, { passive: true });
}

/** Mobile viewport: tabs collapse into a dropdown (trigger button + menu) */
function renderScheduleTabsMobile() {
    const host = elements.scheduleTabs;
    if (!host) return;
    host.innerHTML = '';
    host.classList.add('schedule-tabs-dropdown');

    const active = state.schedules.find(t => t.id === state.activeScheduleId);
    const activeVal = active ? countDisabledValidations(active) : 0;

    // Trigger: shows the ACTIVE tab's name/count — one compact row, never wraps
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'schedule-tabs-trigger' + (active ? '' : ' empty');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.innerHTML = `
        <span class="schedule-tab-name">${active ? escapeHtml(active.name) : 'برنامه‌ای نیست'}</span>
        ${active ? `<span class="schedule-tab-count">${toPersianNumber(state.selectedCourses.length)}</span>` : ''}
        ${activeVal > 0 ? `<span class="schedule-tab-val-badge" title="${toPersianNumber(activeVal)} ولیدیشن خاموش">${toPersianNumber(activeVal)}</span>` : ''}
        <svg class="tabs-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>`;
    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleScheduleTabsDropdown();
    });
    host.appendChild(trigger);

    // Dropdown menu: every schedule as a row with its own actions
    const menu = document.createElement('div');
    menu.className = 'schedule-tabs-menu';
    menu.id = 'scheduleTabsMenu';
    menu.hidden = true;

    state.schedules.forEach(tab => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'schedule-tabs-option' + (tab.id === state.activeScheduleId ? ' active' : '');
        row.setAttribute('role', 'option');
        row.dataset.tabId = String(tab.id);
        const offCount = countDisabledValidations(tab);
        row.innerHTML = `
            <span class="schedule-tab-name">${escapeHtml(tab.name)}</span>
            ${offCount > 0 ? `<span class="schedule-tab-val-badge" title="${toPersianNumber(offCount)} ولیدیشن خاموش">${toPersianNumber(offCount)}</span>` : ''}
            <span class="schedule-tab-count">${toPersianNumber(tab.id === state.activeScheduleId ? state.selectedCourses.length : tab.courses.length)}</span>
            <span class="schedule-tabs-row-actions">
                <button type="button" class="schedule-tab-duplicate" aria-label="کپی ${escapeHtml(tab.name)}" title="کپی در برنامه جدید">⧉</button>
                ${state.schedules.length > 1 ? `<button type="button" class="schedule-tab-delete" aria-label="حذف ${escapeHtml(tab.name)}" title="حذف برنامه">×</button>` : ''}
            </span>`;

        // Row click = switch; action buttons stopPropagation
        row.addEventListener('click', (e) => {
            if (e.target.closest('.schedule-tab-duplicate, .schedule-tab-delete')) return;
            switchSchedule(tab.id);
            closeScheduleTabsDropdown();
        });
        row.querySelector('.schedule-tab-duplicate').addEventListener('click', (e) => {
            e.stopPropagation();
            duplicateSchedule(tab.id);
            closeScheduleTabsDropdown();
        });
        const delBtn = row.querySelector('.schedule-tab-delete');
        if (delBtn) delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            deleteSchedule(tab.id);
            closeScheduleTabsDropdown();
        });
        // Long-press on the row = rename (mobile standard) — reuse the context menu
        bindTabContextMenu(row, tab.id);

        menu.appendChild(row);
    });

    // "New schedule" row at the bottom
    if (state.schedules.length < CONFIG.MAX_SCHEDULES) {
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'schedule-tabs-add-row';
        add.innerHTML = `<span class="schedule-tabs-add-plus">+</span> برنامه جدید`;
        add.addEventListener('click', () => {
            createSchedule();
            closeScheduleTabsDropdown();
        });
        menu.appendChild(add);
    }

    host.appendChild(menu);
}

function toggleScheduleTabsDropdown() {
    const menu = document.getElementById('scheduleTabsMenu');
    if (!menu) return;
    if (menu.hidden) openScheduleTabsDropdown();
    else closeScheduleTabsDropdown();
}

function openScheduleTabsDropdown() {
    const menu = document.getElementById('scheduleTabsMenu');
    const trigger = elements.scheduleTabs.querySelector('.schedule-tabs-trigger');
    if (!menu || !trigger) return;
    menu.hidden = false;
    requestAnimationFrame(() => menu.classList.add('open'));
    trigger.classList.add('open');
    trigger.setAttribute('aria-expanded', 'true');
}

function closeScheduleTabsDropdown() {
    const menu = document.getElementById('scheduleTabsMenu');
    const trigger = elements.scheduleTabs.querySelector('.schedule-tabs-trigger');
    if (!menu || menu.hidden) return;
    menu.classList.remove('open');
    if (trigger) {
        trigger.classList.remove('open');
        trigger.setAttribute('aria-expanded', 'false');
    }
    setTimeout(() => { menu.hidden = true; }, 180);
}

document.addEventListener('click', (e) => {
    const host = document.getElementById('scheduleTabs');
    if (host && !host.contains(e.target)) closeScheduleTabsDropdown();
});

/** Render the tab chips above the schedule table (desktop) or the
 *  dropdown trigger+menu (mobile — the chips row would eat the header) */
function renderScheduleTabs() {
    if (window.matchMedia('(max-width: 1023px)').matches) {
        renderScheduleTabsMobile();
        return;
    }
    const host = elements.scheduleTabs;
    if (!host) return;
    host.classList.remove('schedule-tabs-dropdown');
    host.innerHTML = '';

    state.schedules.forEach(tab => {
        const chip = document.createElement('div');
        chip.className = 'schedule-tab' + (tab.id === state.activeScheduleId ? ' active' : '');
        chip.title = 'راست‌کلیک: منو · دابل‌کلیک: تغییر نام';

        const label = document.createElement('span');
        label.className = 'schedule-tab-name';
        label.textContent = tab.name;

        const count = document.createElement('span');
        count.className = 'schedule-tab-count';
        count.textContent = toPersianNumber(tab.id === state.activeScheduleId
            ? state.selectedCourses.length
            : tab.courses.length);

        // Badge: how many validation rules this tab has switched off
        const offCount = countDisabledValidations(tab);
        if (offCount > 0) {
            const valBadge = document.createElement('span');
            valBadge.className = 'schedule-tab-val-badge';
            valBadge.textContent = toPersianNumber(offCount);
            valBadge.title = `${toPersianNumber(offCount)} ولیدیشن خاموش در این برنامه`;
            chip.appendChild(valBadge);
        }

        const del = document.createElement('button');
        del.className = 'schedule-tab-delete';
        del.type = 'button';
        del.innerHTML = '&times;';
        del.setAttribute('aria-label', `حذف ${tab.name}`);
        del.title = 'حذف برنامه';
        del.addEventListener('click', e => {
            e.stopPropagation();
            deleteSchedule(tab.id);
        });

        const dup = document.createElement('button');
        dup.className = 'schedule-tab-duplicate';
        dup.type = 'button';
        dup.innerHTML = '⧉';
        dup.setAttribute('aria-label', `کپی ${tab.name}`);
        dup.title = 'کپی در برنامه جدید';
        dup.addEventListener('click', e => {
            e.stopPropagation();
            duplicateSchedule(tab.id);
        });

        chip.append(label, count, dup, del);
        chip.addEventListener('click', () => {
            if (tabMenuSuppressNextClick) {
                tabMenuSuppressNextClick = false; // long-press release: don't switch
                return;
            }
            switchSchedule(tab.id);
        });
        chip.addEventListener('dblclick', () => renameSchedule(tab.id));
        bindTabContextMenu(chip, tab.id);
        host.appendChild(chip);
    });

    // add-tab button (hidden at the cap)
    if (state.schedules.length < CONFIG.MAX_SCHEDULES) {
        const add = document.createElement('button');
        add.className = 'schedule-tab-add';
        add.type = 'button';
        add.innerHTML = '+';
        add.title = 'برنامه جدید';
        add.setAttribute('aria-label', 'افزودن برنامه جدید');
        add.addEventListener('click', createSchedule);
        host.appendChild(add);
    }
}

/** True when the viewport is phone-sized (same breakpoint as CSS media queries) */
function isMobileViewport() {
    return window.matchMedia('(max-width: 1023px)').matches;
}

/** True while the fullscreen fit-mode overlay is active */
function isFitMode() {
    return elements.scheduleContainer.classList.contains('fit-mode');
}

// ═══════════════════════════════════════════════════════════════
// SEARCH & PANEL LIST
// ═══════════════════════════════════════════════════════════════

function matchesQuery(course, q) {
    return course.name.includes(q)
        || normalizedFaText(course.name).includes(q)
        || course.professor.includes(q)
        || normalizedFaText(course.professor).includes(q)
        || faDigitsToLatin(course.code).includes(q)
        || faDigitsToLatin(course.group).includes(q);
}

/** Space/ZWNJ-insensitive mirror of a Persian string: every space and ZWNJ
 *  is removed, so "در برنامه" (user) matches the portal's "دربرنامه" both ways */
function normalizedFaText(str) {
    return faDigitsToLatin(String(str || '')).replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c]+/g, '');
}

/** Is any advanced filter active? */
function hasActiveFilters() {
    const f = state.filters;
    return f.days.size > 0
        || f.startHour != null || f.endHour != null
        || f.exactHour != null
        || f.professor !== ''
        || f.units != null
        || f.group.trim() !== ''
        || f.hasTime || f.onlyAvailable || f.onlyFull
        || f.sortAsc != null;
}

/** Count of active filter dimensions (for badge) */
function countActiveFilters() {
    const f = state.filters;
    let n = 0;
    if (f.days.size) n++;
    if (f.startHour != null || f.endHour != null) n++;
    if (f.exactHour != null) n++;
    if (f.professor) n++;
    if (f.units != null) n++;
    if (f.group.trim()) n++;
    if (f.hasTime) n++;
    if (f.onlyAvailable) n++;
    if (f.onlyFull) n++;
    if (f.sortAsc) n++;
    return n;
}

/** Does the course satisfy all advanced filters? */
function matchesFilters(course) {
    const f = state.filters;

    if (f.hasTime && !course.schedule.length) return false;

    if (f.onlyAvailable) {
        const remaining = course.capacity - course.registered;
        if (course.capacity > 0 && remaining <= 0) return false;
        if (course.capacity === 0) return false;
    }

    // ظرفیت پر: only courses whose seats are all taken
    if (f.onlyFull) {
        if (course.capacity === 0 || course.registered < course.capacity) return false;
    }

    if (f.days.size) {
        if (!course.schedule.length) return false;
        if (!course.schedule.some(s => f.days.has(s.day))) return false;
    }

    // Range filter: every session must lie fully inside [start, end].
    if (f.startHour != null || f.endHour != null) {
        if (!course.schedule.length) return false;
        const lo = f.startHour != null ? f.startHour : 7;
        const hi = f.endHour != null ? f.endHour : 20;
        const ok = course.schedule.every(s => {
            const st = parseTime(s.start);
            const en = parseTime(s.end);
            return st >= lo && en <= hi;
        });
        if (!ok) return false;
    }

    // Exact-hour filter: at least one session runs during this hour
    if (f.exactHour != null) {
        if (!course.schedule.length) return false;
        const ok = course.schedule.some(s => {
            const st = parseTime(s.start);
            const en = parseTime(s.end);
            return st <= f.exactHour && en > f.exactHour;
        });
        if (!ok) return false;
    }

    if (f.professor && course.professor !== f.professor) return false;

    if (f.units != null) {
        if (f.units === '3plus') {
            if (course.units < 3) return false;
        } else if (course.units !== f.units) return false;
    }

    if (f.group.trim() && !faDigitsToLatin(course.group).includes(faDigitsToLatin(f.group.trim()))) return false;

    return true;
}

/** Sort the course list by name (asc/desc) per state.filters.sortAsc */
function sortCourses(courses) {
    const dir = state.filters.sortAsc;
    if (!dir) return courses;
    const sorted = [...courses].sort((a, b) => a.name.localeCompare(b.name, 'fa'));
    return dir === 'asc' ? sorted : sorted.reverse();
}

function filterCourses(query) {
    const normalizedQuery = (query || '').trim();
    let list = getListCourses();

    if (hasActiveFilters()) {
        list = list.filter(matchesFilters);
    }

    if (normalizedQuery) {
        // Normalize Persian digits in query to latin + collapse spaces/ZWNJ so
        // "در برنامه" matches the portal's "دربرنامه" spelling
        const q = normalizedQuery
            .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
            .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
        const qNorm = normalizedFaText(q);
        list = list.filter(c => matchesQuery(c, qNorm));
    }

    list = sortCourses(list);

    const filtered = hasActiveFilters();
    return { list, initial: !normalizedQuery && !filtered };
}

function scheduleTagsHtml(course) {
    if (!course.schedule.length) {
        return '<span class="schedule-tag muted">بدون زمان‌بندی مشخص</span>';
    }
    return course.schedule.map(s => {
        const parity = slotParityLabel(s);
        // Parity rides INSIDE the day/time tag — never a detached label
        return `<span class="schedule-tag">${escapeHtml(s.day)} ${toPersianTime(s.start)}-${toPersianTime(s.end)}${parity ? ` <b class="parity-inline">${parity}</b>` : ''}</span>`;
    }).join('');
}

/** Build a course card (shared by panel + mobile search) */
function courseCardHtml(course) {
    const courseId = getCourseId(course);
    const isSelected = state.selectedCourses.includes(courseId);
    const capacityFull = !isCapacityAvailable(course);
    const selectable = isSelected || isSelectable(course);

    const badge = capacityFull
        ? '<span class="course-badge full-badge">ظرفیت پر</span>'
        : '';
    // Origin labels: share-link import or kept exception (not from active dataset)
    const shareBadge = isShareOrigin(state.activeScheduleId, courseId)
        ? '<span class="course-badge origin-badge" title="این درس با لینک اشتراک وارد شده است">🔗 با لینک شیر</span>'
        : '';
    const exBadge = course.isException
        ? '<span class="course-badge exception-badge" title="این درس در دیتای فعلی نیست — از دیتای قبلی نگه داشته شده">⭯ استثنا</span>'
        : '';

    // Another group of THIS course is on the schedule → offer a swap
    // (with the capacity rule OFF, full groups are valid swap targets too)
    const selectedVariantId = getSelectedVariantId(course.code);
    const showSwap = !isSelected && selectedVariantId && selectedVariantId !== courseId &&
        (isCapacityAvailable(course) || !isValidationEnabled('capacity'));

    const swapBtn = showSwap
        ? `<button class="btn-swap-group" data-swap-from="${selectedVariantId}" data-swap-to="${courseId}">⇄ جابجا با گروه ${toPersianNumber(course.group)}</button>`
        : '';

    const btn = isSelected
        ? `<button class="btn-add-course selected" data-course-id="${courseId}">✓ اضافه شده - حذف</button>`
        : (selectable
            ? `<button class="btn-add-course" data-course-id="${courseId}" ${course.schedule.length ? '' : 'data-no-time="1"'}>+ افزودن به برنامه</button>`
            : `<button class="btn-add-course" disabled>ظرفیت تکمیل</button>`);

    // Identity stripe: the card carries the same color as its schedule blocks
    const accent = course.color || (course.isException ? colorForException(course) : 'var(--border-focus)');

    return `
        <div class="course-result ${isSelected ? 'selected-card' : ''} ${selectable ? '' : 'disabled'}" data-course-id="${courseId}" style="--course-accent: ${accent}">
            <div class="course-result-header">
                <span class="course-result-name"><span class="course-dot" aria-hidden="true"></span>${escapeHtml(course.name)} ${badge}${shareBadge}${exBadge}</span>
                <span class="course-result-code">${toPersianNumber(course.code)}</span>
            </div>
            <div class="course-result-meta">
                <span>استاد: ${escapeHtml(course.professor)}</span>
                <span>${formatUnits(course.units)} واحد</span>
                <span>گروه ${toPersianNumber(course.group)}</span>
                ${course.capacity > 0
                    ? `<span class="${capacityFull ? 'capacity-full' : 'capacity-ok'}">ظرفیت: ${toPersianNumber(course.registered)} از ${toPersianNumber(course.capacity)}</span>`
                    : '<span>ظرفیت: نامشخص</span>'}
            </div>
            <div class="course-result-schedule">${scheduleTagsHtml(course)}</div>
            ${showSwap && isValidationEnabled('duplicate') ? '' : btn}
            ${swapBtn}
        </div>
    `;
}

// Event delegation: ONE listener per list container handles every card
// button (add/remove/swap), including buttons inside future renders —
// the old code attached ~1300 listeners per re-render.
function bindCardButtons(container) {
    if (!container || container.dataset.delegated) return;
    container.dataset.delegated = '1';

    container.addEventListener('click', (e) => {
        const rmBtn = e.target.closest('.selected-item-remove[data-course-id]');
        if (rmBtn) {
            removeCourse(rmBtn.dataset.courseId);
            return;
        }
        const addBtn = e.target.closest('.btn-add-course[data-course-id]');
        if (addBtn) {
            e.stopPropagation();
            const courseId = addBtn.dataset.courseId;
            if (state.selectedCourses.includes(courseId)) {
                removeCourse(courseId);
            } else {
                addCourse(courseId);
            }
            return;
        }
        // Swap buttons: replace the selected group with this card's group
        const swapBtn = e.target.closest('.btn-swap-group[data-swap-to]');
        if (swapBtn) {
            e.stopPropagation();
            swapCourseGroup(swapBtn.dataset.swapFrom, swapBtn.dataset.swapTo);
            return;
        }
        // Card body click (no button hit): open the course info modal —
        // same interaction as the schedule chips and table blocks.
        const card = e.target.closest('.course-result[data-course-id]');
        if (card && !card.classList.contains('disabled')) {
            const course = findCourseById(card.dataset.courseId);
            if (course) showCourseModal(course);
        }
    });
}

// Only render the visible catalogue. Reuse the same paging logic on both
// layouts, with an explicit next button if IntersectionObserver is unavailable.
const COURSE_BATCH = 36;
let catalogueObserver = null;

function renderCatalogue(host, courses) {
    catalogueObserver?.disconnect();
    host.replaceChildren();
    host.scrollTop = 0;
    if (!courses.length) {
        host.innerHTML = '<div class="empty-state"><p>درسی با این مشخصات یافت نشد</p></div>';
        return;
    }
    bindCardButtons(host);
    const more = document.createElement('button');
    more.className = 'catalogue-more';
    more.type = 'button';
    more.textContent = 'نمایش دروس بیشتر';
    host.append(more);
    let offset = 0;
    function appendBatch() {
        const batch = courses.slice(offset, offset + COURSE_BATCH);
        more.insertAdjacentHTML('beforebegin', batch.map(courseCardHtml).join(''));
        offset += batch.length;
        if (offset >= courses.length) {
            catalogueObserver?.disconnect();
            more.remove();
        }
    }
    more.addEventListener('click', appendBatch);
    appendBatch();
    if (more.isConnected && 'IntersectionObserver' in window) {
        catalogueObserver = new IntersectionObserver(entries => {
            if (more.isConnected && entries.some(entry => entry.isIntersecting)) appendBatch();
        }, { root: host, rootMargin: '480px 0px' });
        catalogueObserver.observe(more);
    }
}

function showSearchResults() {
    if (!isMobileViewport()) return;
    const { list, initial } = filterCourses(elements.searchInput.value);
    elements.resultsCount.textContent = toPersianNumber(list.length) + (initial ? ' درس ارائه‌شده' : ' نتیجه');
    elements.btnFiltersApply.textContent = 'نمایش ' + toPersianNumber(list.length) + ' درس';
    renderCatalogue(elements.resultsList, list);
}

/* ── Mobile view switcher: schedule page vs courses page ── */
let activeMobileView = 'schedule';

function setMobileView(view) {
    if (view !== 'schedule' && view !== 'courses') return;
    if (!isMobileViewport()) view = 'schedule';
    const changed = activeMobileView !== view;
    activeMobileView = view;

    const courses = view === 'courses';
    const mobile = isMobileViewport();
    closeDockMenu();
    if (courses && isFitMode()) elements.btnFitTable.click();

    document.body.classList.toggle('view-courses', courses);
    elements.scheduleSection.classList.toggle('view-hidden', courses);
    elements.coursesPage.hidden = !courses;
    elements.searchSection.classList.toggle('view-hidden', mobile);
    elements.summaryControls.classList.toggle('view-hidden', mobile);
    elements.viewBtnSchedule.classList.toggle('active', !courses);
    elements.viewBtnSchedule.setAttribute('aria-pressed', String(!courses));
    elements.viewBtnCourses.classList.toggle('active', courses);
    elements.viewBtnCourses.setAttribute('aria-pressed', String(courses));

    // Retain search, accumulated batches and scroll position across switches.
    if (courses && !elements.resultsList.childElementCount) showSearchResults();
    if (changed && !courses) agendaDay = '';
    placeDockIndicator(!changed);
    if (changed && mobile) {
        window.scrollTo({ top: 0, behavior: 'instant' });
        if (!courses) renderAgenda();
        animateEntry(courses ? elements.coursesPage : elements.scheduleContainer, courses ? -1 : 1);
    }
}

function animateEntry(el, direction = 1) {
    if (!el.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.getAnimations().filter(a => a.id === 'entry').forEach(a => a.cancel());
    el.animate([
        { opacity: 0.45, transform: 'translateX(' + direction * 14 + 'px)' },
        { opacity: 1, transform: 'none' }
    ], { id: 'entry', duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' });
}

/** Slide the dock's selection pill under the active tab (GSAP-tweened by
 *  motion.js; instant on first paint, resize and desktop). */
function placeDockIndicator(instant) {
    const dock = elements.viewDock;
    const ind = elements.viewDockIndicator;
    if (!dock || !ind || !dock.offsetWidth) return;
    const btn = activeMobileView === 'courses' ? elements.viewBtnCourses : elements.viewBtnSchedule;
    if (!btn || !btn.offsetWidth) return;
    if (window.Motion) {
        Motion.dockPill(ind, btn.offsetLeft, btn.offsetWidth, instant);
        return;
    }
    ind.style.transform = `translateX(${btn.offsetLeft}px)`;
    ind.style.width = `${btn.offsetWidth}px`;
}

/* Mobile filters bottom-sheet: open/close */
function setFiltersModalOpen(open) {
    elements.filtersModal.classList.toggle('active', open);
    document.body.classList.toggle('modal-open', open);
    if (open) syncFilterBars();
}

/* Mobile custom-data info sheet */
function setCustomDataInfoOpen(open) {
    elements.customDataInfoModal.classList.toggle('active', open);
    document.body.classList.toggle('modal-open', open);
    if (open) {
        elements.cdiDesc.hidden = !state.customActive;
    }
}

/** Desktop panel list */
function renderPanelList() {
    if (isMobileViewport()) return;
    elements.panelCount.textContent = toPersianNumber(state.selectedCourses.length + '/' + getListCourses().length);
    const { list } = filterCourses(elements.panelSearch.value);
    renderCatalogue(elements.panelList, list);
}

/**
 * Targeted selection-state update: re-patch ONLY the cards whose visual
 * state actually changed (the touched course + its same-code variants that
 * offer a swap), instead of re-rendering the whole 1282-card list.
 * Falls back to nothing — callers keep their full refresh for structural
 * changes (filters, dataset swap, tab switch).
 */
function patchCardSelectionState(courseId) {
    const course = findCourseById(courseId);
    if (!course) return;
    const host = isMobileViewport() ? elements.resultsList : elements.panelList;
    host.querySelectorAll('.course-result[data-course-id]').forEach(card => {
        const item = findCourseById(card.dataset.courseId);
        if (item && item.code === course.code) card.outerHTML = courseCardHtml(item);
    });
}

/** Refresh every course list view */
function refreshLists() {
    if (!isMobileViewport()) renderPanelList();
    else if (activeMobileView === 'courses' || elements.resultsList.childElementCount) showSearchResults();
    if (elements.listModal.classList.contains('active')) {
        renderSelectedList();
    }
}

// ═══════════════════════════════════════════════════════════════
// COURSE MANAGEMENT
// ═══════════════════════════════════════════════════════════════

function getTotalUnits() {
    return state.selectedCourses.reduce((sum, id) => sum + (findCourseById(id)?.units || 0), 0);
}

/** ID of the currently selected group (variant) of `code`, or null */
function getSelectedVariantId(code) {
    const variant = state.selectedCourses
        .map(findCourseById)
        .find(c => c && c.code === code);
    return variant ? getCourseId(variant) : null;
}

/** Replace a selected group with another group of the same course.
 *  Conflict-checked against the REST of the schedule (the outgoing group
 *  is excluded). Returns true when the swap was applied. */
function swapCourseGroup(fromId, toId) {
    const fromCourse = findCourseById(fromId);
    const toCourse = findCourseById(toId);
    if (!fromCourse || !toCourse) return false;
    if (toCourse.code !== fromCourse.code || state.selectedCourses.includes(toId)) return false;
    const beforeIds = [...state.selectedCourses];
    const idx = state.selectedCourses.indexOf(fromId);
    if (idx === -1) {
        showToast('این گروه در برنامه نیست', 'warning');
        return false;
    }
    if (isValidationEnabled('capacity') && !isCapacityAvailable(toCourse)) {
        showToast(`ظرفیت گروه ${toPersianNumber(toCourse.group)} درس "${toCourse.name}" پر شده است`, 'error');
        return false;
    }

    // Conflict pass over every selected course EXCEPT the outgoing one
    if (isValidationEnabled('conflict')) {
        const rest = state.selectedCourses
            .filter(id => id !== fromId)
            .map(findCourseById)
            .filter(Boolean);
        const conflicts = collectConflicts(toCourse, rest);
        if (conflicts.length) {
            showConflictModal(toCourse, conflicts, fromId);
            return false;
        }
    }

    state.selectedCourses[idx] = toId;
    saveSchedules();
    updateSummary();
    patchCardSelectionState(toId);   // covers from/to: same code variants
    renderSchedule();
    pushHistory(beforeIds, slotsOfCourses([fromId]));

    // Swap = chess move: shine the incoming group, trail on the old cells
    shineCourses([toId], slotsOfCourses([fromId]));
    showToast(`"${toCourse.name}" به گروه ${toPersianNumber(toCourse.group)} جابجا شد`, 'success');
    return true;
}

function addCourse(courseId) {
    const course = findCourseById(courseId);
    if (!course) return;

    if (state.selectedCourses.includes(courseId)) {
        showToast('این درس قبلاً اضافه شده است', 'warning');
        return;
    }

    // Same course code in another group (e.g. گروه ۱ vs گروه ۲) counts as the
    // same course — a student takes it once, so block the duplicate
    if (isValidationEnabled('duplicate')) {
        const duplicate = state.selectedCourses
            .map(findCourseById)
            .find(c => c && c.code === course.code);
        if (duplicate) {
            showToast(`درس "${course.name}" را قبلاً برداشته‌اید (گروه ${toPersianNumber(duplicate.group)}) — هر درس فقط یک‌بار قابل انتخاب است`, 'warning');
            return;
        }
    }

    // Capacity full: selection blocked at the source too (not just UI)
    if (isValidationEnabled('capacity') && !isCapacityAvailable(course)) {
        showToast(`ظرفیت درس "${course.name}" پر شده است`, 'error');
        return;
    }

    // Block time conflicts (parity-aware: زوج/فرد sessions sharing a slot don't clash).
    // Reports EVERY clashing pair, not just the first course that clashes.
    if (isValidationEnabled('conflict')) {
        const selected = state.selectedCourses.map(findCourseById).filter(Boolean);
        const conflicts = collectConflicts(course, selected);
        if (conflicts.length) {
            showConflictModal(course, conflicts);
            return;
        }
    }

    const wasOverLimit = getTotalUnits() > CONFIG.MAX_UNITS;
    const beforeIds = [...state.selectedCourses];

    state.selectedCourses.push(courseId);
    saveSchedules();
    updateSummary();
    patchCardSelectionState(courseId);
    if (elements.listModal.classList.contains('active')) renderSelectedList();
    renderSchedule();
    pushHistory(beforeIds);

    // Chess-move feedback: shine on the new block + trail on its cells
    shineCourses([courseId], slotsOfCourses([courseId]));

    showToast(`درس "${course.name}" اضافه شد`, 'success');

    // Courses without fixed class time appear in the "سایر دروس" row
    if (!course.schedule.length) {
        showToast(`"${course.name}" ساعت کلاسی در دیتا ندارد و در ردیف «سایر دروس» جدول نمایش داده می‌شود`, 'info');
    }

    // 20-unit warning (non-blocking)
    const total = getTotalUnits();
    if (isValidationEnabled('units') && !wasOverLimit && total > CONFIG.MAX_UNITS) {
        showToast(`هشدار: جمع واحدها (${formatUnits(total)}) از ${toPersianNumber(CONFIG.MAX_UNITS)} واحد مجاز بیشتر شد!`, 'warning');
    }
}

function removeCourse(courseId) {
    const index = state.selectedCourses.indexOf(courseId);
    if (index === -1) return;

    const course = findCourseById(courseId);
    const beforeIds = [...state.selectedCourses];
    state.selectedCourses.splice(index, 1);
    saveSchedules();
    updateSummary();
    patchCardSelectionState(courseId);
    lastRenderWasStructural = false; // removal → ghost trail is the feedback
    renderSchedule();
    pushHistory(beforeIds, slotsOfCourses([courseId]));
    // Removed course leaves a ghost trail on its old cells
    if (course) ghostTrail(slotsOfCourses([courseId]), []);

    // The courses PAGE is persistent on mobile — just close other modals
    closeAllModals();

    if (course) showToast(`درس "${course.name}" حذف شد`, 'info');
}

function resetSchedule() {
    if (state.selectedCourses.length === 0) {
        showToast('برنامه خالی است', 'warning');
        return;
    }

    if (confirm('آیا مطمئن هستید که می‌خواهید تمام دروس این برنامه را حذف کنید؟ (تنظیمات ولیدیشن دست‌نخورده می‌ماند)')) {
        const beforeIds = [...state.selectedCourses];
        state.selectedCourses = [];
        state.unitsWarned = false;
        saveSchedules();
        updateSummary();
        refreshLists();
        renderSchedule();
        pushHistory(beforeIds, slotsOfCourses(beforeIds));
        ghostTrail(slotsOfCourses(beforeIds), []);
        showToast('برنامه ریست شد', 'info');
    }
}

// ═══════════════════════════════════════════════════════════════
// COURSE PRICES (data/couresPrice.html — code -> unit price)
// ═══════════════════════════════════════════════════════════════

/** Parse the portal price table: per row, course code + مبلغ واحد (unit price).
 *  Row layout: [checkbox][code][name][مبلغ واحد][واحد][مبلغ كل] */
function parsePriceTable(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const prices = {};
    doc.querySelectorAll('tr').forEach(row => {
        const cells = row.querySelectorAll('td');
        if (cells.length < 4) return;
        const code = cells[1].textContent.trim();
        const unitPrice = parseInt(cells[3].textContent.replace(/[^\d]/g, ''), 10);
        if (!/^\d+$/.test(code) || !unitPrice) return;
        prices[code] = unitPrice;
    });
    return prices;
}

/** Load prices fresh on every page load; cached copy as fallback */
async function loadPrices() {
    try {
        const response = await fetch(CONFIG.PRICES_FILE, { cache: 'no-store' });
        if (response.ok) {
            const prices = parsePriceTable(await response.text());
            if (Object.keys(prices).length) {
                state.prices = prices;
                try { localStorage.setItem(CONFIG.PRICES_KEY, JSON.stringify(prices)); } catch (e) { /* noop */ }
                return;
            }
        }
    } catch (error) {
        console.warn('Could not load price file:', error);
    }
    // Fallback: last successfully saved prices
    try {
        const saved = JSON.parse(localStorage.getItem(CONFIG.PRICES_KEY) || '{}');
        if (Object.keys(saved).length) state.prices = saved;
    } catch (e) { /* noop */ }
}

/** Unit price of a course (0 = unknown) */
function getCoursePrice(course) {
    return state.prices[course.code] || 0;
}

/** Total cost of the current selection (unit price × units per course) */
function getTotalCost() {
    return state.selectedCourses.reduce((sum, id) => {
        const course = findCourseById(id);
        if (!course) return sum;
        return sum + getCoursePrice(course) * course.units;
    }, 0);
}

/** 13500000 -> "۱۳,۵۰۰,۰۰۰" (Persian digits, thousands separators) */
function formatMoney(amount) {
    return toPersianNumber(amount.toLocaleString('en-US'));
}

/** Portal prices are Rial — display as Toman (÷ ۱۰) */
function formatToman(amountRial) {
    return formatMoney(Math.round(amountRial / 10)) + ' تومان';
}

/** Units over-limit flag: shown only when the units rule is ON for the active tab */
function updateUnitsFlag() {
    if (!elements.unitsFlag) return;
    const totalUnits = getTotalUnits();
    const overLimit = totalUnits > CONFIG.MAX_UNITS && isValidationEnabled('units');
    elements.totalUnits.classList.toggle('over-limit', overLimit);
    elements.unitsFlag.classList.toggle('visible', overLimit);
    elements.unitsFlagText.textContent =
        `جمع واحدها (${formatUnits(totalUnits)}) از ${toPersianNumber(CONFIG.MAX_UNITS)} واحد مجاز بیشتر شده است!`;
    elements.scheduleContainer.classList.toggle('over-limit', overLimit);
}

function popValue(el) {
    if (!el) return;
    el.classList.remove('value-pop');
    void el.offsetWidth; // restart the animation
    el.classList.add('value-pop');
}

function updateSummary() {
    const totalCourses = state.selectedCourses.length;
    const totalUnits = getTotalUnits();

    const count = toPersianNumber(totalCourses);
    elements.panelCount.textContent = count + '/' + toPersianNumber(getListCourses().length);
    elements.viewDockBadge.textContent = count;
    elements.viewDockBadge.classList.toggle('hidden', !totalCourses);
    elements.scheduleTabs.querySelectorAll('.active .schedule-tab-count, .schedule-tabs-trigger .schedule-tab-count')
        .forEach(el => { el.textContent = count; });

    // Feedback: counter pops when its value actually changes
    if (elements.selectedCount.textContent !== toPersianNumber(totalCourses)) popValue(elements.selectedCount);
    if (elements.totalUnits.textContent !== formatUnits(totalUnits)) popValue(elements.totalUnits);

    elements.selectedCount.textContent = toPersianNumber(totalCourses);
    // Fall back to the final value when animation is unavailable.
    let tweened = false;
    if (window.Motion && elements.totalUnits.dataset.val != null) {
        const prev = Number(elements.totalUnits.dataset.val) || 0;
        if (prev !== totalUnits) tweened = Motion.countTo(elements.totalUnits, prev, totalUnits, formatUnits);
    }
    if (!tweened) elements.totalUnits.textContent = formatUnits(totalUnits);
    elements.totalUnits.dataset.val = String(totalUnits);
    elements.limitUnits.textContent = toPersianNumber(CONFIG.MAX_UNITS);
    document.getElementById('mobileLimit').textContent = 'از ' + elements.limitUnits.textContent;

    // Over-limit styling (units rule OFF → flag hidden, counter stays normal)
    updateUnitsFlag();
    const overLimit = totalUnits > CONFIG.MAX_UNITS && isValidationEnabled('units');
    elements.totalUnits.classList.toggle('over-limit', overLimit);

    // Cost (هزینه) — unit price × units per selected course, shown in Toman
    if (elements.totalCost) {
        const totalCost = getTotalCost();
        elements.totalCost.textContent = totalCost ? formatToman(totalCost) : '—';
    }
}

// ═══════════════════════════════════════════════════════════════
// SCHEDULE RENDERING - MULTI-HOUR SPANNING (RTL aware)
// ═══════════════════════════════════════════════════════════════

function initializeScheduleTable() {
    state.currentHours = CONFIG.HOURS;
    state.currentTransposed = false;
    buildScheduleTable(CONFIG.HOURS);
}

function renderSchedule() {
    if (isFitMode()) {
        renderTransposedSchedule();
        syncScheduleEmpty();
        return;
    }
    // Normal grid on every viewport: day rows / hour columns. On phones the
    // wrapper scrolls horizontally so blocks keep their real hour positions;
    // the fullscreen fit button swaps to the compressed transposed grid.
    const hours = getScheduleHours();
    const hasFriday = [...state.selectedCourses, ...(state.overlaySchedule?.ids || [])]
        .some(id => findCourseById(id)?.schedule.some(slot => slot.day === 'جمعه'));
    const daysChanged = hasFriday !== state.gridDays.includes('جمعه');
    if (daysChanged) state.gridDays = hasFriday ? [...CONFIG.DAYS, 'جمعه'] : CONFIG.DAYS;
    if (daysChanged || JSON.stringify(hours) !== JSON.stringify(state.currentHours) ||
        state.currentTransposed) {
        state.currentHours = hours;
        state.currentTransposed = false;
        buildScheduleTable(hours);
    }

    elements.scheduleBody.querySelectorAll('.ghost-trail').forEach(el => el.remove());

    // ── Diff against the previous render ─────────────────────────
    // Rebuild map of every rendered slot → "courseId|start|end|day|parity"
    const fresh = {};
    const wants = {};
    // Identity of the previous render: if the table was rebuilt (hours changed
    // / tab switch) the whole DOM is new → play the structural entrance.
    // Otherwise diff old-vs-new keys and animate only the delta.
    const prevKeys = state._prevBlockKeys || null;
    const structural = lastRenderWasStructural || !prevKeys;
    state.selectedCourses.forEach(courseId => {
        const course = findCourseById(courseId);
        if (!course) return;
        course.schedule.forEach(slot => {
            wants[`${courseId}|${slot.start}|${slot.end}|${slot.day}|${slot.parity || ''}`] = slot;
        });
    });

    const wrapper = elements.scheduleBody.closest('.table-wrapper');
    const exiting = [];
    elements.scheduleBody.querySelectorAll('.course-block').forEach(el => {
        const key = `${el.dataset.courseId}|${el.dataset.start}|${el.dataset.end}|${el.dataset.day}|${el.dataset.parity || ''}`;
        if (el.classList.contains('course-block-overlay')) {
            el.remove();
            return;
        }
        const slot = wants[key];
        const sameWidth = slot && el.classList.contains('parity-half') === hasOppositeParityBlock(slot);
        if (sameWidth && !fresh[key] && !structural) {
            fresh[key] = el; // unchanged block: kept in place, zero animation
        } else {
            if (!slot && !structural && wrapper && window.Motion?.canAnimate()) exiting.push(cloneBlockForExit(el));
            el.remove();
        }
    });

    state.selectedCourses.forEach(courseId => {
        const course = findCourseById(courseId);
        if (!course) return;
        course.schedule.forEach(slot => {
            const key = `${courseId}|${slot.start}|${slot.end}|${slot.day}|${slot.parity || ''}`;
            if (!fresh[key]) renderCourseBlock(course, slot); // new block
        });
    });

    // Animate ONLY what changed: enter for new blocks, exit for removed ones.
    // Tab switch / table rebuild → fresh DOM, everything enters (structural).
    // Collect this render's keys for the next diff
    const newKeys = {};
    elements.scheduleBody.querySelectorAll('.course-block').forEach(el => {
        newKeys[`${el.dataset.courseId}|${el.dataset.start}|${el.dataset.end}|${el.dataset.day}|${el.dataset.parity || ''}`] = 1;
    });
    state._prevBlockKeys = newKeys;

    if (window.Motion) {
        if (structural) {
            Motion.blocksIn(elements.scheduleBody.querySelectorAll('.course-block'));
        } else {
            const addedEls = Object.keys(newKeys).filter(k => !prevKeys[k])
                .map(k => elements.scheduleBody.querySelector(
                    `.course-block[data-course-id="${CSS.escape(k.split('|')[0])}"][data-start="${CSS.escape(k.split('|')[1])}"][data-day="${CSS.escape(k.split('|')[3])}"]`))
                .filter(Boolean);
            Motion.blocksIn(addedEls);
            if (exiting.length) Motion.blockOut(exiting);
        }
    }
    lastRenderWasStructural = false; // consumed — next render diffs by default

    renderOverlayBlocks();
    renderNotimeChips();
    syncScheduleEmpty();
    renderAgenda();
}

let preferGrid = false;
let agendaDay = '';
let agendaTab = null;

function renderAgenda() {
    const container = elements.scheduleContainer;
    const toggle = document.getElementById('toggleLayout');
    const grid = preferGrid || !!state.overlaySchedule;
    container.classList.toggle('show-grid', grid);
    toggle.disabled = !!state.overlaySchedule;
    toggle.setAttribute('aria-label', grid ? 'نمای روزانه' : 'نمای جدولی');
    toggle.setAttribute('aria-pressed', String(grid));
    toggle.querySelector('span').textContent = grid ? 'روزانه' : 'جدول';
    if (!isMobileViewport() || activeMobileView === 'courses' || grid) return;

    const days = document.getElementById('agendaDays');
    const sessions = document.getElementById('agendaSessions');
    const courses = state.selectedCourses.map(findCourseById).filter(Boolean);
    document.getElementById('agendaEmpty').hidden = !!courses.length;
    if (agendaTab !== state.activeScheduleId || !courses.length) agendaDay = '';
    agendaTab = state.activeScheduleId;
    days.replaceChildren();
    sessions.replaceChildren();
    if (!courses.length) return;

    const groups = new Map(CONFIG.DAYS.map(day => [day, []]));
    const untimed = [];
    for (const course of courses) {
        if (!course.schedule.length) untimed.push({ course });
        for (const slot of course.schedule) {
            if (!groups.has(slot.day)) groups.set(slot.day, []);
            groups.get(slot.day).push({ course, slot });
        }
    }
    if (untimed.length) groups.set('بدون ساعت', untimed);
    if (!groups.get(agendaDay)?.length) agendaDay = '';

    const addDay = (day, entries) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('aria-pressed', String(day === agendaDay));
        btn.textContent = day || 'کل هفته';
        if (entries) {
            const n = document.createElement('span');
            n.textContent = toPersianNumber(entries.length);
            btn.append(n);
        }
        btn.addEventListener('click', () => {
            agendaDay = day;
            renderAgenda();
            days.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
            animateEntry(sessions);
        });
        days.append(btn);
    };
    addDay('');
    for (const [day, entries] of groups) {
        if (!entries.length) continue;
        addDay(day, entries);
        if (agendaDay && agendaDay !== day) continue;
        const heading = document.createElement('h3');
        heading.textContent = day;
        sessions.append(heading);
        entries.sort((a, b) => a.slot ? parseTime(a.slot.start) - parseTime(b.slot.start) : 0);
        for (const { course, slot } of entries) {
            const btn = document.createElement('button');
            btn.className = 'agenda-session';
            btn.type = 'button';
            btn.style.setProperty('--course-accent', course.color || colorForException(course));
            const parity = slotParityLabel(slot);
            if (slot) {
                const time = document.createElement('span');
                time.className = 'agenda-time';
                time.dir = 'ltr';
                time.textContent = toPersianTime(slot.start) + '\n' + toPersianTime(slot.end);
                btn.append(time);
            }
            const description = document.createElement('span');
            const title = document.createElement('strong');
            title.textContent = course.name;
            description.append(title, course.professor + ' · گروه ' + toPersianNumber(course.group));
            if (parity) description.append(' · هفته ' + parity);
            const units = document.createElement('span');
            units.textContent = formatUnits(course.units) + ' واحد';
            btn.append(description, units);
            btn.addEventListener('click', () => showCourseModal(course));
            sessions.append(btn);
        }
    }
    const active = days.querySelector('[aria-pressed="true"]');
    days.scrollLeft = active.offsetLeft + (active.offsetWidth - days.clientWidth) / 2;
}

/** Composed getting-started view over the grid while the plan has no course */
function syncScheduleEmpty() {
    const el = document.getElementById('scheduleEmpty');
    if (!el) return;
    const hasCourses = state.overlaySchedule || state.selectedCourses.some(id => !!findCourseById(id));
    el.hidden = !!hasCourses;
    elements.scheduleContainer.classList.toggle('empty-plan', !hasCourses);
    if (!hasCourses) preferGrid = false;
}

/** True right after table rebuild/tab switch → blocks play their entrance */
let lastRenderWasStructural = true;

/** Union of base grid hours + every hour covered by selected courses */
function getScheduleHours() {
    const hours = new Set(CONFIG.HOURS);
    const collect = (id) => {
        const course = findCourseById(id);
        if (!course) return;
        course.schedule.forEach(s => {
            const start = Math.floor(parseTime(s.start));
            const end = parseTime(s.end);
            for (let h = start; h < end && h < 24; h++) hours.add(h);
        });
    };
    state.selectedCourses.forEach(collect);
    // Comparison overlay widens the grid too (its blocks need real cells)
    if (state.overlaySchedule) state.overlaySchedule.ids.forEach(collect);
    return Array.from(hours).sort((a, b) => a - b);
}

function buildScheduleTable(hours) {
    // Header hours
    const theadRow = elements.scheduleTable.querySelector('.time-header');
    theadRow.innerHTML = '<th class="day-header">روز / ساعت</th>' +
        hours.map(h => `<th>${String(h).padStart(2, '0')}:00</th>`).join('');

    elements.scheduleBody.innerHTML = '';

    // Day rows
    state.gridDays.forEach(day => {
        const row = document.createElement('tr');
        row.className = 'day-row';
        row.dataset.day = day;

        const dayCell = document.createElement('th');
        dayCell.textContent = day;
        row.appendChild(dayCell);

        hours.forEach(hour => {
            const cell = document.createElement('td');
            cell.dataset.hour = hour;
            cell.dataset.day = day;
            row.appendChild(cell);
        });

        elements.scheduleBody.appendChild(row);
    });

    // Extra row: courses without fixed class time (project/internship ...)
    const notimeRow = document.createElement('tr');
    notimeRow.className = 'day-row notime-row';
    const notimeTh = document.createElement('th');
    notimeTh.textContent = 'سایر دروس';
    notimeRow.appendChild(notimeTh);
    const notimeCell = document.createElement('td');
    notimeCell.colSpan = hours.length;
    notimeCell.className = 'notime-cell';
    notimeRow.appendChild(notimeCell);
    elements.scheduleBody.appendChild(notimeRow);
}

/** Chips for selected courses that have no fixed class time */
function renderNotimeChips() {
    const cell = elements.scheduleBody.querySelector('.notime-cell');
    if (!cell) return;
    cell.innerHTML = '';

    state.selectedCourses.forEach(courseId => {
        const course = findCourseById(courseId);
        if (!course || course.schedule.length) return;

        const chip = document.createElement('div');
        chip.className = 'notime-chip';
        chip.style.borderColor = course.color;
        chip.dataset.courseId = getCourseId(course);

        chip.innerHTML = `
            <span class="notime-chip-name">${escapeHtml(course.name)}</span>
            <span class="notime-chip-meta">گروه ${toPersianNumber(course.group)} • ${formatUnits(course.units)} واحد • بدون ساعت کلاس</span>`;

        chip.addEventListener('click', () => showCourseModal(course));
        cell.appendChild(chip);
    });

    // Hide the row entirely when empty
    cell.closest('tr').style.display = cell.children.length ? '' : 'none';
}

/** Static snapshot clone of a block for its exit animation — appended to
 *  the table wrapper (absolute) while the real block is already gone */
function cloneBlockForExit(el) {
    const clone = el.cloneNode(true);
    clone.dataset.courseId = el.dataset.courseId;
    const cell = el.parentElement;
    const wrapper = elements.scheduleBody.closest('.table-wrapper');
    if (!cell || !wrapper) return clone; // caller discards on onComplete
    const wr = wrapper.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    clone.style.left = `${Math.round(rect.left - wr.left + wrapper.scrollLeft)}px`;
    clone.style.top = `${Math.round(rect.top - wr.top + wrapper.scrollTop)}px`;
    clone.style.width = `${Math.round(rect.width)}px`;
    clone.style.height = `${Math.round(rect.height)}px`;
    clone.style.right = 'auto';
    clone.style.bottom = 'auto';
    clone.style.position = 'absolute';
    clone.style.zIndex = '30';
    clone.style.margin = '0';
    clone.style.pointerEvents = 'none';
    clone.setAttribute('aria-hidden', 'true');
    wrapper.appendChild(clone);
    return clone;
}

/** Shared factory: block element with content + click handler (no positioning) */
function createCourseBlock(course, slot, extraClass) {
    const block = document.createElement('div');
    const parity = slotParityLabel(slot);
    block.className = extraClass ? `course-block ${extraClass}` : 'course-block';
    if (parity) block.classList.add(`parity-${slot.parity}`);
    if (course.isException) block.classList.add('course-block-exception');
    if (isShareOrigin(state.activeScheduleId, getCourseId(course))) block.classList.add('course-block-share');
    block.style.backgroundColor = course.color;
    block.dataset.courseId = getCourseId(course);
    // Slot geometry for diff-based re-renders: unchanged blocks are kept
    // in place, only added/removed ones animate
    block.dataset.start = String(slot.start);
    block.dataset.end = String(slot.end);
    block.dataset.day = String(slot.day);
    if (slot.parity) block.dataset.parity = String(slot.parity);
    block.innerHTML = `
        ${parity ? `<span class="course-block-parity">${parity}</span>` : ''}
        ${course.isException ? '<span class="course-block-origin" title="در دیتای فعلی نیست — استثنا از دیتای قبلی">⭯</span>' : ''}
        ${isShareOrigin(state.activeScheduleId, getCourseId(course)) ? '<span class="course-block-origin" title="واردشده با لینک شیر">🔗</span>' : ''}
        <span class="course-block-name">${escapeHtml(course.name)}</span>
        <span class="course-block-time">${toPersianTime(slot.start)}-${toPersianTime(slot.end)}</span>
        <span class="course-block-group">گروه ${toPersianNumber(course.group)}</span>
    `;
    block.addEventListener('click', () => showCourseModal(course));
    return block;
}

function renderCourseBlock(course, slot, targetCell, spanRows = 1) {
    const startTime = parseTime(slot.start);
    const endTime = parseTime(slot.end);
    const startHour = Math.floor(startTime);
    const duration = endTime - startTime;
    if (duration <= 0) return;

    if (state.currentTransposed) {
        // Transposed grid (fit-mode fullscreen): the block lives in its
        // START-hour cell. Multi-hour slots stretch DOWNWARD across the
        // covered rows (8-10 fills rows 8 AND 9) — final height is measured
        // from real cell geometry in the post-pass below, so wrapped titles
        // and row heights never break the span.
        const block = createCourseBlock(course, slot, 'course-block-flow');
        if (spanRows > 1) {
            block.dataset.spanRows = spanRows;
            block.dataset.spanEndHour = startHour + spanRows - 1;
            block.dataset.spanDay = slot.day;
            targetCell.style.position = 'relative';
        }
        targetCell.appendChild(block);
        return;
    }

    // Normal grid: day rows / hour columns
    const startCell = elements.scheduleBody.querySelector(
        `tr[data-day="${slot.day}"] td[data-hour="${startHour}"]`);
    if (!startCell) return;

    const block = createCourseBlock(course, slot);
    // RTL: time flows right-to-left — anchor to the RIGHT edge of the cell
    // and stretch leftwards across the covered hours
    const offsetPercent = ((startTime - startHour) / 1) * 100;

    // Parity sharing: a زوج/فرد block only shrinks to half width when an
    // opposite-parity block occupies the SAME slot — a lone one stays full.
    // hasOppositeParityBlock reads state (not DOM), so render order is safe.
    if (hasOppositeParityBlock(slot)) {
        const half = duration * 50;
        if (slot.parity === 'even') {
            // Even weeks (زوج): right half — anchored at the slot's right edge
            block.style.right = `${offsetPercent}%`;
            block.style.width = `${half}%`;
        } else {
            // Odd weeks (فرد): left half — push past the even block's half
            block.style.right = `${offsetPercent + half}%`;
            block.style.width = `${half}%`;
        }
        block.classList.add('parity-half');
    } else {
        block.style.right = `${offsetPercent}%`;
        block.style.width = `${duration * 100}%`;
    }
    startCell.appendChild(block);
}

/** Does an opposite-parity (زوج/فرد) block already occupy this exact slot? */
function hasOppositeParityBlock(slot) {
    if (slotParityLabel(slot) === null) return false;
    const opposite = slot.parity === 'even' ? 'odd' : 'even';
    return state.selectedCourses.some(id => {
        const other = findCourseById(id);
        if (!other) return false;
        return other.schedule.some(s2 =>
            s2.day === slot.day && s2.start === slot.start && s2.end === slot.end &&
            s2.cadence === 'biweekly' && s2.parity === opposite);
    });
}

// ── Transposed fit-mode grid ────────────────────────────────────
// Fullscreen (fit button): hours as rows, days as columns. The table becomes
// tall and narrow so it fits the phone width without horizontal scroll.
// Empty hour rows collapse to a slim strip; empty day columns stay narrow.

const DAY_SHORT = { 'جمعه': 'ج', 'شنبه': 'ش', 'یکشنبه': 'ی', 'دوشنبه': 'د', 'سه‌شنبه': 'س', 'چهارشنبه': 'چ', 'پنجشنبه': 'پ' };

/** Union of base hours + selected-course hours, in the transposed grid */
function getTransposedHours() {
    return getScheduleHours();
}

function buildTransposedTable(hours) {
    const theadRow = elements.scheduleTable.querySelector('.time-header');
    // RTL row: time label first (right), then days right-to-left
    theadRow.innerHTML = '<th class="day-header hour-col-header">ساعت / روز</th>' +
        state.gridDays.map(d => `<th class="day-col-header">${DAY_SHORT[d] || d}</th>`).join('');

    elements.scheduleBody.innerHTML = '';

    hours.forEach(hour => {
        const row = document.createElement('tr');
        row.className = 'day-row hour-row';
        row.dataset.hour = hour;

        const timeCell = document.createElement('th');
        timeCell.textContent = `${String(hour).padStart(2, '0')}:00`;
        timeCell.className = 'hour-label';
        row.appendChild(timeCell);

        state.gridDays.forEach(day => {
            const cell = document.createElement('td');
            cell.dataset.hour = hour;
            cell.dataset.day = day;
            row.appendChild(cell);
        });

        elements.scheduleBody.appendChild(row);
    });

    // Extra row: courses without fixed class time
    const notimeRow = document.createElement('tr');
    notimeRow.className = 'day-row notime-row';
    const notimeTh = document.createElement('th');
    notimeTh.textContent = 'سایر';
    notimeTh.className = 'hour-label';
    notimeRow.appendChild(notimeTh);
    const notimeCell = document.createElement('td');
    notimeCell.colSpan = state.gridDays.length;
    notimeCell.className = 'notime-cell';
    notimeRow.appendChild(notimeCell);
    elements.scheduleBody.appendChild(notimeRow);
}

function renderTransposedSchedule() {
    const hours = getTransposedHours();
    if (JSON.stringify(hours) !== JSON.stringify(state.currentHours) ||
        !state.currentTransposed) {
        state.currentHours = hours;
        state.currentTransposed = true;
        buildTransposedTable(hours);
    }

    elements.scheduleBody.querySelectorAll('.course-block').forEach(el => el.remove());
    elements.scheduleBody.querySelectorAll('.ghost-trail').forEach(el => el.remove());
    elements.scheduleBody.querySelectorAll('td.span-covered').forEach(el => el.classList.remove('span-covered'));

    state.selectedCourses.forEach(courseId => {
        const course = findCourseById(courseId);
        if (!course) return;
        course.schedule.forEach(slot => {
            // Transposed: the block lives in its START-hour row and stretches
            // DOWNWARD across every row its duration covers (8-10 spans rows
            // 8 and 9), mirroring the horizontal span of the normal grid
            const startHour = Math.floor(parseTime(slot.start));
            const endHour = Math.ceil(parseTime(slot.end));
            const cell = elements.scheduleBody.querySelector(
                `tr[data-hour="${startHour}"] td[data-day="${slot.day}"]`);
            if (cell) {
                const span = Math.max(1, endHour - startHour);
                renderCourseBlock(course, slot, cell, span);
            }
        });
    });

    // Keep every occupied row at full height, including the middle of long classes.
    elements.scheduleBody.querySelectorAll('.course-block[data-span-rows]').forEach(block => {
        for (let h = Number(block.parentElement.dataset.hour) + 1; h <= Number(block.dataset.spanEndHour); h++) {
            const cell = elements.scheduleBody.querySelector(
                `tr[data-hour="${h}"] td[data-day="${block.dataset.spanDay}"]`);
            cell?.classList.add('span-covered');
        }
    });

    // Collapse hour rows that have no course block in any day cell — rows a
    // multi-hour block flows over count as occupied
    elements.scheduleBody.querySelectorAll('tr.hour-row').forEach(row => {
        const hasBlock = [...row.querySelectorAll('td')].some(td => td.children.length);
        const covered = row.querySelector('td.span-covered') !== null;
        row.classList.toggle('empty-row', !hasBlock && !covered);
    });

    // Post-pass: size each multi-hour block to the real geometric span between
    // its start cell and the bottom of the last covered row (handles wrapped
    // titles and variable row heights)
    elements.scheduleBody.querySelectorAll('.course-block[data-span-rows]').forEach(block => {
        const endHour = block.dataset.spanEndHour;
        const day = block.dataset.spanDay;
        const lastCell = elements.scheduleBody.querySelector(
            `tr[data-hour="${endHour}"] td[data-day="${day}"]`);
        if (!lastCell) return;
        const cell = block.parentElement;
        const top = cell.getBoundingClientRect().top;
        const bottom = lastCell.getBoundingClientRect().bottom;
        const siblings = [...cell.querySelectorAll('.course-block[data-span-rows]')];
        const height = Math.round((bottom - top) / siblings.length);
        block.style.top = (2 + height * siblings.indexOf(block)) + 'px';
        block.style.height = Math.max(20, height - 4) + 'px';
    });

    renderNotimeChips();
}

// ═══════════════════════════════════════════════════════════════
// ICS CALENDAR EXPORT — standard .ics file for Google Calendar /
// any phone calendar app. Pure client-side, no dependencies.
// ═══════════════════════════════════════════════════════════════

/** ICS needs concrete gregorian dates: anchor the recurring weekly events
 *  on the coming Saturday (شنبه — the Iranian first weekday). Students
 *  re-import each term; RRULE keeps sessions weekly. */
function icsFirstOccurrenceDate() {
    const now = new Date();
    const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    const daysUntilSaturday = (6 - d.getUTCDay() + 7) % 7;
    d.setUTCDate(d.getUTCDate() + daysUntilSaturday);
    return d;
}

function icsStamp(d) {
    return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Build the RFC 5545 ICS text for every selected course's sessions.
 *  Class times are Tehran local (UTC+3:30) — declared via TZID-free
 *  floating local time to keep the file dependency-free. */
function escapeIcsText(text) {
    return text.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, '\\$&');
}

function buildIcsContent(firstParity = 'odd') {
    const firstSaturday = icsFirstOccurrenceDate();
    const dayIndex = { 'شنبه': 0, 'یکشنبه': 1, 'دوشنبه': 2, 'سه‌شنبه': 3, 'چهارشنبه': 4, 'پنجشنبه': 5, 'جمعه': 6 };
    const byDay = ['SA', 'SU', 'MO', 'TU', 'WE', 'TH', 'FR'];

    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Unit Selection Scheduler//FA//',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'X-WR-CALNAME:برنامه واحد ترم',
        'X-WR-TIMEZONE:Asia/Tehran'
    ];

    let uidCounter = 0;
    state.selectedCourses.forEach(courseId => {
        const course = findCourseById(courseId);
        if (!course || !course.schedule.length) return;
        course.schedule.forEach(slot => {
            const di = dayIndex[slot.day];
            if (di === undefined) return;
            const dayBase = new Date(firstSaturday);
            const alternating = slot.cadence === 'biweekly';
            const offset = alternating && slotParityLabel(slot) && slot.parity !== firstParity ? 7 : 0;
            dayBase.setUTCDate(dayBase.getUTCDate() + di + offset);
            const t0 = parseTime(slot.start);
            const t1 = parseTime(slot.end);
            // Floating local time (no Z suffix) — calendars treat it as local,
            // which is exactly right for a Tehran class schedule.
            const fmt = (h, m) => `${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}00`;
            const dtStart = `${icsStamp(dayBase).slice(0, 8)}T${fmt(Math.floor(t0), Math.round((t0 % 1) * 60))}`;
            const dtEnd = `${icsStamp(dayBase).slice(0, 8)}T${fmt(Math.floor(t1), Math.round((t1 % 1) * 60))}`;

            const summary = `${course.name} (گروه ${course.group})`;
            const desc = [
                `استاد: ${course.professor}`,
                `کد درس: ${course.code}`,
                `واحد: ${formatUnits(course.units)}`
            ].join('\\n');

            lines.push(
                'BEGIN:VEVENT',
                `UID:unit-${Date.now()}-${uidCounter++}@unit-selection`,
                `DTSTAMP:${icsStamp(new Date())}`,
                `DTSTART:${dtStart}`,
                `DTEND:${dtEnd}`,
                `SUMMARY:${escapeIcsText(summary)}`,
                `DESCRIPTION:${escapeIcsText(desc)}`,
                `RRULE:FREQ=WEEKLY;${alternating ? 'INTERVAL=2;' : ''}BYDAY=${byDay[di]}`,
                'END:VEVENT'
            );
        });
    });

    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
}

/** Download the active schedule as .ics */
function exportIcs() {
    if (state.selectedCourses.length === 0) {
        showToast('برنامه خالی است', 'warning');
        return;
    }
    const hasTimed = state.selectedCourses.some(id => {
        const c = findCourseById(id);
        return c && c.schedule.length;
    });
    if (!hasTimed) {
        showToast('هیچ درسی ساعت کلاسی ندارد — چیزی برای تقویم نیست', 'warning');
        return;
    }
    try {
        const blob = new Blob([buildIcsContent(document.getElementById('icsFirstWeek').value)], { type: 'text/calendar;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `schedule-${new Date().toISOString().slice(0, 10)}.ics`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('فایل تقویم (ICS) دانلود شد — در Google Calendar یا تقویم گوشی Import کنید', 'success');
    } catch (e) {
        console.error('ICS export failed:', e);
        showToast('خطا در ساخت فایل تقویم', 'error');
    }
}

// ═══════════════════════════════════════════════════════════════
// SCHEDULE COMPARISON — units/cost/shared/unique across tabs
// ═══════════════════════════════════════════════════════════════

function openCompareModal() {
    if (state.schedules.length < 2) {
        showToast('برای مقایسه حداقل ۲ برنامه لازم است — یک برنامه‌ی دیگر بساز', 'warning');
        return;
    }
    renderCompareModal();
    elements.compareModal.classList.add('active');
}

function renderCompareModal() {
    const grid = elements.compareGrid;
    const schedules = state.schedules;

    const perSchedule = schedules.map(t => {
        const courses = t.courses.map(id => findCourseInTabById(t.id, id)).filter(Boolean);
        const units = courses.reduce((sum, c) => sum + c.units, 0);
        const cost = courses.reduce((sum, c) => {
            const p = getCoursePrice(c);
            return sum + (p ? p * c.units : 0);
        }, 0);
        const days = {};
        courses.forEach(c => c.schedule.forEach(s => {
            days[s.day] = (days[s.day] || 0) + (parseTime(s.end) - parseTime(s.start));
        }));
        return { tab: t, courses, units, cost, days, ids: new Set(courses.map(c => getCourseId(c))) };
    });

    // shared = present in EVERY schedule
    const allIds = perSchedule.map(p => p.ids);
    const shared = [...allIds[0]].filter(id => allIds.every(set => set.has(id)));
    const sharedNames = shared.map(id => (findCourseById(id) || {}).name).filter(Boolean);

    grid.innerHTML = `
        <div class="compare-table-wrap">
            <table class="compare-table">
                <thead>
                    <tr>
                        <th class="compare-metric-head">شاخص</th>
                        ${perSchedule.map(p => `<th>${escapeHtml(p.tab.name)}${p.tab.id === state.activeScheduleId ? ' <span class="compare-active-tag">فعال</span>' : ''}</th>`).join('')}
                    </tr>
                </thead>
                <tbody>
                    <tr><td class="compare-metric">تعداد درس</td>${perSchedule.map(p => `<td>${toPersianNumber(p.courses.length)}</td>`).join('')}</tr>
                    <tr><td class="compare-metric">جمع واحد</td>${perSchedule.map(p => `<td><strong>${formatUnits(p.units)}</strong></td>`).join('')}</tr>
                    <tr><td class="compare-metric">جمع هزینه</td>${perSchedule.map(p => `<td>${formatToman(p.cost)}</td>`).join('')}</tr>
                    <tr><td class="compare-metric">شلوغ‌ترین روزها</td>${perSchedule.map(p => {
                        const busy = Object.entries(p.days).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([d]) => d);
                        return `<td>${busy.length ? escapeHtml(busy.join('، ')) : '—'}</td>`;
                    }).join('')}</tr>
                    <tr><td class="compare-metric">دروس منحصربه‌فرد</td>${perSchedule.map(p => {
                        const uniq = [...p.ids].filter(id => !allIds.some(o => o !== p.ids && o.has(id)));
                        return `<td>${toPersianNumber(uniq.length)}</td>`;
                    }).join('')}</tr>
                </tbody>
            </table>
        </div>
        ${sharedNames.length ? `
            <div class="compare-shared">
                <span class="compare-shared-label">دروس مشترک (${toPersianNumber(sharedNames.length)}):</span>
                ${sharedNames.map(n => `<span class="compare-shared-chip">${escapeHtml(n)}</span>`).join('')}
            </div>` : ''}
        <div class="compare-note">مقایسه بر اساس دروس ثبت‌شده در هر برنامه است — هزینه‌های نامشخص محاسبه نمی‌شوند.</div>`;
}

// ═══════════════════════════════════════════════════════════════
// FRIEND TIME-SYNC — paste a friend's share link, find shared
// courses + common free slots (everything client-side)
// ═══════════════════════════════════════════════════════════════

function openSyncModal() {
    elements.syncInput.value = '';
    elements.syncResult.hidden = true;
    elements.syncModal.classList.add('active');
    setTimeout(() => elements.syncInput.focus(), 250);
}

function runFriendSync() {
    const raw = elements.syncInput.value.trim();
    if (!raw) {
        showToast('لینک شیر دوستت را اینجا بگذار', 'warning');
        return;
    }

    let payload;
    try {
        const hashIdx = raw.indexOf('#');
        if (hashIdx === -1) throw new Error('no hash');
        payload = JSON.parse(decodeURIComponent(escape(atob(raw.slice(hashIdx + 1)))));
    } catch (e) {
        showToast('لینک نامعتبر است — لینک شیر برنامه را کامل paste کن', 'error');
        return;
    }
    const friendIds = Array.isArray(payload.c) ? payload.c.filter(id => typeof id === 'string') : [];
    if (!friendIds.length) {
        showToast('برنامه‌ی دوستت خالی است', 'warning');
        return;
    }

    const all = [...state.defaultCourses, ...state.customCourses];
    const known = new Set(all.map(c => getCourseId(c)));
    const friendCourses = friendIds.map(id => findCourseById(id)).filter(Boolean);
    const unknownCount = friendIds.filter(id => !known.has(id)).length;

    const myIds = new Set(state.selectedCourses);
    const sharedIds = friendIds.filter(id => myIds.has(id));
    const sharedCourses = sharedIds.map(id => findCourseById(id)).filter(Boolean);

    // Busy intervals per day: mine + friend's valid courses
    const myCourses = state.selectedCourses.map(id => findCourseById(id)).filter(Boolean);
    const busy = { mine: {}, friend: {} };
    const addBusy = (map, course) => course.schedule.forEach(s => {
        (map[s.day] = map[s.day] || []).push([parseTime(s.start), parseTime(s.end)]);
    });
    myCourses.forEach(c => addBusy(busy.mine, c));
    friendCourses.forEach(c => addBusy(busy.friend, c));

    // Shared class times per day: overlaps between MY schedule and MY
    // FRIEND's schedule (hours when both are in class — together or apart)
    const sharedTimes = [];
    [...CONFIG.DAYS, 'جمعه'].forEach(day => {
        const mine = (busy.mine[day] || []).slice().sort((a, b) => a[0] - b[0]);
        const theirs = (busy.friend[day] || []).slice().sort((a, b) => a[0] - b[0]);
        const overlaps = [];
        mine.forEach(([ms, me]) => {
            theirs.forEach(([fs, fe]) => {
                const s = Math.max(ms, fs), e = Math.min(me, fe);
                if (e - s > 0.01) overlaps.push([s, e]);
            });
        });
        if (overlaps.length) {
            overlaps.sort((a, b) => a[0] - b[0]);
            // merge touching/overlapping intervals so ranges stay clean
            const merged = [overlaps[0]];
            overlaps.slice(1).forEach(([s, e]) => {
                const last = merged[merged.length - 1];
                if (s <= last[1] + 0.01) last[1] = Math.max(last[1], e);
                else merged.push([s, e]);
            });
            sharedTimes.push({
                day,
                ranges: merged.map(([a, b]) => `${minutesToTime(Math.round(a * 60))}–${minutesToTime(Math.round(b * 60))}`),
                hours: merged.reduce((acc, [a, b]) => acc + (b - a), 0)
            });
        }
    });

    renderSyncResult(friendCourses, sharedCourses, sharedTimes, unknownCount);
}

function renderSyncResult(friendCourses, sharedCourses, sharedTimes, unknownCount) {
    const box = elements.syncResult;
    const sharedNames = sharedCourses.map(c => c.name);
    const sharedSet = new Set(sharedCourses);
    const friendOnly = friendCourses.filter(c => !sharedSet.has(c));

    box.innerHTML = `
        <div class="sync-section">
            <div class="sync-stat-row">
                <div class="sync-stat"><span class="sync-stat-value">${toPersianNumber(friendCourses.length)}</span><span class="sync-stat-label">درس دوستت</span></div>
                <div class="sync-stat shared"><span class="sync-stat-value">${toPersianNumber(sharedCourses.length)}</span><span class="sync-stat-label">مشترک</span></div>
                <div class="sync-stat"><span class="sync-stat-value">${toPersianNumber(sharedTimes.length)}</span><span class="sync-stat-label">روز هم‌کلاسی</span></div>
            </div>
            ${unknownCount ? `<div class="sync-warn">${toPersianNumber(unknownCount)} درس از برنامه‌ی دوستت در دیتای فعلی پیدا نشد.</div>` : ''}
        </div>

        <div class="sync-section">
            <h4 class="sync-section-title">👥 دروس مشترک</h4>
            ${sharedNames.length
                ? `<div class="sync-chips">${sharedNames.map(n => `<span class="sync-chip shared">${escapeHtml(n)}</span>`).join('')}</div>`
                : '<div class="sync-empty">هیچ درس مشترکی ندارید</div>'}
            ${friendOnly.length ? `
                <h4 class="sync-section-title">📚 فقط برنامه‌ی دوستت</h4>
                <div class="sync-chips">${friendOnly.slice(0, 12).map(c => `<span class="sync-chip">${escapeHtml(c.name)}</span>`).join('')}${friendOnly.length > 12 ? `<span class="sync-chip more">+${toPersianNumber(friendOnly.length - 12)}</span>` : ''}</div>` : ''}
        </div>

        <div class="sync-section">
            <h4 class="sync-section-title">⏰ زمان‌های کلاس مشترک (هر دو سر کلاس هستید)</h4>
            ${sharedTimes.length ? `
                <div class="sync-free-grid">
                    ${sharedTimes.map(f => `
                        <div class="sync-free-row">
                            <span class="sync-free-day">${escapeHtml(f.day)}</span>
                            <span class="sync-free-ranges">${f.ranges.map(r => `<span class="sync-free-range">${toPersianTime(r)}</span>`).join('')}</span>
                            <span class="sync-free-total">${toPersianNumber(f.hours % 1 ? f.hours.toFixed(1) : f.hours)} ساعت</span>
                        </div>`).join('')}
                </div>`
                : '<div class="sync-empty">هیچ ساعت کلاس مشترکی ندارید — برنامه‌هاتون از هم فاصله داره</div>'}
        </div>`;
    box.hidden = false;
}

// ═══════════════════════════════════════════════════════════════
// TABLE COMPARISON OVERLAY — a second schedule rendered as ghost
// blocks on their own sub-line (second line) of every day row.
// Sources: another one of my tabs, or a friend's share link.
// ═══════════════════════════════════════════════════════════════

/** Palette for overlay layers — muted violet family, distinct from
 *  course colors (which come from the course palette) */
const OVERLAY_PALETTE = ['#8b7cf6', '#6fb3f0', '#f08fb0', '#f0c06f', '#7fd0a8'];

/** Turn the overlay ON for another tab of mine */
function openOverlayPicker() {
    if (state.schedules.length < 2) {
        showToast('برای مقایسه حداقل ۲ برنامه لازم است — یکی دیگر بساز یا لینک دوستت را بگذار', 'warning');
        return;
    }
    renderOverlayPickerRows();
    elements.overlayModal.classList.add('active');
}

function renderOverlayPickerRows() {
    const host = elements.overlayPickerList;
    host.innerHTML = '';
    state.schedules.forEach(tab => {
        const isActive = tab.id === state.activeScheduleId;
        const isOverlay = state.overlaySchedule && state.overlaySchedule.tabId === tab.id;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'overlay-picker-row' + (isOverlay ? ' active' : '') + (isActive ? ' current' : '');
        row.disabled = isActive;
        row.innerHTML = `
            <span class="overlay-picker-name">${escapeHtml(tab.name)}${isActive ? ' <span class="overlay-current-tag">(فعال)</span>' : ''}</span>
            <span class="schedule-tab-count">${toPersianNumber(tab.courses.length)}</span>
            ${isOverlay ? '<span class="overlay-on-tag">روی جدول</span>' : ''}`;
        row.addEventListener('click', () => {
            setOverlayFromTab(tab.id);
            elements.overlayModal.classList.remove('active');
        });
        host.appendChild(row);
    });
}

function setOverlayFromTab(tabId) {
    const tab = state.schedules.find(t => t.id === tabId);
    if (!tab) return;
    const color = OVERLAY_PALETTE[state.schedules.indexOf(tab) % OVERLAY_PALETTE.length];
    state.overlaySchedule = { name: tab.name, ids: [...tab.courses], color, source: 'tab', tabId: tab.id };
    enterOverlayMode();
}

/** Turn the overlay ON from a friend's share link (parsed payload ids) */
function setOverlayFromFriendLink(rawLink) {
    let payload;
    try {
        const hashIdx = rawLink.indexOf('#');
        if (hashIdx === -1) throw new Error('no hash');
        payload = JSON.parse(decodeURIComponent(escape(atob(rawLink.slice(hashIdx + 1)))));
    } catch (e) {
        showToast('لینک نامعتبر است — لینک شیر برنامه را کامل paste کن', 'error');
        return false;
    }
    const ids = Array.isArray(payload.c) ? payload.c.filter(id => typeof id === 'string') : [];
    const valid = ids.map(id => findCourseById(id)).filter(Boolean);
    if (!valid.length) {
        showToast('هیچ درسی از این برنامه در دیتای فعلی پیدا نشد', 'warning');
        return false;
    }
    state.overlaySchedule = {
        name: 'برنامه دوست',
        ids: valid.map(c => getCourseId(c)),
        color: OVERLAY_PALETTE[0],
        source: 'friend'
    };
    enterOverlayMode();
    return true;
}

function enterOverlayMode() {
    if (isMobileViewport()) setMobileView('schedule');
    elements.scheduleContainer.classList.add('compare-overlay-mode');
    lastRenderWasStructural = true; // grid may widen → rebuild plays entrance
    renderSchedule();
    updateOverlayLegend();
    showToast(`مقایسه روی جدول فعال شد — «${state.overlaySchedule.name}» با رنگ بنفش زیر برنامه‌ی خودت`, 'info');
}

function exitOverlayMode() {
    state.overlaySchedule = null;
    elements.scheduleContainer.classList.remove('compare-overlay-mode');
    lastRenderWasStructural = true;
    renderSchedule();
    updateOverlayLegend();
}

function toggleOverlayMode() {
    if (state.overlaySchedule) exitOverlayMode();
    else openOverlayPicker();
}

/** Ghost blocks: rendered into each day's second sub-line */
function renderOverlayBlocks() {
    if (!state.overlaySchedule) return;
    const ov = state.overlaySchedule;
    ov.ids.forEach(courseId => {
        const course = ov.source === 'tab' ? findCourseInTabById(ov.tabId, courseId) : findCourseById(courseId);
        if (!course) return;
        course.schedule.forEach(slot => {
            const startCell = elements.scheduleBody.querySelector(
                `tr[data-day="${slot.day}"] td[data-hour="${Math.floor(parseTime(slot.start))}"]`);
            if (!startCell) return;
            const block = createCourseBlock(course, slot, 'course-block-overlay');
            block.style.backgroundColor = ov.color;
            // RTL anchoring identical to normal blocks
            const t0 = parseTime(slot.start);
            const duration = parseTime(slot.end) - t0;
            const startHour = Math.floor(t0);
            const offsetPercent = ((t0 - startHour) / 1) * 100;
            block.style.right = `${offsetPercent}%`;
            block.style.width = `${duration * 100}%`;
            startCell.appendChild(block);
        });
    });
}

/** Legend banner between header and table */
function updateOverlayLegend() {
    const legend = elements.overlayLegend;
    if (!legend) return;
    if (!state.overlaySchedule) {
        legend.hidden = true;
        return;
    }
    legend.hidden = false;
    elements.overlayLegendName.textContent = state.overlaySchedule.name;
    legend.style.setProperty('--overlay-color', state.overlaySchedule.color);
}

// ═══════════════════════════════════════════════════════════════
// EXPORTS HUB — one modal for every way out of the app
// ═══════════════════════════════════════════════════════════════

function openExportsModal() {
    const hasAlternating = state.selectedCourses.some(id =>
        findCourseById(id)?.schedule.some(slot => slot.cadence === 'biweekly'));
    document.getElementById('icsWeekField').hidden = !hasAlternating;
    document.getElementById('icsStartDate').textContent =
        icsFirstOccurrenceDate().toLocaleDateString('fa-IR', { timeZone: 'UTC' });
    elements.exportsModal.classList.add('active');
}

function closeExportsModal() {
    elements.exportsModal.classList.remove('active');
}

/** Wire every export card to its action; most close the hub first
 *  (modals must not stack), then run the real exporter. */
function setupExportsHub() {
    const go = (fn, keepOpen = false) => async () => {
        if (!keepOpen) closeExportsModal();
        await new Promise(r => setTimeout(r, 200)); // let the overlay fade
        await fn();
    };
    document.getElementById('expPdf').addEventListener('click', go(exportPDF));
    document.getElementById('expIcs').addEventListener('click', go(exportIcs));
    document.getElementById('expCopy').addEventListener('click', go(copyToClipboard));
    document.getElementById('expShare').addEventListener('click', go(shareSchedule));
    document.getElementById('expJson').addEventListener('click', go(exportIoOpen));
    document.getElementById('expImport').addEventListener('click', go(importIoOpen));
    document.getElementById('expPortal').addEventListener('click', go(async () => {
        if (state.selectedCourses.length === 0) {
            showToast('اول درس انتخاب کنید', 'warning');
            return;
        }
        renderCostModal();
        elements.costModal.classList.add('active');
        // scroll to the portal script section
        setTimeout(() => {
            const step = elements.costModal.querySelector('.cost-script-step');
            if (step) step.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 250);
    }));
    document.getElementById('closeExportsModal').addEventListener('click', closeExportsModal);
}

// ═══════════════════════════════════════════════════════════════
// MODAL FUNCTIONS
// ═══════════════════════════════════════════════════════════════

function showCourseModal(course) {
    state.currentModalCourse = course;

    const scheduleHtml = course.schedule.length
        ? course.schedule.map(s => {
            const parity = slotParityLabel(s);
            return `
            <div class="schedule-item">
                <span class="schedule-item-day">${escapeHtml(s.day)}</span>
                <span class="schedule-item-time">${toPersianTime(s.start)} - ${toPersianTime(s.end)}${parity ? ` <span class="parity-inline">${parity}</span>` : ''}</span>
            </div>`;
        }).join('')
        : '<div class="schedule-item"><span class="schedule-item-day">بدون زمان‌بندی مشخص</span></div>';

    // Other groups (variants) of the same course — swap targets
    const isCourseSelected = state.selectedCourses.includes(getCourseId(course));
    const capacityLocked = isValidationEnabled('capacity');
    const variants = getListCourses().filter(c => c.code === course.code);
    const variantsHtml = (isCourseSelected && variants.length > 1) ? `
        <div class="course-info-item course-variants-item">
            <span class="course-info-label">گروه‌های دیگر این درس</span>
            <div class="course-variants-list">
                ${variants.filter(v => getCourseId(v) !== getCourseId(course)).map(v => {
                    const vFull = !isCapacityAvailable(v);
                    const swapAllowed = !vFull || !capacityLocked; // rule OFF → full groups swappable too
                    return `
                    <div class="course-variant-row ${vFull && capacityLocked ? 'full' : ''}">
                        <div class="course-variant-main">
                            <span class="course-variant-title">گروه ${toPersianNumber(v.group)} — ${escapeHtml(v.professor)}</span>
                            <span class="course-variant-schedule">${scheduleTagsHtml(v)}</span>
                        </div>
                        ${swapAllowed
                            ? `${vFull ? '<span class="course-variant-full soft">ظرفیت پر</span>' : ''}
                               <button class="btn-swap-group" data-swap-from="${getCourseId(course)}" data-swap-to="${getCourseId(v)}">⇄ جابجا</button>`
                            : '<span class="course-variant-full">ظرفیت پر</span>'}
                    </div>`;
                }).join('')}
            </div>
        </div>` : '';

    elements.courseModalBody.innerHTML = `
        <div class="course-info-grid">
            <div class="course-info-item">
                <span class="course-info-label">نام درس</span>
                <span class="course-info-value">${escapeHtml(course.name)}</span>
            </div>
            <div class="course-info-item">
                <span class="course-info-label">کد درس</span>
                <span class="course-info-value">${toPersianNumber(course.code)}</span>
            </div>
            <div class="course-info-item">
                <span class="course-info-label">استاد</span>
                <span class="course-info-value">${escapeHtml(course.professor)}</span>
            </div>
            <div class="course-info-item">
                <span class="course-info-label">تعداد واحد</span>
                <span class="course-info-value">${formatUnits(course.units)}</span>
            </div>
            <div class="course-info-item">
                <span class="course-info-label">گروه</span>
                <span class="course-info-value">${toPersianNumber(course.group)}</span>
            </div>
            <div class="course-info-item">
                <span class="course-info-label">ظرفیت</span>
                <span class="course-info-value">${toPersianNumber(course.registered)} از ${toPersianNumber(course.capacity)}</span>
            </div>
            <div class="course-info-item">
                <span class="course-info-label">برنامه هفتگی</span>
                <div class="course-schedule-list">${scheduleHtml}</div>
            </div>
            ${variantsHtml}
        </div>`;

    // Swap buttons inside the info modal
    elements.courseModalBody.querySelectorAll('.btn-swap-group[data-swap-to]').forEach(btn => {
        btn.addEventListener('click', () => {
            const applied = swapCourseGroup(btn.dataset.swapFrom, btn.dataset.swapTo);
            if (applied) closeAllModals();
        });
    });

    elements.btnRemoveCourse.hidden = !isCourseSelected;
    const add = document.getElementById('btnAddFromInfo');
    add.hidden = isCourseSelected || !isSelectable(course);
    add.textContent = isValidationEnabled('duplicate') && getSelectedVariantId(course.code)
        ? 'تغییر به این گروه' : 'افزودن به برنامه';

    elements.courseModal.classList.add('active');
}

/**
 * Time-conflict report. Lists EVERY clashing slot pair, each one labelled so
 * it is obvious which time belongs to the course being added and which one is
 * already in the program, and offers a one-click fix that removes the blocking
 * courses and inserts the new one.
 *
 * @param {object} newCourse      course the student wants (or the incoming group)
 * @param {Array}  conflicts      result of collectConflicts()
 * @param {string|null} replaceId group being swapped out (swap flow only)
 */
function showConflictModal(newCourse, conflicts, replaceId = null) {
    const groups = groupConflicts(conflicts);
    const conflictIds = blockedCourseIds(conflicts);
    const newId = getCourseId(newCourse);

    // What the fix button will do — kept so the click handler stays simple
    state.pendingConflict = {
        courseId: newId,
        conflicts,
        conflictIds,
        replaceIds: replaceId && replaceId !== newId ? [replaceId] : []
    };

    const pairCount = conflicts.length;
    elements.conflictMessage.innerHTML = `
        ${pairCount === 1 ? 'یک تداخل زمانی' : `${toPersianNumber(pairCount)} تداخل زمانی`} پیدا شد:
        درس "<strong>${escapeHtml(newCourse.name)}</strong>"
        (گروه ${toPersianNumber(newCourse.group)}) با
        <strong>${toPersianNumber(groups.length)} درس</strong> از دروس موجود در برنامه هم‌زمان است.
        ${replaceId ? '<br>این درس جای‌گزین گروه فعلی برنامه می‌شود.' : ''}
    `;

    // One column-head row per group (instead of a tag on every pair) keeps
    // the comparison a real two-column table — even on narrow phone screens.
    elements.conflictGroups.innerHTML = groups.map(group => `
        <div class="conflict-group">
            <div class="conflict-group-head">
                <span class="conflict-group-name">${escapeHtml(group.course.name)}</span>
                <span class="conflict-group-meta">
                    گروه ${toPersianNumber(group.course.group)} | کد ${toPersianNumber(group.course.code)}
                    ${group.course.professor && group.course.professor !== 'نامعلوم'
                        ? ` | ${escapeHtml(group.course.professor)}` : ''}
                </span>
            </div>
            <div class="conflict-pairs">
                <div class="conflict-pair conflict-pair-heads" aria-hidden="true">
                    <span class="conflict-col-tag conflict-col-new">تایم درس جدید</span>
                    <span class="conflict-col-tag conflict-col-old">تایم درس موجود</span>
                </div>
                ${group.pairs.map(pair => `
                    <div class="conflict-pair">
                        <div class="conflict-slot conflict-slot-new">
                            <span class="conflict-slot-time">${escapeHtml(formatSlotLabel(pair.newSlot))}</span>
                            <span class="conflict-slot-x" aria-hidden="true">✕ هم‌زمان</span>
                        </div>
                        <div class="conflict-slot conflict-slot-old">
                            <span class="conflict-slot-time">${escapeHtml(formatSlotLabel(pair.oldSlot))}</span>
                        </div>
                    </div>`).join('')}
            </div>
        </div>`).join('');

    const swapping = !!replaceId;
    const action = conflictIds.length
        ? `${swapping ? 'جابجایی و حذف' : 'حذف'} ${toPersianNumber(conflictIds.length)} درس متداخل`
        : (swapping ? 'جابجایی گروه' : 'افزودن درس');
    elements.btnForceAddConflict.textContent = action;

    elements.conflictNote.textContent = conflictIds.length
        ? `${toPersianNumber(conflictIds.length)} درس متداخل حذف و "${newCourse.name}" اضافه می‌شود. یک مرحله حساب می‌شود و با «برگشت» کامل برمی‌گردد.`
        : `"${newCourse.name}" وارد برنامه می‌شود.`;

    elements.conflictModal.classList.add('active');
    // Shake AFTER the sheet is active: running it earlier made GSAP capture the
    // base off-screen transform (translateY(32px)) and pin it inline, pushing
    // the footer 32px below the viewport on mobile.
    if (window.Motion) Motion.conflictAlert(elements.conflictModal.querySelector('.modal-content'));
}

/**
 * Apply the pending conflict fix: drop the blocking courses (plus the group
 * being replaced), insert the new course, and record ONE undo step so Undo
 * restores everything and Redo brings the fix back.
 */
function forceAddConflict() {
    const pending = state.pendingConflict;
    if (!pending) return false;
    const course = findCourseById(pending.courseId);
    if (!course) return false;

    const beforeIds = [...state.selectedCourses];
    const drop = new Set([...pending.conflictIds, ...pending.replaceIds, pending.courseId]);
    const nextIds = beforeIds.filter(id => !drop.has(id));
    if (!nextIds.includes(pending.courseId)) nextIds.push(pending.courseId);

    const removedIds = beforeIds.filter(id => id !== pending.courseId && drop.has(id));
    const removedConflicts = beforeIds.filter(id => pending.conflictIds.includes(id)).length;
    const isSwap = pending.replaceIds.some(id => beforeIds.includes(id)) || beforeIds.includes(pending.courseId);
    const wasOverLimit = getTotalUnits() > CONFIG.MAX_UNITS;

    state.selectedCourses = nextIds;
    state.unitsWarned = false;
    saveSchedules();
    updateSummary();
    [...removedIds, pending.courseId].forEach(patchCardSelectionState);
    renderSchedule();
    renderScheduleTabs();
    // One history entry for the whole fix — Undo/Redo behave like any add
    pushHistory(beforeIds, slotsOfCourses(removedIds));

    // Chess-move feedback: shine the new course, ghost trail where the old
    // courses used to sit
    shineCourses([pending.courseId], slotsOfCourses(removedIds));

    state.pendingConflict = null;
    closeAllModals();

    const headline = isSwap
        ? `درس "${course.name}" به گروه ${toPersianNumber(course.group)} جابجا شد`
        : `درس "${course.name}" اضافه شد`;
    showToast(removedConflicts
        ? `${headline} و ${toPersianNumber(removedConflicts)} درس متداخل حذف شد`
        : headline, 'success');

    if (!isSwap && !course.schedule.length) {
        showToast(`"${course.name}" ساعت کلاسی در دیتا ندارد و در ردیف «سایر دروس» جدول نمایش داده می‌شود`, 'info');
    }

    const total = getTotalUnits();
    if (isValidationEnabled('units') && !wasOverLimit && total > CONFIG.MAX_UNITS) {
        showToast(`هشدار: جمع واحدها (${formatUnits(total)}) از ${toPersianNumber(CONFIG.MAX_UNITS)} واحد مجاز بیشتر شد!`, 'warning');
    }
    return true;
}

// ═══════════════════════════════════════════════════════════════
// VALIDATION SETTINGS (تنظیمات ولیدیشن)
// Per-tab switches for the built-in rules + bulk apply to other tabs.
// Saved to VALIDATIONS_KEY and carried by share links / JSON import.
// ═══════════════════════════════════════════════════════════════

/** Persian labels for the validation rules */
const VALIDATION_LABELS = {
    capacity: 'بررسی ظرفیت دروس (درسِ پُر انتخاب نشود)',
    duplicate: 'محدودیت یک‌بار برداشتن هر درس',
    conflict: 'محاسبه تداخل زمانی دروس',
    units: 'هشدار تعداد واحد مجاز (۲۰ واحد)'
};

/** Section titles in the bulk-apply picker */
const VALIDATION_APPLY_SECTIONS = [
    ['active', 'برنامه فعال'],
    ['others', 'بقیه برنامه‌ها'],
    ['future', 'برنامه‌های جدید (از این به بعد)']
];

/** The tab that opened the modal — anchors "برنامه فعال" in bulk apply */
let validationModalAnchorTabId = null;

/** (Re)fill the modal from the active tab's current overrides */
function renderValidationSettings() {
    const overrides = getValidationOverrides();
    Object.keys(VALIDATION_LABELS).forEach(key => {
        const row = elements.validationRulesList?.querySelector(`[data-rule="${key}"]`);
        if (!row) return;
        row.querySelector('.validation-toggle').classList.toggle('off', overrides[key] === false);
        row.querySelector('.validation-state').textContent = overrides[key] === false ? 'خاموش' : 'روشن';
    });

    // Bulk-apply picker: rebuild + re-check previous choices
    const checked = new Set(
        Array.from(elements.validationApplyList.querySelectorAll('input:checked'))
            .map(box => box.dataset.applyTarget)
    );
    const offCount = countDisabledValidations();
    let html = '';
    VALIDATION_APPLY_SECTIONS.forEach(([sectionKey, title]) => {
        const boxes = [];
        if (sectionKey === 'active') {
            const tab = getActiveSchedule();
            if (tab) {
                boxes.push(`
                    <label class="validation-apply-row">
                        <input type="checkbox" data-apply-target="${escapeHtml(tab.id)}" ${checked.has(tab.id) ? 'checked' : ''}>
                        <span>${escapeHtml(tab.name)}</span>
                        <span class="validation-apply-meta">برنامه فعال</span>
                        ${countDisabledValidations(tab) ? `<span class="validation-apply-off">${toPersianNumber(countDisabledValidations(tab))} خاموش</span>` : ''}
                    </label>`);
            }
        } else if (sectionKey === 'others') {
            state.schedules.forEach(tab => {
                if (tab.id === validationModalAnchorTabId) return;
                boxes.push(`
                    <label class="validation-apply-row">
                        <input type="checkbox" data-apply-target="${escapeHtml(tab.id)}" ${checked.has(tab.id) ? 'checked' : ''}>
                        <span>${escapeHtml(tab.name)}</span>
                        ${countDisabledValidations(tab) ? `<span class="validation-apply-off">${toPersianNumber(countDisabledValidations(tab))} خاموش</span>` : ''}
                    </label>`);
            });
        } else {
            boxes.push(`
                <label class="validation-apply-row future">
                    <input type="checkbox" data-apply-target="__future__" ${checked.has('__future__') ? 'checked' : ''}>
                    <span>برنامه‌هایی که بعداً ساخته می‌شوند</span>
                </label>`);
        }
        if (boxes.length) {
            html += `<div class="validation-apply-section"><div class="validation-apply-title">${escapeHtml(title)}</div>${boxes.join('')}</div>`;
        }
    });
    elements.validationApplyList.innerHTML = html;

    elements.validationSummary.textContent = offCount
        ? `در این برنامه ${toPersianNumber(offCount)} ولیدیشن خاموش است`
        : 'همه ولیدیشن‌ها در این برنامه روشن‌اند';
    elements.validationSummary.classList.toggle('some-off', offCount > 0);
}

/** Open the modal, anchored to the active tab */
function openValidationModal() {
    validationModalAnchorTabId = state.activeScheduleId;
    renderValidationSettings();
    elements.validationModal.classList.add('active');
}

/** Clicks inside the modal: toggle a rule, bulk-apply, reset, close */
function handleValidationModalClick(e) {
    const toggle = e.target.closest('.validation-toggle');
    if (toggle) {
        const key = toggle.closest('[data-rule]')?.dataset.rule;
        if (!key) return;
        const willBeOff = !toggle.classList.contains('off'); // currently ON → turning OFF
        setValidationOverrides({ [key]: !willBeOff });
        renderValidationSettings();
        showToast(`ولیدیشن "${VALIDATION_LABELS[key]}" ${willBeOff ? 'خاموش' : 'روشن'} شد`, 'info');
        return;
    }

    switch (e.target.closest('button')?.id) {
        case 'btnValidationsApply': {
            const boxes = Array.from(elements.validationApplyList.querySelectorAll('input:checked'));
            if (!boxes.length) {
                showToast('حداقل یک برنامه را انتخاب کنید', 'warning');
                return;
            }
            const overrides = getValidationOverrides();
            let applied = 0;
            boxes.forEach(box => {
                if (box.dataset.applyTarget === '__future__') {
                    state.futureValidationOverrides = { ...overrides };
                    try { localStorage.setItem(CONFIG.FUTURE_VALIDATIONS_KEY, JSON.stringify(overrides)); } catch (err) { /* noop */ }
                } else {
                    applyValidationsToTab(box.dataset.applyTarget, overrides);
                    applied++;
                }
            });
            saveSchedules();
            renderValidationSettings();
            showToast(`تنظیمات برای ${toPersianNumber(applied)} برنامه اعمال شد${state.futureValidationOverrides ? ' + برنامه‌های جدید' : ''}`, 'success');
            return;
        }
        case 'btnValidationsReset':
            resetValidationOverrides();
            renderValidationSettings();
            showToast('ولیدیشن‌ها به حالت پیش‌فرض (همه روشن) برگشت', 'info');
            return;
        case 'btnValidationsConfirm':
            closeAllModals();
            return;
    }
}

function setupValidationSettings() {
    elements.btnValidations.addEventListener('click', openValidationModal);
    elements.btnValidationsM.addEventListener('click', openValidationModal);
    elements.btnValidationsClose.addEventListener('click', closeAllModals);
    elements.validationModal.addEventListener('click', handleValidationModalClick);
    elements.validationModal.addEventListener('click', (e) => {
        if (e.target === elements.validationModal) closeAllModals();
    });
}

function renderSelectedList() {
    if (state.selectedCourses.length === 0) {
        elements.selectedList.innerHTML = `
            <div class="empty-state">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                    <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                    <line x1="16" y1="2" x2="16" y2="6"></line>
                    <line x1="8" y1="2" x2="8" y2="6"></line>
                    <line x1="3" y1="10" x2="21" y2="10"></line>
                </svg>
                <p>هنوز درسی انتخاب نشده است</p>
            </div>`;
        return;
    }

    elements.selectedList.innerHTML = state.selectedCourses.map(courseId => {
        const course = findCourseById(courseId);
        if (!course) return '';

        const scheduleText = course.schedule.length
            ? course.schedule.map(s => {
                const parity = slotParityLabel(s);
                return `${escapeHtml(s.day)} ${toPersianTime(s.start)}-${toPersianTime(s.end)}${parity ? ` (${parity})` : ''}`;
            }).join('، ')
            : 'بدون زمان‌بندی مشخص';

        const capacityFull = !isCapacityAvailable(course);
        const capacityText = course.capacity > 0
            ? `ظرفیت: ${toPersianNumber(course.registered)} از ${toPersianNumber(course.capacity)}${capacityFull ? ' (تکمیل)' : ''}`
            : 'ظرفیت: نامشخص';

        return `
            <div class="selected-item" style="--course-accent: ${course.color || 'var(--border-focus)'}">
                <div class="selected-item-info">
                    <span class="selected-item-name">${escapeHtml(course.name)}${course.isException ? '<span class="selected-item-degree origin-tag-exception">⭯ استثنا</span>' : ''}${isShareOrigin(state.activeScheduleId, courseId) ? '<span class="selected-item-degree origin-tag-share">🔗 لینک شیر</span>' : ''}${course.degree ? `<span class="selected-item-degree">${escapeHtml(course.degree)}</span>` : ''}</span>
                    <span class="selected-item-meta">
                        ${escapeHtml(course.professor)} | ${formatUnits(course.units)} واحد | گروه ${toPersianNumber(course.group)} | کد ${toPersianNumber(course.code)}<br>
                        ${scheduleText}<br>
                        ${capacityText}
                    </span>
                </div>
                <button class="selected-item-remove" data-course-id="${courseId}" title="حذف">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="3 6 5 6 21 6"></polyline>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                </button>
            </div>`;
    }).join('');

    bindCardButtons(elements.selectedList); // delegated: one listener, not N
}

// ═══════════════════════════════════════════════════════════════
// COST MODAL (breakdown + copyable portal script)
// ═══════════════════════════════════════════════════════════════

function renderCostModal() {
    const courses = state.selectedCourses
        .map(findCourseById)
        .filter(Boolean);

    if (!courses.length) {
        elements.costModalBody.innerHTML = '<div class="cost-empty">هنوز درسی انتخاب نشده است</div>';
        elements.costScriptBox.value = '';
        return;
    }

    let unknown = 0;
    const total = getTotalCost();
    const unknownLabel = unknown ? `(${toPersianNumber(unknown)} درس قیمت ندارد)` : '';
    const unknownInline = unknown ? ` · ${toPersianNumber(unknown)} درس قیمت ندارد` : '';

    // Phone/tablet: the 6-column table is unreadable — render color-coded
    // cards instead. Desktop (>=1024px) keeps the classic table.
    const compact = window.matchMedia('(max-width: 1023px)').matches;

    if (compact) {
        const cards = courses.map(course => {
            const unitPrice = getCoursePrice(course);
            const courseTotal = unitPrice * course.units;
            if (!unitPrice) unknown++;
            return `
                <div class="cost-card${unitPrice ? '' : ' cost-card-unknown'}" style="--course-accent:${course.color}">
                    <div class="cost-card-main">
                        <span class="cost-card-name">${escapeHtml(course.name)}</span>
                        <span class="cost-card-sub">کد ${toPersianNumber(course.code)} · ${formatUnits(course.units)} واحد · ${unitPrice ? formatToman(unitPrice) : 'قیمت نامشخص'}</span>
                    </div>
                    <div class="cost-card-total">
                        <span class="cost-card-total-label">مبلغ کل</span>
                        <span class="cost-card-total-value">${unitPrice ? formatToman(courseTotal) : '—'}</span>
                    </div>
                </div>`;
        }).join('');

        elements.costModalBody.innerHTML = `
            <div class="cost-list">${cards}</div>
            <div class="cost-summary-card">
                <span class="cost-summary-label">جمع کل${unknownInline}</span>
                <span class="cost-summary-value">${formatToman(total)}</span>
            </div>
            ${unknown ? '<div class="cost-note">قیمت بعضی دروس در جدول قیمت پیدا نشد — جمع کل ممکن است ناقص باشد.</div>' : ''}`;
    } else {
        const rows = courses.map((course, index) => {
            const unitPrice = getCoursePrice(course);
            const courseTotal = unitPrice * course.units;
            if (!unitPrice) unknown++;
            return `
                <tr>
                    <td>${toPersianNumber(index + 1)}</td>
                    <td class="cost-cell-name">${escapeHtml(course.name)}</td>
                    <td>${toPersianNumber(course.code)}</td>
                    <td>${formatUnits(course.units)}</td>
                    <td>${unitPrice ? formatToman(unitPrice) : 'نامشخص'}</td>
                    <td class="cost-cell-total">${unitPrice ? formatToman(courseTotal) : '—'}</td>
                </tr>`;
        }).join('');

        elements.costModalBody.innerHTML = `
            <table class="cost-table">
                <thead>
                    <tr><th>#</th><th>نام درس</th><th>کد</th><th>واحد</th><th>مبلغ واحد</th><th>مبلغ کل</th></tr>
                </thead>
                <tbody>${rows}</tbody>
                <tfoot>
                    <tr>
                        <td colspan="5">جمع کل ${unknownLabel}</td>
                        <td class="cost-cell-total">${formatToman(total)}</td>
                    </tr>
                </tfoot>
            </table>
            ${unknown ? '<div class="cost-note">قیمت بعضی دروس در جدول قیمت پیدا نشد — جمع کل ممکن است ناقص باشد.</div>' : ''}`;
    }

    elements.costScriptBox.value = buildPortalTickScript(courses);
}

/**
 * Self-contained script the user pastes into the browser console on the
 * university portal page: it scans the document AND same-origin iframes
 * (portal tables often live inside a frame) for each selected course's row —
 * code from the LesCode link, the row-level hidden LsnNo input, or bare
 * digits — then ticks it. Falls back to clicking a button-like element when
 * the row has no checkbox.
 */
function buildPortalTickScript(courses) {
    const payload = JSON.stringify({
        courses: courses.map(c => ({ code: String(c.code), group: String(c.group), name: c.name }))
    });
    return `(function () {
  var data = ${payload};
  var ticks = [], skipped = [];
  var seen = {};

  // collect the top document + every reachable same-origin frame document
  var docs = [];
  function collectDocs(win, depth) {
    if (!win || depth > 5) return;
    try {
      docs.push({ doc: win.document, label: docs.length ? 'فریم ' + docs.length : 'صفحه اصلی' });
    } catch (e) { return; }
    for (var i = 0; i < win.frames.length; i++) collectDocs(win.frames[i], depth + 1);
  }
  try { collectDocs(window, 0); } catch (e) {}
  if (!docs.length) docs.push({ doc: document, label: 'صفحه اصلی' });

  function runDoc(doc, label) {
    var scanned = 0;
    doc.querySelectorAll('tr').forEach(function (row) {
      var box0 = row.querySelector('input[type=checkbox]');
      var cells = row.querySelectorAll('td');
      if (!box0 && cells.length < 2) return;
      scanned++;
      // course code: LesCode link > row-level hidden LsnNo input > bare 5-7 digit cell
      var link = row.querySelector('a[href*="LesCode="]');
      var code = '';
      if (link) {
        var m = link.href.match(/LesCode=(\\d+)/);
        if (m) code = m[1];
      }
      if (!code) {
        var hidden = row.querySelector('input[type=hidden][name*="LsnNo"]');
        if (hidden) code = (hidden.value || '').trim();
      }
      for (var j = 0; j < cells.length && !code; j++) {
        var t = cells[j].textContent.trim();
        if (/^\\d{5,7}$/.test(t)) { code = t; break; }
      }
      if (!code) return;
      // group: first small-number cell AFTER the code cell (ردیف sits before it)
      var codeIdx = -1;
      for (var k = 0; k < cells.length && codeIdx < 0; k++) {
        if (cells[k].querySelector('a[href*="LesCode="]') || /^\\d{5,7}$/.test(cells[k].textContent.trim())) codeIdx = k;
      }
      var group = '';
      for (var g = codeIdx + 1; g < cells.length && !group; g++) {
        var gt = cells[g].textContent.trim();
        if (/^\\d{1,2}$/.test(gt)) group = gt.replace(/^0+/, '');
      }
      var want = data.courses.filter(function (c) { return c.code === code; });
      if (!want.length) return;
      if (seen[code]) return; // keep the row matching the requested group
      // group detected → row must be the requested variant; no group → first row wins
      var rowMatches = want.some(function (c) { return String(c.group) === group; });
      if (group && !rowMatches) return;
      seen[code] = true;
      // tick target: checkbox > radio > button-like element
      var box = box0 || row.querySelector('input[type=radio]');
      var btn = row.querySelector('input[type=button], input[type=submit], button, [onclick]');
      if (box && !box.disabled) {
        box.checked = true;
        box.dispatchEvent(new Event('change', { bubbles: true }));
        box.dispatchEvent(new Event('click', { bubbles: true }));
        box.dispatchEvent(new Event('input', { bubbles: true }));
        ticks.push(code + (group ? ' گروه ' + group : ''));
      } else if (btn) {
        btn.click();
        ticks.push(code + (group ? ' گروه ' + group : ''));
      } else {
        skipped.push(code);
      }
    });
    console.log('%c[' + label + '] ' + scanned + ' ردیف بررسی شد', 'color:#6b7280');
    return scanned;
  }

  var total = 0;
  docs.forEach(function (d) { total += runDoc(d.doc, d.label); });

  var missing = data.courses.filter(function (c) { return !seen[c.code]; });
  console.log('%c✅ ' + ticks.length + ' درس علامت خورد', 'color:#22c55e;font-weight:bold');
  ticks.forEach(function (t) { console.log('  ✔ ' + t); });
  if (skipped.length) console.log('%cℹ ' + skipped.length + ' ردیف بدون چک‌باکس/دکمه — دستی علامت بزنید', 'color:#3b82f6');
  if (missing.length) {
    console.log('%c⚠ در جدول صفحه پیدا نشد: ' + missing.length + ' درس', 'color:#f59e0b;font-weight:bold');
    missing.forEach(function (c) { console.log('  ✖ ' + c.code + ' ' + c.name); });
  }
  if (!total) console.log('%cهیچ جدولی پیدا نشد — مطمئن شو جدول دروس کامل لود شده و صفحه انتخاب واحد باز است', 'color:#ef4444;font-weight:bold');
  console.log('قبل از ثبت نهایی، صفحه را خودتان بررسی کنید.');
})();`;
}

function openCostModal() {
    renderCostModal();
    elements.costModal.classList.add('active');
}

async function copyCostScript() {
    const text = elements.costScriptBox.value;
    if (!text) {
        showToast('اسکریپتی برای کپی نیست — اول درس انتخاب کنید', 'warning');
        return;
    }
    try {
        await navigator.clipboard.writeText(text);
        showToast('اسکریپت کپی شد — در کنسول صفحه پیش‌محاسبه paste کنید', 'success');
    } catch (error) {
        console.error('Error copying script:', error);
        showToast('خطا در کپی کردن', 'error');
    }
}

function closeAllModals() {
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
    document.body.classList.remove('modal-open');
    state.currentModalCourse = null;
    state.pendingConflict = null;   // a dismissed conflict report is not a pending fix
}

// ═══════════════════════════════════════════════════════════════
// CUSTOM DATA (user-pasted portal table)
// ═══════════════════════════════════════════════════════════════

function updateCustomDataStatus() {
    // Schedule-header flag (mobile): custom data active -> small warning icon
    if (elements.customDataFlag) {
        elements.customDataFlag.classList.toggle('hidden', !state.customActive);
    }

    if (state.customActive) {
        elements.customDataStatus.innerHTML =
            `<span class="status-active">✔ دیتای دلخواه فعال است (${toPersianNumber(state.customCourses.length)} درس) — دیتای پیش‌فرض قفل شده</span>`;
    } else {
        elements.customDataStatus.innerHTML =
            `<span class="status-default">دیتای پیش‌فرض فعال است (${toPersianNumber(state.defaultCourses.length)} درس)</span>`;
    }
}

// ── Dataset swap: re-match tabs instead of wiping them ─────────

/** Split a course id back into code/group (fallback for stale entries) */
function splitCourseId(courseId) {
    const cut = courseId.lastIndexOf('-');
    return cut === -1
        ? { code: courseId, group: '?' }
        : { code: courseId.slice(0, cut), group: courseId.slice(cut + 1) };
}

/** Schedule slots as a compact Persian one-liner (for option rows) */
function slotsSummaryLine(schedule) {
    if (!schedule || !schedule.length) return 'بدون ساعت کلاس';
    return schedule.map(s => {
        const parity = slotParityLabel(s);
        return `${s.day} ${toPersianTime(s.start)}-${toPersianTime(s.end)}${parity ? ` (${parity})` : ''}`;
    }).join('، ');
}

/**
 * Re-match a tab's course list against a NEW dataset.
 * - Exact: same code AND group (units may differ slightly) → keep as-is.
 * - Loose: same code, different group/units → offered as options.
 * - Gone: code absent from the new dataset → reported with no options.
 * Must run BEFORE the dataset in state is swapped (old objects are read
 * through findCourseById for names/metadata).
 */
function rematchTabCourses(oldIds, newCourses) {
    const byId = new Map(newCourses.map(c => [getCourseId(c), c]));
    const byCode = new Map();
    newCourses.forEach(c => {
        if (!byCode.has(c.code)) byCode.set(c.code, []);
        byCode.get(c.code).push(c);
    });

    const matched = [];
    const lost = [];
    oldIds.forEach(id => {
        const exact = byId.get(id);
        if (exact) {
            matched.push(id);
            return;
        }
        const old = findCourseById(id) || getTabExceptions(state.activeScheduleId).find(c => getCourseId(c) === id);
        const parts = splitCourseId(id);
        lost.push({
            oldId: id,
            name: old ? old.name : 'درس ناشناخته',
            code: old ? old.code : parts.code,
            oldGroup: old ? old.group : parts.group,
            oldProfessor: old ? old.professor : '',
            snapshot: old ? snapshotCourse(old) : null,
            options: (byCode.get(old ? old.code : parts.code) || []).map(c => ({
                id: getCourseId(c),
                group: c.group,
                professor: c.professor,
                units: c.units,
                schedule: c.schedule
            }))
        });
    });
    return { matched, lost };
}

/**
 * After a dataset swap, re-match EVERY tab against the new courses and
 * keep what still fits. Tabs never get wiped; anything unmatched is
 * reported in the dataset-report modal (with replacement options).
 * Also re-validates capacity of still-matching courses against the NEW
 * numbers and reports full ones. Returns { totalLost } for the toast.
 */
function rematchAllTabsAgainstDataset(newCourses) {
    syncSchedulesFromState(); // active tab's courses are current in state.schedules

    const byId = new Map(newCourses.map(c => [getCourseId(c), c]));
    let totalLost = 0;
    let totalFull = 0;
    const entries = [];
    state.schedules.forEach(tab => {
        const { matched, lost } = rematchTabCourses([...tab.courses], newCourses);
        tab.courses = matched;
        if (lost.length) totalLost += lost.length;

        // Capacity re-check against the NEW dataset's registered/capacity
        const fullInNew = [];
        matched.forEach(id => {
            const c = byId.get(id);
            if (c && !isCapacityAvailable(c)) fullInNew.push({ ...c });
        });
        if (fullInNew.length) totalFull += fullInNew.length;

        if (lost.length || fullInNew.length) {
            entries.push({ tabId: tab.id, tabName: tab.name, matchedCount: matched.length,
                lost, fullInNew });
        }
    });

    state.selectedCourses = [...(getActiveSchedule()?.courses || [])];

    if (entries.length) openDatasetReportModal(entries);
    return { totalLost, totalFull };
}

// ── Dataset report modal (per-tab: matched count + lost courses + options) ──

let datasetReportEntries = null;  // per-tab groups (for structure)
let datasetReportIndex = [];      // flat idx -> { tabId, item } (for applying choices)

function openDatasetReportModal(entries) {
    datasetReportEntries = entries;
    datasetReportIndex = [];
    const totalLost = entries.reduce((s, e) => s + e.lost.length, 0);
    const totalFull = entries.reduce((s, e) => s + (e.fullInNew ? e.fullInNew.length : 0), 0);
    const totalIssues = totalLost + totalFull;
    elements.datasetReportTitle.textContent =
        `بررسی دروس با دیتای جدید (${toPersianNumber(totalIssues)} درس)`;

    elements.datasetReportBody.innerHTML = entries.map(entry => `
        <div class="dr-tab-block">
            <div class="dr-tab-title">${escapeHtml(entry.tabName)}
                <span class="dr-tab-meta">${toPersianNumber(entry.matchedCount)} درس سالم · ${toPersianNumber(entry.lost.length + (entry.fullInNew ? entry.fullInNew.length : 0))} درس نیاز به بررسی دارد</span>
            </div>
            ${entry.lost.map(item => {
                const myIdx = datasetReportIndex.length;
                datasetReportIndex.push({ tabId: entry.tabId, item, kind: 'lost' });
                const optionsHtml = item.options.length
                    ? `<div class="dr-options">` +
                      `<label class="dr-option dr-option-keep">
                          <input type="radio" name="dr-${myIdx}" value="__keep__" checked>
                          <span class="dr-option-main">استثنا نگه‌دار — همان گروه قبلی بماند (با دیتای قبلی)</span>
                      </label>` +
                      item.options.map((opt, oi) => `
                      <label class="dr-option">
                          <input type="radio" name="dr-${myIdx}" value="${escapeHtml(opt.id)}">
                          <span class="dr-option-main">
                              <b>گروه ${toPersianNumber(opt.group)}</b> — ${escapeHtml(opt.professor)} · ${formatUnits(opt.units)} واحد
                          </span>
                          <span class="dr-option-sched">${escapeHtml(slotsSummaryLine(opt.schedule))}</span>
                      </label>`).join('') +
                      `<label class="dr-option dr-option-drop">
                          <input type="radio" name="dr-${myIdx}" value="">
                          <span class="dr-option-main">نگه نداشتن — از برنامه حذف شود</span>
                      </label>` +
                      `</div>`
                    : `<div class="dr-options">
                          <label class="dr-option dr-option-keep">
                              <input type="radio" name="dr-${myIdx}" value="__keep__" checked>
                              <span class="dr-option-main">استثنا نگه‌دار — این درس در دیتای جدید نیست ولی بماند</span>
                          </label>
                          <label class="dr-option dr-option-drop">
                              <input type="radio" name="dr-${myIdx}" value="">
                              <span class="dr-option-main">نگه نداشتن — از برنامه حذف شود</span>
                          </label>
                       </div>`;
                return `
                <div class="dr-lost-item" data-lost-idx="${myIdx}">
                    <div class="dr-lost-head">
                        <span class="dr-lost-name">${escapeHtml(item.name)}</span>
                        <span class="dr-lost-meta">در دیتای جدید نیست · کد ${toPersianNumber(item.code)} · گروه ${toPersianNumber(item.oldGroup)}${item.oldProfessor ? ` · ${escapeHtml(item.oldProfessor)}` : ''}</span>
                    </div>
                    ${optionsHtml}
                </div>`;
            }).join('')}
            ${(entry.fullInNew || []).map(item => {
                const myIdx = datasetReportIndex.length;
                datasetReportIndex.push({ tabId: entry.tabId, item: {
                    oldId: getCourseId(item), name: item.name, code: item.code,
                    oldGroup: item.group, oldProfessor: item.professor,
                    fullData: { registered: item.registered, capacity: item.capacity }
                }, kind: 'full' });
                return `
                <div class="dr-lost-item dr-full-item" data-lost-idx="${myIdx}">
                    <div class="dr-lost-head">
                        <span class="dr-lost-name">${escapeHtml(item.name)}</span>
                        <span class="dr-lost-meta dr-meta-warn">ظرفیت پر در دیتای جدید · ${toPersianNumber(item.registered)}/${toPersianNumber(item.capacity)}</span>
                    </div>
                    <div class="dr-options">
                        <label class="dr-option dr-option-keep">
                            <input type="radio" name="dr-${myIdx}" value="__keep__">
                            <span class="dr-option-main">بماند — ولیدیشن ظرفیت برای این برنامه خاموش شود</span>
                        </label>
                        <label class="dr-option dr-option-drop">
                            <input type="radio" name="dr-${myIdx}" value="" checked>
                            <span class="dr-option-main">از برنامه حذف شود (توصیه‌شده)</span>
                        </label>
                    </div>
                </div>`;
            }).join('')}
        </div>`).join('');

    elements.datasetReportModal.classList.add('active');
}

/** Apply the picked replacement options back onto their tabs */
function applyDatasetReportChoices() {
    if (!datasetReportEntries) {
        closeAllModals();
        return;
    }

    let appliedCount = 0;
    let keptCount = 0;
    const capOffTabs = new Set();
    elements.datasetReportBody.querySelectorAll('.dr-lost-item').forEach(itemEl => {
        const idx = parseInt(itemEl.dataset.lostIdx, 10);
        const ref = datasetReportIndex[idx];
        if (!ref) return;
        const tab = state.schedules.find(t => t.id === ref.tabId);
        if (!tab) return;
        const checked = itemEl.querySelector('input[type="radio"]:checked');
        if (!checked) return;
        const val = checked.value;

        if (ref.kind === 'full') {
            // Capacity-full course in the NEW dataset
            if (val === '__keep__') {
                capOffTabs.add(tab.id); // user accepts it → disable capacity rule here
            }
            // else: default radio is remove → the id was already absent from
            // the matched list? No — fullInNew courses ARE in matched; drop it:
            if (val === '') {
                tab.courses = tab.courses.filter(id => id !== ref.item.oldId);
            }
            return;
        }

        if (val === '__keep__') {
            // Keep the old course as an exception (snapshot carries old data)
            const src = ref.item.snapshot || rematchSnapshotFor(ref.item);
            if (src && !tab.courses.includes(ref.item.oldId)) {
                tab.courses.push(ref.item.oldId);
                const ex = getTabExceptions(tab.id).filter(c => getCourseId(c) !== ref.item.oldId);
                ex.push(snapshotCourse(src));
                state.datasetExceptions[tab.id] = ex;
                keptCount += 1;
            }
        } else if (val && !tab.courses.includes(val)) {
            tab.courses.push(val);
            appliedCount += 1;
        }
    });

    // Disable capacity validation on tabs where the user chose to keep fulls
    capOffTabs.forEach(tabId => {
        const tab = state.schedules.find(t => t.id === tabId);
        if (!tab) return;
        tab.validationOverrides = { ...DEFAULT_VALIDATIONS, ...tab.validationOverrides, capacity: false };
    });

    // Clean exceptions for courses that were replaced/removed
    state.schedules.forEach(tab => {
        const kept = new Set(tab.courses);
        const ex = getTabExceptions(tab.id).filter(c => kept.has(getCourseId(c)));
        if (ex.length) state.datasetExceptions[tab.id] = ex;
        else delete state.datasetExceptions[tab.id];
    });
    saveDatasetMeta();

    const activeTab = getActiveSchedule();
    if (activeTab) state.selectedCourses = [...activeTab.courses];

    datasetReportEntries = null;
    datasetReportIndex = [];
    state.unitsWarned = false;
    saveSchedules();
    saveValidationOverrides();
    updateSummary();
    updateUnitsFlag();
    refreshLists();
    renderSchedule();
    renderScheduleTabs();
    closeAllModals();
    const parts = [];
    if (appliedCount) parts.push(`${toPersianNumber(appliedCount)} درس جایگزین شد`);
    if (keptCount) parts.push(`${toPersianNumber(keptCount)} درس به‌عنوان استثنا ماند`);
    showToast(parts.length ? parts.join(' · ') : 'فقط دروس سالم نگه داشته شدند', 'success');
}

/** Best-effort snapshot for a lost item (from the pre-swap dataset) */
function rematchSnapshotFor(item) {
    const all = state.customActive ? state.customCourses : state.defaultCourses;
    return all.find(c => getCourseId(c) === item.oldId) || null;
}

/** Invalidate O(1) course lookup (call after ANY dataset/degree change) */
function invalidateCourseIndex() {
    indexedCourses = null;
    lastRenderWasStructural = true;
}

function applyCustomData(text, { silent = false } = {}) {
    const courses = parseCourses(text);
    if (!courses.length) {
        if (!silent) showToast('هیچ درسی از دیتای واردشده استخراج نشد', 'error');
        return false;
    }

    // Re-match the current selection against the NEW dataset BEFORE swapping
    // it in (old course objects are still reachable for names/metadata)
    const { totalLost } = rematchAllTabsAgainstDataset(courses);

    state.customCourses = courses;
    state.customActive = true;
    invalidateCourseIndex();
    populateDegreeSelect();
    saveCustomData(text);

    saveSchedules();
    saveDatasetMeta();
    updateUnitsFlag();
    state.unitsWarned = false;

    updateSummary();
    updateCustomDataStatus();
    rebuildFilterBars(); // professor dropdown + options follow the new dataset
    refreshLists();
    renderSchedule();

    if (!silent) {
        showToast(totalLost
            ? `دیتای دلخواه بارگذاری شد (${toPersianNumber(courses.length)} درس) — ${toPersianNumber(totalLost)} درس برنامه‌ها تطبیق نخورد؛ بررسی کنید`
            : `دیتای دلخواه بارگذاری شد (${toPersianNumber(courses.length)} درس) — همه دروس برنامه‌ها تطبیق خوردند`,
            totalLost ? 'warning' : 'success');
    }
    return true;
}

function restoreDefaultData() {
    // Re-match tabs against the DEFAULT dataset before leaving custom mode
    const { totalLost } = state.defaultCourses.length
        ? rematchAllTabsAgainstDataset(state.defaultCourses)
        : { totalLost: 0 };

    state.customCourses = [];
    state.customActive = false;
    invalidateCourseIndex();
    populateDegreeSelect();
    clearCustomData();

    saveSchedules();
    saveDatasetMeta();
    updateUnitsFlag();
    state.unitsWarned = false;

    updateSummary();
    updateCustomDataStatus();
    rebuildFilterBars();
    refreshLists();
    renderSchedule();

    if (totalLost) {
        showToast(`به دیتای پیش‌فرض بازگشتید — ${toPersianNumber(totalLost)} درس تطبیق نخورد؛ بررسی کنید`, 'warning');
    } else {
        showToast('به دیتای پیش‌فرض بازگشتید', 'info');
    }
}

// ═══════════════════════════════════════════════════════════════
// EXPORT FUNCTIONS
// ═══════════════════════════════════════════════════════════════

// Keep PDF libraries off the startup path, share concurrent loads and
// allow another attempt if the CDN is temporarily unavailable.
let pdfReady;
function loadPdfLibraries() {
    if (pdfReady) return pdfReady;
    const load = (name, path) => new Promise((resolve, reject) => {
        if (window[name]) return resolve();
        const script = document.createElement('script');
        script.src = 'https://cdnjs.cloudflare.com/ajax/libs/' + path;
        script.onload = () => window[name] ? resolve() : reject(new Error(name));
        script.onerror = () => reject(new Error(name));
        document.head.append(script);
    });
    pdfReady = Promise.all([
        load('jspdf', 'jspdf/2.5.1/jspdf.umd.min.js'),
        load('html2canvas', 'html2canvas/1.4.1/html2canvas.min.js')
    ]).catch(error => {
        pdfReady = null;
        throw error;
    });
    return pdfReady;
}

async function exportPDF() {
    if (state.selectedCourses.length === 0) {
        showToast('برنامه خالی است', 'warning');
        return;
    }

    const wrapper = document.createElement('div');
    try {
        showToast('در حال تهیه PDF از جدول...', 'info');

        wrapper.className = 'dark-mode';
        wrapper.style.cssText = `
            position: fixed; left: -9999px; top: 0; width: 1320px;
            padding: 24px; background: #0a0a0a; color: #fafafa;
            font-family: 'Vazirmatn', sans-serif; direction: rtl;`;

        const totalUnits = getTotalUnits();
        wrapper.innerHTML = `
            <div style="text-align: center; margin-bottom: 14px;">
                <h1 style="font-size: 22px; margin: 0 0 6px; color: #ffffff;">پیش‌انتخاب واحد - ${escapeHtml(getActiveSchedule()?.name || 'جدول زمان‌بندی')}</h1>
                <p style="font-size: 12px; color: #a0a0a0; margin: 0;">
                    تاریخ: ${new Date().toLocaleDateString('fa-IR')}
                    | تعداد درس: ${toPersianNumber(state.selectedCourses.length)}
                    | جمع واحد: ${formatUnits(totalUnits)}
                </p>
            </div>`;

        // Clone the schedule table container
        const tableClone = elements.scheduleContainer.cloneNode(true);
        tableClone.classList.remove('over-limit', 'fit-mode');
        tableClone.classList.add('show-grid');
        tableClone.querySelectorAll('.agenda, .schedule-header, .ghost-trail, [aria-hidden="true"].course-block')
            .forEach(el => el.remove());
        tableClone.querySelectorAll('.course-block').forEach(block => {
            block.style.removeProperty('transform');
            block.style.removeProperty('opacity');
        });
        wrapper.appendChild(tableClone);

        await loadPdfLibraries();
        const { jsPDF } = window.jspdf;
        document.body.appendChild(wrapper);
        await document.fonts.ready;

        // Snapshot resolved colors AFTER the wrapper is attached and laid out
        // (getComputedStyle returns nothing on detached nodes, which would
        // also strip the inline course-block / chip colors)
        tableClone.querySelectorAll('*').forEach(el => {
            const cs = getComputedStyle(el);
            el.style.backgroundColor = cs.backgroundColor;
            el.style.color = cs.color;
            el.style.borderColor = cs.borderColor;
        });

        // html2canvas renders inline-block chips more reliably than inline-flex
        tableClone.querySelectorAll('.notime-chip').forEach(chip => {
            chip.style.display = 'inline-block';
        });

        const canvas = await html2canvas(wrapper, {
            backgroundColor: '#0a0a0a',
            windowWidth: 1368,
            scale: 2,
            useCORS: true,
            allowTaint: true
        });
        const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
        const imgData = canvas.toDataURL('image/png');
        const pdfWidth = 297;   // A4 landscape width (mm)
        const pageHeight = 210; // A4 landscape height (mm)
        const imgHeight = (canvas.height * pdfWidth) / canvas.width;

        // Multi-page support (vertical slicing)
        let remaining = imgHeight, position = 0, firstPage = true;
        while (remaining > 0) {
            if (!firstPage) pdf.addPage();
            pdf.setFillColor(10, 10, 10);
            pdf.rect(0, 0, pdfWidth, pageHeight, 'F');
            pdf.addImage(imgData, 'PNG', 0, position, pdfWidth, imgHeight, 'schedule', 'FAST');
            firstPage = false;
            remaining -= pageHeight;
            position -= pageHeight;
        }

        pdf.save(`course-table-${new Date().toISOString().slice(0, 10)}.pdf`);
        showToast('PDF جدول با موفقیت دانلود شد', 'success');
    } catch (error) {
        console.error('Error exporting PDF:', error);
        showToast('خطا در تهیه PDF', 'error');
    } finally {
        wrapper.remove();
    }
}

async function copyToClipboard() {
    if (state.selectedCourses.length === 0) {
        showToast('برنامه خالی است', 'warning');
        return;
    }

    try {
        let text = 'پیش‌انتخاب واحد - برنامه هفتگی\n';
        text += '═══════════════\n\n';

        state.selectedCourses.forEach((courseId, index) => {
            const course = findCourseById(courseId);
            if (!course) return;

            const scheduleText = course.schedule.length
                ? course.schedule.map(s => `${s.day} ${s.start}-${s.end}`).join('، ')
                : 'بدون زمان‌بندی';

            text += `${index + 1}. ${course.name} (گروه ${course.group})\n`;
            text += `   کد: ${course.code}\n`;
            text += `   استاد: ${course.professor}\n`;
            text += `   واحد: ${course.units}\n`;
            text += `   برنامه: ${scheduleText}\n\n`;
        });

        text += `═══════════════\n`;
        text += `تعداد درس: ${state.selectedCourses.length} | جمع واحد: ${getTotalUnits()}\n`;

        await navigator.clipboard.writeText(text);
        showToast('برنامه در کلیپ‌بورد کپی شد', 'success');
    } catch (error) {
        console.error('Error copying to clipboard:', error);
        showToast('خطا در کپی کردن', 'error');
    }
}

// ═══════════════════════════════════════════════════════════════
// SHARE VIA LINK (URL hash)
// ═══════════════════════════════════════════════════════════════

/** Compact course snapshot for a share link (drops local-only fields like color)
 *  so the receiver can KEEP courses that are missing from its own data. */
function shareSnapshot(course) {
    return {
        code: course.code,
        group: course.group,
        name: course.name,
        units: course.units,
        professor: course.professor,
        capacity: course.capacity,
        registered: course.registered,
        degree: course.degree || '',
        schedule: course.schedule.map(sl => ({ ...sl }))
    };
}

/** Encode selected course IDs (+ snapshots + this tab's validation overrides) into the URL hash */
function buildShareLink() {
    // Snapshots ride along so the receiver can KEEP courses its data lacks
    const d = {};
    state.selectedCourses.forEach(id => {
        const course = findCourseById(id);
        if (course) d[id] = shareSnapshot(course);
    });
    const payload = JSON.stringify({
        c: state.selectedCourses,
        d,
        v: getValidationOverrides() // rule switches ride along the link
    });
    const encoded = btoa(unescape(encodeURIComponent(payload))); // UTF-8 safe base64
    return `${location.origin}${location.pathname}#${encoded}`;
}

/** Copy a share link (URL #hash with selected course IDs) to the clipboard.
 *  Always copies directly — no navigator.share sheet / new window. */
async function shareSchedule() {
    if (state.selectedCourses.length === 0) {
        showToast('برنامه خالی است', 'warning');
        return;
    }

    const link = buildShareLink();
    try {
        await navigator.clipboard.writeText(link);
        showToast('لینک برنامه کپی شد', 'success');
    } catch (error) {
        console.error('Error sharing link:', error);
        showToast('خطا در کپی لینک — دستی کپی کنید', 'error');
    }
}

/** Parsed ids (+ validation overrides) from a share link kept for the landing modal */
let pendingShareIds = null;
/** Course snapshots (id -> course) carried by the link for ids the local data
 *  lacks — offered as "keep as exception" in the landing modal (default: keep) */
let pendingShareSnapshots = null;

/** Restore selections from a share link's #hash (returns true when applied) */
function restoreFromHash() {
    if (!location.hash || !location.hash.length || location.hash.length < 2) return false;
    try {
        const payload = JSON.parse(decodeURIComponent(escape(atob(location.hash.slice(1)))));
        const ids = Array.isArray(payload.c) ? payload.c.filter(id => typeof id === 'string') : [];
        // Validate against BOTH datasets (default + any loaded custom), since the
        // link may originate from either. Invalid/unknown ids are reported later.
        const all = [...state.defaultCourses, ...state.customCourses];
        const known = new Set(all.map(c => getCourseId(c)));
        const valid = ids.filter(id => known.has(id));
        // Newer links carry course snapshots (d): ids the local data doesn't have
        // become keepable (ask the user, default = keep) instead of being dropped.
        pendingShareSnapshots = {};
        const snaps = payload.d && typeof payload.d === 'object' ? payload.d : {};
        ids.forEach(id => {
            if (known.has(id)) return;
            const snap = snaps[id];
            if (snap && typeof snap === 'object' &&
                typeof snap.code === 'string' && typeof snap.group === 'string' &&
                typeof snap.name === 'string' && snap.name &&
                getCourseId(snap) === id) {
                pendingShareSnapshots[id] = {
                    ...snap,
                    schedule: (Array.isArray(snap.schedule) ? snap.schedule : [])
                        .filter(s => s && typeof s === 'object' && s.day && s.start && s.end)
                };
            }
        });
        // Ids with neither a local row nor a snapshot cannot be shown at all
        state.pendingShareInvalidIds = ids.filter(id => !known.has(id) && !pendingShareSnapshots[id]);

        pendingShareIds = valid.concat(Object.keys(pendingShareSnapshots));
        if (!pendingShareIds.length) {
            pendingShareSnapshots = null;
            return false;
        }
        // Validation switches shared with the link (only the rules the sender turned OFF)
        if (payload.v && typeof payload.v === 'object') {
            const off = {};
            Object.keys(DEFAULT_VALIDATIONS).forEach(key => {
                if (payload.v[key] === false) off[key] = false;
            });
            state.pendingShareValidations = Object.keys(off).length ? off : null;
        } else {
            state.pendingShareValidations = null;
        }
        // Strip the hash so a refresh doesn't re-import the shared list
        history.replaceState(null, '', location.pathname + location.search);
        return true;
    } catch (error) {
        console.error('Invalid share link:', error);
        return false;
    }
}

// ── Share-link landing: pick the destination tab ─────────────────

/** Open the landing modal listing every tab + a "new tab" option */
function openShareLanding() {
    const sharedCount = pendingShareIds.length;
    const canCreateNew = state.schedules.length < CONFIG.MAX_SCHEDULES;
    const invalidCount = (state.pendingShareInvalidIds || []).length;
    const keepCount = pendingShareSnapshots ? Object.keys(pendingShareSnapshots).length : 0;

    let msg =
        `این لینک شامل <strong>${toPersianNumber(sharedCount)} درس</strong> است`;
    if (keepCount) {
        msg += ` — <span class="share-keep-warn">${toPersianNumber(keepCount)} درس در دیتای فعلی نیست و می‌توانید نگه‌شان دارید</span>`;
    }
    if (invalidCount) {
        msg += ` — <span class="share-invalid-warn">${toPersianNumber(invalidCount)} درس بدون اطلاعات کامل پیدا نشد و کنار گذاشته می‌شود</span>`;
    }
    msg += `. بریز داخل کدام برنامه؟`;
    elements.shareLandingMessage.innerHTML = msg;

    // Keep/drop section: courses absent from BOTH local datasets, carried by the
    // link's snapshots. Default = keep (checked), per user preference.
    const keepIds = pendingShareSnapshots ? Object.keys(pendingShareSnapshots) : [];
    if (elements.shareKeepSection) {
        if (keepIds.length) {
            elements.shareKeepSection.hidden = false;
            elements.shareKeepTitle.innerHTML =
                `${toPersianNumber(keepIds.length)} درس در دیتای سایت نیست — نگه‌شان دارم؟`;
            elements.shareKeepList.innerHTML = keepIds.map((id, i) => {
                const snap = pendingShareSnapshots[id];
                const sched = slotsSummaryLine(snap.schedule);
                return `<label class="share-keep-row">
                    <input type="checkbox" class="share-keep-check" data-keep-id="${escapeHtml(id)}" checked>
                    <span class="share-keep-info">
                        <span class="share-keep-name">${escapeHtml(snap.name)}</span>
                        <span class="share-keep-meta">کد ${toPersianNumber(snap.code)} · گروه ${toPersianNumber(snap.group)} · ${formatUnits(Number(snap.units) || 0)} واحد${snap.professor ? ' · ' + escapeHtml(snap.professor) : ''}</span>
                        <span class="share-keep-sched">${escapeHtml(sched)}</span>
                    </span>
                </label>`;
            }).join('');
        } else {
            elements.shareKeepSection.hidden = true;
            elements.shareKeepList.innerHTML = '';
        }
    }

    const rows = [];
    if (canCreateNew) {
        rows.push(`
            <label class="share-destination-row">
                <input type="radio" name="share-destination" value="__new__" checked>
                <span class="share-dest-title">✚ برنامه جدید</span>
                <span class="share-dest-meta">${toPersianNumber(state.schedules.length)} از ${toPersianNumber(CONFIG.MAX_SCHEDULES)} تب استفاده شده</span>
            </label>`);
    }
    state.schedules.forEach(tab => {
        const full = tab.courses.length > 0;
        rows.push(`
            <label class="share-destination-row ${!canCreateNew && full ? 'warn' : ''}">
                <input type="radio" name="share-destination" value="${escapeHtml(tab.id)}"
                    ${(!canCreateNew && tab === state.schedules[0]) ? 'checked' : ''}>
                <span class="share-dest-title">${escapeHtml(tab.name)}${full ? ' <b class="share-dest-replace">(جایگزین می‌شود)</b>' : ''}</span>
                <span class="share-dest-meta">${toPersianNumber(tab.courses.length)} درس</span>
            </label>`);
    });

    elements.shareDestinationList.innerHTML = rows.join('');
    elements.shareLandingModal.classList.add('active');
}

/** Apply the shared schedule to the chosen destination tab */
function applyShareLanding() {
    const picked = elements.shareDestinationList.querySelector('input[name="share-destination"]:checked');
    if (!picked || !pendingShareIds) return false;
    const value = picked.value;

    // Split pending ids: kept (default) vs dropped by the user's checkboxes.
    // Kept ids that aren't in either local dataset become tab exceptions.
    const checkedKeep = new Set();
    if (elements.shareKeepSection && !elements.shareKeepSection.hidden) {
        elements.shareKeepList.querySelectorAll('.share-keep-check:checked').forEach(cb => {
            checkedKeep.add(cb.dataset.keepId);
        });
    }
    const droppedKeepIds = new Set(
        Object.keys(pendingShareSnapshots || {}).filter(id => !checkedKeep.has(id))
    );
    const finalIds = pendingShareIds.filter(id => !droppedKeepIds.has(id));
    const keptSnapshots = Object.keys(pendingShareSnapshots || {})
        .filter(id => checkedKeep.has(id))
        .map(id => pendingShareSnapshots[id]);
    if (!finalIds.length) {
        showToast('همه دروس نگه‌داشته‌نشده حذف شدند — حداقل یک درس را نگه دارید', 'warning');
        return false;
    }

    /** Merge kept out-of-dataset snapshots into a tab's exception store */
    const storeKeptExceptions = (tabId) => {
        if (!keptSnapshots.length) return 0;
        const map = new Map(getTabExceptions(tabId).map(c => [getCourseId(c), c]));
        keptSnapshots.forEach(c => map.set(getCourseId(c), snapshotCourse(c)));
        state.datasetExceptions[tabId] = [...map.values()];
        return keptSnapshots.length;
    };

    let keptNote = '';
    if (value === '__new__') {
        // createSchedule caps at MAX_SCHEDULES — we only offer __new__ when free
        let id = 'tab' + Date.now();
        while (state.schedules.some(t => t.id === id)) id = 'tab' + Date.now() + Math.floor(Math.random() * 100);
        const tab = { id, name: `برنامه ${toPersianNumber(state.schedules.length + 1)}`, courses: [...finalIds] };
        state.schedules.push(tab);
        syncSchedulesFromState();
        state.activeScheduleId = id;
        state.selectedCourses = [...finalIds];
        markTabOrigins(id, finalIds); // these came from a share link
        applyValidationsToTab(id, state.pendingShareValidations); // rule switches stick to the tab
        const kept = storeKeptExceptions(id);
        if (kept) keptNote = ` · ${toPersianNumber(kept)} درس خارج از دیتا نگه داشته شد`;
        showToast(`"${tab.name}" ساخته شد و برنامه اشتراکی داخل آن ریخته شد${keptNote}`, 'success');
    } else {
        const tab = state.schedules.find(t => t.id === value);
        if (!tab) return false;
        const replaced = tab.courses.length;
        syncSchedulesFromState();
        state.activeScheduleId = tab.id;
        state.selectedCourses = [...finalIds];
        markTabOrigins(tab.id, finalIds);
        applyValidationsToTab(tab.id, state.pendingShareValidations); // rule switches stick to the tab
        const kept = storeKeptExceptions(tab.id);
        if (kept) keptNote = ` · ${toPersianNumber(kept)} درس خارج از دیتا نگه داشته شد`;
        showToast(
            replaced
                ? `برنامه "${tab.name}" با ${toPersianNumber(finalIds.length)} درس اشتراکی جایگزین شد${keptNote}`
                : `${toPersianNumber(finalIds.length)} درس داخل "${tab.name}" ریخته شد${keptNote}`,
            'success'
        );
    }

    pendingShareIds = null;
    pendingShareSnapshots = null;
    state.pendingShareInvalidIds = [];
    state.pendingShareValidations = null;
    state.unitsWarned = false;
    saveSchedules();
    saveDatasetMeta();
    updateSummary();
    updateUnitsFlag();
    refreshLists();
    renderSchedule();
    renderScheduleTabs();
    return true;
}

/** Remember which courses of a tab came from a share link */
function markTabOrigins(tabId, ids) {
    const map = state.courseOrigins[tabId] || {};
    ids.forEach(id => { map[id] = true; });
    state.courseOrigins[tabId] = map;
    saveDatasetMeta();
}

/** True when a course id arrived via share link in this tab */
function isShareOrigin(tabId, courseId) {
    return !!(state.courseOrigins[tabId] && state.courseOrigins[tabId][courseId]);
}

/** Run one of the standard exports against the SHARED list (before it is
 *  poured into a tab): temporarily swap the selection, export, restore. */
async function exportPendingShare(kind) {
    if (!pendingShareIds) return;
    const savedIds = [...state.selectedCourses];
    const hadOverrides = !!getActiveSchedule()?.validationOverrides;
    const savedValidations = getValidationOverrides();
    state.selectedCourses = [...pendingShareIds];
    if (state.pendingShareValidations) {
        const tab = getActiveSchedule();
        if (tab) tab.validationOverrides = { ...DEFAULT_VALIDATIONS, ...state.pendingShareValidations };
    }
    try {
        if (kind === 'share') {
            await shareSchedule(); // builds the link from the shared ids
        } else if (kind === 'pdf') {
            exportPDF();
        } else if (kind === 'copy') {
            await copyToClipboard();
        } else if (kind === 'json') {
            const blob = new Blob([JSON.stringify(buildExportJson(), null, 2)],
                { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'schedule.json';
            a.click();
            URL.revokeObjectURL(url);
            showToast('فایل JSON دانلود شد', 'success');
        }
    } finally {
        state.selectedCourses = savedIds;
        const tab = getActiveSchedule();
        if (tab) {
            if (hadOverrides) tab.validationOverrides = savedValidations;
            else delete tab.validationOverrides;
        }
    }
}

// ═══════════════════════════════════════════════════════════════
// SCHEDULE IMPORT/EXPORT (ورود و خروجی برنامه)
// Export the active tab's selection as JSON; import validates every
// entry against the active dataset (no hallucinated courses), shows
// conflicts for the user to resolve, then applies to the active tab.
// ═══════════════════════════════════════════════════════════════

const SCHEDULE_IO_FORMAT = 'unit-selection-schedule';
const SCHEDULE_IO_VERSION = 1;

/** Import previews build a model { resolved, rejected, conflicts, duplicates } kept here for apply */
let ioLastModel = null;

/** Convert Persian/Arabic-Indic digits in a string to Latin digits */
function faDigitsToLatin(str) {
    return String(str)
        .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 0x06F0 + 0x30))
        .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 0x0660 + 0x30));
}

/** Export slot -> file slot ({day,start,end,parity?}); parity label only when biweekly */
function slotToExport(slot) {
    const out = { day: slot.day, start: slot.start, end: slot.end };
    const parity = slotParityLabel(slot);
    if (parity) out.parity = parity;
    return out;
}

/** JSON of the current selection in the shareable format */
function buildExportJson() {
    const out = {
        format: SCHEDULE_IO_FORMAT,
        version: SCHEDULE_IO_VERSION,
        courses: state.selectedCourses
            .map(findCourseById)
            .filter(Boolean)
            .map(c => ({
                code: c.code,
                group: c.group,
                name: c.name,
                units: c.units,
                professor: c.professor,
                schedule: c.schedule.map(slotToExport)
            }))
    };
    // Validation switches ride along so they survive import elsewhere
    out.validations = getValidationOverrides();
    return out;
}

/** Refresh the export textarea from the current selection */
function exportIo() {
    elements.ioExportBox.value = JSON.stringify(buildExportJson(), null, 2);
}

/** Download the export as schedule.json */
function downloadIo() {
    const blob = new Blob([JSON.stringify(buildExportJson(), null, 2)],
        { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'schedule.json';
    a.click();
    URL.revokeObjectURL(url);
}

// ── Import: normalization + resolution against the live dataset ──

/** Validation switches carried by the JSON being imported (OFF rules only) */
let ioImportValidations = null;

/** Normalize slot fields; invalid slot -> null.
 *  Accepts {day,start,end,parity?} objects or raw portal strings like
 *  "جلسه اول روز: پنجشنبه ساعت 14(هفته در میان به مدت 120 دقیقه در 0) شروع فرد"
 *  (parseSessionChunk handles the portal text format). */
function normalizeIoSlot(raw) {
    if (typeof raw === 'string') return parseSessionChunk(raw);
    if (!raw || typeof raw !== 'object') return null;
    const day = raw.day ? normalizeDay(String(raw.day)) : null;
    const start = faDigitsToLatin(String(raw.start ?? '')).trim();
    const end = faDigitsToLatin(String(raw.end ?? '')).trim();
    if (!day || !start || !end) return null;
    // Times must be HH:MM-ish; parseTime does the numeric validation
    if (!/^\d{1,2}(:\d{1,2})?$/.test(start) || !/^\d{1,2}(:\d{1,2})?$/.test(end)) return null;
    const parityRaw = String(raw.parity ?? '').trim();
    const parity = parityRaw.includes('زوج') ? 'even'
        : parityRaw.includes('فرد') ? 'odd' : null;
    const slot = { day, start, end, cadence: parity ? 'biweekly' : 'weekly', parity: parity || null };
    return parseTime(start) >= parseTime(end) ? null : slot;
}

/**
 * Mirror parseTableData field-shape from an imported entry, or null when the
 * entry's core fields (code/name) are unusable.
 */
function normalizeIoEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const code = faDigitsToLatin(String(raw.code ?? '')).trim();
    if (!code) return null;
    const name = String(raw.name ?? '').trim();
    const group = faDigitsToLatin(String(raw.group ?? '')).trim();
    const professor = String(raw.professor ?? '').trim();
    const units = parseFloat(faDigitsToLatin(String(raw.units ?? ''))) || 0;
    const slots = Array.isArray(raw.schedule)
        ? raw.schedule.map(normalizeIoSlot).filter(Boolean)
        : [];
    return { code, name, group, professor, units, slots };
}

/** Do entry slots and a real course's slots describe the same timetable? */
function slotsMatchIo(entrySlots, courseSlots) {
    if (entrySlots.length !== courseSlots.length) return false;
    return entrySlots.every(slot => courseSlots.some(or => {
        if (or.day !== slot.day) return false;
        if (parseTime(or.start) !== parseTime(slot.start)) return false;
        if (parseTime(or.end) !== parseTime(slot.end)) return false;
        const orParity = or.cadence === 'biweekly' ? (or.parity || 'both') : 'both';
        const inParity = slot.cadence === 'biweekly' ? (slot.parity || 'both') : 'both';
        return orParity === inParity;
    }));
}

/** Loose professor comparison: exact, or a full containment either way */
function professorMatches(a, b) {
    if (!a || !b) return true; // unknown on either side is not a mismatch
    if (a === b) return true;
    return a.includes(b) || b.includes(a);
}

/**
 * Resolve one imported entry against the active dataset.
 * Strategy: code+group exact lookup first; verify units/professor/schedule of
 * the matched row. Mismatch on any core field rejects the entry — imported
 * data may never differ from the pre-loaded dataset.
 */
function resolveIoEntry(entry) {
    const pool = state.customActive ? state.customCourses : state.defaultCourses;
    const byCode = pool.filter(c => c.code === entry.code);

    if (!byCode.length) {
        return { status: 'rejected', reason: 'کد درس در دیتای فعلی پیدا نشد' };
    }

    let candidates = byCode;
    if (entry.group) {
        const exact = byCode.filter(c => c.group === entry.group);
        if (!exact.length) {
            return { status: 'rejected', reason: `گروه ${entry.group} برای این کد ارائه نشده (گروه‌های موجود: ${byCode.map(c => c.group).join('، ')})` };
        }
        candidates = exact;
    }

    for (const c of candidates) {
        const unitsOk = !entry.units || Math.abs(c.units - entry.units) < 0.01;
        const profOk = professorMatches(c.professor, entry.professor || c.professor);
        const slotsOk = entry.slots.length === 0
            ? c.schedule.length === 0 // both no-time → consistent
            : slotsMatchIo(entry.slots, c.schedule);
        if (unitsOk && profOk && slotsOk) {
            if (isValidationEnabled('capacity') && ioImportValidations?.capacity !== false && !isCapacityAvailable(c)) {
                return { status: 'rejected', reason: 'ظرفیت این درس تکمیل شده است' };
            }
            return { status: 'resolved', course: c };
        }
    }

    // Diagnose the first candidate for a precise Persian reason
    const c = candidates[0];
    const problems = [];
    if (entry.units && Math.abs(c.units - entry.units) >= 0.01) {
        problems.push(`واحد (${entry.units} به‌جای ${c.units})`);
    }
    if (entry.professor && !professorMatches(c.professor, entry.professor)) {
        problems.push(`استاد (${entry.professor} به‌جای ${c.professor})`);
    }
    if (!slotsMatchIo(entry.slots, c.schedule)) {
        problems.push('زمان کلاس با دیتا مطابقت ندارد');
    }
    return { status: 'rejected', reason: 'اطلاعات درس با دیتای سایت یکی نیست: ' + problems.join('، ') };
}

/** Parse + normalize pasted text into a preview model */
function validateIoText(text) {
    ioLastModel = null;
    ioImportValidations = null;
    elements.ioPreview.innerHTML = '';
    elements.ioImportFooter.hidden = true;

    if (!text.trim()) {
        renderIoError('کادر ورودی خالی است.');
        return;
    }

    let payload;
    try {
        payload = JSON.parse(text.trim());
    } catch (e1) {
        // LLMs often wrap JSON in ``` fences — keep only the {...} span
        const first = text.indexOf('{');
        const last = text.lastIndexOf('}');
        if (first >= 0 && last > first) {
            try { payload = JSON.parse(text.slice(first, last + 1)); } catch (e2) { payload = null; }
        } else {
            payload = null;
        }
    }

    if (!payload) {
        renderIoError('متن واردشده JSON معتبر نیست. خروجی مدل را کامل و بدون متن اضافه وارد کنید.');
        return;
    }

    if (payload.format !== SCHEDULE_IO_FORMAT) {
        renderIoError(`فرمت پشتیبانی نمی‌شود ("format" باید "${SCHEDULE_IO_FORMAT}" باشد).`);
        return;
    }
    if (payload.version !== SCHEDULE_IO_VERSION) {
        renderIoError(`نسخه فرمت پشتیبانی نمی‌شود (version باید ${SCHEDULE_IO_VERSION} باشد).`);
        return;
    }
    if (!Array.isArray(payload.courses) || payload.courses.length === 0) {
        renderIoError('لیست دروس خالی است ("courses" باید آرایه دروس باشد).');
        return;
    }

    // Validation switches carried by the file (only the rules switched OFF matter)
    if (payload.validations && typeof payload.validations === 'object') {
        const off = {};
        Object.keys(DEFAULT_VALIDATIONS).forEach(key => {
            if (payload.validations[key] === false) off[key] = false;
        });
        ioImportValidations = Object.keys(off).length ? off : null;
    } else {
        ioImportValidations = null;
    }

    // Normalize + dedupe: same code twice in one file → keep the first
    const entries = [];
    const rejected = [];
    const duplicates = [];
    for (const raw of payload.courses) {
        const entry = normalizeIoEntry(raw);
        if (!entry) {
            rejected.push({ entry: { name: '?', code: '—' }, reason: 'ساختار درس نامعتبر است (کد ندارد یا زمان‌ها خراب است)' });
            continue;
        }
        if (entries.some(e => e.code === entry.code)) {
            duplicates.push(entry.name || entry.code);
            continue;
        }
        entries.push(entry);
    }

    // Resolve each entry against the dataset
    const resolved = [];
    for (const entry of entries) {
        const result = resolveIoEntry(entry);
        if (result.status === 'resolved') resolved.push(result.course);
        else rejected.push({ entry, reason: result.reason });
    }

    // Conflict graph: import-vs-import pairs, then import-vs-current (add mode)
    const conflicts = [];
    for (let i = 0; i < resolved.length; i++) {
        for (let j = i + 1; j < resolved.length; j++) {
            const d = checkConflict(resolved[i], resolved[j]);
            if (d.hasConflict) conflicts.push({
                a: { source: 'import', ref: resolved[i] },
                b: { source: 'import', ref: resolved[j] },
                detail: d
            });
        }
    }
    resolved.forEach(course => {
        state.selectedCourses.map(findCourseById).filter(Boolean).forEach(current => {
            if (course.code === current.code) return; // an incoming group replaces the existing group
            const d = checkConflict(course, current);
            if (d.hasConflict) conflicts.push({
                a: { source: 'import', ref: course },
                b: { source: 'current', ref: current },
                detail: d
            });
        });
    });

    ioLastModel = { resolved, rejected, conflicts, duplicates };
    renderIoPreview(ioLastModel);
    showToast(
        resolved.length
            ? `${toPersianNumber(resolved.length)} درس معتبر${rejected.length ? `، ${toPersianNumber(rejected.length)} درس رد شد` : ''}`
            : 'هیچ درس معتبری پیدا نشد',
        resolved.length ? (rejected.length ? 'warning' : 'info') : 'error'
    );
}

/** Inline error box inside the preview area */
function renderIoError(message) {
    ioLastModel = null;
    elements.ioImportFooter.hidden = true;
    elements.ioPreview.innerHTML = `<div class="io-error">${escapeHtml(message)}</div>`;
}

/** Preview: pickable resolved courses, rejected rows, conflict radios */
function renderIoPreview(model) {
    const { resolved, rejected, conflicts, duplicates } = model;

    // Mode radios only matter when there is an existing program to interact with
    elements.ioModeRow.style.display = state.selectedCourses.length ? 'flex' : 'none';
    if (!state.selectedCourses.length) elements.ioModeAdd.checked = true;
    if (!elements.ioModeReplace.checked && !elements.ioModeAdd.checked) elements.ioModeAdd.checked = true;

    let html = '';

    if (ioImportValidations) {
        const offNames = Object.keys(ioImportValidations)
            .map(k => VALIDATION_LABELS[k]).filter(Boolean)
            .map(escapeHtml).join('، ');
        if (offNames) {
            html += `<p class="io-note io-note-validations">⚙️ ولیدیشن‌های خاموش در این فایل: ${offNames} — با اعمال برنامه روی همین تب فعال می‌شوند.</p>`;
        }
    }

    if (duplicates && duplicates.length) {
        html += `<p class="io-note">تکراری نادیده گرفته شد: ${duplicates.map(escapeHtml).join('، ')}</p>`;
    }

    if (resolved.length) {
        html += `
        <div class="io-section resolves">
            <h4 class="io-section-title">✅ دروس قابل افزودن <span class="io-count">${toPersianNumber(resolved.length)}</span></h4>
            ${resolved.map((c, i) => renderIoCourseRow(c, i)).join('')}
        </div>`;
    }

    if (rejected.length) {
        html += `
        <div class="io-section rejects">
            <h4 class="io-section-title">⛔ دروس رد شده <span class="io-count">${toPersianNumber(rejected.length)}</span></h4>
            ${rejected.map(r => `
                <div class="io-reject-row">
                    <span class="io-reject-name">${escapeHtml(r.entry.name || 'درس بی‌نام')} ${r.entry.code ? `(کد ${toPersianNumber(r.entry.code)})` : ''}</span>
                    <span class="io-reject-reason">${escapeHtml(r.reason)}</span>
                </div>`).join('')}
        </div>`;
    }

    if (conflicts.length) {
        html += `
        <div class="io-section conflicts">
            <h4 class="io-section-title">⚠️ تداخل‌های زمانی <span class="io-count">${toPersianNumber(conflicts.length)}</span></h4>
            ${conflicts.map((cf, i) => renderIoConflictPair(cf, i)).join('')}
        </div>`;
    }

    if (!resolved.length && !rejected.length) {
        html += '<div class="io-error">هیچ درسی در فایل پیدا نشد.</div>';
    }

    elements.ioPreview.innerHTML = html;

    // Wire checkboxes/radios, then sync visibility of excluded rows
    elements.ioPreview.querySelectorAll('.io-course-row input[type="checkbox"]').forEach(box => {
        box.addEventListener('change', () => refreshIoPreviewState());
    });
    elements.ioPreview.querySelectorAll(`input[name^="io-conflict-"]`).forEach(radio => {
        radio.addEventListener('change', () => refreshIoPreviewState());
    });
    refreshIoPreviewState();
}

/** One checkbox row of a resolvable import course */
function renderIoCourseRow(course) {
    const slots = course.schedule.length
        ? course.schedule.map(s => {
            const parity = slotParityLabel(s);
            return `<span class="io-slot-tag">${escapeHtml(s.day)} ${toPersianTime(s.start)}-${toPersianTime(s.end)}${parity ? ` (${parity})` : ''}</span>`;
        }).join('')
        : '<span class="io-slot-tag">بدون زمان‌بندی مشخص</span>';
    return `
        <label class="io-course-row" data-io-code="${escapeHtml(course.code)}">
            <input type="checkbox" checked data-io-code="${escapeHtml(course.code)}">
            <span class="io-course-main">
                <span class="io-course-name">${escapeHtml(course.name)}</span>
                <span class="io-course-meta">استاد: ${escapeHtml(course.professor)} • ${formatUnits(course.units)} واحد • گروه ${toPersianNumber(course.group)} • کد ${toPersianNumber(course.code)}</span>
                <span class="io-course-slots">${slots}</span>
            </span>
        </label>`;
}
// (unused index param dropped; callers pass only the course)

/** One conflict card with two radio options */
function renderIoConflictPair(cf, index) {
    const srcLabel = src => src === 'import'
        ? '<span class="io-opt-source import-src">فایل</span>'
        : '<span class="io-opt-source current-src">برنامه فعلی</span>';
    const opt = (side, iMin) => `
        <label class="io-conflict-option" data-io-side="${iMin ? 'b' : 'a'}" data-io-code="${escapeHtml(cf[iMin ? 'b' : 'a'].ref.code)}">
            <input type="radio" name="io-conflict-${index}" value="${iMin ? 'b' : 'a'}" ${iMin ? '' : 'checked'}>
            ${srcLabel(cf[iMin ? 'b' : 'a'].source)}
            <span>${escapeHtml(cf[iMin ? 'b' : 'a'].ref.name)} (گروه ${toPersianNumber(cf[iMin ? 'b' : 'a'].ref.group)})</span>
        </label>`;
    return `
        <div class="io-conflict-pair" data-io-pair="${index}">
            <p class="io-conflict-reason">روز ${escapeHtml(cf.detail.day)} — ساعت ${toPersianTime(cf.detail.time1)} با ${toPersianTime(cf.detail.time2)}</p>
            <div class="io-conflict-options">
                ${opt(cf.a, 0)}
                ${opt(cf.b, 1)}
            </div>
        </div>`;
}

// Preview and apply must resolve exactly the same choices. An unchecked
// import cannot displace a course, and replace ignores the existing plan.
function ioSelection() {
    const replace = elements.ioModeReplace.checked;
    const checked = new Set([...elements.ioPreview.querySelectorAll('.io-course-row input:checked')]
        .map(box => box.dataset.ioCode));
    const excluded = new Set();
    const activePairs = ioLastModel.conflicts.map((pair, index) => {
        const relevant = checked.has(pair.a.ref.code) && (pair.b.source === 'current'
            ? !replace : checked.has(pair.b.ref.code));
        if (relevant) {
            const radio = elements.ioPreview.querySelector(`input[name="io-conflict-${index}"]:checked`);
            const loser = radio.value === 'a' ? pair.b : pair.a;
            if (loser.source === 'import') excluded.add(loser.ref.code);
        }
        return relevant;
    });
    const incoming = ioLastModel.resolved.filter(c => checked.has(c.code) && !excluded.has(c.code));
    return { incoming, activePairs, replace };
}

function refreshIoPreviewState() {
    if (!ioLastModel) return;
    const { incoming, activePairs } = ioSelection();
    const codes = new Set(incoming.map(c => c.code));
    elements.ioPreview.querySelectorAll('.io-course-row').forEach(row => {
        row.classList.toggle('excluded', !codes.has(row.dataset.ioCode));
    });
    elements.ioPreview.querySelectorAll('.io-conflict-pair').forEach((row, i) => {
        row.hidden = !activePairs[i];
    });
    const section = elements.ioPreview.querySelector('.io-section.conflicts');
    if (section) {
        const count = activePairs.filter(Boolean).length;
        section.hidden = !count;
        section.querySelector('.io-count').textContent = toPersianNumber(count);
    }
    elements.ioImportFooter.hidden = !ioLastModel.resolved.length;
    elements.btnIoApply.disabled = !incoming.length;
}

function applyIoImport() {
    if (!ioLastModel) return;
    const { incoming, replace } = ioSelection();
    if (!incoming.length) return;
    const mode = replace ? 'replace' : 'add';
    const before = [...state.selectedCourses];
    const kept = replace ? [] : before.filter(id => {
        const current = findCourseById(id);
        return current && !incoming.some(c => c.code === current.code || checkConflict(c, current).hasConflict);
    });
    const finalIds = incoming.map(getCourseId);
    state.selectedCourses = [...kept, ...finalIds];
    pushHistory(before);

    // Validation switches from the file stick to this tab
    if (ioImportValidations) applyValidationsToTab(state.activeScheduleId, ioImportValidations);

    saveSchedules(); // keeps the active tab + mirror key in sync
    state.unitsWarned = false;
    updateSummary();
    updateUnitsFlag();
    refreshLists();
    renderSchedule();
    renderScheduleTabs(); // tab count badges may change
    closeAllModals();
    ioLastModel = null;
    ioImportValidations = null;

    showToast(
        mode === 'replace'
            ? `برنامه جایگزین شد (${toPersianNumber(finalIds.length)} درس)`
            : `${toPersianNumber(finalIds.length)} درس به برنامه اضافه شد`,
        'success'
    );

    const total = getTotalUnits();
    if (isValidationEnabled('units') && total > CONFIG.MAX_UNITS) {
        showToast(`هشدار: جمع واحدها (${formatUnits(total)}) از ${toPersianNumber(CONFIG.MAX_UNITS)} واحد مجاز بیشتر شد!`, 'warning');
    }
}

// ── Modal open/close + tab switching ───────────────────────────

function exportIoOpen() {
    exportIo();
    setIoTab('export');
    elements.ioModal.classList.add('active');
}

/** Open the IO modal directly on the IMPORT tab (دکمه‌ی ورود) */
function importIoOpen() {
    setIoTab('import');
    elements.ioModal.classList.add('active');
    document.getElementById('ioPasteBox')?.focus();
}

function setIoTab(tab) {
    const isExport = tab === 'export';
    elements.tabIoExport.classList.toggle('active', isExport);
    elements.tabIoExport.setAttribute('aria-selected', String(isExport));
    elements.tabIoImport.classList.toggle('active', !isExport);
    elements.tabIoImport.setAttribute('aria-selected', String(!isExport));
    elements.paneIoExport.classList.toggle('active', isExport);
    elements.paneIoImport.classList.toggle('active', !isExport);
}

function setupIoFeature() {
    const open = () => exportIoOpen();
    if (elements.btnIo) elements.btnIo.addEventListener('click', open);

    elements.closeIoModal.addEventListener('click', closeAllModals);

    elements.tabIoExport.addEventListener('click', () => setIoTab('export'));
    elements.tabIoImport.addEventListener('click', () => setIoTab('import'));

    elements.btnIoCopy.addEventListener('click', async () => {
        try {
            exportIo();
            await navigator.clipboard.writeText(elements.ioExportBox.value);
            showToast('JSON برنامه کپی شد', 'success');
        } catch (e) {
            showToast('خطا در کپی کردن', 'error');
        }
    });

    elements.btnIoDownload.addEventListener('click', () => {
        if (!state.selectedCourses.length) {
            showToast('برنامه خالی است', 'warning');
            return;
        }
        downloadIo();
        showToast('فایل schedule.json دانلود شد', 'success');
    });

    elements.btnIoValidate.addEventListener('click', () => validateIoText(elements.ioPasteBox.value));

    elements.ioFileInput.addEventListener('change', () => {
        const file = elements.ioFileInput.files && elements.ioFileInput.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            elements.ioPasteBox.value = String(reader.result || '');
            validateIoText(elements.ioPasteBox.value);
        };
        reader.onerror = () => showToast('خطا در خواندن فایل', 'error');
        reader.readAsText(file, 'utf-8');
        elements.ioFileInput.value = ''; // allow re-picking the same file
    });

    elements.ioModeAdd.addEventListener('change', refreshIoPreviewState);
    elements.ioModeReplace.addEventListener('change', refreshIoPreviewState);
    elements.btnIoApply.addEventListener('click', applyIoImport);

    // Overlay/X close handled globally (closeAllModals + .modal-overlay click)
}

// ═══════════════════════════════════════════════════════════════
// MOBILE DOCK (FAB + bottom-sheet menu, phones only)
// ═══════════════════════════════════════════════════════════════

function isDockOpen() {
    return elements.mobileActionBar && elements.mobileActionBar.classList.contains('open');
}

function openDockMenu() {
    elements.mobileActionBar.classList.add('open');
    elements.dockFab.setAttribute('aria-expanded', 'true');
}

function closeDockMenu() {
    if (!elements.mobileActionBar) return;
    elements.mobileActionBar.classList.remove('open');
    elements.dockFab.setAttribute('aria-expanded', 'false');
}

function setupDockMenu() {
    if (!elements.dockFab) return;
    elements.dockFab.addEventListener('click', () => {
        isDockOpen() ? closeDockMenu() : openDockMenu();
    });
    elements.dockBackdrop.addEventListener('click', closeDockMenu);
    // Dismiss the sheet after an action is chosen.
    elements.dockSheet.addEventListener('click', (e) => {
        if (e.target.closest('.bar-btn')) closeDockMenu();
    });
}

// ═══════════════════════════════════════════════════════════════
// AI PLANNER (برنامه‌ریزی با هوش مصنوعی)
// User marks passed courses, picks priorities + unit range + how
// many schedules, then gets an optimized Persian prompt carrying
// the FULL course dataset (degree-filtered) for an AI to solve.
// The AI answers in the schedule-import format so the user can
// paste it into ورود/خروجی برنامه ← ورود برنامه.
// ═══════════════════════════════════════════════════════════════

const AI_PLAN_KEY = 'university_scheduler_ai_plan';
const AI_PLAN_PREREQS = [
    // [course name in dataset, prerequisite name in dataset]
    ['محیط های چندرسانه ای', 'نرم افزارهای گرافیکی'],
    ['برنامه نویسی مبتنی بروب', 'طراحی وب'],
    ['برنامه نویسی موبایل1', 'برنامه سازی پیشرفته'],
    ['ساختمان داده ها', 'برنامه سازی پیشرفته'],
    ['برنامه نویسی موبایل2', 'برنامه نویسی موبایل1'],
    ['مباحث ویژه دربرنامه نویسی', 'برنامه نویسی موبایل1'],
    ['آزمایشگاه سیستم عامل', 'سیستم عامل'],
    ['آزمایشگاه پایگاه داده ها', 'پایگاه داده ها'],
    ['برنامه نویسی سخت افزار', 'مدارمنطقی'],
    ['کارگاه شبکه های کامپیوتری', 'مبانی شبکه های کامپیوتری'],
    ['زبان فنی', 'زبان خارجی']
];

const aiPlanState = {
    passed: [],          // course codes marked as already passed
    lastPrompt: ''
};

function loadAiPlanState() {
    try {
        const saved = JSON.parse(localStorage.getItem(AI_PLAN_KEY) || '{}');
        if (Array.isArray(saved.passed)) aiPlanState.passed = saved.passed;
    } catch (e) { aiPlanState.passed = []; }
}

function saveAiPlanState() {
    try {
        localStorage.setItem(AI_PLAN_KEY, JSON.stringify({ passed: aiPlanState.passed }));
    } catch (e) { /* noop */ }
}

/** One representative course per code (first group) — picker + chips + data dump */
function aiPlanReps(pool) {
    const seen = new Set();
    return pool.filter(c => {
        if (seen.has(c.code)) return false;
        seen.add(c.code);
        return true;
    });
}

/** Representative course per code for AI-planner lists: prefer a group with
 *  free seats so the picker never surfaces only a full group */
function aiPlanRepresentative(code) {
    const variants = getListCourses().filter(c => c.code === code);
    return variants.find(c => c.capacity === 0 || c.registered < c.capacity) || variants[0];
}

/** Courses offered for the passed-marker search (hide already-marked) */
function aiPassedCandidates(query) {
    const q = normalizedFaText(query.trim().toLowerCase());
    const passedSet = new Set(aiPlanState.passed);
    return aiPlanReps(getListCourses()).filter(c => {
        if (passedSet.has(c.code)) return false;
        if (!q) return true;
        return c.name.toLowerCase().includes(q) ||
               normalizedFaText(c.name).toLowerCase().includes(q) ||
               c.professor.toLowerCase().includes(q) ||
               normalizedFaText(c.professor).toLowerCase().includes(q) ||
               c.code.includes(q);
    }).slice(0, 12);
}

function renderAiPassedChips() {
    const wrap = elements.aiPassedChips;
    if (!wrap) return;
    const reps = aiPlanState.passed
        .map(code => aiPlanRepresentative(code))
        .filter(Boolean);
    wrap.innerHTML = reps.map(c => `
        <span class="combo-chip">
            ${escapeHtml(c.name)}
            <button type="button" class="combo-chip-remove" data-code="${escapeHtml(c.code)}" title="حذف">✕</button>
        </span>`).join('');
    wrap.querySelectorAll('.combo-chip-remove').forEach(btn => {
        btn.addEventListener('click', () => {
            aiPlanState.passed = aiPlanState.passed.filter(code => code !== btn.dataset.code);
            saveAiPlanState();
            renderAiPassedChips();
            updateAiPrereqNote();
        });
    });
}

/**
 * Corner note: with the prereq toggle ON, list courses whose prerequisite is
 * NOT in the passed set — those will be excluded from the AI's candidate list.
 * Also flags prereq names that don't exist in the current dataset at all.
 */
function updateAiPrereqNote() {
    const note = elements.aiPrereqNote;
    if (!note) return;
    if (!elements.aiPrereqToggle.checked) {
        note.innerHTML = '';
        return;
    }
    const passedSet = new Set(aiPlanState.passed);
    const nameToCode = {};
    aiPlanReps(getListCourses()).forEach(c => { nameToCode[c.name] = c.code; });

    const blocked = [];
    const missingInData = [];
    AI_PLAN_PREREQS.forEach(([course, prereq]) => {
        const prereqCode = nameToCode[prereq];
        if (prereqCode && !passedSet.has(prereqCode)) blocked.push(`${course} ← پیش‌نیاز: ${prereq}`);
        if (!prereqCode && !missingInData.includes(prereq)) missingInData.push(prereq);
    });

    let html = '';
    if (blocked.length) {
        html += `<div class="aiplan-note-missing">این دروس به‌دلیل نبودن پیش‌نیاز در پاس‌شده‌ها از لیست حذف می‌شوند:<br>${blocked.map(escapeHtml).join('<br>')}</div>`;
    }
    if (missingInData.length) {
        html += `<div class="aiplan-note-missing">پیش‌نیازهای زیر در دیتای فعلی وجود ندارند (درس متناظرشان حذف نمی‌شود): ${missingInData.map(escapeHtml).join('، ')}</div>`;
    }
    note.innerHTML = html;
}

/** Degree scope for the prompt's course dump: '' = all degrees allowed */
function aiPlanDegreeScope() {
    return state.degree;
}

/** Full course-info dump for the AI (one compact block per course group) */
function buildAiCourseData() {
    const pool = getListCourses(); // active dataset (custom or default), degree-filtered
    return pool.map(c => {
        const price = getCoursePrice(c);
        return {
            code: c.code,
            group: c.group,
            name: c.name,
            units: c.units,
            degree: c.degree,
            professor: c.professor,
            capacity: c.capacity,
            registered: c.registered,
            schedule: c.schedule.map(slotToExport),
            price_toman: price ? Math.round(price / 10) : null
        };
    });
}

/** Build the ready-to-send Persian prompt from the user's choices */
function buildAiPrompt() {
    const passedSet = new Set(aiPlanState.passed);
    const prereqOn = elements.aiPrereqToggle.checked;
    const degree = aiPlanDegreeScope();

    // Candidate courses = everything except passed codes; prereq check drops
    // courses whose prerequisite isn't in the passed set
    const nameToCode = {};
    aiPlanReps(getListCourses()).forEach(c => { nameToCode[c.name] = c.code; });

    const available = aiPlanReps(getListCourses()).filter(c => {
        if (passedSet.has(c.code)) return false;
        if (!prereqOn) return true;
        const prereq = AI_PLAN_PREREQS.find(([course]) => course === c.name);
        if (!prereq) return true;
        const prereqCode = nameToCode[prereq[1]];
        return prereqCode ? passedSet.has(prereqCode) : true; // prereq not in data → keep
    });

    const courses = buildAiCourseData().filter(c => available.some(a => a.code === c.code));

    const priorities = Array.from(elements.aiPriorities.querySelectorAll('input:checked'))
        .map(box => box.closest('.aiplan-check-row').querySelector('span').textContent.trim());
    const priorityText = priorities.length
        ? priorities.map((p, i) => `${i + 1}. ${p}`).join('\n')
        : 'هیچ اولویت خاصی انتخاب نشده — بهترین برنامه ممکن را بچین.';

    const minUnits = parseInt(elements.aiMinUnits.value, 10) || 0;
    const maxUnits = parseInt(elements.aiMaxUnits.value, 10) || CONFIG.MAX_UNITS;
    const planCount = Math.max(1, parseInt(elements.aiPlanCount.value, 10) || 1);

    const passedNames = aiPlanState.passed
        .map(code => getListCourses().find(c => c.code === code))
        .filter(Boolean)
        .map(c => c.name);

    const prereqBlock = prereqOn
        ? `\nپیش‌نیازهای دروس (درس ← پیش‌نیاز):\n${AI_PLAN_PREREQS.map(([course, prereq]) => `- ${course} ← ${prereq}`).join('\n')}\n`
        : '';

    return `من دانشجوی دانشگاه سجاد هستم و می‌خواهم برنامه هفتگی ترمم را بچینی.

مقطع تحصیلی: ${degree ? degree : 'همه مقاطع — می‌توانی از هر مقطعی درس انتخاب کنی'}
تعداد برنامه‌ی درخواستی: ${planCount} برنامه
جمع واحدهای هر برنامه: بین ${minUnits} و ${maxUnits} واحد

اولویت‌های من به ترتیب:
${priorityText}
${prereqBlock}
دروس پاس‌شده (اجازه نداری هیچ‌کدام را پیشنهاد دهی):
${passedNames.length ? passedNames.map(n => '- ' + n).join('\n') : '- (چیزی علامت نخورده)'}

قوانین:
1. فقط از دروس موجود در JSON «دروس ارائه‌شده» زیر استفاده کن — هیچ درس یا کدی از دانش خودت اضافه نکن.
2. کد درس، گروه، نام، استاد، واحد و زمان‌های کلاس را دقیقاً همان‌طور که در JSON هست کپی کن؛ هیچ زمان یا استادی را عوض نکن.
3. بین دروس هر برنامه هیچ تداخل زمانی نباشد (دو کلاس هم‌زمان ممنوع؛ کلاس‌های زوج/فرد با برچسب parity می‌توانند هم‌زمان باشند).
4. جمع واحدهای هر برنامه حتماً بین ${minUnits} و ${maxUnits} باشد.
5. ${planCount > 1 ? `دقیقاً ${planCount} برنامه‌ی متفاوت و بدون تداخل پیشنهاد بده (گروه‌های متفاوت از یک درس = برنامه‌های متفاوت).` : 'یک برنامه‌ی بهینه پیشنهاد بده.'}
6. خروجی را فقط به‌صورت JSON بده با دقیقاً این ساختار و هیچ متن اضافه‌ای ننویس:
{
  "format": "unit-selection-schedule",
  "version": 1,
  "courses": [
    { "code": "315002", "group": "1", "name": "نام درس", "units": 3, "professor": "نام استاد", "schedule": [ { "day": "شنبه", "start": "10:00", "end": "12:00", "parity": "زوج" } ] }
  ]
}
  (پارامتر parity اختیاری است و فقط برای کلاس‌های هفته‌درمیان «زوج» یا «فرد» می‌آید.)

دروس ارائه‌شده (JSON کامل):
${JSON.stringify(courses, null, 2)}`;
}

function refreshAiPrompt() {
    aiPlanState.lastPrompt = buildAiPrompt();
    elements.aiPromptBox.value = aiPlanState.lastPrompt;
}

function openAiPlanModal() {
    renderAiPassedChips();
    updateAiPrereqNote();
    refreshAiPrompt();
    elements.aiPlanModal.classList.add('active');
}

function setupAiPlanFeature() {
    loadAiPlanState();

    const open = () => openAiPlanModal();
    if (elements.btnAiPlan) elements.btnAiPlan.addEventListener('click', open);
    if (elements.btnAiPlanM) elements.btnAiPlanM.addEventListener('click', () => { closeDockMenu(); open(); });

    elements.closeAiPlanModal.addEventListener('click', closeAllModals);
    elements.btnCloseAiPlanFooter.addEventListener('click', closeAllModals);

    // Passed-course search dropdown (same pattern as combo picker)
    const input = elements.aiPassedSearch;
    input.addEventListener('input', () => {
        const q = input.value;
        if (!q.trim()) { elements.aiPassedResults.hidden = true; return; }
        const candidates = aiPassedCandidates(q);
        const box = elements.aiPassedResults;
        if (!candidates.length) {
            box.innerHTML = '<div class="combo-search-empty">نتیجه‌ای پیدا نشد</div>';
            box.hidden = false;
            return;
        }
        box.innerHTML = candidates.map(c => `
            <div class="combo-search-item" data-code="${escapeHtml(c.code)}">
                <span>${escapeHtml(c.name)} <span class="combo-item-meta">${escapeHtml(c.professor)}</span></span>
                <span class="combo-item-meta">${formatUnits(c.units)} واحد</span>
            </div>`).join('');
        box.hidden = false;
        box.querySelectorAll('.combo-search-item').forEach(item => {
            item.addEventListener('click', () => {
                const code = item.dataset.code;
                if (!aiPlanState.passed.includes(code)) aiPlanState.passed.push(code);
                saveAiPlanState();
                renderAiPassedChips();
                updateAiPrereqNote();
                box.hidden = true;
                input.value = '';
            });
        });
    });
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.aiplan-picker')) elements.aiPassedResults.hidden = true;
    });

    elements.aiPrereqToggle.addEventListener('change', () => {
        updateAiPrereqNote();
        refreshAiPrompt();
    });
    elements.aiPriorities.addEventListener('change', refreshAiPrompt);
    elements.aiMinUnits.addEventListener('input', refreshAiPrompt);
    elements.aiMaxUnits.addEventListener('input', refreshAiPrompt);
    elements.aiPlanCount.addEventListener('input', refreshAiPrompt);

    elements.btnAiCopyPrompt.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(aiPlanState.lastPrompt);
            showToast('پرامپت کپی شد — به هوش مصنوعی بده', 'success');
        } catch (e) {
            showToast('خطا در کپی کردن', 'error');
        }
    });
}

// ═══════════════════════════════════════════════════════════════
// TOAST NOTIFICATIONS
// ═══════════════════════════════════════════════════════════════

function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icons = {
        success: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>',
        error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>',
        warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>',
        info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>'
    };

    toast.innerHTML = `
        <span class="toast-icon">${icons[type] || icons.info}</span>
        <span class="toast-message">${escapeHtml(message)}</span>`;

    // FLIP: nudge already-visible toasts out of the way BEFORE appending
    if (window.Motion) Motion.toastsShift(elements.toastContainer, null);

    elements.toastContainer.appendChild(toast);

    // GSAP entrance when available; the CSS .entered transition stays as the
    // fallback (also covers reduced-motion + offline CDN).
    if (window.Motion) {
        Motion.toastIn(toast);
        toast.classList.add('entered'); // final state set immediately (no flash)
    } else {
        // Transition-based enter (interruptible): force a style flush, then slide in.
        // (Synchronous reflow instead of double-rAF — rAF can be throttled in
        // background/hidden tabs and the toast would never appear.)
        void toast.offsetWidth;
        toast.classList.add('entered');
    }

    // Warnings linger longer so the user has time to read them
    const duration = type === 'warning' ? CONFIG.TOAST_WARNING_DURATION : CONFIG.TOAST_DURATION;
    setTimeout(() => {
        toast.classList.add('removing');
        if (window.gsap) gsap.killTweensOf(toast); // no zombie tweens on hidden tabs
        toast.addEventListener('transitionend', () => toast.remove(), { once: true });
        // transitionend can be swallowed when the tab is hidden — hard-remove fallback
        setTimeout(() => toast.remove(), 400);
    }, duration);
}

// ═══════════════════════════════════════════════════════════════
// THEME MANAGEMENT
// ═══════════════════════════════════════════════════════════════

function applyTheme(next) {
    document.body.classList.remove('dark-mode', 'light-mode');
    document.body.classList.add(next + '-mode');
    localStorage.setItem('theme', next);
}

function toggleTheme() {
    const next = document.body.classList.contains('dark-mode') ? 'light' : 'dark';

    // Crossfade the whole page when the browser supports it — a soft
    // monochrome blend instead of a hard snap between themes.
    if (document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        document.startViewTransition(() => applyTheme(next));
    } else {
        applyTheme(next);
    }
}

function loadTheme() {
    if (localStorage.getItem('theme') === 'light') {
        document.body.classList.remove('dark-mode');
        document.body.classList.add('light-mode');
    }
}

// ═══════════════════════════════════════════════════════════════
// EVENT LISTENERS
// ═══════════════════════════════════════════════════════════════

function setupEventListeners() {
    // Mobile view dock: schedule <-> courses page
    elements.viewBtnSchedule.addEventListener('click', () => setMobileView('schedule'));
    elements.viewBtnCourses.addEventListener('click', () => setMobileView('courses'));

    document.getElementById('quickAvailable').addEventListener('click', () => {
        state.filters.onlyAvailable = !state.filters.onlyAvailable;
        if (state.filters.onlyAvailable) state.filters.onlyFull = false;
        syncFilterBars();
        showSearchResults();
    });
    document.getElementById('startPicking').addEventListener('click', () => setMobileView('courses'));
    document.getElementById('toggleLayout').addEventListener('click', () => {
        preferGrid = !preferGrid;
        renderAgenda();
        animateEntry(preferGrid ? elements.scheduleContainer.querySelector('.table-region') : document.getElementById('agenda'));
    });
    elements.searchInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') elements.searchInput.blur();
    });

    // Mobile filters bottom-sheet
    elements.btnOpenFilters.addEventListener('click', () => setFiltersModalOpen(true));
    elements.closeFiltersModal.addEventListener('click', () => setFiltersModalOpen(false));
    elements.filtersModal.addEventListener('click', (e) => {
        if (e.target === elements.filtersModal) setFiltersModalOpen(false);
    });
    elements.btnFiltersApply.addEventListener('click', () => setFiltersModalOpen(false));
    elements.btnFiltersClear.addEventListener('click', () => {
        clearAllFilters();
        syncFilterBars();
        refreshLists();
    });

    // Mobile custom-data info sheet (icon next to the fit button)
    elements.customDataFlag.addEventListener('click', () => setCustomDataInfoOpen(true));
    elements.closeCustomDataInfo.addEventListener('click', () => setCustomDataInfoOpen(false));
    elements.btnCdiClose.addEventListener('click', () => setCustomDataInfoOpen(false));
    elements.customDataInfoModal.addEventListener('click', (e) => {
        if (e.target === elements.customDataInfoModal) setCustomDataInfoOpen(false);
    });
    elements.btnCdiRestoreDefault.addEventListener('click', () => {
        setCustomDataInfoOpen(false);
        restoreDefaultData();
    });

    // Live search on the courses page (results always visible there)
    elements.searchInput.addEventListener('input', debounceFn(showSearchResults, 140));

    elements.searchClear.addEventListener('click', () => {
        elements.searchInput.value = '';
        showSearchResults();
        elements.searchInput.focus();
    });

    // Desktop panel search
    elements.panelSearch.addEventListener('input', debounceFn(() => renderPanelList(), 140));
    elements.panelSearchClear.addEventListener('click', () => {
        elements.panelSearch.value = '';
        renderPanelList();
        elements.panelSearch.focus();
    });

    // Desktop filter drawer (filters apply live — no apply button)
    elements.panelFilterToggle.addEventListener('click', () => setFilterDrawerOpen(!isFilterDrawerOpen()));
    elements.filterDrawerClose.addEventListener('click', () => setFilterDrawerOpen(false));

    // Controls
    elements.btnViewList.addEventListener('click', () => {
        renderSelectedList();
        elements.listModal.classList.add('active');
    });
    // Export menu: one dropdown triggers the existing handlers (menu mirrors
    // the desktop buttons via data-export="btnId"), closes on outside click / Esc
    const exportWrap = document.getElementById('exportMenuWrap');
    const exportBtn = document.getElementById('btnExportMenu');
    const exportPop = document.getElementById('exportMenuPop');
    if (exportWrap && exportBtn && exportPop) {
        const setMenuOpen = open => {
            exportPop.hidden = !open;
            exportBtn.setAttribute('aria-expanded', String(open));
        };
        exportBtn.addEventListener('click', e => {
            e.stopPropagation();
            setMenuOpen(exportPop.hidden);
        });
        exportPop.addEventListener('click', e => {
            const item = e.target.closest('[data-export]');
            if (!item) return;
            setMenuOpen(false);
            document.getElementById(item.dataset.export)?.click();
        });
        document.addEventListener('click', e => {
            if (!exportWrap.contains(e.target)) setMenuOpen(false);
        });
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && !exportPop.hidden) setMenuOpen(false);
        });
    }

    elements.btnCopyTable.addEventListener('click', copyToClipboard);
    elements.btnShareLink.addEventListener('click', shareSchedule);
    elements.btnCost.addEventListener('click', openCostModal);
    elements.btnExportPDF.addEventListener('click', exportPDF);
    elements.btnReset.addEventListener('click', resetSchedule);
    elements.btnUndo.addEventListener('click', undoSchedule);
    elements.btnRedo.addEventListener('click', redoSchedule);

    // Vertical glass tool dock (desktop) — same actions, icon buttons
    const bindDock = (dockId, action) => {
        const btn = document.getElementById(dockId);
        if (btn) btn.addEventListener('click', action);
    };
    bindDock('dockViewList', () => {
        renderSelectedList();
        elements.listModal.classList.add('active');
    });
    bindDock('dockAiPlan', () => elements.btnAiPlan.click());
    bindDock('dockExports', openExportsModal);
    setupExportsHub();
    bindDock('dockCost', openCostModal);
    bindDock('dockCompare', openCompareModal);
    bindDock('dockSync', openSyncModal);
    bindDock('dockOverlay', toggleOverlayMode);
    document.getElementById('closeCompareModal').addEventListener('click', () => elements.compareModal.classList.remove('active'));
    document.getElementById('btnCloseCompareModal').addEventListener('click', () => elements.compareModal.classList.remove('active'));
    document.getElementById('closeSyncModal').addEventListener('click', () => elements.syncModal.classList.remove('active'));
    document.getElementById('btnCloseSyncModal').addEventListener('click', () => elements.syncModal.classList.remove('active'));
    document.getElementById('btnRunSync').addEventListener('click', runFriendSync);
    document.getElementById('closeOverlayModal').addEventListener('click', () => elements.overlayModal.classList.remove('active'));
    document.getElementById('btnCloseOverlayModal').addEventListener('click', () => elements.overlayModal.classList.remove('active'));
    document.getElementById('btnOverlayExit').addEventListener('click', exitOverlayMode);
    // Picker: "from a friend's link" jumps to the sync modal (link lives there)
    document.getElementById('btnOverlayFriend').addEventListener('click', () => {
        elements.overlayModal.classList.remove('active');
        setTimeout(openSyncModal, 220);
    });
    // Friend link inside the sync modal can also jump straight to table overlay
    document.getElementById('btnSyncToOverlay').addEventListener('click', () => {
        const raw = elements.syncInput.value.trim();
        elements.syncModal.classList.remove('active');
        setTimeout(() => { if (setOverlayFromFriendLink(raw)) elements.overlayModal.classList.remove('active'); }, 220);
    });
    // Compare modal gets an "overlay on table" action too
    document.getElementById('btnCompareToOverlay').addEventListener('click', () => {
        elements.compareModal.classList.remove('active');
        setTimeout(openOverlayPicker, 220);
    });
    elements.syncInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') runFriendSync(); });
    bindDock('btnCompareM', openCompareModal);
    bindDock('btnSyncM', openSyncModal);
    bindDock('btnOverlayM', toggleOverlayMode);
    bindDock('dockCustomData', () => {
        updateCustomDataStatus();
        elements.customDataModal.classList.add('active');
    });
    bindDock('dockValidations', openValidationModal);
    bindDock('dockUndo', undoSchedule);
    bindDock('dockRedo', redoSchedule);
    bindDock('dockReset', resetSchedule);

    // Dock expand-on-hover: labels slide out, the grid column grows in sync
    // so panel + schedule glide aside instead of jumping. Focus-within keeps
    // it open for keyboard users; pointerleave (with a small grace delay so
    // moving between buttons never flickers) closes it.
    const toolDockEl = document.getElementById('toolDock');
    const workspaceEl = document.querySelector('.workspace');
    const desktopMq = window.matchMedia('(min-width: 1024px)');
    if (toolDockEl && workspaceEl) {
        let expandTimer = null;
        const setExpanded = (open) => {
            clearTimeout(expandTimer);
            expandTimer = setTimeout(() => {
                toolDockEl.classList.toggle('expanded', open);
                workspaceEl.classList.toggle('dock-expanded', open);
            }, open ? 60 : 140); // tiny delay on open, grace period on close
        };
        const canHover = (e) => !e || e.pointerType !== 'touch';
        toolDockEl.addEventListener('pointerenter', (e) => {
            if (!desktopMq.matches || !canHover(e)) return; // mobile: floating dock only
            setExpanded(true);
        });
        toolDockEl.addEventListener('pointerleave', () => setExpanded(false));
        // Keyboard path: focus/blur listeners directly on each button (focusin
        // proved unreliable for programmatic focus in some embedded views).
        toolDockEl.querySelectorAll('.dock-btn').forEach(btn => {
            btn.addEventListener('focus', () => { if (desktopMq.matches) setExpanded(true); });
            btn.addEventListener('blur', () => {
                // Wait a tick: focus may be moving to ANOTHER dock button
                setTimeout(() => {
                    if (!toolDockEl.contains(document.activeElement)) setExpanded(false);
                }, 0);
            });
        });
        // Crossing the breakpoint back to mobile must not leave a stuck-open dock
        desktopMq.addEventListener('change', (e) => { if (!e.matches) setExpanded(false); });
    }

    // Mobile history controls and tools sheet
    elements.btnUndoM.addEventListener('click', undoSchedule);
    elements.btnRedoM.addEventListener('click', redoSchedule);
    elements.btnViewListM.addEventListener('click', () => {
        renderSelectedList();
        elements.listModal.classList.add('active');
    });
    elements.btnShareLinkM.addEventListener('click', openExportsModal); // share pill = exports hub
    elements.btnCostM.addEventListener('click', openCostModal);
    elements.btnResetM.addEventListener('click', resetSchedule);
    elements.btnCustomDataM.addEventListener('click', () => {
        updateCustomDataStatus();
        elements.customDataModal.classList.add('active');
    });

    // Fit-whole-table toggle (mobile screenshot helper): schedule container
    // goes fullscreen with a transposed grid (hours as rows) that fits width.
    // Triggered from the schedule header button only.
    const exitFitMode = () => {
        if (!elements.scheduleContainer.classList.contains('fit-mode')) return;
        elements.scheduleContainer.classList.remove('fit-mode');
        elements.btnFitTable.classList.remove('active');
        elements.btnFitTable.setAttribute('aria-pressed', 'false');
        document.body.style.overflow = '';
        window.removeEventListener('resize', fitOnResize);
        renderSchedule(); // back to the normal day-rows / hour-columns grid
    };

    const fitOnResize = rafThrottle(() => { if (isFitMode()) renderTransposedSchedule(); });

    const toggleFitMode = () => {
        const active = elements.scheduleContainer.classList.toggle('fit-mode');
        elements.btnFitTable.classList.toggle('active', active);
        elements.btnFitTable.setAttribute('aria-pressed', String(active));

        if (active) {
            document.body.style.overflow = 'hidden';
            renderTransposedSchedule(); // swap to hours-as-rows grid
            window.addEventListener('resize', fitOnResize);
        } else {
            // classList.toggle above already removed 'fit-mode', so calling
            // exitFitMode() here would early-return on its guard and leave
            // document.body.style.overflow = 'hidden' forever (page scroll
            // lock). Unlock explicitly instead.
            elements.btnFitTable.classList.remove('active');
            elements.btnFitTable.setAttribute('aria-pressed', 'false');
            document.body.style.overflow = '';
            window.removeEventListener('resize', fitOnResize);
            renderSchedule(); // back to the normal day-rows / hour-columns grid
        }
    };

    elements.btnFitTable.addEventListener('click', toggleFitMode);

    // Keyboard and browser chrome resizes must not rebuild the timetable.
    desktopMq.addEventListener('change', () => {
        if (isFitMode()) exitFitMode();
        const mobile = isMobileViewport();
        const from = mobile ? elements.panelSearch : elements.searchInput;
        const to = mobile ? elements.searchInput : elements.panelSearch;
        to.value = from.value;
        catalogueObserver?.disconnect();
        elements.resultsList.replaceChildren();
        elements.panelList.replaceChildren();
        setMobileView('schedule');
        renderPanelList();
        renderScheduleTabs();
        renderSchedule();
        if (elements.costModal.classList.contains('active')) renderCostModal();
    });
    window.addEventListener('resize', rafThrottle(() => placeDockIndicator(true)));

    // Tap anywhere on the fullscreen overlay (outside the table) exits fit mode
    elements.scheduleContainer.addEventListener('click', (e) => {
        if (elements.scheduleContainer.classList.contains('fit-mode') &&
            !e.target.closest('.schedule-table') &&
            !e.target.closest('.fit-table-btn') &&
            !e.target.closest('.fit-close-btn')) {
            exitFitMode();
        }
    });

    document.getElementById('btnFitClose').addEventListener('click', exitFitMode);

    // Custom data modal
    elements.btnCustomData.addEventListener('click', () => {
        updateCustomDataStatus();
        elements.customDataModal.classList.add('active');
    });
    elements.btnLoadCustomData.addEventListener('click', () => {
        const text = elements.customDataInput.value;
        if (!text.trim()) {
            showToast('کادر دیتا خالی است', 'warning');
            return;
        }
        if (applyCustomData(text)) {
            elements.customDataModal.classList.remove('active');
        }
    });
    elements.btnRestoreDefault.addEventListener('click', () => {
        restoreDefaultData();
        elements.customDataModal.classList.remove('active');
    });

    // Custom-data modal tabs: import | guide
    // dl.dropboxusercontent.com + raw=1 → direct MP4 stream (no download page)
    const GUIDE_VIDEO_URL = 'https://dl.dropboxusercontent.com/scl/fi/am9w2tvohu6prl1056xaw/Custome-Data-low.mp4?rlkey=gi4mpqegaq71qet3ishulfr2k&st=an1qljhz&raw=1';
    const setCustomDataTab = (tab) => {
        const isGuide = tab === 'guide';
        elements.tabDataImport.classList.toggle('active', !isGuide);
        elements.tabDataImport.setAttribute('aria-selected', String(!isGuide));
        elements.tabDataGuide.classList.toggle('active', isGuide);
        elements.tabDataGuide.setAttribute('aria-selected', String(isGuide));
        elements.paneDataImport.classList.toggle('active', !isGuide);
        elements.paneDataGuide.classList.toggle('active', isGuide);
    };
    elements.tabDataImport.addEventListener('click', () => setCustomDataTab('import'));
    elements.tabDataGuide.addEventListener('click', () => setCustomDataTab('guide'));

    // Guide video: load lazily only when requested; pause when hidden
    let guideVideoLoaded = false;
    elements.btnGuideVideo.addEventListener('click', () => {
        elements.guideVideoWrap.hidden = false;
        if (!guideVideoLoaded) {
            elements.guideVideoFrame.src = GUIDE_VIDEO_URL;
            guideVideoLoaded = true;
        }
    });
    // Switching back to the import tab pauses playback
    elements.tabDataImport.addEventListener('click', () => {
        elements.guideVideoFrame.pause();
    });

    // Theme toggle
    elements.themeToggle.addEventListener('click', toggleTheme);

    // Modal close buttons
    elements.closeCourseModal.addEventListener('click', closeAllModals);
    elements.btnCloseCourseModal.addEventListener('click', closeAllModals);
    elements.closeListModal.addEventListener('click', closeAllModals);
    elements.btnCloseListModal.addEventListener('click', closeAllModals);
    elements.closeConflictModal.addEventListener('click', () => {
        state.pendingConflict = null;
        closeAllModals();
    });
    elements.btnCloseConflictModal.addEventListener('click', () => {
        state.pendingConflict = null;
        closeAllModals();
    });
    // One-click fix: drop the clashing courses and insert the new one
    elements.btnForceAddConflict.addEventListener('click', forceAddConflict);
    elements.closeCustomDataModal.addEventListener('click', closeAllModals);

    // Share-link landing
    elements.closeShareLanding.addEventListener('click', () => {
        pendingShareIds = null;
        pendingShareSnapshots = null;
        closeAllModals();
    });
    elements.btnDismissShareLanding.addEventListener('click', () => {
        pendingShareIds = null;
        pendingShareSnapshots = null;
        closeAllModals();
        showToast('برنامه اشتراکی نادیده گرفته شد', 'info');
    });
    elements.shareLandingModal.addEventListener('click', (e) => {
        if (e.target === elements.shareLandingModal) return; // don't discard a shared plan by overlay tap
    });
    elements.btnApplyShareLanding.addEventListener('click', () => {
        if (applyShareLanding()) closeAllModals();
    });
    // Double-click a destination row applies it immediately
    elements.shareDestinationList.addEventListener('dblclick', () => {
        if (applyShareLanding()) closeAllModals();
    });
    // Export buttons on the landing spot: outputs FROM THE SHARED LIST,
    // so they must temporarily swap the selection
    elements.landingShareLink.addEventListener('click', () => exportPendingShare('share'));
    elements.landingExportPDF.addEventListener('click', () => exportPendingShare('pdf'));
    elements.landingCopyText.addEventListener('click', () => exportPendingShare('copy'));
    elements.landingExportJson.addEventListener('click', () => exportPendingShare('json'));
    // Keep/drop section: check-all / uncheck-all shortcuts
    elements.shareKeepAll?.addEventListener('click', () => {
        elements.shareKeepList.querySelectorAll('.share-keep-check').forEach(cb => { cb.checked = true; });
    });
    elements.shareKeepNone?.addEventListener('click', () => {
        elements.shareKeepList.querySelectorAll('.share-keep-check').forEach(cb => { cb.checked = false; });
    });

    // Cost modal
    elements.closeCostModal.addEventListener('click', closeAllModals);
    elements.btnCloseCostModal.addEventListener('click', closeAllModals);
    elements.btnCopyCostScript.addEventListener('click', copyCostScript);

    // Data-freshness notice: close via X or footer button
    elements.closeFreshnessModal.addEventListener('click', closeAllModals);
    elements.btnCloseFreshness.addEventListener('click', closeAllModals);
    // Degree (مقطع) choice filters the whole active dataset live
    elements.degreeSelect.addEventListener('change', () => {
        state.degree = elements.degreeSelect.value;
        state.filters.professor = '';
        invalidateCourseIndex();
        saveDegree(state.degree);
        populateDegreeSelect(); // keeps the chosen option selected
        updateSummary();
        rebuildFilterBars(); // professor dropdown follows the narrowed dataset
        refreshLists();
        renderSchedule();
        refreshAiPrompt(); // AI planner prompt follows the active degree
    });
    // "Enter your own data" jumps straight to the custom-data modal
    elements.btnOpenCustomDataFreshness.addEventListener('click', () => {
        closeAllModals();
        elements.customDataModal.classList.add('active');
    });

    document.getElementById('btnAddFromInfo').addEventListener('click', () => {
        const course = state.currentModalCourse;
        if (!course) return;
        const current = isValidationEnabled('duplicate') && getSelectedVariantId(course.code);
        closeAllModals();
        if (current) swapCourseGroup(current, getCourseId(course));
        else addCourse(getCourseId(course));
    });
    elements.costSummaryItem.addEventListener('click', openCostModal);

    // Remove course button (info modal)
    elements.btnRemoveCourse.addEventListener('click', () => {
        if (state.currentModalCourse) {
            removeCourse(getCourseId(state.currentModalCourse));
        }
    });

    // Close modals on overlay click
    document.querySelectorAll('.modal-overlay').forEach(modal => {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeAllModals();
        });
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (isFitMode() && !document.querySelector('.modal-overlay.active')) {
                exitFitMode();
            } else if (isDockOpen()) {
                closeDockMenu();
            } else if (isFilterDrawerOpen()) {
                setFilterDrawerOpen(false);
            } else if (elements.filtersModal.classList.contains('active')) {
                setFiltersModalOpen(false);
            } else if (elements.customDataInfoModal.classList.contains('active')) {
                setCustomDataInfoOpen(false);
            } else {
                closeAllModals();
            }
        }
    });

    // Reset search state when the mobile modal closes
    // Combo generator
    if (typeof setupComboGenerator === 'function') {
        setupComboGenerator();
    }

    // Import/Export (ورود و خروجی برنامه)
    setupIoFeature();

    // AI planner (برنامه‌ریزی با هوش مصنوعی)
    setupAiPlanFeature();

    // Validation settings (تنظیمات ولیدیشن)
    setupValidationSettings();

    // Dataset report modal (گزارش تطبیق دیتا)
    elements.btnDatasetReportApply.addEventListener('click', applyDatasetReportChoices);
    elements.btnDatasetReportCancel.addEventListener('click', () => {
        datasetReportEntries = null;
        datasetReportIndex = [];
        closeAllModals();
        showToast('دروس تطبیق‌نخورده از برنامه‌ها حذف شدند', 'info');
    });
    elements.closeDatasetReport.addEventListener('click', () => {
        datasetReportEntries = null;
        datasetReportIndex = [];
        closeAllModals();
    });

    // Mobile dock menu
    setupDockMenu();
}

// ═══════════════════════════════════════════════════════════════
// INITIALIZATION
// ═══════════════════════════════════════════════════════════════

function initializeFooter() {
    elements.footerText.textContent = CONFIG.FOOTER_TEXT;
    elements.footerLink.textContent = CONFIG.FOOTER_LINK_TEXT;
    elements.footerLink.href = CONFIG.FOOTER_LINK;
}

async function init() {
    console.log('Initializing University Course Scheduler...');

    initializeScheduleTable();
    initializeFooter();
    loadTheme();

    // Restore dataset exceptions + share-link origins (if any)
    loadDatasetMeta();

    // Restore persisted custom data (if any)
    const savedCustom = loadCustomData();
    if (savedCustom) {
        const courses = parseCourses(savedCustom);
        if (courses.length) {
            state.customCourses = courses;
            state.customActive = true;
        } else {
            clearCustomData();
        }
    }

    // Load fresh data from files (every page request)
    await Promise.all([loadCourses(), loadLastUpdate(), loadPrices()]);

    // Degree (مقطع) choice: restore the saved selection before lists render,
    // then fill the modal select from the degrees present in the data
    state.degree = loadSavedDegree();
    populateDegreeSelect();

    // Data-freshness notice: shown on every page load, after the last-update
    // date is known. Warns the data may be stale + points to custom-data import.
    if (state.customActive) {
        elements.freshnessLastUpdate.textContent = 'دیتای دلخواه شما';
    } else {
        elements.freshnessLastUpdate.textContent = elements.lastUpdateValue.textContent;
    }
    if (!location.search.includes('nomodal')) elements.freshnessModal.classList.add('active');

    // Restore schedule tabs first (seeds tab 1 from the legacy key on first run),
    // then import a share link into the active tab or load its saved selection
    loadSchedules();
    const hasShareLink = restoreFromHash();
    if (!hasShareLink && (state.customActive || state.defaultCourses.length)) {
        state.selectedCourses = state.selectedCourses.filter(id => findCourseById(id));
    }
    syncSchedulesFromState();

    // Exceptions whose course returned to the default dataset heal silently;
    // others keep living in their tab as snapshots.
    state.schedules.forEach(pruneHealedExceptions);
    saveDatasetMeta();

    // "Future tabs" validation defaults: restore the saved override set
    try {
        const futureSaved = JSON.parse(localStorage.getItem(CONFIG.FUTURE_VALIDATIONS_KEY) || 'null');
        if (futureSaved && typeof futureSaved === 'object') state.futureValidationOverrides = futureSaved;
    } catch (e) { state.futureValidationOverrides = null; }

    updateSummary();
    updateCustomDataStatus();
    renderPanelList();
    renderSchedule();
    renderScheduleTabs();
    setMobileView('schedule');

    // Build advanced filter bars (mobile search + desktop drawer)
    rebuildFilterBars();

    setupEventListeners();

    // Share link detected: let the user choose the destination tab instead
    // of silently overwriting the active one
    if (hasShareLink && pendingShareIds) {
        openShareLanding();
    }

    console.log('Initialization complete!');
}

// Start the application
document.addEventListener('DOMContentLoaded', init);

// Page-load entrance: staggered rise for header/summary/workspace/footer.
// Purely decorative — removed right after so it never affects interactions.
document.body.classList.add('boot');
window.addEventListener('load', () => {
    setTimeout(() => document.body.classList.remove('boot'), 1400);
});
