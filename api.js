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
        return Array.isArray(rule);
    }

    let _lastPrintTimestamp = 0;
    let _lastPrintKey = '';
    const PRINT_OUTBOX_KEY = 'posPrintOutboxV1';
    let printOutboxDrain = null;
    let printRetryTimer = null;

    function readPrintOutbox() {
        const raw = localStorage.getItem(PRINT_OUTBOX_KEY);
        if (!raw) return [];
        const jobs = JSON.parse(raw);
        if (!Array.isArray(jobs)) throw new Error('قائمة الطباعة المحفوظة غير صالحة.');
        return jobs;
    }

    function writePrintOutbox(jobs) {
        localStorage.setItem(PRINT_OUTBOX_KEY, JSON.stringify(jobs));
    }

    function createPrintJobId() {
        return window.crypto && typeof window.crypto.randomUUID === 'function'
            ? window.crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }

    async function drainPrintOutbox() {
        if (printOutboxDrain) return printOutboxDrain;
        if (printRetryTimer) {
            clearTimeout(printRetryTimer);
            printRetryTimer = null;
        }
        printOutboxDrain = (async () => {
            const attemptedJobIds = new Set();
            while (true) {
                const jobs = readPrintOutbox();
                const job = jobs.find(item => !attemptedJobIds.has(item.id));
                if (!job) return true;
                attemptedJobIds.add(job.id);

                const payload = JSON.stringify({
                    jobId: job.id,
                    printer: job.printer,
                    html: job.html,
                    allowDuplicate: job.allowDuplicate === true,
                    branch_id: job.branch_id || '',
                    print_role: job.print_role || ''
                });
                const request = {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: payload
                };
                if (new TextEncoder().encode(payload).length <= 60 * 1024) {
                    request.keepalive = true;
                }

                try {
                    let lastError;
                    let delivered = false;
                    for (let attempt = 1; attempt <= 3; attempt++) {
                        try {
                            const response = await fetch(`${POS_API_ORIGIN}/print`, request);
                            const result = await response.json().catch(() => ({}));
                            if (!response.ok || result.success !== true) {
                                throw new Error(result.error || `رفض خادم الطباعة المهمة (${response.status}).`);
                            }
                            delivered = true;
                            break;
                        } catch (error) {
                            lastError = error;
                            if (attempt < 3) {
                                console.warn(`[PrintRouter] تعثرت محاولة الطباعة ${attempt} من 3؛ ستتم إعادة المحاولة.`, error);
                                await new Promise(resolve => setTimeout(resolve, attempt * 300));
                            }
                        }
                    }
                    if (!delivered) {
                        throw lastError || new Error('تعذر تأكيد إرسال مهمة الطباعة بعد 3 محاولات.');
                    }
                } catch (error) {
                    const currentJobs = readPrintOutbox();
                    const failedJob = currentJobs.find(item => item.id === job.id);
                    if (failedJob) {
                        failedJob.attempts = (failedJob.attempts || 0) + 1;
                        failedJob.lastError = error.message || String(error);
                        writePrintOutbox([
                            ...currentJobs.filter(item => item.id !== job.id),
                            failedJob
                        ]);
                        if (!failedJob.notifiedFailure && typeof showPremiumAlert === 'function') {
                            failedJob.notifiedFailure = true;
                            writePrintOutbox(readPrintOutbox().map(item =>
                                item.id === failedJob.id ? failedJob : item
                            ));
                            showPremiumAlert('تعذر إرسال الفاتورة للطابعة الآن؛ تم الاحتفاظ بها وستتم إعادة المحاولة تلقائيًا.', 'warning');
                        }
                    }
                    console.error(`[PrintRouter] تعذر إرسال مهمة الطباعة ${job.id}؛ بقيت محفوظة لإعادة المحاولة.`, error);
                    continue;
                }

                const currentJobs = readPrintOutbox();
                writePrintOutbox(currentJobs.filter(item => item.id !== job.id));
            }
        })().finally(() => {
            printOutboxDrain = null;
            const pendingJobs = readPrintOutbox();
            if (pendingJobs.length > 0 && !printRetryTimer) {
                const attempts = Math.min(...pendingJobs.map(job => job.attempts || 0));
                const retryDelay = Math.min(60000, 2000 * (2 ** Math.min(attempts, 5)));
                printRetryTimer = setTimeout(() => {
                    printRetryTimer = null;
                    drainPrintOutbox().catch(error =>
                        console.error('[PrintRouter] تعذر استكمال إعادة محاولة الطباعة:', error)
                    );
                }, retryDelay);
            }
        });
        return printOutboxDrain;
    }

    window.enqueuePrintJob = async (printer, html, options = {}) => {
        const job = {
            id: createPrintJobId(),
            printer,
            html,
            allowDuplicate: options.allowDuplicate === true,
            branch_id: options.branch_id ? String(options.branch_id) : '',
            print_role: options.print_role || ''
        };
        try {
            const jobs = readPrintOutbox();
            jobs.push(job);
            writePrintOutbox(jobs);
            drainPrintOutbox().catch(error =>
                console.error('[PrintRouter] تعذر إرسال مهمة الطباعة المحفوظة:', error)
            );
            return true;
        } catch (error) {
            console.error('[PrintRouter] تعذر حفظ أو إرسال مهمة الطباعة:', error);
            return false;
        }
    };

    async function performSilentPrint(htmlContent, title, options = {}) {
        // منع إعادة إرسال نفس محتوى الطباعة خلال نافذة قصيرة تشمل إعادة المحاولة المتأخرة.
        const contentSignature = htmlContent || '';
        const page = (options.file || getCurrentFile()).toLowerCase();
        const actionSig = `${page}_${title || ''}_${options.action || ''}_${options.targetPrinter || options.fallbackPrinter || ''}_${contentSignature}`;
        const now = Date.now();
        if (!options.allowDuplicate && now - _lastPrintTimestamp < 5000 && _lastPrintKey === actionSig) {
            console.warn('[SilentPrint] 🛡️ تم منع إرسال أمر الطباعة نفسه مرة أخرى خلال 5 ثوانٍ.');
            return false;
        }
        _lastPrintTimestamp = now;
        _lastPrintKey = actionSig;
        const releaseFailedAttempt = () => {
            if (_lastPrintKey === actionSig) _lastPrintTimestamp = 0;
        };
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
            }
        }

        // قاعدة محفوظة بلا طابعة مطابقة تعني احترام الاختيار وعدم الطباعة على بديل.
        if (ruleWasExplicit && targetPrinters.length === 0) {
            console.error(`[SilentPrint Router] No configured printer matches the selected routing rule for Action: ${actionKey}.`);
            releaseFailedAttempt();
            return false;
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
            releaseFailedAttempt();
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
                    if (!await window.enqueuePrintJob(deviceName, filteredHtml, options)) allSuccess = false;
                } catch (e) {
                    console.warn(`[SilentPrint Router] HTTP print failed for ${deviceName}:`, e);
                    allSuccess = false;
                }
            }
        }
        if (allSuccess) _lastPrintTimestamp = Date.now();
        else releaseFailedAttempt();
        return allSuccess;
    }

    window.PrintRouter = {
        print: (htmlContent, options = {}) => performSilentPrint(htmlContent, options.title || document.title, options),
        hasRule: (file = getCurrentFile(), action = 'default') => hasRoutingRule(file, action),
        currentFile: getCurrentFile
    };

    window.addEventListener('online', () => {
        drainPrintOutbox().catch(error => console.error('[PrintRouter] تعذر استكمال قائمة الطباعة:', error));
    });
    setTimeout(() => {
        drainPrintOutbox().catch(error => console.error('[PrintRouter] تعذر استكمال قائمة الطباعة المحفوظة:', error));
    }, 0);

    // تمييز زر الطباعة المضغوط حتى تطبق القاعدة الخاصة به داخل شاشة التوجيه.
    document.addEventListener('click', (event) => {
        const button = event.target.closest('button, [role="button"], [onclick], a[onclick]');
        if (!button) return;
        const onclick = button.getAttribute('onclick') || '';
        const btnId = button.id || '';
        const btnText = (button.textContent || button.innerText || '').trim();
        if (/\b(openPrintOptionsModal|openCheckoutModal)\s*\(/.test(onclick)) {
            try { sessionStorage.removeItem('printRoutingAction'); } catch (e) {}
            return;
        }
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
const POS_API_ORIGIN = window.location.protocol === 'file:'
    ? 'http://localhost:3001'
    : window.location.origin;
window.POS_API_ORIGIN = POS_API_ORIGIN;
const API_BASE_URL = `${POS_API_ORIGIN}/api`;

const DB = {
    _isPushing: false,
    _hashes: {},
    _syncInterval: null,
    _activeWrites: 0,
    _hydratingStorage: false,
    _storageWriteTimers: new Map(),
    _storageWritePromises: new Map(),
    _localMutationTimes: new Map(),
    _localMutationVersions: new Map(),
    _lastSaveErrorAt: 0,
    _persistentStorageKeys: new Set([
        'products', 'categories', 'subcategories', 'invoices', 'clients', 'expenses',
        'drivers', 'quick_notes', 'daily_closings', 'expenses_archive', 'invoices_archive',
        'area_pricing', 'areaPricing', 'hall_tables', 'all_hall_tables', 'restaurant_halls',
        'pos_employees_data', 'jobs', 'workers', 'pending_hall_orders', 'offline_online_orders',
        'deals', 'inventory_logs', 'procurement_logs', 'stopped_products', 'my_customer_orders',
        'incoming_orders', 'customer_order_seq', 'online_orders', 'hidden_modules', 'drawer_hidden_modules',
        'cashierPrinterAlias', 'kitchenPrinterAlias', 'defaultMergedPrinter', 'procurement_printer',
        'printerLocations', 'printRoutingRulesV2', 'printRoutingRules',
        'printPageAliases', 'cashierPrinterName', 'kitchenPrinterName', 'printMode',
        'lastInvoiceNumber', 'pos_permissions_matrix', 'screen_permissions',
        'shopLogo', 'shopSlogan', 'shopName', 'thankYouMsg', 'invoiceTemplateSettings',
        'inventoryControlEnabled', 'customerMenuOpenTime', 'customerMenuCloseTime', 'customerMenuManualClosed'
    ]),
    _persistentSettingKeys: new Set([
        'printerLocations', 'printRoutingRulesV2', 'printRoutingRules', 'printPageAliases',
        'cashierPrinterName', 'kitchenPrinterName', 'printMode', 'lastInvoiceNumber',
        'pos_permissions_matrix', 'screen_permissions', 'shopLogo', 'shopSlogan',
        'shopName', 'thankYouMsg', 'invoiceTemplateSettings', 'inventoryControlEnabled',
        'customerMenuOpenTime', 'customerMenuCloseTime', 'customerMenuManualClosed',
        'cashierPrinterAlias', 'kitchenPrinterAlias', 'defaultMergedPrinter', 'procurement_printer'
    ]),
    _normalizedTableKeys: new Set([
        'products', 'categories', 'subcategories', 'invoices', 'clients',
        'expenses', 'expenses_archive', 'invoices_archive', 'drivers', 'quick_notes',
        'daily_closings', 'area_pricing', 'hall_tables', 'all_hall_tables',
        'restaurant_halls', 'employees',
        'pos_employees_data', 'jobs', 'workers', 'online_orders'
    ]),

    _beginWrite() {
        this._activeWrites++;
        this._isPushing = true;
        localStorage.setItem('db_push_active', 'true');
        localStorage.setItem('db_last_push_time', Date.now().toString());
    },

    _endWrite() {
        this._activeWrites = Math.max(0, this._activeWrites - 1);
        this._isPushing = this._activeWrites > 0;
        localStorage.setItem('db_last_push_time', Date.now().toString());
        if (!this._isPushing) localStorage.removeItem('db_push_active');
    },

    _reportSaveError(key, error) {
        console.error(`تعذر حفظ [${key}] في قاعدة البيانات:`, error);
        window.dispatchEvent(new CustomEvent('db-save-error', {
            detail: { key, message: error && error.message ? error.message : 'فشل الاتصال بقاعدة البيانات' }
        }));
    },

    async _saveAppData(key, value) {
        const result = await this.request('/settings', 'POST', {
            key: `appdata:${key}`,
            value: value === null ? '__deleted__' : value
        });
        return !!(result && result.success === true);
    },

    _databaseRows(key, rows) {
        if (key !== 'quick_notes' || !Array.isArray(rows)) return rows;
        return rows.map(note => {
            if (typeof note === 'string') return note;
            if (!note || typeof note !== 'object') return note;
            return { ...note, content: note.content || note.text || note.name || '' };
        });
    },

    async _persistStorageKey(key, value) {
        if (this._hydratingStorage || !this._persistentStorageKeys.has(key)) return true;
        this._beginWrite();
        try {
            let normalizedSaved = true;
            if (value !== null && this._normalizedTableKeys.has(key)) {
                let parsed;
                try {
                    parsed = JSON.parse(value);
                } catch (error) {
                    throw new Error(`قيمة [${key}] ليست JSON صالحًا: ${error.message}`);
                }
                if (!Array.isArray(parsed)) {
                    throw new Error(`قيمة [${key}] يجب أن تكون قائمة`);
                }
                const table = key === 'pos_employees_data' ? 'employees' : key;
                const apiTable = table === 'all_hall_tables' ? 'hall_tables' : table;
                const response = await this.request('/sync/batch', 'POST', {
                    table: apiTable,
                    data: this._databaseRows(key, parsed)
                });
                normalizedSaved = !!(response && response.success === true);
            }

            if (this._persistentSettingKeys.has(key) && value !== null) {
                const settingResponse = await this.request('/settings', 'POST', { key, value });
                if (!settingResponse || settingResponse.success !== true) {
                    throw new Error(`الخادم رفض حفظ الإعداد ${key}`);
                }
            }

            if (key !== 'pos_employees_data' &&
                key !== 'pos_permissions_matrix' &&
                key !== 'screen_permissions') {
                const appDataSaved = await this._saveAppData(key, value);
                if (!appDataSaved) throw new Error(`الخادم لم يؤكد حفظ [${key}]`);
            }
            if (!normalizedSaved) throw new Error(`الخادم رفض مزامنة جدول ${key}`);
            return normalizedSaved;
        } catch (error) {
            this._reportSaveError(key, error);
            return false;
        } finally {
            this._endWrite();
        }
    },

    _queueStorageWrite(key, value) {
        if (this._hydratingStorage || !this._persistentStorageKeys.has(key)) return;
        this._localMutationTimes.set(key, Date.now());
        this._localMutationVersions.set(key, (this._localMutationVersions.get(key) || 0) + 1);
        const previousTimer = this._storageWriteTimers.get(key);
        if (previousTimer) clearTimeout(previousTimer);

        const timer = setTimeout(() => {
            this._storageWriteTimers.delete(key);
            const previousWrite = this._storageWritePromises.get(key) || Promise.resolve(true);
            const write = previousWrite
                .catch(() => false)
                .then(() => this._persistStorageKey(key, value));
            this._storageWritePromises.set(key, write);
            write.then(saved => {
                if (saved && localStorage.getItem(key) === value &&
                    !this._storageWriteTimers.has(key)) {
                    this._localMutationTimes.delete(key);
                }
            });
            write.finally(() => {
                if (this._storageWritePromises.get(key) === write) {
                    this._storageWritePromises.delete(key);
                }
            });
        }, 250);
        this._storageWriteTimers.set(key, timer);
    },

    async persistLocalStorageKey(key) {
        if (!this._persistentStorageKeys.has(key)) {
            throw new Error(`المفتاح [${key}] غير مهيأ للحفظ في قاعدة البيانات`);
        }

        while (true) {
            const timer = this._storageWriteTimers.get(key);
            if (timer) {
                clearTimeout(timer);
                this._storageWriteTimers.delete(key);
            }

            const pendingWrite = this._storageWritePromises.get(key);
            if (pendingWrite) await pendingWrite;

            const value = localStorage.getItem(key);
            const saved = await this._persistStorageKey(key, value);
            if (!saved) return false;

            if (localStorage.getItem(key) === value && !this._storageWriteTimers.has(key)) {
                this._localMutationTimes.delete(key);
                return true;
            }
        }
    },

    async syncLocalStorage() {
        const keys = Array.from(this._persistentStorageKeys);
        const results = await Promise.all(keys.map(key => {
            const value = localStorage.getItem(key);
            return value === null ? true : this._persistStorageKey(key, value);
        }));
        return results.every(Boolean);
    },

    _mergeLocalSnapshot(snapshot) {
        const identityFor = (key, item) => {
            if (key === 'categories') {
                const name = typeof item === 'string' ? item : item && item.name;
                if (name) return `category:${String(name)}`;
            }
            if (key === 'quick_notes') {
                const content = typeof item === 'string' ? item : item && (item.text || item.content || item.name);
                if (content) return `note:${String(content)}`;
            }
            if (typeof item === 'string') return `string:${item}`;
            if (!item || typeof item !== 'object') return JSON.stringify(item);
            const fieldsByKey = {
                invoices: ['number', 'id'],
                invoices_archive: ['number', 'id'],
                products: ['name', 'itemName', 'id'],
                subcategories: ['id', 'parentCategory', 'name'],
                clients: ['phone', 'name', 'id'],
                expenses: ['timestamp', 'date', 'description', 'amount', 'id'],
                expenses_archive: ['timestamp', 'date', 'description', 'amount', 'id'],
                drivers: ['phone', 'name', 'id'],
                daily_closings: ['date', 'displayDate', 'id'],
                area_pricing: ['name', 'id'],
                hall_tables: ['id', 'number'],
                all_hall_tables: ['id', 'number'],
                restaurant_halls: ['name', 'id'],
                pos_employees_data: ['username', 'id'],
                jobs: ['name', 'id'],
                workers: ['nationalId', 'name', 'id'],
                pending_hall_orders: ['id', 'orderNumber', 'number'],
                offline_online_orders: ['id', 'orderNumber', 'number'],
                incoming_orders: ['id', 'orderNumber', 'number'],
                my_customer_orders: ['id', 'orderNumber', 'number'],
                online_orders: ['id', 'orderNumber', 'number'],
                quick_notes: ['content', 'id']
            };
            const fields = fieldsByKey[key] || ['id', 'number', 'name', 'phone', 'timestamp', 'content'];
            if (key === 'subcategories') {
                return `parent:${String(item.parentCategory || '')}:name:${String(item.name || '')}`;
            }
            for (const field of fields) {
                if (item[field] !== undefined && item[field] !== null && item[field] !== '') {
                    return `${field}:${String(item[field])}`;
                }
            }
            return JSON.stringify(item);
        };

        this._hydratingStorage = true;
        try {
            for (const key of this._persistentStorageKeys) {
                const localValue = snapshot[key];
                if (localValue === null || localValue === undefined) continue;

                const currentValue = localStorage.getItem(key);
                let localData;
                let currentData;
                try {
                    localData = JSON.parse(localValue);
                    currentData = currentValue === null ? null : JSON.parse(currentValue);
                } catch (error) {
                    localStorage.setItem(key, localValue);
                    continue;
                }

                if (this._persistentSettingKeys.has(key)) {
                    if (Array.isArray(localData) && localData.length === 0 &&
                        Array.isArray(currentData) && currentData.length > 0 &&
                        !this._localMutationTimes.has(key)) {
                        continue;
                    }
                    localStorage.setItem(key, localValue);
                    continue;
                }

                if (Array.isArray(localData)) {
                    if (localData.length === 0 && !this._localMutationTimes.has(key)) continue;
                    const merged = new Map();
                    if (Array.isArray(currentData)) {
                        currentData.forEach(item => merged.set(identityFor(key, item), item));
                    }
                    localData.forEach(item => merged.set(identityFor(key, item), item));
                    localStorage.setItem(key, JSON.stringify(Array.from(merged.values())));
                } else {
                    localStorage.setItem(key, localValue);
                }
            }
        } finally {
            this._hydratingStorage = false;
        }
    },

    async clearPersistentData() {
        this._lastClearError = '';
        for (const [key, timer] of this._storageWriteTimers) {
            clearTimeout(timer);
            this._storageWriteTimers.delete(key);
        }
        await Promise.all(Array.from(this._storageWritePromises.values()));
        this._localMutationTimes.clear();
        this._beginWrite();
        let resetVersion;
        try {
            let result = await this.request('/factory_reset', 'POST', {});
            if (result && result.success === true && Number.isInteger(Number(result.resetVersion)) &&
                Number(result.resetVersion) > 0) {
                resetVersion = Number(result.resetVersion);
            } else {
                resetVersion = await this._clearUsingLegacyApi();
            }
            this._hashes = {};
        } catch (error) {
            this._lastClearError = error && error.message
                ? error.message
                : 'فشل الاتصال بقاعدة البيانات';
            this._reportSaveError('clear', error);
            return false;
        } finally {
            this._endWrite();
        }

        this.clearLocalData(resetVersion);
        sessionStorage.clear();
        return true;
    },

    async _clearUsingLegacyApi() {
        const data = await this.request('/all_data');
        if (!data || !data.settings || typeof data.settings !== 'object') {
            throw new Error('الخادم لا يدعم مسح المصنع ولا يمكن قراءة بياناته للتوافق');
        }

        const resetVersion = (Number(data.settings.factoryResetVersion) || 0) + 1;
        const tables = [
            ['products', []], ['categories', []], ['subcategories', []], ['invoices', []],
            ['expenses', []], ['expenses_archive', []], ['invoices_archive', []], ['clients', []],
            ['drivers', []], ['quick_notes', []], ['area_pricing', []], ['hall_tables', []],
            ['restaurant_halls', []], ['daily_closings', []], ['employees', []], ['jobs', []],
            ['workers', []]
        ];

        for (const [table, emptyData] of tables) {
            if (!await this.push(table, emptyData)) {
                throw new Error(`الخادم لم يؤكد مسح جدول ${table}`);
            }
        }

        const onlineOrders = await this.request('/online_orders?status=all');
        if (!Array.isArray(onlineOrders)) {
            throw new Error('تعذر قراءة الطلبات الإلكترونية لمسحها');
        }
        for (const order of onlineOrders) {
            if (order.id == null) throw new Error('تعذر تحديد طلب إلكتروني لمسحه');
            const deleted = await this.request(`/online_orders/${encodeURIComponent(order.id)}`, 'DELETE');
            if (!deleted || deleted.success !== true) {
                throw new Error(`الخادم لم يؤكد مسح الطلب الإلكتروني ${order.id}`);
            }
        }

        const settingKeys = new Set([
            ...Object.keys(data.settings),
            ...this._persistentSettingKeys
        ]);
        settingKeys.delete('factoryResetVersion');
        for (const key of settingKeys) {
            const deleted = await this.request(`/settings/${encodeURIComponent(key)}`, 'DELETE');
            if (deleted && deleted.success === true) continue;

            const cleared = await this.request('/settings', 'POST', { key, value: '' });
            if (!cleared || cleared.success !== true) {
                throw new Error(`الخادم لم يؤكد مسح الإعداد ${key}`);
            }
        }

        for (const key of this._persistentStorageKeys) {
            if (!await this._saveAppData(key, null)) {
                throw new Error(`الخادم لم يؤكد مسح النسخة المحفوظة من ${key}`);
            }
        }

        const markerSaved = await this.request('/settings', 'POST', {
            key: 'factoryResetVersion',
            value: String(resetVersion)
        });
        if (!markerSaved || markerSaved.success !== true) {
            throw new Error('الخادم لم يؤكد تسجيل إصدار مسح البيانات');
        }

        return resetVersion;
    },

    clearLocalData(resetVersion = null) {
        for (const timer of this._storageWriteTimers.values()) clearTimeout(timer);
        this._storageWriteTimers.clear();
        this._localMutationTimes.clear();
        this._hydratingStorage = true;
        localStorage.clear();
        if (resetVersion !== null) {
            localStorage.setItem('db_factory_reset_version', String(resetVersion));
        }
        this._hydratingStorage = false;
    },

    async initializePersistence() {
        if (localStorage.getItem('db_persistence_v1') === 'true') return true;
        if (this._persistenceMigration) return this._persistenceMigration;
        const localSnapshot = {};
        for (const key of this._persistentStorageKeys) {
            localSnapshot[key] = localStorage.getItem(key);
        }
        this._persistenceMigration = this.pull(null, true).then(async pulled => {
            if (!pulled) return false;
            this._mergeLocalSnapshot(localSnapshot);
            const saved = await this.syncLocalStorage();
            if (saved) localStorage.setItem('db_persistence_v1', 'true');
            return saved;
        }).catch(error => {
            this._reportSaveError('migration', error);
            return false;
        }).finally(() => {
            this._persistenceMigration = null;
        });
        return this._persistenceMigration;
    },

    installStoragePersistence() {
        if (this._storagePersistenceInstalled) return;
        const originalSetItem = Storage.prototype.setItem;
        const originalRemoveItem = Storage.prototype.removeItem;
        const originalClear = Storage.prototype.clear;
        const database = this;

        Storage.prototype.setItem = function(key, value) {
            originalSetItem.call(this, key, value);
            if (this === window.localStorage) database._queueStorageWrite(String(key), String(value));
        };
        Storage.prototype.removeItem = function(key) {
            originalRemoveItem.call(this, key);
            if (this === window.localStorage) database._queueStorageWrite(String(key), null);
        };
        Storage.prototype.clear = function() {
            const keysToDelete = this === window.localStorage
                ? Array.from(database._persistentStorageKeys)
                : [];
            originalClear.call(this);
            keysToDelete.forEach(key => database._queueStorageWrite(key, null));
        };
        this._storagePersistenceInstalled = true;
    },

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

    _preserveProductMetadata(products, fallbackProducts) {
        if (!Array.isArray(products) || !Array.isArray(fallbackProducts)) return products;
        const fallbackByName = new Map(
            fallbackProducts.filter(product => product && product.name)
                .map(product => [product.name, product])
        );
        return products.map(product => {
            if (!product || !product.name) return product;
            const fallback = fallbackByName.get(product.name);
            if (!fallback) return product;
            return {
                ...fallback,
                ...product,
                image: product.image || fallback.image || null,
                barcode: product.barcode || fallback.barcode || ''
            };
        });
    },

    _checkUpdate(key, data) {
        if (data === null || data === undefined) return false;

        const str = JSON.stringify(data);
        const current = localStorage.getItem(key);
        if (current !== str && this._localMutationTimes.has(key)) {
            console.warn(`⏳ Pull skipped for [${key}]: a local database write is pending.`);
            return false;
        }
        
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

        if (current !== str) {
            try {
                this._hashes[key] = str;
                this._hydratingStorage = true;
                localStorage.setItem(key, str);
                return true;
            } catch (e) {
                if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
                    console.error(`🔴 Storage Limit Reached for table: ${key}. Data too large for browser.`);
                    // We keep the hash updated to avoid repeated attempts, even if storage failed
                    this._hashes[key] = str;
                } else {
                    console.error(`❌ LocalStorage Error (${key}):`, e);
                }
                return false;
            } finally {
                this._hydratingStorage = false;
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

            const mutationVersionsAtPullStart = new Map(this._localMutationVersions);
            const lastPush = parseInt(localStorage.getItem('db_last_push_time') || '0');
            if (!force && (pullStartTime - lastPush < 15000)) {
                this._pulling = false;
                return false;
            }

            const data = await this.request('/all_data', 'GET');
            if (!data) throw new Error("No data received from pull");

            const localMutationDuringPull = Array.from(this._localMutationVersions.entries())
                .some(([key, version]) => version > (mutationVersionsAtPullStart.get(key) || 0));
            if (localMutationDuringPull) {
                console.warn("🛡️ Pull results discarded: Local data changed while the pull was in flight.");
                return false;
            }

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

            this._processPullResults(data);
            sessionStorage.setItem('db_last_full_pull', String(Date.now()));
            return true;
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

        const serverResetVersion = Number(data.resetVersion || data.settings?.factoryResetVersion) || 0;
        const localResetVersion = Number(localStorage.getItem('db_factory_reset_version')) || 0;
        if (serverResetVersion > localResetVersion) {
            console.warn('🧹 تم اكتشاف ضبط مصنع جديد؛ حذف النسخة المحلية القديمة.');
            this.clearLocalData(serverResetVersion);
            sessionStorage.clear();
            changed = true;
        }

        // Individual Table Handlers
        const tableMap = {
            'products': 'products',
            'categories': 'categories',
            'subcategories': 'subcategories',
            'invoices': 'invoices',
            'employees': 'pos_employees_data',
            'expenses': 'expenses',
            'online_orders': 'online_orders',
            'daily_closings': 'daily_closings',
            'area_pricing': 'area_pricing',
            'hall_tables': 'hall_tables',
            'restaurant_halls': 'restaurant_halls',
            'clients': 'clients',
            'drivers': 'drivers',
            'quick_notes': 'quick_notes',
            'jobs': 'jobs',
            'workers': 'workers'
            // Archived tables are mapped only when the server includes them.
        };

        if (data.expenses_archive !== undefined) tableMap['expenses_archive'] = 'expenses_archive';
        if (data.invoices_archive !== undefined) tableMap['invoices_archive'] = 'invoices_archive';

        for (const [apiKey, localKey] of Object.entries(tableMap)) {
            if (data[apiKey] !== undefined && data[apiKey] !== null) {
                let tableData = data[apiKey];
                if (apiKey === 'products' && Array.isArray(tableData)) {
                    try {
                        const localProducts = JSON.parse(localStorage.getItem('products') || '[]');
                        tableData = this._preserveProductMetadata(tableData, localProducts);
                    } catch (error) {
                        console.error('تعذر الحفاظ على صور وباركود الأصناف أثناء المزامنة:', error);
                    }
                }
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
                if (apiKey === 'quick_notes' && Array.isArray(tableData)) {
                    tableData = tableData.map(note => {
                        if (typeof note === 'string') return { text: note, price: 0 };
                        if (!note || typeof note !== 'object' || note.text) return note;
                        return { ...note, text: note.content || note.name || '', price: Number(note.price) || 0 };
                    });
                }
                if (apiKey === 'restaurant_halls' && Array.isArray(tableData)) {
                    tableData = tableData.map(hall => {
                        if (!hall || typeof hall !== 'object' || !hall.data) return hall;
                        try {
                            const details = typeof hall.data === 'string' ? JSON.parse(hall.data) : hall.data;
                            if (!details || typeof details !== 'object' || Array.isArray(details)) return hall;
                            return { ...hall, ...details, id: details.id ?? hall.id, name: details.name ?? hall.name };
                        } catch (error) {
                            console.error('تعذر قراءة تفاصيل الصالة المحفوظة:', error);
                            return hall;
                        }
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
                'factoryResetVersion',
                'cashierPrinterName', 'kitchenPrinterName', 'printMode',
                'printerLocations', 'printRoutingRulesV2', 'printRoutingRules', 'printPageAliases',
                'shopLogo', 'shopSlogan', 'shopName', 'thankYouMsg', 'invoiceTemplateSettings',
                'screen_permissions', 'inventoryControlEnabled'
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
                        this._hydratingStorage = true;
                        localStorage.setItem(key, nextVal);
                        this._hydratingStorage = false;
                        changed = true;
                    }
                }
            });
        }

        if (data.settings) {
            for (const [storedKey, storedValue] of Object.entries(data.settings)) {
                if (!storedKey.startsWith('appdata:')) continue;
                const key = storedKey.slice('appdata:'.length);
                if (!this._persistentStorageKeys.has(key)) continue;
                if (this._persistentSettingKeys.has(key) &&
                    data.settings[key] !== undefined && data.settings[key] !== null) {
                    continue;
                }
                if (this._localMutationTimes.has(key) &&
                    localStorage.getItem(key) !== String(storedValue)) {
                    continue;
                }
                this._hydratingStorage = true;
                if (storedValue === '__deleted__') {
                    if (localStorage.getItem(key) !== null) {
                        localStorage.removeItem(key);
                        changed = true;
                    }
                } else {
                    let value = String(storedValue);
                    if (key === 'products') {
                        try {
                            const serverProducts = JSON.parse(value);
                            const currentProducts = JSON.parse(localStorage.getItem(key) || '[]');
                            value = JSON.stringify(
                                this._preserveProductMetadata(serverProducts, currentProducts)
                            );
                        } catch (error) {
                            console.error('تعذر الحفاظ على صور وباركود الأصناف في بيانات التطبيق:', error);
                        }
                    }
                    if (localStorage.getItem(key) !== value) {
                        localStorage.setItem(key, value);
                        changed = true;
                    }
                }
                this._hydratingStorage = false;
            }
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
        if (!table) return this.syncLocalStorage();
        this._beginWrite();
        console.log(`📤 Pushing ${table} to Database...`);
        try {
            if (table === 'RESET_DAY') {
                const result = await this.request('/reset_day', 'POST', {});
                if (result && result.success) {
                    this._hashes = {};
                }
                return !!(result && result.success === true);
            }

            const str = JSON.stringify(data);
            const apiTable = table === 'all_hall_tables' ? 'hall_tables' :
                (table === 'pos_employees_data' ? 'employees' : table);
            if (Array.isArray(data)) {
                if (this._normalizedTableKeys.has(table)) {
                    const result = await this.request('/sync/batch', 'POST', {
                        table: apiTable,
                        data: this._databaseRows(table, data)
                    });
                    const normalizedSaved = !!(result && result.success === true);
                    const appDataSaved = ['pos_employees_data', 'employees'].includes(table)
                        ? true
                        : await this._saveAppData(table, str);
                    if (!appDataSaved) throw new Error(`الخادم لم يؤكد حفظ [${table}]`);
                    if (!normalizedSaved) throw new Error(`الخادم رفض حفظ ${table}`);
                    this._hashes[table] = str;
                    return true;
                }
                const appDataSaved = await this._saveAppData(table, str);
                if (!appDataSaved) throw new Error(`الخادم لم يؤكد حفظ [${table}]`);
                return true;
            }

            const endpoint = table === 'invoices' ? '/invoices' : `/${table}`;
            const result = await this.request(endpoint, 'POST', data);
            const invoiceSaved = table === 'invoices' && result && Number(result.id) > 0;
            if (!result || (result.success !== true && !invoiceSaved)) {
                throw new Error(`الخادم رفض حفظ ${table}`);
            }
            this._hashes[table] = str;
            return true;
        } catch (err) {
            this._reportSaveError(table, err);
            return false;
        } finally {
            this._endWrite();
        }
    },

    async getLatestInvoiceNumber() {
        const res = await this.request('/settings/lastInvoiceNumber');
        return res ? parseInt(res.value) || 0 : 0;
    },

    async migrateInitial() {
        if (localStorage.getItem('db_persistence_v1') === 'true') {
            localStorage.setItem('db_migrated', 'true');
            return true;
        }
        const migrated = await this.initializePersistence();
        if (migrated) localStorage.setItem('db_migrated', 'true');
        return migrated;
    },

    startAutoSync(intervalMs = 15000) {
        if (this._syncInterval) return;
        console.log(`🔄 Auto-sync started (every ${intervalMs / 1000}s)`);
        this.initializePersistence();
        this._syncInterval = setInterval(() => {
            if (!this._isPushing) this.pull();
            if (localStorage.getItem('db_persistence_v1') !== 'true') this.initializePersistence();
            for (const key of this._localMutationTimes.keys()) {
                if (this._storageWriteTimers.has(key) || this._storageWritePromises.has(key)) continue;
                this._queueStorageWrite(key, localStorage.getItem(key));
            }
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
                    `${POS_API_ORIGIN}/api/system/exit`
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
DB.installStoragePersistence();

window.addEventListener('db-save-error', event => {
    const now = Date.now();
    if (now - DB._lastSaveErrorAt < 30000) return;
    DB._lastSaveErrorAt = now;
    const key = event.detail && event.detail.key ? event.detail.key : 'البيانات';
    const message = event.detail && event.detail.message ? event.detail.message : 'فشل الاتصال بقاعدة البيانات';
    if (typeof window.showPremiumAlert === 'function') {
        window.showPremiumAlert(`تعذر حفظ ${key} في قاعدة البيانات: ${message}`, 'error');
    }
});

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

// Global incoming-order alerts for every POS page outside the dedicated cashier orders screen.
(function initGlobalIncomingOrderAlerts() {
    if (window.location.protocol === 'file:' && window.location.pathname.toLowerCase().endsWith('/login.html')) return;
    const pageName = (window.location.pathname || '').toLowerCase();
    if (pageName.includes('cashier_orders.html') ||
        pageName.includes('customer_menu.html') ||
        pageName.includes('login.html')) return;

    const seenOrderIds = new Set(
        (() => {
            try {
                const saved = JSON.parse(sessionStorage.getItem('globalSeenPendingOrders') || '[]');
                return Array.isArray(saved) ? saved : [];
            } catch (e) { return []; }
        })()
    );
    let monitorInitialized = false;
    let incomingAudio = null;

    function startGlobalIncomingRingtone() {
        try {
            if (!incomingAudio) {
                incomingAudio = new Audio(new URL('mp3.mp3', window.location.href).href);
                incomingAudio.loop = true;
                incomingAudio.preload = 'auto';
            }
            incomingAudio.play().catch(() => {});
        } catch (e) {}
    }

    function stopGlobalIncomingRingtone() {
        if (!incomingAudio) return;
        incomingAudio.pause();
        incomingAudio.currentTime = 0;
    }

    function getModal() {
        let modal = document.getElementById('globalIncomingOrderModal');
        if (modal) return modal;

        modal = document.createElement('div');
        modal.id = 'globalIncomingOrderModal';
        modal.style.cssText = 'position:fixed;left:20px;bottom:20px;z-index:2147483646;display:none;direction:rtl;font-family:Cairo,Segoe UI,Tahoma,sans-serif;width:min(390px,calc(100vw - 40px));';
        modal.innerHTML = `
            <div style="background:#111827;border:1px solid rgba(16,185,129,.55);border-right:5px solid #10b981;border-radius:16px;box-shadow:0 18px 50px rgba(0,0,0,.55);overflow:hidden;color:#fff">
                <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:linear-gradient(135deg,#064e3b,#111827)">
                    <div style="font-size:.95rem;font-weight:900">🔔 طلبات جديدة واردة</div>
                    <button type="button" id="globalIncomingClose" style="border:0;background:rgba(255,255,255,.1);color:#fff;width:30px;height:30px;border-radius:50%;cursor:pointer;font-size:18px">×</button>
                </div>
                <div id="globalIncomingList" style="max-height:42vh;overflow:auto;padding:10px"></div>
            </div>`;
        document.body.appendChild(modal);

        document.getElementById('globalIncomingClose').onclick = () => {
            modal.style.display = 'none';
            stopGlobalIncomingRingtone();
        };
        modal.onclick = event => {
            if (event.target === modal) {
                modal.style.display = 'none';
                stopGlobalIncomingRingtone();
            }
        };
        return modal;
    }

    function openIncomingOrdersPage(orderId, branchId) {
        const url = new URL('cashier_orders.html', window.location.href);
        if (branchId) url.searchParams.set('branch_id', String(branchId));
        if (orderId) url.searchParams.set('highlight_order', String(orderId));
        window.location.assign(url.toString());
    }

    function showDesktopNotification(orders) {
        if (!('Notification' in window) || Notification.permission !== 'granted') return;
        const first = orders[0] || {};
        const title = orders.length > 1 ? `${orders.length} طلبات جديدة واردة` : 'طلب جديد وارد!';
        const body = first.customer_name ? `العميل: ${first.customer_name}` : 'يوجد طلب جديد يحتاج للقبول والطباعة';
        const notification = new Notification(title, {
            body,
            icon: new URL('pwa-icon-192.png', window.location.href).href,
            tag: 'global-incoming-order',
            requireInteraction: true
        });
        notification.onclick = () => {
            window.focus();
            openIncomingOrdersPage(first.id || first.order_number, first.branch_id);
            notification.close();
        };
    }

    function renderIncomingOrders(orders) {
        if (!orders.length) return;
        const modal = getModal();
        const list = document.getElementById('globalIncomingList');
        list.innerHTML = orders.map(order => {
            const id = order.id || order.order_number;
            const customer = order.customer_name || 'عميل أونلاين';
            const type = order.saleType || 'تيك اواي';
            const total = parseFloat(order.total || 0).toFixed(2);
            const items = Array.isArray(order.items)
                ? order.items.map(item => `${item.qty || 1} × ${item.name || ''}`).join('، ')
                : '';
            return `<div style="border:1px solid rgba(148,163,184,.18);background:rgba(255,255,255,.04);border-radius:15px;padding:13px;margin-bottom:10px">
                <div style="display:flex;justify-content:space-between;gap:10px;margin-bottom:8px"><strong>طلب #${order.order_number || id}</strong><strong style="color:#34d399">${total} جم</strong></div>
                <div style="color:#cbd5e1;font-size:.88rem;line-height:1.8"><b>${customer}</b> — ${type}<br>${items}</div>
                <button type="button" data-open-order="${String(id).replace(/"/g,'&quot;')}" data-order-branch="${String(order.branch_id || '').replace(/"/g,'&quot;')}" style="width:100%;margin-top:10px;border:0;border-radius:11px;padding:11px;background:#10b981;color:#fff;font-weight:900;cursor:pointer">عرض طلبات الواردة</button>
            </div>`;
        }).join('');

        list.querySelectorAll('[data-open-order]').forEach(button => {
            button.onclick = () => {
                stopGlobalIncomingRingtone();
                openIncomingOrdersPage(button.getAttribute('data-open-order'), button.getAttribute('data-order-branch'));
            };
        });

        modal.style.display = 'block';
        startGlobalIncomingRingtone();
    }

    async function checkIncomingOrders() {
        try {
            const response = await fetch(`${POS_API_ORIGIN}/api/online_orders?status=pending`, { cache: 'no-store' });
            if (!response.ok) return;
            const orders = await response.json();
            if (!Array.isArray(orders)) return;

            const normalized = orders.map(order => {
                let payload = {};
                try { payload = typeof order.order_data === 'string' ? JSON.parse(order.order_data) : (order.order_data || {}); }
                catch (e) {}
                return { ...payload, ...order, id: order.id || payload.id, order_number: order.order_number || payload.order_number, branch_id: order.branch_id || payload.branch_id };
            });

            const newOrders = normalized.filter(order => {
                const id = String(order.id || order.order_number || '').trim();
                if (!id) return false;
                if (seenOrderIds.has(id)) return false;
                seenOrderIds.add(id);
                return true;
            });

            if (newOrders.length) {
                sessionStorage.setItem('globalSeenPendingOrders', JSON.stringify([...seenOrderIds].slice(-500)));
                renderIncomingOrders(newOrders);
                showDesktopNotification(newOrders);
            }
        } catch (e) {}
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            monitorInitialized = true;
            checkIncomingOrders();
            setInterval(checkIncomingOrders, 3000);
        });
    } else {
        monitorInitialized = true;
        checkIncomingOrders();
        setInterval(checkIncomingOrders, 3000);
    }

    document.addEventListener('pointerdown', () => {
        if (!('Notification' in window) || Notification.permission !== 'default') return;
        Notification.requestPermission().catch(() => {});
    }, { once: true });

    window.addEventListener('storage', event => {
        if (event.key === 'offline_online_order_ping') checkIncomingOrders();
    });
})();
