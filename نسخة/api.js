// =========================================================================
// PRINT INTERCEPTOR FOR FORCE SILENT PRINTING (NO MORE PRINT DIALOGS)
// =========================================================================
(function() {
    function filterHtmlByInvoiceType(htmlContent, invoiceType) {
        if (!htmlContent) return htmlContent;
        
        // إذا لم يكن هناك كلاسات الفواتير المدمجة، نتركها كما هي
        if (!htmlContent.includes('invoice-page') && !htmlContent.includes('invoice-pagee')) {
            return htmlContent;
        }
        
        let extraStyle = '';
        if (invoiceType === 'kitchen') {
            // إخفاء الكاشير وفاصل الصفحات
            extraStyle = `
                <style>
                    .invoice-page, .page-break { display: none !important; }
                    @media print { .invoice-page, .page-break { display: none !important; } }
                </style>
            `;
        } else if (invoiceType === 'cash') {
            // إخفاء المطبخ وفاصل الصفحات
            extraStyle = `
                <style>
                    .invoice-pagee, .page-break { display: none !important; }
                    @media print { .invoice-pagee, .page-break { display: none !important; } }
                </style>
            `;
        }
        
        if (extraStyle) {
            if (htmlContent.includes('</head>')) {
                return htmlContent.replace('</head>', extraStyle + '</head>');
            } else if (htmlContent.includes('</body>')) {
                return htmlContent.replace('</body>', extraStyle + '</body>');
            } else {
                return htmlContent + extraStyle;
            }
        }
        
        return htmlContent;
    }

    function getCurrentFile() {
        try {
            let path = '';
            if (window.top && window.top.location && window.top.location.pathname) {
                path = window.top.location.pathname;
            } else {
                path = window.location.pathname;
            }
            path = path.split('?')[0].split('#')[0];
            let file = decodeURIComponent(path.split('/').pop() || 'Index1.html');
            if (file === 'index.html') file = 'Index1.html';
            return file || 'Index1.html';
        } catch (e) { 
            return 'Index1.html'; 
        }
    }

    function getRoutingAction(currentFile, optionsAction) {
        if (optionsAction) return optionsAction;
        try {
            const stored = sessionStorage.getItem('printRoutingAction');
            if (stored) {
                const parsed = JSON.parse(stored);
                const curNorm = (currentFile || '').toLowerCase();
                const parseNorm = (parsed.file || '').toLowerCase();
                if (parsed && (!parsed.file || parseNorm === curNorm || curNorm.endsWith(parseNorm) || parseNorm.endsWith(curNorm)) && parsed.action) {
                    return parsed.action;
                }
            }
        } catch (e) {}
        return 'default';
    }

    function getRoutingData() {
        let locations = [], routingRules = {}, legacyRoutingRules = {};
        try {
            locations = JSON.parse(localStorage.getItem('printerLocations') || '[]');
            routingRules = JSON.parse(localStorage.getItem('printRoutingRulesV2') || '{}');
            legacyRoutingRules = JSON.parse(localStorage.getItem('printRoutingRules') || '{}');
        } catch (e) {}
        return { locations, routingRules, legacyRoutingRules };
    }

    function hasRoutingRule(currentFile, actionKey) {
        const { routingRules, legacyRoutingRules } = getRoutingData();
        const curNorm = (currentFile || '').toLowerCase();
        const fileKey = Object.keys(routingRules).find(k => k.toLowerCase() === curNorm) || currentFile;
        const pageRules = routingRules[fileKey];
        const rule = pageRules && !Array.isArray(pageRules)
            ? (pageRules[actionKey] || pageRules[actionKey.split(':')[0]] || pageRules.default)
            : legacyRoutingRules[fileKey];
        return Array.isArray(rule) && rule.length > 0;
    }

    let _lastPrintTimestamp = 0;
    let _lastPrintKey = '';

    async function performSilentPrint(htmlContent, title, options = {}) {
        // منع إعادة إرسال نفس محتوى الطباعة خلال نافذة قصيرة تشمل إعادة المحاولة المتأخرة.
        const contentSnippet = (htmlContent || '').substring(0, 300);
        const page = (options.file || getCurrentFile()).toLowerCase();
        const actionSig = `${page}_${title || ''}_${options.action || ''}_${options.targetPrinter || ''}_${contentSnippet}`;
        const now = Date.now();
        if (now - _lastPrintTimestamp < 5000 && _lastPrintKey === actionSig) {
            console.warn('[SilentPrint] 🛡️ تم منع إرسال أمر الطباعة نفسه مرة أخرى خلال 5 ثوانٍ.');
            return true;
        }
        _lastPrintTimestamp = now;
        _lastPrintKey = actionSig;

        const runningInElectron = !!(window.ElectronBridge && window.ElectronBridge.isElectron);
        
        // 1. استخراج اسم الصفحة الحالية والإجراء
        const currentFile = (options.file || getCurrentFile() || '').toLowerCase();
        const actionKey = getRoutingAction(currentFile, options.action);
        const isSalesScreen = currentFile.includes('index1') || currentFile === 'index.html';

        // 2. جلب قواعد التوجيه والطابعات المضافة
        const { locations, routingRules, legacyRoutingRules } = getRoutingData();

        // 3. تحديد الطابعات المستهدفة:
        let targetPrinters = [];

        // أولوية 1: إذا كان هناك طابعة مستهدفة محددة صراحة للصنف (مثل طباعة تذاكر المطبخ المخصصة لكل صنف)
        if (options.targetPrinter) {
            const explicitName = options.targetPrinter;
            const loc = locations.find(l => (l.alias === explicitName || l.printer === explicitName || l.id === explicitName) && !l.printer.toLowerCase().includes('fax') && !l.printer.toLowerCase().includes('pdf'));
            if (loc) {
                targetPrinters = [loc];
            } else if (!explicitName.toLowerCase().includes('fax') && !explicitName.toLowerCase().includes('pdf') && explicitName !== 'foul' && explicitName !== 'cashier') {
                targetPrinters = [{
                    printer: explicitName,
                    alias: explicitName,
                    invoiceType: options.invoiceType || (actionKey.includes('kitchen') ? 'kitchen' : 'cash')
                }];
            }
        }

        // أولوية 2: الالتزام الصارم بقواعد التوجيه المحددة لكل شاشة وكل زر في شاشة التوجيه (بما فيها شاشة البيع)
        let ruleWasExplicit = false;
        if (targetPrinters.length === 0) {
            const fileKey = Object.keys(routingRules).find(k => k.toLowerCase() === currentFile) || currentFile;
            const pageRules = routingRules[fileKey];

            const pickRule = (obj, key) => {
                if (obj && Object.prototype.hasOwnProperty.call(obj, key) && Array.isArray(obj[key])) return obj[key];
                return null;
            };

            let selectedRules = null;
            if (pageRules && typeof pageRules === 'object' && !Array.isArray(pageRules)) {
                selectedRules = pickRule(pageRules, actionKey);
                if (selectedRules === null && actionKey.includes(':')) {
                    selectedRules = pickRule(pageRules, actionKey.split(':')[0]);
                }
                if (selectedRules === null) {
                    const actionAliases = {
                        'assignToDriver': ['requestAction:cashier', 'default'],
                        'requestAction:cashier': ['assignToDriver', 'default'],
                        'requestAction:kitchen': ['default'],
                        'printDayReport': ['confirmCloseDay', 'default'],
                        'confirmCloseDay': ['printDayReport', 'default'],
                        'printShiftHandoverReport': ['default', 'window.print'],
                        'window:print': ['printShiftHandoverReport', 'default']
                    };
                    const aliases = actionAliases[actionKey] || [];
                    for (const alias of aliases) {
                        const aliasRule = pickRule(pageRules, alias);
                        if (aliasRule !== null) {
                            selectedRules = aliasRule;
                            break;
                        }
                    }
                }
                if (selectedRules !== null) ruleWasExplicit = true;
            } else if (Array.isArray(pageRules)) {
                selectedRules = pageRules;
                ruleWasExplicit = true;
            } else if (legacyRoutingRules) {
                const legKey = Object.keys(legacyRoutingRules).find(k => k.toLowerCase() === currentFile) || currentFile;
                if (Array.isArray(legacyRoutingRules[legKey])) {
                    selectedRules = legacyRoutingRules[legKey];
                    ruleWasExplicit = true;
                }
            }

            if (Array.isArray(selectedRules)) {
                const ruleSet = new Set(selectedRules.map(item => String(item)));
                targetPrinters = locations.filter(loc =>
                    (ruleSet.has(String(loc.id)) || ruleSet.has(String(loc.alias)) || ruleSet.has(String(loc.printer))) &&
                    !loc.printer.toLowerCase().includes('fax') && !loc.printer.toLowerCase().includes('pdf')
                );
                if (targetPrinters.length === 0 && selectedRules.length > 0) {
                    for (const rItem of selectedRules) {
                        const nameStr = String(rItem || '').trim();
                        if (nameStr && !nameStr.toLowerCase().includes('fax') && !nameStr.toLowerCase().includes('pdf')) {
                            targetPrinters.push({
                                printer: nameStr,
                                alias: nameStr,
                                invoiceType: 'cash'
                            });
                        }
                    }
                }
            }
        }

        // قاعدة محفوظة فاضية تعني: لا تطبع، ولا تستخدم طابعة بديلة (ما لم يُمرر طابعة مستهدفة صريحة)
        if (ruleWasExplicit && targetPrinters.length === 0) {
            if (options.targetPrinter || options.fallbackPrinter) {
                const fbName = options.targetPrinter || options.fallbackPrinter;
                targetPrinters = [{
                    printer: fbName,
                    alias: fbName,
                    invoiceType: 'cash'
                }];
            } else {
                console.warn(`[SilentPrint Router] ⛔ Routing rule is empty for Action: ${actionKey} — print skipped.`);
                return true;
            }
        }

        // أولوية 3: إذا لم توجد طابعة مستهدفة صالحة، استخدم fallbackPrinter الممرر
        if (targetPrinters.length === 0 && options.fallbackPrinter) {
            const fallbackName = options.fallbackPrinter;
            const loc = locations.find(l => (l.alias === fallbackName || l.printer === fallbackName || l.id === fallbackName) && !l.printer.toLowerCase().includes('fax') && !l.printer.toLowerCase().includes('pdf'));
            if (loc) {
                targetPrinters = [loc];
            } else if (!fallbackName.toLowerCase().includes('fax') && !fallbackName.toLowerCase().includes('pdf') && fallbackName !== 'foul' && fallbackName !== 'cashier') {
                targetPrinters = [{
                    printer: fallbackName,
                    alias: fallbackName,
                    invoiceType: options.invoiceType || (actionKey.includes('kitchen') ? 'kitchen' : 'cash')
                }];
            }
        }

        // 4. في حالة عدم وجود أي طابعة مستهدفة حتى الآن: طابعة افتراضية عامة واحدة كحل أخير
        if (targetPrinters.length === 0) {
            let fallbackPrinter = options.targetPrinter || options.fallbackPrinter || title || '';
            if (fallbackPrinter.toLowerCase().includes('fax') || fallbackPrinter.toLowerCase().includes('pdf') || fallbackPrinter === 'foul') fallbackPrinter = '';
            
            // هل هذا طلب لفاتورة كاشير؟
            const isCashierReq = actionKey.includes('cashier') || actionKey.includes('processFinalPrint') || (title && (title.includes('كاش') || title.includes('فاتور')));
            
            if (isCashierReq) {
                // الأولوية القصوى: موقع نوعه كاش
                const cashLoc = locations.find(l => l.invoiceType === 'cash' && l.printer && !l.printer.toLowerCase().includes('fax') && !l.printer.toLowerCase().includes('pdf'));
                if (cashLoc) {
                    targetPrinters = [cashLoc];
                } else {
                    const storedCash = localStorage.getItem('cashierPrinterName');
                    if (storedCash && !storedCash.toLowerCase().includes('fax') && !storedCash.toLowerCase().includes('pdf') && storedCash !== 'foul') {
                        targetPrinters = [{ printer: storedCash, alias: 'كاشير', invoiceType: 'cash' }];
                    }
                }
            }

            if (targetPrinters.length === 0) {
                const loc = locations.find(l => (l.alias === fallbackPrinter || l.printer === fallbackPrinter || l.id === fallbackPrinter) && !l.printer.toLowerCase().includes('fax') && !l.printer.toLowerCase().includes('pdf'));
                if (loc) {
                    targetPrinters = [loc];
                } else if (locations.length > 0) {
                    const physicalLocations = locations.filter(l => !(l.printer || '').toLowerCase().includes('fax') && !(l.printer || '').toLowerCase().includes('pdf'));
                    const preferredLoc = physicalLocations.find(l => l.invoiceType === 'cash')
                        || physicalLocations.find(l => (l.alias || '').includes('كاشير') || (l.alias || '').includes('كاش') || (l.printer || '').includes('cashier'))
                        || physicalLocations[0];
                    if (preferredLoc) targetPrinters = [preferredLoc];
                }
            }
            if (targetPrinters.length === 0) {
                let targetDevice = '';
                if (actionKey.includes('kitchen') || fallbackPrinter.toLowerCase().includes('kitchen') || fallbackPrinter.includes('مطبخ')) {
                    targetDevice = localStorage.getItem('kitchenPrinterName') || '';
                } else {
                    targetDevice = localStorage.getItem('cashierPrinterName') || '';
                }
                if (targetDevice.toLowerCase().includes('fax') || targetDevice.toLowerCase().includes('pdf') || targetDevice === 'foul') targetDevice = '';
                if (targetDevice) {
                    targetPrinters = [{
                        printer: targetDevice,
                        alias: 'الافتراضية',
                        invoiceType: actionKey.includes('kitchen') ? 'kitchen' : 'cash'
                    }];
                }
            }
        }

        // منع تكرار الطباعة على نفس الطابعة في نفس الإجراء نهائياً
        const seenPrinters = new Set();
        targetPrinters = targetPrinters.filter(loc => {
            const dev = (loc.printer || loc.alias || '').trim().toLowerCase();
            if (!dev || seenPrinters.has(dev)) return false;
            seenPrinters.add(dev);
            return true;
        });

        // 5. إرسال أمر الطباعة لكل طابعة مستهدفة صامتة
        if (targetPrinters.length === 0) {
            console.warn(`[SilentPrint Router] ⚠️ No valid target printers found for Action: ${actionKey}`);
            return false;
        }
        let allSuccess = true;
        for (const targetLoc of targetPrinters) {
            const deviceName = targetLoc.printer;
            const invoiceType = targetLoc.invoiceType || (actionKey.includes('kitchen') ? 'kitchen' : 'cash');
            
            // تخصيص الـ HTML حسب نوع الفاتورة (كاشير كبيرة أو مطبخ صغيرة)
            const filteredHtml = filterHtmlByInvoiceType(htmlContent, invoiceType);

            if (runningInElectron) {
                try {
                    console.log(`[SilentPrint Router] Electron printing to "${deviceName}" (Type: ${invoiceType}, File: ${currentFile}, Action: ${actionKey})`);
                    const result = await window.ElectronBridge.silentPrint(filteredHtml, deviceName);
                    if (!result || !result.success) allSuccess = false;
                } catch (e) {
                    console.warn(`[SilentPrint Router] Electron print failed for ${deviceName}:`, e);
                    allSuccess = false;
                }
            } else {
                try {
                    console.log(`[SilentPrint Router] HTTP printing to "${deviceName}" (Type: ${invoiceType}, File: ${currentFile}, Action: ${actionKey})`);
                    const printUrl = (window.location && window.location.hostname && window.location.hostname !== 'localhost')
                        ? `http://${window.location.hostname}:3001/print`
                        : 'http://127.0.0.1:3001/print';
                    const response = await fetch(printUrl, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ printer: deviceName, html: filteredHtml })
                    });
                    if (!response.ok) allSuccess = false;
                } catch (e) {
                    console.warn(`[SilentPrint Router] HTTP print failed for ${deviceName}:`, e);
                    allSuccess = false;
                }
            }
        }
        return allSuccess;
    }

    window.PrintRouter = {
        print: (htmlContent, options = {}) => performSilentPrint(htmlContent, options.title || document.title, options),
        hasRule: (file = getCurrentFile(), action = 'default') => hasRoutingRule(file, action),
        currentFile: getCurrentFile
    };

    // تمييز زر الطباعة المضغوط حتى تطبق القاعدة الخاصة به داخل شاشة التوجيه.
    document.addEventListener('click', (event) => {
        const button = event.target.closest('button, [role="button"], [onclick], a[onclick]');
        if (!button) return;
        const onclick = button.getAttribute('onclick') || '';
        const btnId = button.id || '';
        const btnText = (button.textContent || button.innerText || '').trim();
        const looksLikePrint = /print|طباعة|كاشير|مطبخ|invoice|فاتور|تقرير|report/i.test(`${btnId} ${btnText} ${onclick}`);
        if (!looksLikePrint) return;

        // 1. الأولوية المطلقة للسمة data-print-route
        let action = button.dataset.printRoute || button.getAttribute('data-print-route') || '';

        // 2. إذا لم تحدد السمة، استخرج اسم الدالة فقط (مع دعم خاص لـ requestAction)
        if (!action && onclick) {
            const reqMatch = onclick.match(/requestAction\s*\(\s*['"]([^'"]+)['"]/);
            if (reqMatch) {
                action = `requestAction:${reqMatch[1]}`;
            } else {
                const fnMatch = onclick.match(/^\s*([A-Za-z_$][\w$]*)\s*\(/);
                if (fnMatch) {
                    action = fnMatch[1];
                } else {
                    const anyCall = onclick.match(/([A-Za-z_$][\w$]*)\s*\(/);
                    if (anyCall) action = anyCall[1];
                }
            }
        }

        if (!action) action = btnId || 'default';

        try {
            const parts = window.location.pathname.split('/');
            let file = decodeURIComponent(parts[parts.length - 1] || 'Index1.html');
            if (file.toLowerCase() === 'index.html') file = 'Index1.html';
            const payload = { file, action, ts: Date.now() };
            sessionStorage.setItem('printRoutingAction', JSON.stringify(payload));
            console.log(`[PrintRouter] 📌 Button clicked → action: "${action}", file: "${file}"`);
            // تنظيف تلقائي بعد 5 ثواني لمنع التداخل
            setTimeout(() => {
                const current = sessionStorage.getItem('printRoutingAction');
                if (current) {
                    try {
                        const parsed = JSON.parse(current);
                        if (parsed.ts === payload.ts) sessionStorage.removeItem('printRoutingAction');
                    } catch(e) {}
                }
            }, 5000);
        } catch (e) {}
    }, true);
    // 1. Monkey patch Window.prototype.print
    if (window.Window && Window.prototype) {
        Window.prototype.print = function() {
            try {
                const win = this;
                const html = win.document.documentElement.outerHTML;
                const title = win.document.title || win.document.querySelector('title')?.textContent || '';
                window.PrintRouter.print(html, { title });
            } catch (e) {
                console.error('[SilentPrint Interceptor] Error capturing print content:', e);
            }
        };
    }
    
    // 2. Monkey patch window.print directly
    window.print = function() {
        try {
            window.PrintRouter.print(document.documentElement.outerHTML, { title: document.title });
        } catch (e) {
            console.error('[SilentPrint Interceptor] Error capturing window.print content:', e);
        }
    };

    // 3. Monkey patch document.createElement for dynamically created iframes
    const originalCreateElement = document.createElement;
    document.createElement = function(tagName, options) {
        const el = originalCreateElement.call(document, tagName, options);
        if (tagName && tagName.toLowerCase() === 'iframe') {
            const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
            if (descriptor && descriptor.get) {
                Object.defineProperty(el, 'contentWindow', {
                    get() {
                        const origWin = descriptor.get.call(el);
                        if (origWin && !origWin.__printPatched__) {
                            origWin.__printPatched__ = true;
                            origWin.print = function() {
                                try {
                                    const html = origWin.document.documentElement.outerHTML;
                                    const title = origWin.document.title || origWin.document.querySelector('title')?.textContent || '';
                                    window.PrintRouter.print(html, { title });
                                } catch (e) {
                                    console.error('[SilentPrint Interceptor] Error in iframe print:', e);
                                }
                            };
                        }
                        return origWin;
                    },
                    configurable: true,
                    enumerable: true
                });
            }
        }
        return el;
    };
})();
// =========================================================================

// api.js - Backend SQLite API Wrapper with Hybrid Sync
const API_BASE_URL = `${window.location.protocol === 'file:' ? 'http:' : window.location.protocol}//${window.location.hostname || 'localhost'}:3001/api`;

const DB = {
    _isPushing: false,
    _hashes: {},
    _syncInterval: null,

    async request(endpoint, method = 'GET', data = null, timeoutMs = 8000) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const options = {
                method,
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal
            };
            if (data) options.body = JSON.stringify(data);

            const response = await fetch(`${API_BASE_URL}${endpoint}`, options);
            if (!response.ok) throw new Error(`API Error: ${response.statusText}`);
            return await response.json();
        } catch (error) {
            console.warn(`API error (${endpoint}):`, error.message);
            return null;
        } finally {
            clearTimeout(timeoutId);
        }
    },

    _checkUpdate(key, data) {
        if (data === null || data === undefined) return false;

        const str = JSON.stringify(data);
        const current = localStorage.getItem(key);
        
        // Safety check: Prevent overwriting non-empty local data with an empty server response
        // This often happens if a pull hits the server while a large push is clearing a table.
        if (str === '[]' && (current && current.length > 50)) {
            console.warn(`🛑 Suspicious pull for [${key}]: Server returned empty list while local has data. Overwrite suppressed.`);
            return false;
        }

        // Final Shield: Prevent overwriting non-empty local data with an EMPTY server response.
        // This protects against a race condition where a pull happens while a push is clearing the table.
        if (['products', 'categories', 'subcategories', 'hall_tables', 'all_hall_tables', 'restaurant_halls'].includes(key)) {
            try {
                const localData = JSON.parse(current || '[]');
                if (Array.isArray(data) && data.length === 0 && localData.length > 0) {
                    console.warn(`🛡️ Security Shield for [${key}]: Server returned empty list while local has ${localData.length} items. Sync blocked.`);
                    return false;
                }
            } catch(e) {}
        }

        const hash = str.length + "_" + str.slice(0, 50) + "_" + str.slice(-50);

        if (this._hashes[key] !== hash) {
            try {
                this._hashes[key] = hash;
                localStorage.setItem(key, str);
                return true;
            } catch (e) {
                if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
                    console.error(`🔴 Storage Limit Reached for table: ${key}. Data too large for browser.`);
                    // We keep the hash updated to avoid repeated attempts, even if storage failed
                    this._hashes[key] = hash; 
                } else {
                    console.error(`❌ LocalStorage Error (${key}):`, e);
                }
                return false;
            }
        }
        return false;
    },

    async pull(targetTable = null, force = false) {
        // Prevent pulls during maintenance (like closing the day)
        if (localStorage.getItem('pos_maintenance_mode') === 'true') {
            console.log("🚫 Pull suppressed: Maintenance mode active.");
            return false;
        }

        const pullStartTime = Date.now();
        const hasLocalData = !!(localStorage.getItem('products') && localStorage.getItem('products') !== '[]');
        const lastFullPull = parseInt(sessionStorage.getItem('db_last_full_pull') || '0');
        if (!force && hasLocalData && (pullStartTime - lastFullPull < 60000)) return true;
        try {
            if (this._pulling) return false;
            this._pulling = true;
            
            // Check push active and cooldown BEFORE starting request
            if (localStorage.getItem('db_push_active') === 'true') {
                console.log("⏳ Pull skipped: Another tab is pushing data...");
                this._pulling = false;
                return false;
            }

            const lastPush = parseInt(localStorage.getItem('db_last_push_time') || '0');
            if (!force && (pullStartTime - lastPush < 15000)) {
                this._pulling = false;
                return false;
            }

            const data = await this.request('/all_data', 'GET');
            if (!data) throw new Error("No data received from pull");

            // VALIDATION: If a push started while this pull was in flight, ABORT.
            const currentLastPush = parseInt(localStorage.getItem('db_last_push_time') || '0');
            if (currentLastPush > pullStartTime) {
                console.warn("🛡️ Pull results discarded: A push happened while this pull was in flight.");
                this._pulling = false;
                return false;
            }
            
            if (localStorage.getItem('db_push_active') === 'true') {
                console.warn("🛡️ Pull results discarded: A push is now active.");
                this._pulling = false;
                return false;
            }

            const processed = this._processPullResults(data);
            sessionStorage.setItem('db_last_full_pull', String(Date.now()));
            return processed;
        } catch (err) {
            console.error("Pull failed:", err);
            return false;
        } finally {
            this._pulling = false;
        }
    },

    _processPullResults(data) {
        if (!data) return false;
        let changed = false;

        // Individual Table Handlers
        const tableMap = {
            'products': 'products',
            'categories': 'categories',
            'subcategories': 'subcategories',
            'invoices': 'invoices',
            'employees': 'pos_employees_data',
            'daily_closings': 'daily_closings',
            'area_pricing': 'area_pricing',
            'hall_tables': 'hall_tables',
            'restaurant_halls': 'restaurant_halls',
            'clients': 'clients',
            'drivers': 'drivers',
            'quick_notes': 'quick_notes',
            'jobs': 'jobs',
            'workers': 'workers'
            // 'expenses_archive' and 'invoices_archive' are intentionally omitted from auto-mapping
            // unless explicitly included in the 'data' object (targetted pull)
        };

        if (data.expenses_archive !== undefined) tableMap['expenses_archive'] = 'expenses_archive';
        if (data.invoices_archive !== undefined) tableMap['invoices_archive'] = 'invoices_archive';

        for (const [apiKey, localKey] of Object.entries(tableMap)) {
            if (data[apiKey] !== undefined && data[apiKey] !== null) {
                let tableData = data[apiKey];
                if (apiKey === 'invoices' && Array.isArray(tableData)) {
                    tableData = tableData.map(invoice => {
                        let invoiceData = invoice.invoice_data;
                        if (typeof invoiceData === 'string') {
                            try {
                                invoiceData = JSON.parse(invoiceData);
                            } catch (error) {
                                console.error('تعذر قراءة تفاصيل الفاتورة المحفوظة:', error);
                                invoiceData = {};
                            }
                        }
                        return invoiceData && typeof invoiceData === 'object'
                            ? { ...invoiceData, ...invoice }
                            : invoice;
                    });
                }
                changed |= this._checkUpdate(localKey, tableData);
            }
        }
        if (data.hall_tables !== undefined && data.hall_tables !== null) {
            let tables = data.hall_tables;
            if (Array.isArray(tables)) {
                try {
                    const localTables = JSON.parse(localStorage.getItem('all_hall_tables') || '[]');
                    if (Array.isArray(localTables) && localTables.length > 0) {
                        const localById = new Map(localTables.map(table => [String(table.id), table]));
                        tables = tables.map(table => {
                            if (table.hallId !== undefined && table.hallId !== null && table.hallId !== '') {
                                return table;
                            }
                            const localTable = localById.get(String(table.id));
                            return localTable && localTable.hallId !== undefined
                                ? { ...table, hallId: localTable.hallId }
                                : table;
                        });
                    }
                } catch (error) {
                    console.error('تعذر مطابقة الطاولات المحلية مع بيانات الخادم:', error);
                }
            }
            changed |= this._checkUpdate('all_hall_tables', tables);
        }

        // Settings Handler
        if (data.settings) {
            const settingsToSync = [
                'lastInvoiceNumber', 'pos_permissions_matrix',
                'cashierPrinterName', 'kitchenPrinterName', 'printMode',
                'printerLocations', 'printRoutingRulesV2', 'printRoutingRules', 'printPageAliases',
                'shopLogo', 'shopSlogan', 'shopName', 'thankYouMsg', 'invoiceTemplateSettings', 'screen_permissions', 'inventoryControlEnabled'
            ];

            settingsToSync.forEach(key => {
                if (data.settings[key] !== undefined && data.settings[key] !== null) {
                    const rawSetting = data.settings[key];
                    const nextVal = typeof rawSetting === 'string' ? rawSetting : JSON.stringify(rawSetting);
                    const printerSettingKeys = ['printerLocations', 'printRoutingRulesV2', 'printRoutingRules', 'printPageAliases'];

                    // حماية إعدادات الطابعات: عدم استبدال الإعدادات المحلية الممتلئة بإعدادات فارغة من السيرفر
                    if (printerSettingKeys.includes(key) && (nextVal === '[]' || nextVal === '{}')) {
                        const localVal = localStorage.getItem(key);
                        if (localVal && localVal.length > 10) {
                            console.warn(`🛡️ Printer Settings Shield: [${key}] Server returned empty setting while local has data. Sync skipped.`);
                            return;
                        }
                    }

                    // لا ترجع نسخة قديمة من السيرفر فوق تعديل محفوظ للتو على الجهاز
                    if (printerSettingKeys.includes(key)) {
                        const savedAt = parseInt(localStorage.getItem(key + '_savedAt') || '0', 10);
                        const localVal = localStorage.getItem(key);
                        if (savedAt && (Date.now() - savedAt) < 5 * 60 * 1000 && localVal && localVal !== nextVal) {
                            console.warn(`🛡️ Printer Settings Shield: [${key}] keeping local save from ${new Date(savedAt).toISOString()}`);
                            return;
                        }
                    }

                    if (localStorage.getItem(key) !== nextVal) {
                        console.log(`🔄 Settings Sync: [${key}] changed from ${localStorage.getItem(key)} to ${nextVal}`);
                        localStorage.setItem(key, nextVal);
                        changed = true;
                    }
                }
            });
        }

        // ===== Self-Healing: ضمان تطابق cashierPrinterName و kitchenPrinterName مع printerLocations =====
        try {
            const locs = JSON.parse(localStorage.getItem('printerLocations') || '[]');
            if (locs.length > 0) {
                const cashLoc = locs.find(l => l.invoiceType === 'cash' && l.printer && !l.printer.toLowerCase().includes('fax'));
                const kitchenLoc = locs.find(l => l.invoiceType === 'kitchen' && l.printer && !l.printer.toLowerCase().includes('fax'));
                if (cashLoc && localStorage.getItem('cashierPrinterName') !== cashLoc.printer) {
                    console.log(`🔧 Self-Heal: cashierPrinterName "${localStorage.getItem('cashierPrinterName')}" → "${cashLoc.printer}"`);
                    localStorage.setItem('cashierPrinterName', cashLoc.printer);
                    changed = true;
                }
                if (kitchenLoc && localStorage.getItem('kitchenPrinterName') !== kitchenLoc.printer) {
                    console.log(`🔧 Self-Heal: kitchenPrinterName "${localStorage.getItem('kitchenPrinterName')}" → "${kitchenLoc.printer}"`);
                    localStorage.setItem('kitchenPrinterName', kitchenLoc.printer);
                    changed = true;
                }
            }
        } catch (e) {}

        if (changed) {
            console.log("✨ Data changed on server, notifying page...");
            window.dispatchEvent(new CustomEvent('db-updated'));
        }

        console.log("✅ Data sync complete.");
        return changed;
    },


    async push(table, data) {
        this._isPushing = true;
        localStorage.setItem('db_push_active', 'true');
        localStorage.setItem('db_last_push_time', Date.now().toString()); // Set cooldown immediately
        
        console.log(`📤 Pushing ${table} to Database...`);
        let result;
        try {
            if (table === 'RESET_DAY') {
                const result = await this.request('/reset_day', 'POST', {});
                if (result && result.success) {
                    this._hashes = {};
                    return true;
                }
                return false;
            }

            const str = JSON.stringify(data);
            const apiTable = table === 'all_hall_tables' ? 'hall_tables' : table;
            if (table === 'invoices' && !Array.isArray(data)) {
                result = await this.request('/invoices', 'POST', data);
            } else if (Array.isArray(data)) {
                result = await this.request('/sync/batch', 'POST', { table: apiTable, data });
            } else {
                result = await this.request(`/${table}`, 'POST', data);
            }

            if (result) {
                this._hashes[table] = str.length + "_" + str.slice(0, 50) + "_" + str.slice(-50);
            }
        } catch (err) {
            console.error(`❌ Push failed for ${table}:`, err);
        } finally {
            this._isPushing = false;
            localStorage.setItem('db_last_push_time', Date.now().toString()); // Extend cooldown on finish
            localStorage.removeItem('db_push_active');
        }
        return result;
    },

    async getLatestInvoiceNumber() {
        const res = await this.request('/settings/lastInvoiceNumber');
        return res ? parseInt(res.value) || 0 : 0;
    },

    async migrateInitial() {
        if (localStorage.getItem('db_migrated') === 'true') return;

        console.log("🚀 First run: Migrating LocalStorage to Database...");

        const tables = [
            'products', 'categories', 'subcategories', 'invoices', 'clients',
            'expenses_archive', 'daily_closings', 'drivers', 'quick_notes',
            'area_pricing', 'hall_tables', 'all_hall_tables', 'restaurant_halls',
            'invoices_archive', 'pos_employees_data', 'jobs', 'workers'
        ];
        let allSuccess = true;
        for (const key of tables) {
            let data = JSON.parse(localStorage.getItem(key));

            if (!data || data.length === 0) {
                if (key === 'area_pricing') data = JSON.parse(localStorage.getItem('areaPricing'));
                else if (key === 'daily_closings') data = JSON.parse(localStorage.getItem('dailyClosings'));
                else if (key === 'expenses_archive') data = JSON.parse(localStorage.getItem('expenses_archive'));
                else if (key === 'invoices_archive') data = JSON.parse(localStorage.getItem('invoices_archive'));
            }

            if (data && Array.isArray(data) && data.length > 0) {
                // Map local key to API table name if different
                const apiTable = key === 'pos_employees_data' ? 'employees' :
                    (key === 'all_hall_tables' ? 'hall_tables' : key);

                if (key === 'categories' && typeof data[0] === 'string') {
                    data = data.map(name => ({ name, color: '#667eea' }));
                }
                const res = await this.request('/sync/batch', 'POST', { table: apiTable, data });
                if (!res) allSuccess = false;
            }
        }

        // Migrate Settings
        const settingsToMigrate = ['lastInvoiceNumber', 'shopLogo', 'shopSlogan', 'screen_permissions', 'inventoryControlEnabled'];
        for (const key of settingsToMigrate) {
            const val = localStorage.getItem(key);
            if (val) {
                const res = await this.request('/settings', 'POST', { key, value: val });
                if (!res) allSuccess = false;
            }
        }

        if (allSuccess) {
            localStorage.setItem('db_migrated', 'true');
            console.log("✅ Migration finished completely.");
        }
    },

    startAutoSync(intervalMs = 15000) {
        if (this._syncInterval) return;
        console.log(`🔄 Auto-sync started (every ${intervalMs / 1000}s)`);
        this._syncInterval = setInterval(() => {
            if (!this._isPushing) this.pull();
        }, intervalMs);
    },

    stopAutoSync() {
        if (this._syncInterval) clearInterval(this._syncInterval);
        this._syncInterval = null;
    },

    async exitSystem() {
        console.log("🛑 Shutdown sequence initiated...");
        try {
            // 0. Stop any ongoing navigations or loads
            window.stop();

            // 1. Immediate Visual Overlay (Aggressive)
            let overlay = document.getElementById('shutdown-overlay');
            if (!overlay) {
                overlay = document.createElement('div');
                overlay.id = 'shutdown-overlay';
                document.documentElement.appendChild(overlay);
            }

            overlay.style.cssText = `
                position: fixed !important;
                inset: 0 !important;
                background: #000 !important;
                z-index: 2147483647 !important;
                display: flex !important;
                flex-direction: column !important;
                align-items: center !important;
                justify-content: center !important;
                color: white !important;
                font-family: Cairo, sans-serif !important;
                text-align: center !important;
                padding: 20px !important;
                opacity: 0;
                transition: opacity 0.5s;
            `;

            overlay.innerHTML = `
                <div style="font-size: 5rem; margin-bottom: 20px; animation: glow 2s infinite alternate;">🔒</div>
                <h1 style="font-size:3rem; margin-bottom:15px; font-weight:900; color: #fff;">جاري إغلاق النظام...</h1>
                <p id="shutdown-status" style="color:#ef4444; font-size:1.5rem; font-weight:bold;">يرجى الانتظار، يتم تدمير العمليات النشطة...</p>
                <div style="width:300px; height:6px; background:rgba(255,255,255,0.1); border-radius:10px; overflow:hidden; margin:30px 0;">
                    <div id="progress-bar" style="width:0%; height:100%; background:linear-gradient(90deg, #ef4444, #f59e0b); border-radius:10px; transition: width 0.5s;"></div>
                </div>
                <div id="shutdown-actions" style="display:flex; gap:15px; margin-top:30px;">
                    <button id="retry-shutdown-btn" onclick="DB.exitSystem()" style="display:none; padding:12px 25px; border-radius:12px; border:1px solid #ef4444; background:rgba(239,68,68,0.1); color:#ef4444; cursor:pointer; font-family:Cairo; font-weight:900;">إعادة محاولة الإغلاق</button>
                    <button id="force-back-btn" onclick="location.reload()" style="display:none; padding:12px 25px; border-radius:12px; border:1px solid #333; background:rgba(255,255,255,0.1); color:#fff; cursor:pointer; font-family:Cairo; font-weight:900;">إلغاء والعودة للنظام</button>
                </div>
                <style> 
                    @keyframes glow { from { text-shadow: 0 0 10px #ef4444; transform: scale(1); } to { text-shadow: 0 0 25px #f59e0b; transform: scale(1.05); } } 
                    body { overflow: hidden !important; background: #000 !important; }
                </style>
            `;
            setTimeout(() => overlay.style.opacity = '1', 10);

            const bar = document.getElementById('progress-bar');
            const status = document.getElementById('shutdown-status');

            // 2. Fire signals with redundancy
            const sendSignals = () => {
                const targets = [
                    API_BASE_URL + '/system/exit',
                    'http://localhost:3001/api/system/exit',
                    'http://127.0.0.1:3001/api/system/exit'
                ];

                targets.forEach(url => {
                    // Method A: Beacon (Best for closing)
                    if (navigator.sendBeacon) navigator.sendBeacon(url, JSON.stringify({ exit: true }));

                    // Method B: XHR (Synchronous attempt - bold move)
                    try {
                        const xhr = new XMLHttpRequest();
                        xhr.open("GET", url, true);
                        xhr.send();
                    } catch (e) { }

                    // Method C: Image (Classic trick)
                    const img = new Image();
                    img.src = `${url}?t=${Date.now()}`;

                    // Method D: Fetch (Standard)
                    fetch(url, { method: 'GET', mode: 'no-cors', cache: 'no-store' }).catch(() => { });
                });
            };

            sendSignals();

            // 3. Fast simulated progress
            let p = 0;
            const intv = setInterval(() => {
                p += 2;
                if (bar) bar.style.width = Math.min(p, 100) + '%';
                if (p === 30) status.innerText = "🚀 تم إرسال إشارة الإغلاق...";
                if (p === 60) status.innerText = "⚡ جاري تدمير العمليات...";
                if (p === 90) status.innerText = "🔒 بانتظار رد فعل الويندوز...";
                if (p >= 100) clearInterval(intv);
            }, 50);

            // 4. Multiple Force Closure Attempts
            setTimeout(() => {
                document.getElementById('force-back-btn').style.display = 'block';
                document.getElementById('retry-shutdown-btn').style.display = 'block';

                // Basic JS closing attempts
                window.close();
                // Trick: open itself as a child then close
                if (typeof window.open === 'function') {
                    const win = window.open('', '_self');
                    if (win) win.close();
                }

                setTimeout(() => {
                    if (document.getElementById('shutdown-overlay')) {
                        status.innerText = "⚠️ لم يستجب المتصفح للإغلاق التلقائي. يرجى إغلاقه يدوياً أو العودة.";
                        status.style.color = "#f59e0b";
                    }
                    // Final attempt to signal server again just in case
                    sendSignals();
                }, 4000);
            }, 3000);

            return true;
        } catch (e) {
            console.error("Shutdown Error:", e);
            return false;
        }
    }
};

window.DB = DB;

// Automatically start sync
if (!window.location.pathname.includes('login.html')) {
    DB.startAutoSync(30000); // Increased interval to 30s to reduce frequent main-thread blocking
}

// Global Modern Toast Notification (Bottom-Left, Auto-dismiss 3s)
if (typeof window.showPremiumAlert !== 'function') {
    window.showPremiumAlert = function(message, type = 'info', callback = null) {
        try {
            let container = document.getElementById('premium-toast-container');
            if (!container) {
                container = document.createElement('div');
                container.id = 'premium-toast-container';
                container.style.cssText = `
                    position: fixed;
                    bottom: 20px;
                    left: 20px;
                    z-index: 99999999;
                    display: flex;
                    flex-direction: column-reverse;
                    gap: 10px;
                    pointer-events: none;
                    direction: rtl;
                    font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif;
                `;
                document.body.appendChild(container);
            }

            const toast = document.createElement('div');
            toast.className = 'premium-toast-item';

            let icon = 'ℹ️';
            let borderColor = '#3b82f6';
            let progressColor = '#3b82f6';
            let bgGradient = 'linear-gradient(135deg, rgba(15, 23, 42, 0.96) 0%, rgba(30, 41, 59, 0.96) 100%)';

            if (type === 'success') {
                icon = '✅';
                borderColor = '#10b981';
                progressColor = '#10b981';
            } else if (type === 'error') {
                icon = '❌';
                borderColor = '#ef4444';
                progressColor = '#ef4444';
            } else if (type === 'warning') {
                icon = '⚠️';
                borderColor = '#f59e0b';
                progressColor = '#f59e0b';
            }

            toast.style.cssText = `
                min-width: 260px;
                max-width: 420px;
                background: ${bgGradient};
                backdrop-filter: blur(10px);
                -webkit-backdrop-filter: blur(10px);
                color: #ffffff;
                border: 1px solid rgba(255, 255, 255, 0.1);
                border-right: 5px solid ${borderColor};
                border-radius: 12px;
                box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45), 0 0 15px ${borderColor}25;
                padding: 12px 16px;
                display: flex;
                align-items: center;
                gap: 12px;
                font-size: 14.5px;
                font-weight: 600;
                line-height: 1.45;
                pointer-events: auto;
                cursor: pointer;
                position: relative;
                overflow: hidden;
                transform: translateX(-120%);
                opacity: 0;
                transition: transform 0.35s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.35s ease;
            `;

            const safeMessage = String(message || '').replace(/<[^>]*>?/gm, ' ').trim();

            toast.innerHTML = `
                <span style="font-size: 19px; flex-shrink: 0; display: flex; align-items: center;">${icon}</span>
                <span style="flex: 1; word-break: break-word; color: #f8fafc;">${safeMessage}</span>
                <span style="font-size: 16px; opacity: 0.6; cursor: pointer; padding: 2px 6px; border-radius: 4px; transition: 0.2s;" onmouseover="this.style.opacity='1'" onmouseout="this.style.opacity='0.6'" title="إغلاق">&times;</span>
                <div style="position: absolute; bottom: 0; left: 0; right: 0; height: 3px; background: rgba(255,255,255,0.08);">
                    <div class="toast-progress-bar" style="height: 100%; width: 100%; background: ${progressColor}; transition: width 3s linear;"></div>
                </div>
            `;

            container.appendChild(toast);

            requestAnimationFrame(() => {
                toast.style.transform = 'translateX(0)';
                toast.style.opacity = '1';
                const bar = toast.querySelector('.toast-progress-bar');
                if (bar) {
                    requestAnimationFrame(() => {
                        bar.style.width = '0%';
                    });
                }
            });

            let isClosed = false;
            function dismissToast() {
                if (isClosed) return;
                isClosed = true;
                toast.style.transform = 'translateX(-120%)';
                toast.style.opacity = '0';
                setTimeout(() => {
                    try { toast.remove(); } catch (e) {}
                    if (callback && typeof callback === 'function') {
                        try { callback(); } catch (e) { console.error(e); }
                    }
                }, 350);
            }

            toast.onclick = dismissToast;
            setTimeout(dismissToast, 3000);
        } catch (err) {
            console.error("Toast error:", err);
            if (callback && typeof callback === 'function') callback();
        }
    };
}
