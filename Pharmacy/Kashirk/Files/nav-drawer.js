/**
 * ========================================================
 * نظام القائمة الجانبية السريعة للتنقل (Navigation Drawer)
 * عرض 150 بكسل بطول الشاشة - مع شريط علوي 50 بكسل وزر تسجيل خروج
 * التحكم في عناصر النافذة دون التأثير على الزر العائم في الشاشات
 * ========================================================
 */

(function () {
    if (window._navDrawerInitialized) return;
    window._navDrawerInitialized = true;

    // استخراج اسم الصفحة الحالية
    const currentPath = window.location.pathname.toLowerCase();
    const isIndex1 = currentPath.endsWith('index1.html') || currentPath.includes('index1.');
    const isMobileNavigationViewport = () =>
        window.matchMedia('(max-width: 768px), (max-width: 900px) and (orientation: landscape)').matches;

    /**
     * تحكم مباشر: أضف هنا أي id لأزرار تريد إخفاءها من النافذة الجانبية فقط
     * مثال: ['purchase', 'driver_reports']
     */
    const DRAWER_HIDDEN_IDS = [];

    /**
     * إخفاء زر الخروج العلوي داخل النافذة فقط (اجعلها true لإخفائه)
     */
    const HIDE_DRAWER_LOGOUT = false;

    // قراءة عناصر القائمة المخفية من إعداد مستقل عن أزرار الصفحات.
    function getHiddenModules() {
        try {
            const raw = localStorage.getItem('drawer_hidden_modules');
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            console.error('تعذر قراءة إعدادات القائمة الجانبية:', e);
            return [];
        }
    }

    // التحقق هل الزر يجب إخفاؤه داخل النافذة الجانبية أم لا
    function isItemHiddenInDrawer(item, hiddenModules) {
        if (!item) return false;
        if (item.hiddenInDrawer === true) return true;
        if (DRAWER_HIDDEN_IDS.includes(item.id)) return true;

        return hiddenModules.includes(item.id);
    }

    // تحميل ملف التنسيقات nav-drawer.css وأيقونات FontAwesome تلقائياً
    function injectStylesheets() {
        if (!document.querySelector('link[href*="nav-drawer.css"]')) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = 'nav-drawer.css';
            document.head.appendChild(link);
        }

        const hasFA = document.querySelector('link[href*="fontawesome"], link[href*="all.min.css"], link[href*="icons.css"]');
        if (!hasFA) {
            const faLink = document.createElement('link');
            faLink.rel = 'stylesheet';
            faLink.href = 'lib/fontawesome/css/all.min.css';
            document.head.appendChild(faLink);
        }
    }

    // أزرار شاشات السيستم المأخوذة من شاشة index
    // يمكنك إضافة (hiddenInDrawer: true) لأي عنصر لإخفائه من النافذة الجانبية
    const NAV_ITEMS = [
      
        {
            id: 'takeaway',
            name: 'نقطة البيع',
            icon: 'fa-solid fa-capsules',
            url: 'Index1.html',
            match: ['index1.html'],
            action: function () {
                if (isIndex1) {
                    if (typeof setOrderType === 'function') {
                        setOrderType('بيع مباشر');
                    }
                    toggleNavDrawer(false);
                } else {
                    localStorage.removeItem('selected_table');
                    localStorage.removeItem('isStaffOrder');
                    localStorage.removeItem('staffOrderName');
                    localStorage.removeItem('posDraftItems');
                    localStorage.removeItem('currentClientData');
                    localStorage.removeItem('editingInvoiceNumber');
                    window.location.href = 'Index1.html';
                }
            }
        },
        {
            id: 'dine_in',
            name: 'طلبات الصالة',
            icon: 'fa-solid fa-chair',
            url: 'hall_tables.html',
            match: ['hall_tables.html'],
            hiddenInDrawer: true
        },
        {
            id: 'staff_order',
            name: 'طلب موظفين',
            icon: 'fa-solid fa-users-cog',
            url: 'staff_selection.html',
            match: ['staff_selection.html'],
            hiddenInDrawer: true
        },
        {
            id: 'delivery',
            name: 'طلبات التوصيل',
            icon: 'fa-solid fa-truck-fast',
            url: 'delevary.html',
            match: [],
            action: function () {
                const deliveryModal = document.getElementById('deliveryModal');
                if (deliveryModal && typeof window.openDeliveryWindow === 'function') {
                    window.openDeliveryWindow();
                    return;
                }

                toggleNavDrawer(false);
                localStorage.removeItem('selected_table');
                localStorage.setItem('openDeliveryAfterNavigation', 'true');
                window.location.href = 'Index1.html';
            }
        },
        {
            id: 'online_orders',
            name: 'طلبات الصيدلية الواردة',
            icon: 'fa-solid fa-bell-concierge',
            url: 'cashier_orders.html',
            match: ['cashier_orders.html'],
            hiddenInDrawer: true
        },
        {
            id: 'delivery_monitor',
            name: 'متابعة توصيل الأدوية',
            icon: 'fa-solid fa-truck',
            url: 'delevary.html',
            match: ['delevary.html']
        },
        {
            id: 'invoice_monitor',
            name: 'مراقبة الفواتير',
            icon: 'fa-solid fa-file-invoice-dollar',
            url: 'invoice_monitor.html',
            match: ['invoice_monitor.html']
        },
        {
            id: 'expenses',
            name: 'إضافة المصاريف',
            icon: 'fa-solid fa-money-bill-wave',
            url: 'expenses.html',
            match: ['expenses.html']
        },
        {
            id: 'close_day',
            name: 'اغلاق اليوم',
            icon: 'fa-solid fa-lock',
            url: 'close_day.html',
            match: ['close_day.html']
        },
        {
            id: 'add_client',
            name: 'اضافة عميل',
            icon: 'fa-solid fa-user-plus',
            url: 'New_Customar.html',
            match: ['new_customar.html']
        },
        {
            id: 'driver_reports',
            name: 'تقارير المندوبين',
            icon: 'fa-solid fa-clipboard-list',
            url: 'driver_report.html',
            match: ['driver_report.html']
        },
        {
            id: 'purchase',
            name: 'المشتريات',
            icon: 'fa-solid fa-truck-loading',
            url: 'purchase_orders.html',
            match: ['purchase_orders.html']
        },
        {
            id: 'shift_handover',
            name: 'تسليم الوردية',
            icon: 'fa-solid fa-file-invoice',
            url: 'shift_handover.html',
            match: ['shift_handover.html']
        },
        {
            id: 'sales_stats',
            name: 'احصائيات المبيعات',
            icon: 'fa-solid fa-chart-line',
            url: 'sales_stats.html',
            match: ['sales_stats.html']
        },
        {
            id: 'products',
            name: 'الأدوية والأصناف',
            icon: 'fa-solid fa-capsules',
            url: 'add producr.html',
            match: ['add producr.html']
        },
        {
            id: 'inventory',
            name: 'المخزون والصلاحية',
            icon: 'fa-solid fa-boxes-stacked',
            url: 'inventory_management.html',
            match: ['inventory_management.html']
        },
        {
            id: 'expiry_alerts',
            name: 'شاشة التنبيهات',
            icon: 'fa-solid fa-bell',
            url: 'expiry_alerts.html',
            match: ['expiry_alerts.html']
        },
        {
            id: 'items_status',
            name: 'تفعيل/توقف',
            icon: 'fa-solid fa-toggle-on',
            url: 'items_status.html',
            match: ['items_status.html']
        },
        {
            id: 'admin_dashboard',
            name: 'مزيد',
            icon: 'fa-solid fa-sliders',
            url: 'admin_dashboard.html',
            match: ['admin_dashboard.html'],
            isMore: true,
            action: function () {
                window.location.href = 'admin_dashboard.html';
            }
        },
         {
            id: 'logout',
            name: 'تسجيل خروج',
            icon: 'fa-solid fa-right-from-bracket',
            url: 'login.html',
            match: ['login.html'],
            isMoree: true,
            action: function () {
                // إزالة أي مودال سابق قديم إن وجد لعدم تكرار العناصر
                const existingModal = document.getElementById('customLogoutModal');
                if (existingModal) existingModal.remove();

                // إنشاء هيكل النافذة المنبثقة ديناميكياً
                const modalOverlay = document.createElement('div');
                modalOverlay.id = 'customLogoutModal';
                modalOverlay.className = 'custom-modal-overlay';
                
                modalOverlay.innerHTML = `
                    <div class="custom-modal-box">
                        <div class="modal-icon">
                            <i class="fa-solid fa-right-from-bracket"></i>
                        </div>
                        <h3>تأكيد تسجيل الخروج</h3>
                        <p>هل أنت متأكد من رغبتك في تسجيل الخروج؟</p>
                        <div class="modal-buttons">
                            <button type="button" id="confirmLogoutBtn" class="btn-confirm">تسجيل الخروج</button>
                            <button type="button" id="cancelLogoutBtn" class="btn-cancel">إلغاء</button>
                        </div>
                    </div>
                `;

                document.body.appendChild(modalOverlay);

                // إظهار النافذة بتأثير الحركة (Transition)
                setTimeout(() => {
                    modalOverlay.classList.add('active');
                }, 10);

                // زر تأكيد الخروج
                document.getElementById('confirmLogoutBtn').onclick = function () {
                    window.location.href = 'login.html';
                };

                // زر الإلغاء لإخفاء وحذف النافذة
                document.getElementById('cancelLogoutBtn').onclick = function () {
                    modalOverlay.classList.remove('active');
                    setTimeout(() => modalOverlay.remove(), 300);
                };

                // إغلاق النافذة عند الضغط في المساحة المظلمة خارج الصندوق
                modalOverlay.onclick = function (e) {
                    if (e.target === modalOverlay) {
                        modalOverlay.classList.remove('active');
                        setTimeout(() => modalOverlay.remove(), 300);
                    }
                };
            }
        }
    ];

    // بناء واجهة القائمة
    function buildDrawerDOM() {
        if (document.getElementById('navDrawerContainer')) return;

        const hiddenModules = getHiddenModules();

        // 1. التعتيم (Backdrop)
        const backdrop = document.createElement('div');
        backdrop.id = 'navDrawerBackdrop';
        backdrop.className = 'nav-drawer-backdrop';
        const isMobile = isMobileNavigationViewport();
        if (isMobile) {
            backdrop.addEventListener('click', function () {
                toggleNavDrawer(false);
            });
        }
        document.body.appendChild(backdrop);

        // 2. حاوية الكارت (Drawer Container)
        document.body.classList.add('has-nav-drawer-open');
        const drawer = document.createElement('aside');
        drawer.id = 'navDrawerContainer';
        drawer.className = 'nav-drawer-container nav-drawer-right' + (isMobile ? '' : ' open');
        if (isMobile) drawer.setAttribute('aria-hidden', 'true');

        // الترويسة (شريط علوي بارتفاع 50 بكسل وزر تسجيل خروج)
        const header = document.createElement('div');
        

        drawer.appendChild(header);

        // أزرار التنقل داخل النافذة الجانبية
        const body = document.createElement('div');
        body.className = 'nav-drawer-body';

        NAV_ITEMS.forEach(item => {
            if (isItemHiddenInDrawer(item, hiddenModules)) {
                return;
            }

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'nav-drawer-item' + (item.isMore ? ' item-more' : '');
            if (item.url) {
                btn.dataset.navUrl = item.url;
            }

            const isActive = item.match && item.match.some(m => currentPath.endsWith(m) || currentPath.includes(m));
            if (isActive) {
                btn.classList.add('active');
            }

            btn.innerHTML = `
                <i class="${item.icon}"></i>
                <span>${item.name}</span>
            `;

            btn.onclick = function (e) {
                e.preventDefault();
                if (typeof item.action === 'function') {
                    item.action();
                } else if (item.url) {
                    window.location.href = item.url;
                }
            };

            body.appendChild(btn);
        });

        drawer.appendChild(body);
        document.body.appendChild(drawer);

        // على شاشة البيع، أظهر زر القائمة فقط على الموبايل.
        if (!document.getElementById('navDrawerFloatingBtn')) {
            const floatBtn = document.createElement('button');
            floatBtn.id = 'navDrawerFloatingBtn';
            floatBtn.type = 'button';
            floatBtn.className = 'nav-drawer-floating-btn';
            floatBtn.title = 'قائمة التنقل السريع';
            floatBtn.setAttribute('aria-label', 'قائمة التنقل السريع');
            floatBtn.setAttribute('aria-expanded', 'false');
            floatBtn.setAttribute('aria-controls', 'navDrawerContainer');
            floatBtn.innerHTML = '<i class="fa-solid fa-bars"></i>';

            const savedTop = localStorage.getItem('nav_drawer_btn_top');
            if (savedTop) {
                floatBtn.style.top = savedTop + 'px';
            }

            let isDragging = false;
            let startY = 0;
            let initialTop = 0;
            let hasMoved = false;

            const onPointerDown = function (e) {
                isDragging = true;
                hasMoved = false;
                startY = e.clientY || (e.touches && e.touches[0].clientY) || 0;
                initialTop = floatBtn.getBoundingClientRect().top;
            };

            const onPointerMove = function (e) {
                if (!isDragging) return;
                const clientY = e.clientY || (e.touches && e.touches[0].clientY) || 0;
                const deltaY = clientY - startY;
                if (Math.abs(deltaY) > 5) {
                    hasMoved = true;
                    let newTop = initialTop + deltaY;
                    newTop = Math.max(10, Math.min(window.innerHeight - 55, newTop));
                    floatBtn.style.top = newTop + 'px';
                }
            };

            const onPointerUp = function () {
                if (isDragging && hasMoved) {
                    localStorage.setItem('nav_drawer_btn_top', parseInt(floatBtn.style.top, 10));
                }
                isDragging = false;
            };

            floatBtn.addEventListener('mousedown', onPointerDown);
            window.addEventListener('mousemove', onPointerMove);
            window.addEventListener('mouseup', onPointerUp);

            floatBtn.addEventListener('touchstart', onPointerDown, { passive: true });
            window.addEventListener('touchmove', onPointerMove, { passive: true });
            window.addEventListener('touchend', onPointerUp);

            floatBtn.onclick = function (e) {
                if (hasMoved) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                toggleNavDrawer();
            };

            document.body.appendChild(floatBtn);
        }
    }

    window.rebuildDrawer = function () {
        const drawer = document.getElementById('navDrawerContainer');
        const backdrop = document.getElementById('navDrawerBackdrop');
        if (drawer) drawer.remove();
        if (backdrop) backdrop.remove();
        buildDrawerDOM();
    };

    // دالة الفتح والإغلاق
    window.toggleNavDrawer = function (forceState) {
        const drawer = document.getElementById('navDrawerContainer');
        const backdrop = document.getElementById('navDrawerBackdrop');
        if (!drawer || !backdrop) return;

        const isOpen = drawer.classList.contains('open');
        const shouldOpen = typeof forceState === 'boolean' ? forceState : !isOpen;

        if (shouldOpen) {
            drawer.classList.add('open');
            backdrop.classList.add('active');
        } else {
            drawer.classList.remove('open');
            backdrop.classList.remove('active');
        }

        if (isMobileNavigationViewport()) {
            const toggleButton = document.getElementById('navDrawerFloatingBtn');
            if (toggleButton) {
                toggleButton.setAttribute('aria-expanded', String(shouldOpen));
                toggleButton.innerHTML = shouldOpen
                    ? '<i class="fa-solid fa-xmark"></i>'
                    : '<i class="fa-solid fa-bars"></i>';
            }

            drawer.setAttribute('aria-hidden', String(!shouldOpen));
            document.body.classList.toggle('has-nav-drawer-open', shouldOpen);
        }
    };

    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
            toggleNavDrawer(false);
        }
    });

    document.addEventListener('DOMContentLoaded', function () {
        if (localStorage.getItem('openDeliveryAfterNavigation') !== 'true') return;
        const deliveryModal = document.getElementById('deliveryModal');
        if (!deliveryModal) return;

        if (typeof window.openDeliveryWindow === 'function') {
            localStorage.removeItem('openDeliveryAfterNavigation');
            window.openDeliveryWindow();
            return;
        }

        if (!isIndex1) return;
        localStorage.removeItem('openDeliveryAfterNavigation');
        console.error('تعذر فتح نافذة التوصيل: دالة البحث عن العميل غير متاحة.');
        window.alert('تعذر فتح نافذة التوصيل. أعد تحميل شاشة البيع وحاول مرة أخرى.');
    });

    function init() {
        injectStylesheets();
        buildDrawerDOM();
        if (!document.querySelector('script[data-touch-keyboard]')) {
            const keyboardScript = document.createElement('script');
            keyboardScript.src = 'touch-keyboard.js?v=focus-trigger-20261206';
            keyboardScript.dataset.touchKeyboard = 'true';
            document.head.appendChild(keyboardScript);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
