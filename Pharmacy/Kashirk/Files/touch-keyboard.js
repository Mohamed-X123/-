(function () {
    if (window._touchKeyboardInitialized) return;
    window._touchKeyboardInitialized = true;

    const editableSelector = [
        'textarea:not([disabled]):not([readonly])',
        '[contenteditable]:not([contenteditable="false"])',
        'input:not([disabled]):not([readonly]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="image"]):not([type="hidden"]):not([type="color"])'
    ].join(',');
    const layouts = {
        ar: [
            ['١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩', '٠', '-'],
            ['ض', 'ص', 'ث', 'ق', 'ف', 'غ', 'ع', 'ه', 'خ', 'ح', 'ج', 'د'],
            ['ش', 'س', 'ي', 'ب', 'ل', 'ا', 'ت', 'ن', 'م', 'ك', 'ط', 'ذ'],
            ['ئ', 'ء', 'ؤ', 'ر', 'لا', 'ى', 'ة', 'و', 'ز', 'ظ', 'إ', 'أ']
        ],
        en: [
            ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-'],
            ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '[', ']'],
            ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', "'", '\\'],
            ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '/', '?', '!']
        ]
    };

    let activeField = null;
    let isArabic = true;
    let isShift = false;

    function injectStyles() {
        if (document.getElementById('touchKeyboardStyles')) return;
        const style = document.createElement('style');
        style.id = 'touchKeyboardStyles';
        style.textContent = `
            .touch-keyboard-toggle, .keyboard-toggle, .ghost-kbd-trigger {
                position: fixed !important;
                left: 14px !important;
                bottom: calc(14px + env(safe-area-inset-bottom, 0px)) !important;
                top: auto !important;
                z-index: 2147483647 !important;
                display: none !important;
                align-items: center !important;
                justify-content: center !important;
                gap: 0 !important;
                width: 42px !important;
                min-width: 42px !important;
                max-width: 42px !important;
                height: 42px !important;
                min-height: 42px !important;
                padding: 0 !important;
                border: 1px solid rgba(255,255,255,.25) !important;
                border-radius: 50% !important;
                background: #2563eb !important;
                color: #fff !important;
                box-shadow: 0 3px 12px rgba(15,23,42,.35) !important;
                font: 700 12px 'Cairo', sans-serif !important;
                opacity: 1 !important;
                cursor: grab !important;
                touch-action: none !important;
                -webkit-tap-highlight-color: transparent;
            }
            html.keyboard-input-active .touch-keyboard-toggle,
            html.keyboard-input-active .keyboard-toggle,
            html.keyboard-input-active .ghost-kbd-trigger {
                display: inline-flex !important;
            }
            html.keyboard-open .touch-keyboard-toggle,
            html.keyboard-open .keyboard-toggle,
            html.keyboard-open .ghost-kbd-trigger {
                display: none !important;
            }
            .touch-keyboard-toggle:focus-visible,
            .keyboard-toggle:focus-visible,
            .ghost-kbd-trigger:focus-visible {
                outline: 3px solid #facc15 !important;
                outline-offset: 3px !important;
            }
            .touch-keyboard-toggle.is-dragging,
            .keyboard-toggle.is-dragging,
            .ghost-kbd-trigger.is-dragging {
                cursor: grabbing !important;
                user-select: none !important;
            }
            .touch-keyboard-toggle i,
            .keyboard-toggle i,
            .ghost-kbd-trigger i {
                color: currentColor !important;
                opacity: 1 !important;
                font-size: 1rem !important;
            }
            .touch-keyboard-toggle span,
            .keyboard-toggle span,
            .ghost-kbd-trigger span {
                display: none !important;
            }
            #touchKeyboardPanel {
                position: fixed;
                z-index: 2147483646;
                left: 50%;
                right: auto;
                top: auto;
                bottom: 16px;
                display: none;
                width: min(620px, calc(100vw - 24px));
                max-height: min(42dvh, 310px);
                overflow-y: auto;
                padding: 8px;
                box-sizing: border-box;
                direction: ltr;
                transform: translateX(-50%);
                background: rgba(15,23,42,.96);
                border: 1px solid rgba(255,255,255,.16);
                border-radius: 14px;
                box-shadow: 0 12px 40px rgba(0,0,0,.5);
                color: white;
                font-family: 'Cairo', sans-serif;
                overscroll-behavior: contain;
            }
            #fullKeyboardModal {
                position: fixed !important;
                z-index: 2147483646 !important;
                left: 50% !important;
                right: auto !important;
                top: auto !important;
                bottom: 16px !important;
                width: min(620px, calc(100vw - 24px)) !important;
                max-width: none !important;
                max-height: min(42dvh, 310px) !important;
                overflow-y: auto !important;
                padding: 8px !important;
                border: 1px solid rgba(255,255,255,.16) !important;
                border-radius: 14px !important;
                box-sizing: border-box !important;
                transform: translateX(-50%) !important;
            }
            #fullKeyboardModal .kbd-header,
            #touchKeyboardPanel .touch-kbd-header {
                min-height: 28px;
                margin-bottom: 5px;
                padding: 0 3px 4px;
                border-bottom: 1px solid rgba(255,255,255,.12);
                cursor: grab;
                touch-action: none;
                user-select: none;
            }
            #fullKeyboardModal .kbd-header.is-dragging,
            #touchKeyboardPanel .touch-kbd-header.is-dragging {
                cursor: grabbing;
            }
            #fullKeyboardModal .kbd-title {
                font-size: .85rem !important;
            }
            #fullKeyboardModal .kbd-close {
                padding: 3px 8px !important;
                font-size: .75rem !important;
            }
            #fullKeyboardModal .kbd-row,
            #touchKeyboardPanel .touch-kbd-row {
                gap: 3px;
                margin-bottom: 4px;
            }
            #fullKeyboardModal .kbd-key {
                flex: 1 1 0 !important;
                max-width: none !important;
                min-width: 0 !important;
                height: clamp(27px, 4.2vh, 36px) !important;
                padding: 0 2px !important;
                border-radius: 6px !important;
                font-size: clamp(12px, 1.8vh, 16px) !important;
            }
            #fullKeyboardModal .kbd-key.wide {
                flex: 0 1 70px !important;
                font-size: 11px !important;
            }
            #fullKeyboardModal .kbd-key.space {
                flex: 2 1 120px !important;
            }
            #touchKeyboardPanel .touch-kbd-header,
            #touchKeyboardPanel .touch-kbd-row {
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 5px;
                margin-bottom: 6px;
            }
            #touchKeyboardPanel .touch-kbd-header {
                justify-content: space-between;
                padding: 0 4px 4px;
                font-weight: 700;
            }
            #touchKeyboardPanel button {
                flex: 1 1 0;
                min-width: 0;
                min-height: clamp(27px, 4.2vh, 36px);
                padding: 1px 2px;
                border: 1px solid rgba(255,255,255,.14);
                border-radius: 6px;
                background: rgba(255,255,255,.1);
                color: white;
                font: 600 clamp(12px, 1.8vh, 16px) 'Cairo', sans-serif;
                touch-action: manipulation;
            }
            #touchKeyboardPanel .touch-kbd-wide { flex: 0 1 70px; font-size: 11px; }
            #touchKeyboardPanel .touch-kbd-space { flex: 2 1 120px; }
            #touchKeyboardPanel .touch-kbd-close { background: #dc2626; }
            #touchKeyboardPanel .touch-kbd-enter { background: #16a34a; }
            @media (max-width: 480px) {
                #touchKeyboardPanel .touch-kbd-row { gap: 3px; margin-bottom: 4px; }
            }
        `;
        document.head.appendChild(style);
    }

    function isEditable(element) {
        return element instanceof Element && element.matches(editableSelector) &&
            !element.closest('[inert]') &&
            element.getAttribute('aria-disabled') !== 'true' &&
            element.getAttribute('contenteditable') !== 'false';
    }

    function getExistingButton() {
        return document.querySelector('.keyboard-toggle, .ghost-kbd-trigger');
    }

    function getExistingKeyboard() {
        return document.getElementById('fullKeyboardModal');
    }

    function attachKeyboardDrag(panel) {
        if (panel.dataset.dragReady === 'true') return;
        const header = panel.querySelector('.kbd-header, .touch-kbd-header');
        if (!header) return;
        panel.dataset.dragReady = 'true';
        header.title = 'اسحب هذا الشريط لتحريك لوحة المفاتيح';
        let dragStart = null;

        try {
            const savedPosition = JSON.parse(localStorage.getItem('touch_keyboard_panel_position') || 'null');
            if (savedPosition && Number.isFinite(savedPosition.left) && Number.isFinite(savedPosition.top)) {
                panel.style.setProperty('left', `${Math.max(4, Math.min(savedPosition.left, window.innerWidth - panel.offsetWidth - 4))}px`, 'important');
                panel.style.setProperty('top', `${Math.max(4, Math.min(savedPosition.top, window.innerHeight - panel.offsetHeight - 4))}px`, 'important');
                panel.style.setProperty('right', 'auto', 'important');
                panel.style.setProperty('bottom', 'auto', 'important');
                panel.style.setProperty('transform', 'none', 'important');
            }
        } catch (error) {
            console.warn('تعذر استعادة مكان نافذة لوحة المفاتيح:', error);
        }

        header.addEventListener('pointerdown', event => {
            if (event.target.closest('button') || (event.button !== undefined && event.button !== 0)) return;
            const rect = panel.getBoundingClientRect();
            dragStart = {
                pointerId: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                left: rect.left,
                top: rect.top
            };
            if (event.isTrusted) header.setPointerCapture(event.pointerId);
            header.classList.add('is-dragging');
            event.preventDefault();
        });

        header.addEventListener('pointermove', event => {
            if (!dragStart || event.pointerId !== dragStart.pointerId) return;
            const dx = event.clientX - dragStart.x;
            const dy = event.clientY - dragStart.y;
            const left = Math.max(4, Math.min(dragStart.left + dx, window.innerWidth - panel.offsetWidth - 4));
            const top = Math.max(4, Math.min(dragStart.top + dy, window.innerHeight - panel.offsetHeight - 4));
            panel.style.setProperty('left', `${left}px`, 'important');
            panel.style.setProperty('top', `${top}px`, 'important');
            panel.style.setProperty('right', 'auto', 'important');
            panel.style.setProperty('bottom', 'auto', 'important');
            panel.style.setProperty('transform', 'none', 'important');
        });

        const stopDragging = event => {
            if (!dragStart || event.pointerId !== dragStart.pointerId) return;
            const rect = panel.getBoundingClientRect();
            try {
                localStorage.setItem('touch_keyboard_panel_position', JSON.stringify({
                    left: Math.round(rect.left),
                    top: Math.round(rect.top)
                }));
            } catch (error) {
                console.warn('تعذر حفظ مكان نافذة لوحة المفاتيح:', error);
            }
            dragStart = null;
            header.classList.remove('is-dragging');
        };
        header.addEventListener('pointerup', stopDragging);
        header.addEventListener('pointercancel', () => {
            dragStart = null;
            header.classList.remove('is-dragging');
        });
    }

    function portalKeyboard(panel) {
        if (panel.parentElement !== document.documentElement) {
            document.documentElement.appendChild(panel);
        }
        attachKeyboardDrag(panel);
    }

    function setExpanded(expanded) {
        document.body.classList.toggle('keyboard-open', expanded);
        document.documentElement.classList.toggle('keyboard-open', expanded);
        const button = getExistingButton() || document.querySelector('.touch-keyboard-toggle');
        if (button) button.setAttribute('aria-expanded', String(expanded));
    }

    function isExistingKeyboardOpen() {
        const keyboard = getExistingKeyboard();
        return keyboard && getComputedStyle(keyboard).display !== 'none';
    }

    function closeKeyboard() {
        if (getExistingKeyboard()) {
            if (isExistingKeyboardOpen() && typeof window.toggleFullKeyboard === 'function') {
                window.toggleFullKeyboard();
            } else if (isExistingKeyboardOpen()) {
                getExistingKeyboard().style.display = 'none';
            }
        } else {
            const panel = document.getElementById('touchKeyboardPanel');
            if (panel) panel.style.display = 'none';
        }
        setExpanded(false);
    }

    function dispatchInputEvents(field) {
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function pressKey(value) {
        if (!isEditable(activeField) || activeField.disabled || activeField.readOnly) return;
        const field = activeField;

        if (field.isContentEditable) {
            field.focus();
            document.execCommand(value === 'BACKSPACE' ? 'delete' : 'insertText', false, value === 'BACKSPACE' ? undefined : value);
            field.dispatchEvent(new Event('input', { bubbles: true }));
            return;
        }

        if (value === 'ENTER') {
            field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
            field.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
            return;
        }

        const currentValue = field.value || '';
        const canSelect = field instanceof HTMLTextAreaElement ||
            ['text', 'search', 'tel', 'url', 'email', 'password'].includes(field.type);
        const start = canSelect && Number.isInteger(field.selectionStart) ? field.selectionStart : currentValue.length;
        const end = canSelect && Number.isInteger(field.selectionEnd) ? field.selectionEnd : start;

        if (canSelect) {
            const replaceStart = value === 'BACKSPACE' && start === end ? Math.max(0, start - 1) : start;
            field.setRangeText(value === 'BACKSPACE' ? '' : value, replaceStart, end, 'end');
        } else if (value === 'BACKSPACE') {
            field.value = currentValue.slice(0, -1);
        } else {
            const char = field.type === 'number' ? value.replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))) : value;
            field.value = currentValue + char;
        }
        dispatchInputEvents(field);
    }

    function renderKeyboard(container) {
        container.replaceChildren();
        const currentLayout = isArabic ? layouts.ar : layouts.en;
        currentLayout.forEach((row, rowIndex) => {
            const rowElement = document.createElement('div');
            rowElement.className = 'touch-kbd-row';
            if (!isArabic && rowIndex === 3) {
                const shift = document.createElement('button');
                shift.type = 'button';
                shift.className = 'touch-kbd-wide';
                shift.textContent = isShift ? 'Shift ✓' : 'Shift';
                shift.addEventListener('click', () => {
                    isShift = !isShift;
                    renderKeyboard(container);
                });
                rowElement.appendChild(shift);
            }
            row.forEach(char => {
                const key = document.createElement('button');
                key.type = 'button';
                key.textContent = !isArabic && isShift ? char.toUpperCase() : char;
                key.addEventListener('click', () => pressKey(key.textContent));
                rowElement.appendChild(key);
            });
            if (rowIndex === 0) {
                const backspace = document.createElement('button');
                backspace.type = 'button';
                backspace.className = 'touch-kbd-wide';
                backspace.textContent = '⌫';
                backspace.addEventListener('click', () => pressKey('BACKSPACE'));
                rowElement.appendChild(backspace);
            }
            container.appendChild(rowElement);
        });

        const bottomRow = document.createElement('div');
        bottomRow.className = 'touch-kbd-row';
        const lang = document.createElement('button');
        lang.type = 'button';
        lang.className = 'touch-kbd-wide';
        lang.textContent = isArabic ? 'English' : 'العربية';
        lang.addEventListener('click', () => {
            isArabic = !isArabic;
            renderKeyboard(container);
        });
        const space = document.createElement('button');
        space.type = 'button';
        space.className = 'touch-kbd-space';
        space.textContent = 'Space';
        space.addEventListener('click', () => pressKey(' '));
        const enter = document.createElement('button');
        enter.type = 'button';
        enter.className = 'touch-kbd-wide touch-kbd-enter';
        enter.textContent = 'Enter';
        enter.addEventListener('click', () => pressKey('ENTER'));
        bottomRow.append(lang, space, enter);
        container.appendChild(bottomRow);
    }

    function createKeyboard() {
        const panel = document.createElement('section');
        panel.id = 'touchKeyboardPanel';
        panel.setAttribute('aria-label', 'لوحة المفاتيح');
        const header = document.createElement('div');
        header.className = 'touch-kbd-header';
        const title = document.createElement('span');
        title.textContent = 'لوحة المفاتيح';
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'touch-kbd-wide touch-kbd-close';
        close.textContent = 'إغلاق ✕';
        close.addEventListener('click', closeKeyboard);
        header.append(title, close);
        const keys = document.createElement('div');
        keys.id = 'touchKeyboardKeys';
        panel.append(header, keys);
        document.documentElement.appendChild(panel);
        attachKeyboardDrag(panel);
        return panel;
    }

    function openKeyboard() {
        if (!isEditable(activeField)) return;
        const existingKeyboard = getExistingKeyboard();
        if (existingKeyboard) {
            portalKeyboard(existingKeyboard);
            if (!isExistingKeyboardOpen() && typeof window.toggleFullKeyboard === 'function') {
                window.toggleFullKeyboard();
            } else if (!isExistingKeyboardOpen()) {
                existingKeyboard.style.display = 'block';
            }
        } else {
            const panel = document.getElementById('touchKeyboardPanel') || createKeyboard();
            portalKeyboard(panel);
            panel.style.display = 'block';
            renderKeyboard(document.getElementById('touchKeyboardKeys'));
        }
        setExpanded(true);
    }

    function init() {
        injectStyles();
        let button = getExistingButton();
        if (!button) {
            button = document.createElement('button');
            button.type = 'button';
            button.className = 'touch-keyboard-toggle';
            button.setAttribute('aria-label', 'فتح لوحة المفاتيح');
            button.setAttribute('aria-expanded', 'false');
            button.innerHTML = '<i class="fa-solid fa-keyboard" aria-hidden="true"></i><span>لوحة المفاتيح</span>';
            document.body.appendChild(button);
            button.addEventListener('click', openKeyboard);
        } else {
            if (!button.getAttribute('aria-label')) button.setAttribute('aria-label', 'فتح لوحة المفاتيح');
            if (!button.hasAttribute('aria-expanded')) button.setAttribute('aria-expanded', 'false');
        }
        if (button.parentElement !== document.documentElement) {
            document.documentElement.appendChild(button);
        }
        const existingKeyboard = getExistingKeyboard();
        if (existingKeyboard) portalKeyboard(existingKeyboard);
        button.title = 'اسحب لتحريك زر الكيبورد، واضغط لفتحه';
        let dragStart = null;
        let suppressNextToggle = false;

        try {
            const savedPosition = JSON.parse(localStorage.getItem('touch_keyboard_button_position') || 'null');
            if (savedPosition && Number.isFinite(savedPosition.left) && Number.isFinite(savedPosition.top)) {
                button.style.setProperty('left', `${Math.max(4, Math.min(savedPosition.left, window.innerWidth - 46))}px`, 'important');
                button.style.setProperty('top', `${Math.max(4, Math.min(savedPosition.top, window.innerHeight - 46))}px`, 'important');
                button.style.setProperty('right', 'auto', 'important');
                button.style.setProperty('bottom', 'auto', 'important');
            }
        } catch (error) {
            console.warn('تعذر استعادة مكان زر لوحة المفاتيح:', error);
        }

        button.addEventListener('pointerdown', event => {
            if (event.button !== undefined && event.button !== 0) return;
            const rect = button.getBoundingClientRect();
            dragStart = {
                pointerId: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                left: rect.left,
                top: rect.top,
                moved: false
            };
            if (event.isTrusted) button.setPointerCapture(event.pointerId);
            event.preventDefault();
        });

        button.addEventListener('pointermove', event => {
            if (!dragStart || event.pointerId !== dragStart.pointerId) return;
            const dx = event.clientX - dragStart.x;
            const dy = event.clientY - dragStart.y;
            if (!dragStart.moved && Math.hypot(dx, dy) < 6) return;
            dragStart.moved = true;
            button.classList.add('is-dragging');
            button.style.setProperty('left', `${Math.max(4, Math.min(dragStart.left + dx, window.innerWidth - button.offsetWidth - 4))}px`, 'important');
            button.style.setProperty('top', `${Math.max(4, Math.min(dragStart.top + dy, window.innerHeight - button.offsetHeight - 4))}px`, 'important');
            button.style.setProperty('right', 'auto', 'important');
            button.style.setProperty('bottom', 'auto', 'important');
        });

        button.addEventListener('pointerup', event => {
            if (!dragStart || event.pointerId !== dragStart.pointerId) return;
            if (dragStart.moved) {
                suppressNextToggle = true;
                const rect = button.getBoundingClientRect();
                try {
                    localStorage.setItem('touch_keyboard_button_position', JSON.stringify({
                        left: Math.round(rect.left),
                        top: Math.round(rect.top)
                    }));
                } catch (error) {
                    console.warn('تعذر حفظ مكان زر لوحة المفاتيح:', error);
                }
            }
            button.classList.remove('is-dragging');
            dragStart = null;
        });

        button.addEventListener('pointercancel', () => {
            button.classList.remove('is-dragging');
            dragStart = null;
        });

        document.addEventListener('focusin', event => {
            if (!isEditable(event.target)) return;
            activeField = event.target;
            document.body.classList.add('keyboard-input-active');
            document.documentElement.classList.add('keyboard-input-active');
        });

        document.addEventListener('pointerdown', event => {
            if (!isEditable(event.target)) return;
            activeField = event.target;
            document.body.classList.add('keyboard-input-active');
            document.documentElement.classList.add('keyboard-input-active');
        }, true);

        document.addEventListener('focusout', () => {
            window.setTimeout(() => {
                if (isEditable(document.activeElement)) {
                    activeField = document.activeElement;
                    return;
                }
                if (document.body.classList.contains('keyboard-open')) return;
                document.body.classList.remove('keyboard-input-active');
                document.documentElement.classList.remove('keyboard-input-active');
                activeField = null;
            }, 120);
        });

        document.addEventListener('pointerdown', event => {
            const trigger = event.target.closest('.touch-keyboard-toggle, .keyboard-toggle, .ghost-kbd-trigger');
            const keyboardPanel = event.target.closest('#touchKeyboardPanel, #fullKeyboardModal');
            if (trigger || keyboardPanel) return;
            if (!isEditable(event.target)) closeKeyboard();
        });

        document.addEventListener('click', event => {
            const trigger = event.target.closest('.touch-keyboard-toggle, .keyboard-toggle, .ghost-kbd-trigger');
            const close = event.target.closest('.touch-kbd-close, .kbd-close');
            if (trigger) {
                event.preventDefault();
                if (suppressNextToggle) {
                    suppressNextToggle = false;
                    event.stopImmediatePropagation();
                    return;
                }
                openKeyboard();
                event.stopImmediatePropagation();
            } else if (close) {
                closeKeyboard();
                event.stopImmediatePropagation();
            } else if (isEditable(event.target)) {
                activeField = event.target;
                document.body.classList.add('keyboard-input-active');
                document.documentElement.classList.add('keyboard-input-active');
            }
        }, true);

        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && document.body.classList.contains('keyboard-open')) {
                closeKeyboard();
            }
        });

        document.addEventListener('mousedown', event => {
            if (event.target.closest('.touch-keyboard-toggle, .keyboard-toggle, .ghost-kbd-trigger, #touchKeyboardPanel, #fullKeyboardModal')) {
                event.preventDefault();
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
