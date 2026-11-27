// === منع الزوم والتكبير بجميع الوسائل ===
document.addEventListener('keydown', function (event) {
    if (event.ctrlKey && (event.key === '+' || event.key === '-' || event.key === '=' || event.key === '_' || event.key === '0')) {
        event.preventDefault();
    }
});

document.addEventListener('wheel', function (event) {
    if (event.ctrlKey) {
        event.preventDefault();
    }
}, { passive: false });

document.addEventListener('touchstart', function (event) {
    if (event.touches.length > 1) {
        event.preventDefault();
    }
}, { passive: false });

// === إدارة وظائف الآلة الحاسبة والنوافذ ===
let calcCurrentValue = '0';

function openCalculator() {
    document.getElementById('calculatorModal').style.display = 'block';
}

function closeCalculator() {
    document.getElementById('calculatorModal').style.display = 'none';
    clearCalc();
}

function updateCalcDisplay() {
    document.getElementById('calcDisplay').textContent = calcCurrentValue;
}

function appendCalc(value) {
    if (calcCurrentValue === '0' && value !== '.') {
        calcCurrentValue = value;
    } else if (value === '.' && calcCurrentValue.includes('.')) {
        return;
    } else {
        calcCurrentValue += value;
    }
    updateCalcDisplay();
}

function clearCalc() {
    calcCurrentValue = '0';
    updateCalcDisplay();
}

function deleteLastCalc() {
    if (calcCurrentValue.length > 1) {
        calcCurrentValue = calcCurrentValue.slice(0, -1);
    } else {
        calcCurrentValue = '0';
    }
    updateCalcDisplay();
}

function calculateResult() {
    try {
        const result = Function('"use strict"; return (' + calcCurrentValue + ')')();
        calcCurrentValue = result.toString();
        updateCalcDisplay();
    } catch (error) {
        calcCurrentValue = 'خطأ';
        updateCalcDisplay();
        setTimeout(() => clearCalc(), 1500);
    }
}

// إغلاق النوافذ المنبثقة عند الضغط في المساحة الخارجية
window.onclick = function (event) {
    const modals = [
        'calculatorModal', 'deliveryModal', 'notesModal',
        'customDiscountModal', 'itemDiscountModal',
        'discountChoiceModal', 'printOptionsModal', 'checkoutModal'
    ];

    modals.forEach(id => {
        const modal = document.getElementById(id);
        if (event.target === modal) {
            modal.style.display = 'none';
        }
    });
};

// === لوحة المفاتيح الشاملة الذكية ===
let currentActiveInput = null;
let isArabic = true;
let isShift = false;

const layouts = {
    ar: [
        ["١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩", "٠", "-"],
        ["ض", "ص", "ث", "ق", "ف", "غ", "ع", "ه", "خ", "ح", "ج", "د"],
        ["ش", "س", "ي", "ب", "ل", "ا", "ت", "ن", "م", "ك", "ط", "ذ"],
        ["ئ", "ء", "ؤ", "ر", "لا", "ى", "ة", "و", "ز", "ظ", "إ", "أ"]
    ],
    en: [
        ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-"],
        ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p", "[", "]"],
        ["a", "s", "d", "f", "g", "h", "j", "k", "l", ";", "'", "\\"],
        ["z", "x", "c", "v", "b", "n", "m", ",", ".", "/", "?", "!"]
    ]
};

document.addEventListener('focusin', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
        currentActiveInput = e.target;
    }
});

function toggleFullKeyboard() {
    const kbd = document.getElementById('fullKeyboardModal');
    if (kbd.style.display === 'block') {
        kbd.style.display = 'none';
    } else {
        kbd.style.display = 'block';
        renderKeyboard();
    }
}

function renderKeyboard() {
    const container = document.getElementById('kbdContainer');
    container.innerHTML = '';
    const currentLayout = isArabic ? layouts.ar : layouts.en;

    currentLayout.forEach((row, rowIndex) => {
        const rowDiv = document.createElement('div');
        rowDiv.className = 'kbd-row';

        row.forEach(char => {
            const keyBtn = document.createElement('button');
            keyBtn.className = 'kbd-key';
            let finalChar = char;
            if (!isArabic && isShift) finalChar = char.toUpperCase();

            keyBtn.textContent = finalChar;
            keyBtn.onclick = () => handleKeyPress(finalChar);
            rowDiv.appendChild(keyBtn);
        });

        if (rowIndex === 0) {
            const backspaceKey = document.createElement('button');
            backspaceKey.className = 'kbd-key backspace';
            backspaceKey.innerHTML = '⌫';
            backspaceKey.onclick = () => handleKeyPress('BACKSPACE');
            rowDiv.appendChild(backspaceKey);
        }

        container.appendChild(rowDiv);
    });

    const lastRow = document.createElement('div');
    lastRow.className = 'kbd-row';

    const langBtn = document.createElement('button');
    langBtn.className = 'kbd-key wide';
    langBtn.textContent = isArabic ? 'English' : 'العربية';
    langBtn.onclick = () => { isArabic = !isArabic; renderKeyboard(); };

    const spaceBtn = document.createElement('button');
    spaceBtn.className = 'kbd-key space';
    spaceBtn.textContent = 'Space';
    spaceBtn.onclick = () => handleKeyPress(' ');

    lastRow.appendChild(langBtn);
    lastRow.appendChild(spaceBtn);
    container.appendChild(lastRow);
}

function handleKeyPress(char) {
    if (!currentActiveInput) {
        currentActiveInput = document.querySelector('.modal[style*="display: block"] input, input:focus');
    }
    if (!currentActiveInput) return;

    if (char === 'BACKSPACE') {
        currentActiveInput.value = currentActiveInput.value.slice(0, -1);
    } else {
        currentActiveInput.value += char;
    }

    const inputEvent = new Event('input', { bubbles: true });
    currentActiveInput.dispatchEvent(inputEvent);
    currentActiveInput.focus();
}

// === تهيئة الصفحة وإدارة طلبات الصالة ===
let currentTableInfo = null;

function checkTableOrder() {
    // FIX: منع فرض الصالة على طلبات التوصيل أو الموظفين
    if (localStorage.getItem('isStaffOrder') === 'true') return;

    const tableData = localStorage.getItem('selected_table');
    if (tableData) {
        try {
            currentTableInfo = JSON.parse(tableData);
            // نطبق الصالة مباشرة فقط إذا لم يكن المستخدم قد اختار نوعاً آخر
            if (currentTableInfo && currentTableInfo.type === 'hall') {
                if (typeof currentSaleType !== 'undefined' &&
                    (currentSaleType === 'تيك اواي' || currentSaleType.includes('صالة'))) {
                    currentSaleType = `صالة - طاولة ${currentTableInfo.tableNumber}`;
                    if (typeof updateOrderHeader === 'function') {
                        updateOrderHeader();
                    }
                }
            }
        } catch (e) {
            console.error("خطأ في قراءة بيانات الطاولة:", e);
            localStorage.removeItem('selected_table');
        }
    }
}

window.addEventListener('DOMContentLoaded', () => {
    if (window.DB) {
        (async () => {
            try { await DB.pull(); } catch (e) { }
        })();
    }

    if (typeof initPagePermission === 'function') {
        initPagePermission('pos', function () { });
    }

    checkTableOrder();
});
