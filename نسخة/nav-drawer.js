/**
 * ========================================================
 * نظام القائمة الجانبية السريعة للتنقل (Navigation Drawer)
 * عرض 150 بكسل بطول الشاشة
 * - في شاشة Index1: تفتح من على الشمال عبر زر 3 شرط في مكان الآلة الحاسبة
 * - في باقي شاشات السيستم: تفتح من على اليمين بزر 3 شرط عائم
 * - زر شاشة الإدارة يظهر باسم "مزيد"
 * ========================================================
 */

(function () {
    if (window._navDrawerInitialized) return;
    window._navDrawerInitialized = true;

    // استخراج اسم الصفحة الحالية
    const currentPath = window.location.pathname.toLowerCase();
    const isIndex1 = currentPath.endsWith('index1.html') || currentPath.includes('index1.') || currentPath.includes('index12.') || currentPath.includes('index13.');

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
    const NAV_ITEMS = [
       
        {
            id: 'takeaway',
            name: 'تيك اواي',
            icon: 'fa-solid fa-utensils',
            url: 'Index1.html',
            match: ['index1.html'],
            action: function () {
                if (isIndex1) {
                    if (typeof setOrderType === 'function') {
                        setOrderType('تيك اواي');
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
            match: ['hall_tables.html']
        },
        {
            id: 'staff_order',
            name: 'طلب موظفين',
            icon: 'fa-solid fa-users-cog',
            url: 'staff_selection.html',
            match: ['staff_selection.html']
        },
       
        {
            id: 'online_orders',
            name: 'الطلبات الواردة',
            icon: 'fa-solid fa-bell-concierge',
            url: 'cashier_orders.html',
            match: ['cashier_orders.html']
        },
        {
            id: 'delivery_monitor',
            name: 'متابعة التوصيل',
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
            id: 'driver_reports',
            name: 'تقارير السائقين',
            icon: 'fa-solid fa-clipboard-list',
            url: 'driver_report.html',
            match: ['driver_report.html']
        },
       
        {
            id: 'admin_dashboard',
            name: 'مزيد', // شاشة الإدارة مطلوبة باسم "مزيد"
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

        // 1. التعتيم (Backdrop) - إذا كنت تريد إخفاء التعتيم لكي تبقى الشاشة تفاعلية، أزل كلاس active أو استغنِ عن الـ backdrop
        const backdrop = document.createElement('div');
        backdrop.id = 'navDrawerBackdrop';
        backdrop.className = 'nav-drawer-backdrop'; // لا نضيف active هنا لكي تبقى الشاشة خلفها قابلة للنقر والعمل
        document.body.appendChild(backdrop);

        // 2. حاوية الكارت (Drawer Container) - مفتوحة وثابتة دائماً
        if (isIndex1) {
            document.body.classList.add('is-sales-screen');
        } else {
            document.body.classList.add('has-nav-drawer-layout');
        }
        document.body.classList.add('has-nav-drawer-open');
        const drawer = document.createElement('aside');
        drawer.id = 'navDrawerContainer';
        drawer.className = 'nav-drawer-container nav-drawer-right open'; // أضفنا open هنا لتظل ثابتة

        // ... باقي الأكواد الخاصة بالأزرار والعناصر ...
        // الترويسة
        const header = document.createElement('div');
       
        
        drawer.appendChild(header);

        // أزرار التنقل
        const body = document.createElement('div');
        body.className = 'nav-drawer-body';

        NAV_ITEMS.forEach(item => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'nav-drawer-item' + (item.isMore ? ' item-more' : '') + (item.isMoree ? ' item-moree' : '');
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

        // 3. في باقي الشاشات: إضافة زر الـ 3 شرط العائم على اليمين
        if (!isIndex1 && !document.getElementById('navDrawerFloatingBtn')) {
            const floatBtn = document.createElement('button');
            floatBtn.id = 'navDrawerFloatingBtn';
            floatBtn.type = 'button';
            floatBtn.className = 'nav-drawer-floating-btn';
            floatBtn.title = 'قائمة التنقل السريع';
            floatBtn.innerHTML = '<i class="fa-solid fa-bars"></i>';

            // استعادة موضع الزر إذا تم تحريكه سابقاً
            const savedTop = localStorage.getItem('nav_drawer_btn_top');
            if (savedTop) {
                floatBtn.style.top = savedTop + 'px';
            }

            // ميزة السحب الخفيف (Drag) للزر العائم حتى لا يحجب أي عنصر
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

    // دالة الفتح والإغلاق
    window.toggleNavDrawer = function (forceState) {
        const drawer = document.getElementById('navDrawerContainer');
        const backdrop = document.getElementById('navDrawerBackdrop');
        if (!drawer || !backdrop) return;

        const isOpen = drawer.classList.contains('open');
        const shouldOpen = typeof forceState === 'boolean' ? forceState : !isOpen;

        if (shouldOpen) {
            drawer.classList.add('open');
            if (backdrop) backdrop.classList.add('active');
            if (!isIndex1) {
                document.body.classList.add('has-nav-drawer-layout');
            }
        } else {
            drawer.classList.remove('open');
            if (backdrop) backdrop.classList.remove('active');
            if (!isIndex1) {
                document.body.classList.remove('has-nav-drawer-layout');
            }
        }
    };

    // إغلاق بمفتاح Escape
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
            toggleNavDrawer(false);
        }
    });

    // تشغيل عند تحميل الصفحة
    function init() {
        injectStylesheets();
        buildDrawerDOM();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
