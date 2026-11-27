/**
 * ========================================================
 * نظام القائمة الجانبية السريعة للتنقل (Navigation Drawer)
 * عرض 150 بكسل بطول الشاشة
 * - في شاشة Index1: تظهر من اليمين، وتُفتح وتُغلق من الزر العائم على الهاتف
 * - في باقي شاشات السيستم: تظهر من اليمين بزر 3 شرط عائم
 * - زر شاشة الإدارة يظهر باسم "مزيد"
 * ========================================================
 */

(function () {
    if (window._navDrawerInitialized) return;
    window._navDrawerInitialized = true;

    // استخراج اسم الصفحة الحالية
    const currentPath = window.location.pathname.toLowerCase();
    const isIndex1 = currentPath.endsWith('index1.html') || currentPath.includes('index1.') || currentPath.includes('index12.') || currentPath.includes('index13.');

    if (typeof window.guardInvoiceEditNavigation !== 'function') {
        window.guardInvoiceEditNavigation = function () {
            if (!localStorage.getItem('editingInvoiceNumber')) return true;

            const message = 'يجب الضغط على «تحديث الفاتورة» قبل مغادرة شاشة تعديل الفاتورة.';
            if (typeof window.showPremiumAlert === 'function') {
                window.showPremiumAlert(message, 'warning');
            } else {
                window.alert(message);
            }
            return false;
        };
    }

    function monitorIncomingOrderSound() {
        if (currentPath.endsWith('cashier_orders.html')) return;

        const apiOrigin = window.POS_API_ORIGIN ||
            (window.location.protocol === 'file:' ? 'http://localhost:3001' : window.location.origin);
        const audio = new Audio(new URL('mp3.mp3', document.baseURI).href);
        audio.loop = true;
        audio.preload = 'auto';

        let initialized = false;
        let pendingOrderIds = new Set();
        let audioUnavailable = false;
        let playbackBlocked = false;
        let audioUnlocked = false;
        let isRefreshing = false;
        let lastFetchWarningAt = 0;
        let soundEnabled = localStorage.getItem('incomingOrderSoundEnabled') !== 'false';

        audio.addEventListener('error', function () {
            if (audioUnavailable) return;
            audioUnavailable = true;
            console.warn('ملف جرس الطلبات mp3.mp3 غير موجود أو تعذر تحميله.');
        });

        function readLocalPendingOrders() {
            const localOrders = [];
            ['offline_online_orders'].forEach(function (key) {
                try {
                    const orders = JSON.parse(localStorage.getItem(key) || '[]');
                    if (!Array.isArray(orders)) return;
                    orders.forEach(function (order) {
                        if (order && order.status !== 'accepted' && order.status !== 'rejected') {
                            localOrders.push(order);
                        }
                    });
                } catch (error) {
                    console.warn(`تعذر قراءة الطلبات المحلية من ${key}:`, error);
                }
            });
            return localOrders;
        }

        function getOrderId(order) {
            const id = order && (order.id ?? order.order_number ?? order.orderNumber ?? order.number);
            return id === undefined || id === null || id === '' ? null : String(id);
        }

        async function refreshPendingOrders() {
            if (isRefreshing) return;
            isRefreshing = true;
            let serverOrders = [];
            let serverSoundPreference = null;
            const controller = new AbortController();
            const timeoutId = setTimeout(function () { controller.abort(); }, 3000);
            try {
                const [ordersResponse, preferenceResponse] = await Promise.all([
                    fetch(`${apiOrigin}/api/online_orders?status=pending`, { signal: controller.signal })
                        .catch(function (error) { return { error: error }; }),
                    fetch(`${apiOrigin}/api/settings/incomingOrderSoundEnabled`, { signal: controller.signal })
                        .catch(function (error) { return { error: error }; })
                ]);

                if (ordersResponse.error) throw ordersResponse.error;
                if (!ordersResponse.ok) throw new Error(`طلبات الواردة: HTTP ${ordersResponse.status}`);
                const result = await ordersResponse.json();
                serverOrders = Array.isArray(result) ? result : [];
                lastFetchWarningAt = 0;

                if (preferenceResponse.error) throw preferenceResponse.error;
                if (preferenceResponse.ok) {
                    const preference = await preferenceResponse.json();
                    if (preference && (preference.value === 'true' || preference.value === 'false')) {
                        serverSoundPreference = preference.value === 'true';
                    }
                } else {
                    throw new Error(`إعداد الصوت: HTTP ${preferenceResponse.status}`);
                }
            } catch (error) {
                if (Date.now() - lastFetchWarningAt > 30000) {
                    console.warn('تعذر تحديث الطلبات الواردة للتنبيه:', error);
                    lastFetchWarningAt = Date.now();
                }
            } finally {
                clearTimeout(timeoutId);
                isRefreshing = false;
            }

            const orders = [...serverOrders, ...readLocalPendingOrders()];
            const nextPendingIds = new Set(orders.map(getOrderId).filter(Boolean));
            const hasNewOrder = initialized &&
                [...nextPendingIds].some(function (id) { return !pendingOrderIds.has(id); });
            pendingOrderIds = nextPendingIds;

            if (serverSoundPreference !== null) {
                soundEnabled = serverSoundPreference;
                localStorage.setItem('incomingOrderSoundEnabled', String(soundEnabled));
            } else {
                soundEnabled = localStorage.getItem('incomingOrderSoundEnabled') !== 'false';
            }
            audio.muted = !soundEnabled;
            if (pendingOrderIds.size > 0 && soundEnabled && !audioUnavailable) {
                if (!playbackBlocked && (!initialized || hasNewOrder || audio.paused)) {
                    audio.muted = false;
                    audio.currentTime = 0;
                    audio.play().then(function () {
                        audioUnlocked = true;
                        playbackBlocked = false;
                    }).catch(function (error) {
                        playbackBlocked = true;
                        console.warn('تعذر تشغيل ملف جرس الطلبات mp3.mp3:', error);
                    });
                }
            } else {
                audio.pause();
                audio.currentTime = 0;
            }
            initialized = true;
        }

        function unlockAudioFromGesture() {
            playbackBlocked = false;
            if (audioUnlocked) {
                if (pendingOrderIds.size > 0 && soundEnabled && audio.paused) {
                    audio.muted = false;
                    audio.currentTime = 0;
                    audio.play().then(function () {
                        playbackBlocked = false;
                    }).catch(function (error) {
                        playbackBlocked = true;
                        console.warn('تعذر تشغيل ملف جرس الطلبات mp3.mp3:', error);
                    });
                }
                return;
            }

            audio.muted = true;
            audio.currentTime = 0;
            audio.play().then(function () {
                audioUnlocked = true;
                if (pendingOrderIds.size > 0 && soundEnabled) {
                    audio.muted = false;
                } else {
                    audio.pause();
                    audio.currentTime = 0;
                    audio.muted = !soundEnabled;
                }
            }).catch(function (error) {
                audio.muted = !soundEnabled;
                if (pendingOrderIds.size > 0 && soundEnabled) {
                    playbackBlocked = true;
                    console.warn('تعذر تهيئة ملف جرس الطلبات mp3.mp3:', error);
                }
            });
        }

        document.addEventListener('pointerdown', function () {
            unlockAudioFromGesture();
        });
        document.addEventListener('keydown', unlockAudioFromGesture);

        window.addEventListener('storage', function (event) {
            if (['offline_online_orders', 'offline_online_order_ping'].includes(event.key)) {
                refreshPendingOrders();
            } else if (event.key === 'incomingOrderSoundEnabled' && event.newValue === 'false') {
                soundEnabled = false;
                audio.muted = true;
                audio.pause();
                audio.currentTime = 0;
            } else if (event.key === 'incomingOrderSoundEnabled' && event.newValue === 'true') {
                soundEnabled = true;
                audio.muted = false;
                refreshPendingOrders();
            }
        });
        window.addEventListener('focus', refreshPendingOrders);
        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) refreshPendingOrders();
        });

        setInterval(refreshPendingOrders, 2500);
        refreshPendingOrders();
    }

    monitorIncomingOrderSound();

    if (!isIndex1) {
        window.addEventListener('beforeunload', function (event) {
            const editingNumber = localStorage.getItem('editingInvoiceNumber');
            if (sessionStorage.getItem('isNavigatingInternal') === 'true' ||
                !editingNumber ||
                sessionStorage.getItem('invoiceEditHallSelection') === editingNumber ||
                sessionStorage.getItem('invoiceEditSelectedTableFor') === editingNumber) return;

            event.preventDefault();
            event.returnValue = '';
        });
    }

    document.addEventListener('click', function (event) {
        if (!(event.target instanceof Element)) return;

        const navigationControl = event.target.closest('a, .nav-drawer-item');
        if (!navigationControl || typeof window.guardInvoiceEditNavigation !== 'function') return;

        const target = navigationControl.classList.contains('nav-drawer-item')
            ? navigationControl.dataset.navUrl
            : navigationControl.getAttribute('href');
        const targetPath = (target || '').split('?')[0].toLowerCase();
        const currentPage = currentPath.split('/').pop();
        if (targetPath && targetPath.split('/').pop() === currentPage) return;

        if (!window.guardInvoiceEditNavigation()) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    }, true);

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
        drawer.className = 'nav-drawer-container nav-drawer-right open';
        if (window.matchMedia('(max-width: 768px)').matches) {
            drawer.classList.remove('open');
        }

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
                const targetPath = (item.url || '').split('?')[0].toLowerCase();
                const currentPage = currentPath.split('/').pop();
                const staysOnCurrentPage = targetPath && targetPath.split('/').pop() === currentPage;
                if (!staysOnCurrentPage && typeof window.guardInvoiceEditNavigation === 'function' &&
                    !window.guardInvoiceEditNavigation()) {
                    return;
                }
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
        backdrop.addEventListener('click', function () {
            window.toggleNavDrawer(false);
        });

        // 3. إضافة زر الـ 3 شرط العائم للتحكم في القائمة
        if (!document.getElementById('navDrawerFloatingBtn')) {
            const floatBtn = document.createElement('button');
            floatBtn.id = 'navDrawerFloatingBtn';
            floatBtn.type = 'button';
            floatBtn.className = 'nav-drawer-floating-btn';
            floatBtn.title = 'قائمة التنقل السريع';
            floatBtn.setAttribute('aria-label', 'إظهار قائمة الصفحات');
            floatBtn.setAttribute('aria-controls', 'navDrawerContainer');
            floatBtn.setAttribute('aria-expanded', drawer.classList.contains('open') ? 'true' : 'false');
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

        const toggleButton = document.getElementById('navDrawerFloatingBtn');
        if (toggleButton) {
            toggleButton.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
            if (window.matchMedia('(max-width: 768px)').matches) {
                toggleButton.setAttribute('aria-label', shouldOpen ? 'إخفاء قائمة الصفحات' : 'إظهار قائمة الصفحات');
                toggleButton.title = shouldOpen ? 'إخفاء قائمة الصفحات' : 'إظهار قائمة الصفحات';
                const icon = toggleButton.querySelector('i');
                if (icon) icon.className = shouldOpen ? 'fa-solid fa-xmark' : 'fa-solid fa-bars';
            }
        }
    };

    let wasMobileViewport = window.matchMedia('(max-width: 768px)').matches;
    window.addEventListener('resize', function () {
        const isMobileViewport = window.matchMedia('(max-width: 768px)').matches;
        if (isMobileViewport === wasMobileViewport) return;
        wasMobileViewport = isMobileViewport;

        const drawer = document.getElementById('navDrawerContainer');
        const backdrop = document.getElementById('navDrawerBackdrop');
        if (!drawer) return;

        const shouldOpen = !isMobileViewport;
        window.toggleNavDrawer(shouldOpen);
        if (backdrop) backdrop.classList.remove('active');
    });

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
