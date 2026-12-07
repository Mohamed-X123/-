// ============================================
// نظام فحص الصلاحيات المركزي والتحقق المسبق قبل الانتقال
// ============================================

// متغير محلي في نطاق الصفحة الحالية فقط (في الذاكرة - لا يتم حفظه عبر الصفحات)
// يضمن أنه بمجرد مغادرة الصفحة، يلزم إدخال كلمة المرور مرة أخرى إذا لم تكن هناك صلاحية دائمة
let _pageInstanceOverride = false;
window._pageInstanceOverride = false;

// إزالة أي أثر قديم للتجاوز الشامل من sessionStorage لضمان عدم حفظ التجاوز بين الصفحات
try {
    sessionStorage.removeItem('master_override');
    Object.keys(sessionStorage).forEach(k => {
        if (k.startsWith('perm_override_')) sessionStorage.removeItem(k);
    });
} catch(e) {}

// مزامنة سريعة لبيانات الموظفين في الخلفية إذا كانت غير متوفرة في localStorage
if (!localStorage.getItem('pos_employees_data') || localStorage.getItem('pos_employees_data') === '[]') {
    const apiOrigin = window.POS_API_ORIGIN ||
        (window.location.protocol === 'file:' ? 'http://localhost:3001' : window.location.origin);
    fetch(`${apiOrigin}/api/employees`).then(r => r.json()).then(data => {
        if (Array.isArray(data) && data.length > 0) {
            localStorage.setItem('pos_employees_data', JSON.stringify(data));
        }
    }).catch(() => {});
}

// خريطة ربط أسماء الملفات بمعرفات الشاشات في مصفوفة الصلاحيات
const URL_TO_SCREEN_MAP = {
    'index.html': 'pos',
    'index1.html': 'pos',
    'index12.html': 'pos',
    'hall_tables.html': 'hall_tables',
    'invoice_monitor.html': 'invoices',
    'delevary.html': 'delevary',
    'manage_halls.html': 'manage_halls',
    'add producr.html': 'products',
    'add_product.html': 'products',
    'inventory_management.html': 'inventory',
    'expiry_alerts.html': 'inventory',
    'purchase_orders.html': 'purchase_orders',
    'new_customar.html': 'customers',
    'area_pricing.html': 'area_pricing',
    'driver_register.html': 'driver_register',
    'expenses.html': 'expenses',
    'monthly_reports.html': 'monthly_reports',
    'products_sales_report.html': 'products_report',
    'sales_stats.html': 'sales_stats',
    'driver_report.html': 'driver_reports',
    'client_history.html': 'client_history',
    'customers_analytics.html': 'customers_analytics',
    'close_day.html': 'close_day',
    'shift_handover.html': 'shift_handover',
    'structuee.html': 'employees',
    'admin_dashboard.html': 'employees',
    'module_visibility.html': 'module_visibility',
    'jobs_management.html': 'jobs',
    'manage_workers.html': 'workers',
    'printer_settings.html': 'printer_settings',
    'print_routing.html': 'printer_settings',
    'manage_notes.html': 'manage_notes',
    'backup_restore.html': 'backup_restore',
    'transfer_data.html': 'transfer_data',
    'clear_data.html': 'clear_data',
    'system_diagnostics.html': 'system_diagnostics',
    'cashier_orders.html': 'pos',
    'staff_selection.html': 'pos',
    'items_status.html': 'products'
};

// الإجراءات المتاحة فعلياً لكل شاشة؛ تستخدمها واجهة الصلاحيات والتحقق المركزي معاً.
window.SCREEN_ACTIONS = Object.freeze({
    pos: ['view', 'add', 'edit', 'delete', 'print'],
    hall_tables: ['view', 'add'],
    invoices: ['view', 'edit', 'delete', 'print'],
    delevary: ['view', 'add', 'print'],
    manage_halls: ['view', 'add', 'edit', 'delete'],
    products: ['view', 'add', 'edit', 'delete'],
    inventory: ['view', 'edit', 'delete', 'print'],
    purchase_orders: ['view', 'add', 'edit', 'print'],
    customers: ['view', 'add', 'edit'],
    area_pricing: ['view', 'add', 'edit', 'delete'],
    driver_register: ['view', 'add', 'edit', 'delete'],
    expenses: ['view', 'add', 'edit', 'delete', 'print'],
    module_visibility: ['view', 'edit'],
    monthly_reports: ['view', 'print'],
    products_report: ['view', 'print'],
    sales_stats: ['view', 'print'],
    driver_reports: ['view', 'edit', 'delete', 'print'],
    client_history: ['view', 'print'],
    customers_analytics: ['view', 'delete'],
    close_day: ['view', 'add', 'print'],
    shift_handover: ['view', 'add', 'print'],
    employees: ['view', 'add', 'edit', 'delete'],
    jobs: ['view', 'add', 'edit', 'delete'],
    workers: ['view', 'add', 'edit', 'delete'],
    printer_settings: ['view', 'add', 'edit', 'delete'],
    manage_notes: ['view', 'add', 'edit', 'delete'],
    backup_restore: ['view', 'add', 'edit'],
    transfer_data: ['view', 'add'],
    clear_data: ['view', 'delete'],
    system_diagnostics: ['view']
});

// أسماء الشاشات باللغة العربية لعرضها بوضوح في نوافذ الصلاحيات
const SCREEN_NAMES = {
    'pos': 'شاشة البيع (الكاشير)',
    'hall_tables': 'طلبات الصالة',
    'invoices': 'مراقبة الفواتير',
    'delevary': 'متابعة التوصيل',
    'manage_halls': 'إدارة الصالات والطاولات',
    'products': 'إضافة وتعديل المنتجات',
    'inventory': 'إدارة المخازن والجرد',
    'purchase_orders': 'المشتريات والتوريدات',
    'customers': 'بيانات العملاء',
    'area_pricing': 'تسعير المناطق والتوصيل',
    'driver_register': 'تسجيل السائقين',
    'expenses': 'المصاريف اليومية',
    'monthly_reports': 'التقارير الشهرية الشاملة',
    'products_report': 'تقرير مبيعات المنتجات',
    'sales_stats': 'إحصائيات المبيعات',
    'driver_reports': 'تقارير السائقين',
    'client_history': 'سجل فواتير العميل',
    'customers_analytics': 'تحليل بيانات العملاء',
    'close_day': 'إغلاق اليومية والوردية',
    'shift_handover': 'تسليم الوردية (العهدة)',
    'employees': 'لوحة المدير والصلاحيات',
    'module_visibility': 'إظهار وإخفاء الشاشات',
    'jobs': 'إدارة الوظائف',
    'workers': 'إدارة العمال',
    'printer_settings': 'إعدادات وتوجيه الطابعات',
    'manage_notes': 'إدارة الملاحظات',
    'backup_restore': 'النسخ الاحتياطي',
    'transfer_data': 'نقل البيانات',
    'clear_data': 'تصفير البيانات',
    'system_diagnostics': 'تشخيص النظام'
};

/**
 * استخراج معرف الشاشة من الرابط أو اسم الملف
 */
function getScreenIdFromUrl(url) {
    if (!url || typeof url !== 'string') return null;
    try {
        const cleanUrl = url.split('?')[0].split('#')[0];
        const filename = decodeURIComponent(cleanUrl.split('/').pop()).toLowerCase().trim();
        return URL_TO_SCREEN_MAP[filename] || null;
    } catch(e) {
        return null;
    }
}
window.getScreenIdFromUrl = getScreenIdFromUrl;

/**
 * دالة مركزية موحدة للتحقق من كلمة مرور المدير أو كلمة المرور الرئيسية 21102002
 * تقبل: 21102002 أو كلمة مرور أي مستخدم برتبة manager أو admin مسجل بالنظام
 * @param {string|number} inputPassword
 * @returns {boolean}
 */
function verifyManagerPassword(inputPassword) {
    if (inputPassword === undefined || inputPassword === null) return false;
    const pwd = String(inputPassword).trim();
    if (!pwd) return false;
    if (pwd === '21102002') return true;

    try {
        const employees = JSON.parse(localStorage.getItem('pos_employees_data') || '[]');
        const matchedInList = employees.some(emp => {
            const role = String(emp.role || '').trim().toLowerCase();
            const isMgr = (role === 'manager' || role === 'admin' || role === 'المدير' || role === 'مدير');
            return isMgr && String(emp.password).trim() === pwd;
        });
        if (matchedInList) return true;

        // التحقق أيضاً من المستخدم المسجل حالياً في الجلسة إن كان مديراً
        const curUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
        if (curUser && curUser.password) {
            const role = String(curUser.role || '').trim().toLowerCase();
            const isMgr = (role === 'manager' || role === 'admin' || role === 'المدير' || role === 'مدير');
            if (isMgr && String(curUser.password).trim() === pwd) return true;
        }
    } catch (e) {
        console.error('Error verifying manager password:', e);
    }
    return false;
}
window.verifyManagerPassword = verifyManagerPassword;

/**
 * جلب المستخدم الحالي من الجلسة
 */
function getCurrentUser() {
    const currentUserData = localStorage.getItem('currentUser');
    if (!currentUserData) {
        return null;
    }
    try {
        return JSON.parse(currentUserData);
    } catch (e) {
        console.error('خطأ في قراءة بيانات المستخدم:', e);
        return null;
    }
}

/**
 * جلب صلاحيات الشاشات من localStorage
 */
function getScreenPermissions() {
    const permissionsData = localStorage.getItem('pos_permissions_matrix');
    if (!permissionsData) {
        return {
            'pos': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: true, add: false, edit: false, delete: false, print: false} },
            'hall_tables': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: true, add: false, edit: false, delete: false, print: false} },
            'invoices': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'delevary': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'manage_halls': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            
            'products': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'inventory': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'purchase_orders': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'customers': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'area_pricing': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'driver_register': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'expenses': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'module_visibility': { manager: {view: true, edit: true}, assistant: {view: true, edit: true}, cashier: {view: false, edit: false} },
            
            'monthly_reports': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'products_report': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'sales_stats': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'driver_reports': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'client_history': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'customers_analytics': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            
            'close_day': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'shift_handover': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'employees': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'jobs': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'workers': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'printer_settings': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'manage_notes': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'backup_restore': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'transfer_data': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: true, add: true, edit: true, delete: false, print: true}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'clear_data': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: false, add: false, edit: false, delete: false, print: false}, cashier: {view: false, add: false, edit: false, delete: false, print: false} },
            'system_diagnostics': { manager: {view: true, add: true, edit: true, delete: true, print: true}, assistant: {view: false, add: false, edit: false, delete: false, print: false}, cashier: {view: false, add: false, edit: false, delete: false, print: false} }
        };
    }
    try {
        return JSON.parse(permissionsData);
    } catch (e) {
        console.error('خطأ في قراءة الصلاحيات:', e);
        return {};
    }
}

// ضمان وجود دالة createModal ودالة showPremiumAlert
if (typeof window.createModal !== 'function') {
    window.createModal = function(title, bodyHtml, allowOutsideClick = true) {
        const modal = document.createElement('div');
        modal.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.7);backdrop-filter:blur(10px);z-index:99999;display:flex;align-items:center;justify-content:center;direction:rtl;font-family:Cairo,sans-serif;padding:20px;box-sizing:border-box;animation:fadeIn 0.3s ease;';
        modal.innerHTML = `
            <div style="background:radial-gradient(circle at top left, #232538, #161722); border:1px solid rgba(255,255,255,0.15); border-radius:28px; width:100%; max-width:440px; padding:32px; box-shadow:0 25px 60px rgba(0,0,0,0.6); text-align:center; color:#fff;">
                <h3 style="margin-bottom:18px; font-size:1.4rem; font-weight:900; color:#818cf8;">${title}</h3>
                <div>${bodyHtml}</div>
            </div>
        `;
        if (allowOutsideClick) {
            modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
        }
        return modal;
    };
}

if (typeof window.showPremiumAlert !== 'function') {
    window.showPremiumAlert = function(msg, type = 'info', cb = null) {
        const toast = document.createElement('div');
        const bg = type === 'error' ? 'linear-gradient(135deg,#ef4444,#dc2626)' : (type === 'warning' ? 'linear-gradient(135deg,#f59e0b,#d97706)' : 'linear-gradient(135deg,#10b981,#059669)');
        toast.style.cssText = `position:fixed;top:25px;left:50%;transform:translateX(-50%);background:${bg};color:#fff;padding:14px 28px;border-radius:14px;font-weight:800;font-size:1rem;z-index:999999;box-shadow:0 10px 25px rgba(0,0,0,0.4);direction:rtl;font-family:Cairo,sans-serif;transition:0.3s;`;
        toast.textContent = msg;
        document.body.appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = '0';
            setTimeout(() => { toast.remove(); if (cb) cb(); }, 300);
        }, 2200);
    };
}

/**
 * التحقق من صلاحية إجراء معين في الشاشة (مثل: add, edit, delete, view)
 * @param {string} screenId - معرف الشاشة
 * @param {string} action - نوع الإجراء (view, add, edit, delete)
 * @returns {boolean} - true إذا كان مصرحا له
 */
function checkActionPermission(screenId, action = 'view') {
    const currentUser = getCurrentUser();
    if (!currentUser) return false;

    // كلمة المرور الرئيسية أو حساب المدير العام له صلاحية كاملة على كل الشاشات والإجراءات
    if (currentUser.username === 'Admin' || currentUser.username === 'admin' || String(currentUser.password).trim() === '21102002') {
        return true;
    }

    // إذا تم تفعيل التصريح المؤقت أثناء زيارة هذه الصفحة الحالية فقط (في الذاكرة الحالية)
    if (_pageInstanceOverride === true || window._pageInstanceOverride === true) {
        return true;
    }

    const supportedActions = window.SCREEN_ACTIONS[screenId];
    if (supportedActions && !supportedActions.includes(action)) return false;

    const permissions = getScreenPermissions();
    const screenPerm = permissions[screenId] || {};
    
    // 1. فحص الصلاحية المخصصة لاسم المستخدم أولاً
    let targetPerm = screenPerm[currentUser.username];
    if (targetPerm === undefined && currentUser.username) {
        const uLower = String(currentUser.username).trim().toLowerCase();
        const matchKey = Object.keys(screenPerm).find(k => k.trim().toLowerCase() === uLower);
        if (matchKey) targetPerm = screenPerm[matchKey];
    }
    
    // 2. إذا لم توجد صلاحية مخصصة للمستخدم، نرجع لصلاحيات دوره الوظيفي
    if (targetPerm === undefined) {
        targetPerm = screenPerm[currentUser.role];
    }
    
    if (targetPerm === undefined) {
       if (currentUser.role === 'manager' || currentUser.role === 'admin') return true;
       return false;
    }
    
    if (typeof targetPerm === 'boolean') {
        if (action === 'view') return targetPerm;
        if (currentUser.role === 'manager' || currentUser.role === 'admin') return targetPerm;
        return false;
    }
    
    return targetPerm[action] === true;
}

/**
 * التحقق من صلاحية الوصول للصفحة الحالية
 * @param {string} screenId - معرف الشاشة
 * @returns {boolean}
 */
function checkPagePermission(screenId) {
    const currentUser = getCurrentUser();

    if (!currentUser) {
        showPremiumAlert('⚠️ يجب تسجيل الدخول أولاً', 'warning');
        window.location.href = 'login.html';
        return false;
    }

    return checkActionPermission(screenId, 'view');
}

/**
 * طلب كلمة مرور المدير للوصول المؤقت
 * @param {string} screenId - معرف الشاشة الحالية
 * @returns {Promise<boolean>}
 */
function requestManagerOverride(screenId = '') {
    return new Promise((resolve) => {
        const screenTitle = (screenId && SCREEN_NAMES[screenId]) ? SCREEN_NAMES[screenId] : '';
        const modalTitle = screenTitle ? `🔒 صلاحية مطلوبة: ${screenTitle}` : '🔒 صلاحية مطلوبة';
        const modalDesc = screenTitle
            ? `شاشة <strong>${screenTitle}</strong> تتطلب صلاحيات مدير.<br>يرجى إدخال كلمة المرور للمتابعة.`
            : `هذا الإجراء يتطلب صلاحيات مدير.<br>يرجى إدخال كلمة المرور للمتابعة.`;

        const content = `
            <div style="margin-bottom: 25px;">
                <p style="color:rgba(255,255,255,0.8); margin-bottom:20px; font-weight:700; line-height:1.6;">${modalDesc}</p>
                <input type="password" id="permManagerPassword" 
                    placeholder="كلمة المرور" 
                    style="width:100%; padding:15px; border-radius:15px; border:1px solid rgba(255,255,255,0.2); background:rgba(255,255,255,0.05); color:white; font-size:1.2rem; text-align:center; outline:none; transition:0.3s;" autocomplete="current-password">
                <div id="permInlineError" style="color:#ef4444; font-weight:bold; margin-top:12px; font-size:0.95rem; display:none;">❌ كلمة المرور غير صحيحة، يرجى المحاولة مرة أخرى</div>
            </div>
            <div style="display:flex; gap:15px;">
                <button id="permConfirmBtn" style="flex:1; padding:15px; border-radius:15px; border:none; background:linear-gradient(135deg, #10b981, #059669); color:white; font-weight:900; cursor:pointer; transition:0.3s; box-shadow:0 10px 20px rgba(16,185,129,0.2);">تأكيد</button>
                <button id="permCancelBtn" style="flex:1; padding:15px; border-radius:15px; border:1px solid rgba(255,255,255,0.2); background:transparent; color:white; font-weight:900; cursor:pointer;">إلغاء</button>
            </div>
        `;

        const modal = createModal(modalTitle, content, false, false);
        modal.id = 'permManagerPasswordModal';
        document.body.appendChild(modal);

        const passwordInput = document.getElementById('permManagerPassword');
        const confirmBtn = document.getElementById('permConfirmBtn');
        const cancelBtn = document.getElementById('permCancelBtn');
        const errElem = document.getElementById('permInlineError');

        setTimeout(() => { if (passwordInput) passwordInput.focus(); }, 100);

        const confirmPassword = () => {
            const password = passwordInput.value.trim();
            if (!password) {
                if (errElem) {
                    errElem.style.display = 'block';
                    errElem.textContent = '⚠️ يرجى إدخال كلمة المرور';
                } else {
                    showPremiumAlert('يرجى إدخال كلمة المرور', 'warning');
                }
                passwordInput.focus();
                return;
            }

            const isValid = verifyManagerPassword(password);

            if (isValid) {
                _pageInstanceOverride = true;
                window._pageInstanceOverride = true;
                modal.remove();
                resolve(true);
            } else {
                // كلمة المرور غير صحيحة: تفريغ الحقل والبقاء في المودال مع التركيز للكتابة مجدداً دون إغلاق
                passwordInput.value = '';
                if (errElem) {
                    errElem.style.display = 'block';
                    errElem.textContent = '❌ كلمة المرور غير صحيحة، يرجى المحاولة مرة أخرى';
                }
                showPremiumAlert('❌ كلمة المرور غير صحيحة', 'error');
                setTimeout(() => { if (passwordInput) passwordInput.focus(); }, 50);
            }
        };

        confirmBtn.type = 'button';
        confirmBtn.onclick = confirmPassword;

        cancelBtn.onclick = () => {
            modal.remove();
            resolve(false);
        };

        // Support Enter and Escape keys
        passwordInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                confirmPassword();
            } else if (e.key === 'Escape') {
                cancelBtn.click();
            }
        });
    });
}
window.requestManagerOverride = requestManagerOverride;

/**
 * فحص الصلاحية عند تحميل الصفحة
 * @param {string} screenId - معرف الشاشة
 * @param {function} onAccessGranted - دالة يتم تنفيذها عند السماح بالوصول
 */
async function initPagePermission(screenId, onAccessGranted) {
    // 1. التحقق أولاً إذا كان تم منح تصريح مسبق قبل الانتقال (تم إدخال كلمة المرور في الشاشة السابقة)
    const singleGrant = sessionStorage.getItem('single_visit_grant_' + screenId);
    if (singleGrant) {
        const grantTime = Number(singleGrant);
        // مسح التصريح فوراً حتى يستهلك لهذه الزيارة فقط ولا يعاد استخدامه
        sessionStorage.removeItem('single_visit_grant_' + screenId);
        
        // التحقق من صلاحية التوكن (خلال آخر 30 ثانية)
        if (Date.now() - grantTime < 30000) {
            _pageInstanceOverride = true;
            window._pageInstanceOverride = true;
            startPermissionObserver(screenId);
            if (onAccessGranted) onAccessGranted();
            return;
        }
    }

    const hasPermission = checkPagePermission(screenId);

    if (hasPermission) {
        // المستخدم لديه صلاحية
        startPermissionObserver(screenId);
        if (onAccessGranted) onAccessGranted();
        return;
    }

    // المستخدم ليس لديه صلاحية (في حال فتح الصفحة مباشرة أو تحديث المتصفح)
    const overrideGranted = await requestManagerOverride(screenId);

    if (overrideGranted) {
        // تم منح الصلاحية المؤقتة لهذه الصفحة الحالية فقط
        _pageInstanceOverride = true;
        window._pageInstanceOverride = true;
        startPermissionObserver(screenId);
        if (onAccessGranted) onAccessGranted();
    } else {
        // تم الضغط على زر إلغاء: العودة للشاشة السابقة فوراً
        const prevUrl = document.referrer;
        const currentFile = window.location.pathname.split('/').pop().toLowerCase();
        
        if (window.history.length > 1 && prevUrl && !prevUrl.toLowerCase().includes(currentFile)) {
            window.history.back();
            setTimeout(() => {
                if (document.referrer) window.location.href = document.referrer;
                else window.location.href = 'index.html';
            }, 300);
        } else if (prevUrl && !prevUrl.toLowerCase().includes(currentFile)) {
            window.location.href = prevUrl;
        } else {
            window.location.href = 'index.html';
        }
    }
}
window.initPagePermission = initPagePermission;

/**
 * دالة انتقال آمنة وموحدة بين الشاشات تفحص الصلاحية مسبقاً قبل مغادرة الصفحة الحالية
 * @param {string} url - رابط الصفحة المطلوبة
 * @param {string} [customScreenId] - معرف الشاشة الاختياري
 */
async function safeNavigate(url, customScreenId = null) {
    if (!url) return;
    const screenId = customScreenId || getScreenIdFromUrl(url);
    
    // إذا لم تكن شاشة تخضع لنظام الصلاحيات
    if (!screenId) {
        window.location.href = url;
        return;
    }

    // التحقق من صلاحية العرض
    const canView = checkActionPermission(screenId, 'view');
    if (canView) {
        window.location.href = url;
        return;
    }

    // المستخدم ليس لديه صلاحية: نطلب كلمة المرور هنا قبل الانتقال
    const overrideGranted = await requestManagerOverride(screenId);
    if (overrideGranted) {
        // منح تصريح لمرة واحدة لهذه الزيارة يتم استهلاكه ومسحه فور فتح الصفحة
        sessionStorage.setItem('single_visit_grant_' + screenId, String(Date.now()));
        window.location.href = url;
    }
}
window.safeNavigate = safeNavigate;

/**
 * إضافة زر تسجيل الخروج
 */
function addLogoutButton() {
    const currentUser = getCurrentUser();
    if (!currentUser) return;

    const logoutBtn = document.createElement('button');
    logoutBtn.textContent = `🚪 تسجيل الخروج (${currentUser.fullName})`;
    logoutBtn.style.cssText = `
        position: fixed;
        top: 20px;
        left: 20px;
        padding: 10px 20px;
        background: #dc3545;
        color: white;
        border: none;
        border-radius: 8px;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        z-index: 9999;
        box-shadow: 0 2px 10px rgba(0,0,0,0.2);
    `;

    logoutBtn.onclick = async () => {
        const confirmed = await showPremiumConfirm('تسجيل الخروج', 'هل أنت متأكد من تسجيل الخروج؟');
        if (confirmed) {
            localStorage.removeItem('currentUser');
            window.location.href = 'login.html';
        }
    };

    document.body.appendChild(logoutBtn);
}

// ============================================
// نظام اعتراض النقرات المركزي (فحص التنقل + فحص الإجراءات)
// ============================================

let currentScreenForObserver = null;
let skipPermissionCheck = false;

function getPermissionActionFromElement(el, screenId) {
    const supportedActions = window.SCREEN_ACTIONS[screenId] || [];
    const explicitAction = el.dataset.permissionAction;
    if (explicitAction) return explicitAction;

    const className = (typeof el.className === 'string' ? el.className : '').toLowerCase();
    const text = `${el.innerText || ''} ${el.getAttribute('title') || ''} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
    const html = (el.innerHTML || '').toLowerCase();
    const id = (el.id || '').toLowerCase();
    const handler = (el.getAttribute('onclick') || '').toLowerCase();
    const isCancelled = text.includes('إلغاء') || text.trim() === 'إغلاق' ||
        text.includes('إغلاق النافذة') || text.includes('رجوع');
    if (isCancelled) return null;

    if (className.includes('btn-edit') || className.includes('btn-pencil') ||
        text.includes('تعديل') || text.includes('تغيير') || text.includes('تحديث') || text.includes('إنهاء') ||
        html.includes('fa-pen') || html.includes('fa-edit') || id.includes('edit') ||
        handler.includes('edit') || handler.includes('update') || handler.includes('setstock') ||
        handler.includes('togglesystemlink')) {
        return 'edit';
    }

    if (className.includes('btn-add') || className.includes('btn-assign') || className.includes('assign') ||
        text.includes('إضافة') || text.includes('جديد') || text.includes('تحميل') || text.includes('إسناد') ||
        text.includes('توريد') || text.includes('دفع') || text.includes('إقفال') || text.includes('إغلاق اليوم') ||
        text.includes('استعادة') || text.includes('تصدير') || text.includes('استيراد') ||
        text.includes('نسخة احتياطية') ||
        handler.includes('add') || handler.includes('assign')) {
        return 'add';
    }

    if (className.includes('btn-delete') || className.includes('btn-del') ||
        text.includes('حذف') || text.includes('إزالة') || text.includes('مسح') || text.includes('تصفير') ||
        html.includes('fa-trash') || id.includes('delete') || handler.includes('delete') || handler.includes('remove')) {
        return 'delete';
    }

    if (className.includes('btn-print') || text.includes('طباعة') || html.includes('fa-print') ||
        id.includes('print') || el.hasAttribute('data-print-route')) {
        return 'print';
    }

    if (text.includes('حفظ') || text.includes('تأكيد')) {
        const form = el.closest('form');
        const context = form || el.closest('[role="dialog"], .modal, .alias-modal');
        const formText = (context?.innerText || '').toLowerCase();
        const hiddenFields = form ? Array.from(form.querySelectorAll('input[type="hidden"]')) : [];
        const editing = text.includes('تعديل') || text.includes('تحديث') || text.includes('الإعدادات') ||
            formText.includes('تعديل') || hiddenFields.some(field => field.value !== '');
        if (editing && supportedActions.includes('edit')) return 'edit';
        if (supportedActions.includes('add')) return 'add';
        if (supportedActions.includes('edit')) return 'edit';
    }

    if (html.includes('fa-plus') || id.includes('add')) return 'add';
    return null;
}

function getPermissionActionsFromElement(el, screenId) {
    const explicitActions = el.dataset.permissionActions;
    if (explicitActions) {
        return [...new Set(explicitActions.split(',').map(action => action.trim()).filter(Boolean))];
    }

    const action = getPermissionActionFromElement(el, screenId);
    return action ? [action] : [];
}

function setupGlobalClickListener() {
    if (window._permissionListenerAdded) return;
    window._permissionListenerAdded = true;

    document.addEventListener('click', async (e) => {
        if (skipPermissionCheck) return;
        if (e.target.closest('#permManagerPasswordModal')) return;

        // ----------------------------------------------------
        // 1. أولاً: فحص التنقل بين الشاشات قبل مغادرة الصفحة الحالية
        // ----------------------------------------------------
        const navElem = e.target.closest('a[href], button, .card, .nav-btn, .nav-drawer-item, [onclick]');
        if (navElem) {
            let targetUrl = null;

            // أ) إذا كان رابط a مباشر
            if (navElem.tagName === 'A' && navElem.getAttribute('href')) {
                const href = navElem.getAttribute('href');
                if (href && !href.startsWith('#') && !href.startsWith('javascript:')) {
                    targetUrl = href;
                }
            }

            // ب) إذا كان زر أو كارت له onclick أو بداخله زر/رابط
            if (!targetUrl) {
                let onclickAttr = navElem.getAttribute('onclick') || '';
                if (!onclickAttr && navElem.querySelector) {
                    const child = navElem.querySelector('[onclick], a[href]');
                    if (child) {
                        onclickAttr = child.getAttribute('onclick') || '';
                        if (child.tagName === 'A' && child.getAttribute('href')) {
                            targetUrl = child.getAttribute('href');
                        }
                    }
                }
                if (onclickAttr) {
                    const match = onclickAttr.match(/(?:location.href|location|window.location)s*=s*['"]([^'"]+)['"]/i);
                    if (match && match[1]) {
                        targetUrl = match[1];
                    }
                }
            }

            // ج) إذا كان عنصر من عناصر القائمة الجانبية nav-drawer
            if (!targetUrl && navElem.dataset && navElem.dataset.navUrl) {
                targetUrl = navElem.dataset.navUrl;
            }

            // د) إذا كان كارت موديول له data-module-id معروف
            if (!targetUrl && navElem.closest) {
                const moduleCard = navElem.closest('.module-card');
                if (moduleCard && moduleCard.dataset && moduleCard.dataset.moduleId) {
                    const modId = moduleCard.dataset.moduleId;
                    const modMap = {
                        'delivery_monitor': 'delevary.html',
                        'invoice_monitor': 'invoice_monitor.html',
                        'expenses': 'expenses.html',
                        'close_day': 'close_day.html',
                        'dine_in': 'hall_tables.html',
                        'purchase': 'purchase_orders.html',
                        'add_client': 'New_Customar.html',
                        'driver_reports': 'driver_report.html',
                        'shift_handover': 'shift_handover.html',
                        'sales_stats': 'sales_stats.html',
                        'inventory': 'inventory_management.html',
                        'add_product': 'add producr.html',
                        'drivers': 'driver_register.html',
                        'printer': 'printer_settings.html',
                        'backup': 'backup_restore.html',
                        'notes': 'manage_notes.html',
                        'sales_report': 'products_sales_report.html',
                        'monthly_reports': 'monthly_reports',
                        'client_history': 'client_history.html',
                        'customers_analytics': 'customers_analytics.html',
                        'structure': 'structuee.html',
                        'jobs': 'jobs_management.html',
                        'workers': 'manage_workers.html'
                    };
                    if (modMap[modId]) {
                        targetUrl = modMap[modId];
                    }
                }
            }

            if (targetUrl) {
                const targetScreenId = getScreenIdFromUrl(targetUrl);
                if (targetScreenId) {
                    const canView = checkActionPermission(targetScreenId, 'view');
                    if (!canView) {
                        // إيقاف الحدث بالكامل ومنع الانتقال فوراً والبقاء في نفس الصفحة
                        e.preventDefault();
                        e.stopPropagation();
                        e.stopImmediatePropagation();

                        // طلب كلمة مرور المدير هنا في الشاشة الحالية
                        const overrideGranted = await requestManagerOverride(targetScreenId);
                        if (overrideGranted) {
                            // تسجيل تصريح لمرة واحدة لهذه الزيارة الحالية
                            sessionStorage.setItem('single_visit_grant_' + targetScreenId, String(Date.now()));
                            window.location.href = targetUrl;
                        }
                        return;
                    }
                    return;
                }

                if (navElem.tagName === 'A' && navElem.getAttribute('href')) return;
            }
        }

        // ----------------------------------------------------
        // 2. ثانياً: فحص أزرار الإجراءات داخل الشاشة الحالية (إضافة، تعديل، حذف، طباعة)
        // ----------------------------------------------------
        const el = e.target.closest('button, a, .btn, .action-btn');
        if (!el || !currentScreenForObserver) return;

        const className = (typeof el.className === 'string' ? el.className : '').toLowerCase();
        
        // تجاهل أزرار التبويبات والتنقل
        if (className.includes('tab') && !className.includes('table')) return;
        if (className.includes('nav-btn') || className.includes('icon-item') || className.includes('nav-drawer-item')) return;
        if (el.hasAttribute('data-no-perm') || className.includes('no-perm-check') || (el.id && el.id.toLowerCase().includes('saverouting'))) return;

        const actions = getPermissionActionsFromElement(el, currentScreenForObserver);
        const actionLabels = { add: 'إضافة', edit: 'تعديل', delete: 'حذف', print: 'طباعة' };
        const missingAction = actions.find(action =>
            actionLabels[action] && !checkActionPermission(currentScreenForObserver, action)
        );
        const missingActionName = missingAction ? actionLabels[missingAction] : null;

        if (missingActionName) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();

            const overrideGranted = await requestManagerOverride();
            if (overrideGranted) {
                skipPermissionCheck = true;
                el.click();
                setTimeout(() => {
                    skipPermissionCheck = false;
                }, 100);
            }
        }
    }, true); // Capturing phase
}

function startPermissionObserver(screenId) {
    currentScreenForObserver = screenId;
    setupGlobalClickListener();
}

// تفعيل المستمع العام تلقائياً فور جاهزية الصفحة
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupGlobalClickListener);
} else {
    setupGlobalClickListener();
}
