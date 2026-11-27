// دالة التحقق مما إذا كان الصنف متوقفاً
function isProductStopped(productName) {
    const stoppedProducts = JSON.parse(localStorage.getItem('stopped_products')) || [];
    return stoppedProducts.includes(productName);
}

// تعديل أو إضافة مظهر الصنف داخل الشبكة الرئيسية للأصناف
function renderProductsGrid(productsList) {
    const gridContainer = document.getElementById('indexProductsGrid');
    if (!gridContainer) return;

    gridContainer.innerHTML = '';

    productsList.forEach(product => {
        const isStopped = isProductStopped(product.name);

        const btn = document.createElement('button');

        btn.className = `index-prod-btn ${isStopped ? 'stopped-product' : ''}`;
        btn.setAttribute('data-item', product.name);
        btn.setAttribute('data-item-name', product.name);
        btn.setAttribute('data-item-type', 'product');

        if (product.color) btn.style.background = product.color;
        if (product.textColor) btn.style.color = product.textColor;







        // إضافة حاوية أزرار الزائد والناقص
        const controls = document.createElement('div');
        controls.className = 'item-qty-controls';
        
        const plusBtn = document.createElement('div');
        plusBtn.className = 'qty-ctrl-btn plus';
        plusBtn.innerHTML = '+';
        plusBtn.onclick = (e) => {
            e.stopPropagation();
            if (isStopped) return;
            adjustItemQuantity(product.name, 1);
        };


        const minusBtn = document.createElement('div');
        minusBtn.className = 'qty-ctrl-btn minus';
        minusBtn.innerHTML = '-';
        minusBtn.onclick = (e) => {
            e.stopPropagation();
            if (isStopped) return;
            adjustItemQuantity(product.name, -1);
        };

        controls.appendChild(plusBtn);
        controls.appendChild(minusBtn);
        btn.appendChild(controls);

        const prodImg = product.image ? `<img src="${product.image}" style="width:100%; height:30px; object-fit:cover; border-radius:4px; margin-bottom:2px; pointer-events:none; display:block;">` : '';
        const nameSpan = document.createElement('span');
        nameSpan.style.display = 'block';
        nameSpan.style.fontWeight = '700';
        nameSpan.style.lineHeight = '1.2';
        nameSpan.style.fontSize = '12px';
        nameSpan.textContent = product.name;
        
        btn.appendChild(nameSpan);
        if (isStopped) {
            const badge = document.createElement('span');
            badge.className = 'stopped-badge';
            badge.textContent = 'متوقف';
            btn.appendChild(badge);
        }

        // عند النقر على الزر نفسه (يضيف صنف جديد تحته عادي)
        btn.onclick = function() {
            if (isStopped) {
                if (typeof showPremiumAlert === 'function') {
                    showPremiumAlert(`الصنف "${product.name}" متوقف حالياً ولا يمكن إضافته للفاتورة!`, 'error');
                } else {
                    alert(`عذراً، الصنف "${product.name}" متوقف حالياً ولا يمكن استخدامه!`);
                }
                return;
            }

            if (typeof addRow === 'function') {
                addRow(product.name, product.price);
            }
        };

        if (typeof attachLongPressItemHandler === 'function') {
            attachLongPressItemHandler(btn, 'product', product, gridContainer, () => renderProductsGrid(productsList));
        }

        gridContainer.appendChild(btn);
    });
}

// دالة لتعديل الكمية لصنف موجود بالفعل في الفاتورة
function adjustItemQuantity(itemName, delta) {
    const tableRows = document.querySelectorAll("#data-table tbody tr");
    let found = false;
    
    // البحث عن آخر سطر تمت إضافته لهذا الصنف
    for (let i = tableRows.length - 1; i >= 0; i--) {
        const row = tableRows[i];
        const rowItemName = row.getAttribute('data-base-name') || row.cells[4].innerText.replace(' 📝', '').trim();
        
        if (rowItemName === itemName) {
            const qtyCell = row.cells[3];
            let currentQty = parseFloat(qtyCell.innerText) || 0;
            let newQty = currentQty + delta;
            
            if (newQty <= 0) {
                row.remove();
            } else {
                qtyCell.innerText = formatQuantity(newQty);
                qtyCell.setAttribute('data-qty', newQty);
            }
            found = true;
            break;
        }
    }
    
    if (found) {
        updateTotals();
        saveOrderDraft();
    } else if (delta > 0) {
        // إذا لم يكن موجوداً وطلبنا زيادة، نضيفه لأول مرة
        const products = JSON.parse(localStorage.getItem('products') || '[]');
        const product = products.find(p => p.name === itemName);
        if (product) {
            addRow(product.name, product.price);
        }
    }
}


// حماية داخلية في دالة الإضافة
const originalAddRow = window.addRow;
window.addRow = function(itemName, price) {
    const stoppedProducts = JSON.parse(localStorage.getItem('stopped_products')) || [];
    if (stoppedProducts.includes(itemName)) {
        alert(`لا يمكن استخدام الصنف "${itemName}" لأنه متوقف حالياً!`);
        return false;
    }
    if (typeof originalAddRow === 'function') {
        originalAddRow(itemName, price);
    }
};


﻿/**
 * script.js - Main Application Logic
 * Refactored and Consolidated Version
 */

// ==========================================
// 1. Global Variables & Constants
// ==========================================
let currentSaleType = 'تيك اواي';
let currentClientData = null;
let selectedQuantity = ''; // For keypad input
let selectedInvoicesForDriver = [];
let currentDriverReport = null;
let currentDiscountPercentage = 0; // نسبة الخصم الحالية
const PRINT_PASSWORD = "171280";

// ==========================================
// 2. Initialization & Event Listeners
// ==========================================

document.addEventListener('DOMContentLoaded', function () {
    // 1. Render UI immediately from Local Storage (Fastest possible start)
    console.log("🚀 Initializing UI components...");

    // Determine Order Type (from URL or storage)
    initializeOrderType();

    // Render Categories & Products
    if (document.getElementById('indexCategories')) {
        renderIndexCategories();
    }
    renderProductsFromStorage();

    // Setup Event Listeners
    setupEventListeners();

    // 2. Auto-Scale UI to fit screen exactly (Fix for low-res monitors)
    applyUIAutoScaling();
    window.addEventListener('resize', applyUIAutoScaling);

    // 2. Database Sync in Background (Non-blocking)
    if (window.DB) {
        (async () => {
            console.log("🔄 Background Syncing with Real Database...");
            try {
                // If local storage is completely empty of products, pull immediately
                const hasLocalProds = !!(localStorage.getItem('products') && localStorage.getItem('products') !== '[]');
                if (!hasLocalProds) {
                    await DB.pull();
                    if (document.getElementById('indexCategories')) renderIndexCategories();
                    renderProductsFromStorage();
                } else {
                    await new Promise(r => setTimeout(r, 100));
                    await DB.migrateInitial(); // Only runs once
                    await DB.pull(); // Pull latest from SQL
                }

                // Background Sync for Invoice Number
                setInterval(async () => {
                    const latest = await DB.getLatestInvoiceNumber();
                    if (latest > (parseInt(localStorage.getItem('lastInvoiceNumber')) || 0)) {
                        localStorage.setItem('lastInvoiceNumber', latest);
                        console.log("🔄 Background Sync: Updated lastInvoiceNumber to " + latest);
                        updateOrderHeader(); // Refresh header to show new invoice number
                    }
                }, 5000);
            } catch (err) {
                console.error("❌ Sync Error:", err);
            }
        })();
    }
});

// Auto re-render when DB updates local cache
window.addEventListener('db-updated', function () {
    console.log("🔄 db-updated received in script.js: Refreshing categories and products...");
    if (document.getElementById('indexCategories')) {
        renderIndexCategories();
    }
    renderProductsFromStorage();
});

function setupEventListeners() {
    // Delivery Fee Input Change
    const deliveryFeeInput = document.getElementById("deliveryFee");
    if (deliveryFeeInput) {
        deliveryFeeInput.addEventListener("input", function () {
            if (currentSaleType === 'توصيل') {
                // Update totals if needed, though usually handled by updateTotals()
            }
        });
    }

    // Assign Driver Button
    const assignDriverBtn = document.getElementById("assignDriverBtn");
    if (assignDriverBtn) assignDriverBtn.onclick = openAssignDriverPopup;

    // Driver Reports Button
    const driverReportsBtn = document.getElementById("driverReportsBtn");
    if (driverReportsBtn) driverReportsBtn.addEventListener("click", showDriverReports);

    // Driver Report Select Change
    const driverReportsSelect = document.getElementById("driverReportsSelect");
    if (driverReportsSelect) driverReportsSelect.addEventListener("change", handleDriverReportSelect);

    // Remove Driver Button (if exists)
    const removeDriverBtn = document.getElementById("removeDriverBtn"); // Assuming ID
    if (removeDriverBtn) removeDriverBtn.onclick = removeDriverFromInvoice;

    // Note Buttons
    const openNotesBtn = document.getElementById("openNotesModal");
    if (openNotesBtn) openNotesBtn.addEventListener("click", openNotesModal);

    const saveNoteBtn = document.getElementById("saveNote");
    if (saveNoteBtn) saveNoteBtn.addEventListener("click", saveNote);

    const closeNoteBtn = document.querySelector("#notesModal .close");
    if (closeNoteBtn) closeNoteBtn.addEventListener("click", closeNotesModal);

    // Enable/Disable Note button based on selection
    document.addEventListener('change', function (e) {
        if (e.target && e.target.classList.contains('select-item')) {
            updateNoteButtonState();
        }
    });
}

// ==========================================
// 3. Core Order Logic
// ==========================================

let currentNoteRow = null;

function updateNoteButtonState() {
    const checkedBoxes = document.querySelectorAll('#data-table tbody input[type="checkbox"]:checked');
    const noteBtn = document.getElementById("openNotesModal");
    if (noteBtn) {
        noteBtn.disabled = checkedBoxes.length !== 1;
    }
}


function uncheckAllRows() {
    const checkedBoxes = document.querySelectorAll('#data-table tbody input[type="checkbox"]:checked');
    checkedBoxes.forEach(cb => cb.checked = false);
    updateNoteButtonState();
}

function openNotesModal() {
    const checkedBoxes = document.querySelectorAll('#data-table tbody input[type="checkbox"]:checked');
    if (checkedBoxes.length !== 1) {
        return;
    }

    currentNoteRow = checkedBoxes[0].closest('tr');
    const existingNote = currentNoteRow.getAttribute('data-note') || '';

    const modal = document.getElementById("notesModal");
    const textarea = document.getElementById("noteText");
    const freeGrid = document.getElementById("quickNotesGridFree");
    const pricedGrid = document.getElementById("quickNotesGridPriced");
    const legacyGrid = document.getElementById("quickNotesGrid");

    if (modal && textarea) {
        textarea.value = existingNote;

        // قراءة الملاحظات السريعة وتوحيدها
        const rawQuickNotes = JSON.parse(localStorage.getItem('quick_notes')) || [];
        const normalizedNotes = rawQuickNotes.map((item, idx) => {
            if (typeof item === 'string') {
                return { id: 'note_' + idx, text: item.trim(), price: 0 };
            }
            return {
                id: item.id || ('note_' + idx),
                text: (item.text || item.name || '').trim(),
                price: parseFloat(item.price) || 0
            };
        }).filter(n => n.text.length > 0);

        const freeNotes = normalizedNotes.filter(n => n.price <= 0);
        const pricedNotes = normalizedNotes.filter(n => n.price > 0);

        // 1. عرض الملاحظات العادية (بدون سعر) في الشبكة العلوية
        if (freeGrid) {
            freeGrid.innerHTML = '';
            if (freeNotes.length === 0) {
                freeGrid.innerHTML = '<p style="grid-column: 1/-1; font-size: 11px; color: #94a3b8; text-align: center; padding: 10px;">لا توجد ملاحظات عادية. يمكنك إضافتها من رابط الإدارة بالأسفل.</p>';
            } else {
                freeNotes.forEach(note => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'quick-note-btn';
                    btn.textContent = note.text;
                    btn.onclick = () => appendFreeQuickNote(note.text);
                    freeGrid.appendChild(btn);
                });
            }
        }

        // 2. عرض الملاحظات ذات السعر في الشبكة السفلية
        if (pricedGrid) {
            pricedGrid.innerHTML = '';
            if (pricedNotes.length === 0) {
                pricedGrid.innerHTML = '<p style="grid-column: 1/-1; font-size: 11px; color: #94a3b8; text-align: center; padding: 10px;">لا توجد ملاحظات بسعر إضافي مسجلة.</p>';
            } else {
                pricedNotes.forEach(note => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'quick-note-btn quick-note-btn-priced';
                    btn.innerHTML = `
                        <span>${note.text}</span>
                        <span class="quick-note-price-badge">+${Number(note.price).toFixed(2)} ج.م</span>
                    `;
                    btn.onclick = () => appendPricedQuickNote(note);
                    pricedGrid.appendChild(btn);
                });
            }
        }

        // للتوافق الرجعي في حال وجود legacyGrid القديم فقط
        if (legacyGrid && !freeGrid && !pricedGrid) {
            legacyGrid.innerHTML = '';
            normalizedNotes.forEach(note => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = note.price > 0 ? 'quick-note-btn quick-note-btn-priced' : 'quick-note-btn';
                btn.innerHTML = note.price > 0 
                    ? `<span>${note.text}</span><span class="quick-note-price-badge">+${note.price} ج.م</span>`
                    : note.text;
                btn.onclick = () => note.price > 0 ? appendPricedQuickNote(note) : appendFreeQuickNote(note.text);
                legacyGrid.appendChild(btn);
            });
        }

        modal.style.display = "block";
        textarea.focus();
    }
}

function appendFreeQuickNote(text) {
    const textarea = document.getElementById("noteText");
    if (!textarea) return;
    const currentVal = textarea.value.trim();
    if (currentVal) {
        textarea.value = currentVal + "، " + text;
    } else {
        textarea.value = text;
    }
    textarea.focus();
}

function appendPricedQuickNote(noteObj) {
    const textarea = document.getElementById("noteText");
    if (!textarea) return;
    const formatted = `${noteObj.text} `;
    const currentVal = textarea.value.trim();
    if (currentVal) {
        textarea.value = currentVal + "، " + formatted;
    } else {
        textarea.value = formatted;
    }
    textarea.focus();
}

function clearCurrentNoteInput() {
    const textarea = document.getElementById("noteText");
    if (textarea) {
        textarea.value = '';
        textarea.focus();
    }
}

function closeNotesModal() {
    const modal = document.getElementById("notesModal");
    if (modal) modal.style.display = "none";
    currentNoteRow = null;
    uncheckAllRows();
}

function calculateNoteExtraPriceFromText(text) {
    if (!text) return 0;
    let extraPrice = 0;

    // 1. استخراج الأسعار من الملاحظات المسجلة في quick_notes
    try {
        const rawNotes = JSON.parse(localStorage.getItem('quick_notes')) || [];
        rawNotes.forEach(item => {
            if (typeof item === 'object' && item && item.price > 0) {
                const noteText = (item.text || item.name || '').trim();
                if (noteText && text.includes(noteText)) {
                    extraPrice += parseFloat(item.price) || 0;
                }
            }
        });
    } catch (e) {
        console.error("Error reading quick_notes for pricing:", e);
    }

    // 2. فحص نمط (+سعر) المكتوب داخل النص كنسخة احتياطية إذا لم يتطابق بالاسم
    if (extraPrice === 0) {
        const matches = text.match(/\(\s*\+\s*([0-9]+(?:\.[0-9]+)?)\s*(?:ج\.م|LE|EGP)?\s*\)/gi);
        if (matches) {
            matches.forEach(m => {
                const numMatch = m.match(/[0-9]+(?:\.[0-9]+)?/);
                if (numMatch) extraPrice += parseFloat(numMatch[0]) || 0;
            });
        }
    }

    return extraPrice;
}

function saveNote() {
    if (!currentNoteRow) return;

    const textarea = document.getElementById("noteText");
    const note = textarea ? textarea.value.trim() : '';

    // حساب السعر الإضافي للملاحظة
    const noteExtraPrice = calculateNoteExtraPriceFromText(note);

    currentNoteRow.setAttribute('data-note', note);
    currentNoteRow.setAttribute('data-note-price', noteExtraPrice);

    // تحديث واجهة المستخدم لعرض الملاحظة
    const nameCell = currentNoteRow.cells[4]; // اسم الصنف في العمود الخامس
    if (nameCell) {
        const existingIndicator = nameCell.querySelector('.note-indicator');
        if (existingIndicator) existingIndicator.remove();

        if (note) {
            const indicator = document.createElement('div');
            indicator.className = 'note-indicator';
            indicator.style.color = noteExtraPrice > 0 ? '#d97706' : '#ef4444';
            indicator.style.fontSize = '13px';
            indicator.style.fontWeight = 'bold';
            indicator.style.marginTop = '3px';
            indicator.innerText = noteExtraPrice > 0 
                ? `📝 (${note})` 
                : `(${note})`;
            nameCell.appendChild(indicator);
        }
    }

    // إعادة احتساب المجاميع والكميات فوراً بما يشمل سعر الملاحظة مضروباً بالكمية
    updateTotals();

    // حفظ المسودة تلقائياً
    if (typeof saveOrderDraft === 'function') {
        saveOrderDraft();
    }

    closeNotesModal();
}

// ==========================================
// 3. Core Order Logic
// ==========================================

function initializeOrderType() {
    // تحميل الترتيب المسودة إذا وجد (لمنع حذف المنتجات عند التنقل)
    loadOrderDraft();

    const urlParams = new URLSearchParams(window.location.search);
    const clientDataString = urlParams.get('client');

    const selectedTable = localStorage.getItem('selected_table');

    if (localStorage.getItem('isStaffOrder') === 'true') {
        // إذا كان طلب موظفين، لا نغير نوع الطلب ولكن نحدث الهيدر والمجاميع
        updateOrderHeader();
        updateTotals();
    } else if (clientDataString) {
        try {
            const clientData = JSON.parse(decodeURIComponent(clientDataString));
            applyClientData(clientData);
        } catch (e) {
            console.error("Error parsing client data:", e);
            setOrderType('تيك اواي');
        }
    } else if (selectedTable) {
        try {
            const tableObj = JSON.parse(selectedTable);
            setOrderType(`صالة طاولة رقم ${tableObj.tableNumber}`);
        } catch (e) {
            setOrderType('تيك اواي');
        }
    } else {
        setOrderType('تيك اواي');
    }
}

// --- نظام المسودة (لحفظ المنتجات عند التنقل بين الشاشات) ---
function saveOrderDraft() {
    const rows = document.querySelectorAll("#data-table tbody tr");
    const items = [];
    rows.forEach(row => {
        const cells = row.cells;
        if (cells.length >= 5) {
            items.push({
                itemName: (() => {
                    const clone = cells[4].cloneNode(true);
                    const ind = clone.querySelector('.note-indicator');
                    if (ind) ind.remove();
                    return clone.innerText.trim();
                })(),
                baseName: row.getAttribute('data-base-name') || '',
                price: parseFloat(row.getAttribute('data-original-price')) || 0,
                quantity: parseInt(cells[3].innerText) || 1,
                itemDiscount: parseFloat(row.getAttribute('data-item-discount')) || 0,
                note: row.getAttribute('data-note') || '',
                notePrice: parseFloat(row.getAttribute('data-note-price')) || 0
            });
        }
    });
    localStorage.setItem('posDraftItems', JSON.stringify(items));
}

function loadOrderDraft() {
    const draft = localStorage.getItem('posDraftItems');
    if (!draft) return;

    try {
        const items = JSON.parse(draft);
        if (!items || items.length === 0) return;

        const table = document.querySelector("#data-table tbody");
        if (table) {
            table.innerHTML = '';
            const fragment = document.createDocumentFragment();
            items.forEach(item => {
                const tr = createDraftRowElement(item);
                fragment.appendChild(tr);
            });
            table.appendChild(fragment);
            updateTotals();
        }
    } catch (e) {
        console.error("Error loading draft:", e);
    }
}

function createDraftRowElement(item) {
    const effectiveUnitPrice = (parseFloat(item.price) || 0) + (parseFloat(item.notePrice) || 0);
    const rowTotal = effectiveUnitPrice * item.quantity * (1 - (item.itemDiscount || 0) / 100);
    const tr = document.createElement("tr");
    tr.setAttribute('data-base-name', item.baseName || '');
    tr.setAttribute('data-original-price', item.price);
    tr.setAttribute('data-item-discount', item.itemDiscount || 0);
    tr.setAttribute('data-note', item.note || '');
    tr.setAttribute('data-note-price', item.notePrice || 0);

    const noteColor = (parseFloat(item.notePrice) || 0) > 0 ? '#d97706' : '#ff9100';
    tr.innerHTML = `
        <td style="text-align:center;"><input type="checkbox" class="select-item" style="width:20px; height:20px;"></td>
        <td>${Number(rowTotal.toFixed(2))}</td>
        <td>${item.price}</td>
        <td>${item.quantity}</td>
        <td class="name-with-border">${item.itemName}${item.note ? `<div class="note-indicator" style="color: ${noteColor}; font-size: 13px; font-weight: bold; margin-top: 3px;">(${item.note})</div>` : ''}</td>
    `;
    return tr;
}

function restoreDraftRow(item) {
    const table = document.querySelector("#data-table tbody");
    if (!table) return;

    const effectiveUnitPrice = (parseFloat(item.price) || 0) + (parseFloat(item.notePrice) || 0);
    const rowTotal = effectiveUnitPrice * item.quantity * (1 - (item.itemDiscount || 0) / 100);
    const tr = document.createElement("tr");
    tr.setAttribute('data-base-name', item.baseName || '');
    tr.setAttribute('data-original-price', item.price);
    tr.setAttribute('data-item-discount', item.itemDiscount || 0);
    tr.setAttribute('data-note', item.note || '');
    tr.setAttribute('data-note-price', item.notePrice || 0);
    tr.setAttribute('data-is-pending', 'true');

    const noteColor = (parseFloat(item.notePrice) || 0) > 0 ? '#d97706' : '#ff9100';
    tr.innerHTML = `
        <td style="text-align:center;"><input type="checkbox" class="select-item" style="width:20px; height:20px;"></td>
        <td>${Number(rowTotal.toFixed(2))}</td>
        <td>${item.price}</td>
        <td>${item.quantity}</td>
        <td class="name-with-border">${item.itemName}${item.note ? `<div class="note-indicator" style="color: ${noteColor}; font-size: 13px; font-weight: bold; margin-top: 3px;">(${item.note})</div>` : ''}</td>
    `;
    table.appendChild(tr);
}

function clearOrderDraft() {
    localStorage.removeItem('posDraftItems');
}

function applyClientData(clientData) {
    currentClientData = clientData;
    currentSaleType = 'توصيل';
    updateOrderHeader();
    updateTotals();
}

function setOrderType(type) {
    currentSaleType = type;
    if (type === 'تيك اواي' || type === 'توصيل') {
        currentClientData = null;
        // مسح بيانات الطاولة تماماً لمنع تداخلها مع التيك اواي أو التوصيل
        localStorage.removeItem('selected_table');
        if (typeof currentTableInfo !== 'undefined') {
            currentTableInfo = null;
        }
    }
    updateOrderHeader();
    updateTotals();
}

function updateOrderHeader() {
    if (typeof updateClientInfoDisplay === 'function') {
        updateClientInfoDisplay(currentClientData);
    } else {
        const header = document.getElementById('orderHeaderDisplay');
        if (header) {
            const isStaffOrder = localStorage.getItem('isStaffOrder') === 'true';
            const staffName = localStorage.getItem('staffOrderName');

            if (isStaffOrder && staffName) {
                const nextInvNum = typeof getNextInvoiceNumber === 'function' ? getNextInvoiceNumber() : '';
                header.innerHTML = `<div style="padding: 4px 10px; display: flex; align-items: center; justify-content: center; gap: 8px;">
                    <span>🎫 فاتورة رقم: <strong style="color:#fff;">#${nextInvNum}</strong></span> | 
                    <span style="background: rgba(16, 185, 129, 0.25); color: #34d399; padding: 2px 10px; border-radius: 12px; font-weight: bold; border: 1px solid rgba(52, 211, 153, 0.4);">🎁 طلب موظف مجاني</span> | 
                    <span>👤 الموظف: <strong style="color:#fff;">${staffName}</strong></span>
                </div>`;
                header.style.background = 'linear-gradient(135deg, #1e3c72 0%, #2a5298 100%)';
            } else if (currentSaleType === 'توصيل' && currentClientData) {
                header.innerHTML = `نوع الطلب: 🚚 توصيل - ${currentClientData.name}`;
                header.style.background = 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)';
            } else if (currentSaleType.includes('صالة')) {
                header.innerHTML = `نوع الطلب: 🪑 ${currentSaleType}`;
                header.style.background = 'linear-gradient(135deg, #1e3c72 0%, #2a5298 100%)';
            } else {
                header.innerHTML = `نوع الطلب: 🛒 تيك آواي`;
                header.style.background = 'linear-gradient(135deg, #1e3c72 0%, #2a5298 100%)';
            }
        }
    }
}

function openOrderTypeModal() {
    const content = `
        <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 15px; padding: 10px; perspective: 1000px;">
            <div class="glass-choice-card" onclick="handleOrderTypeChoice('takeaway')">
                <div class="choice-icon takeaway-icon">
                    <i class="fa-solid fa-utensils"></i>
                </div>
                <span class="choice-label">تيك اواي</span>
                <div class="shine"></div>
            </div>
            
            <div class="glass-choice-card" onclick="handleOrderTypeChoice('delivery')">
                <div class="choice-icon delivery-icon">
                    <i class="fa-solid fa-motorcycle"></i>
                </div>
                <span class="choice-label">توصيل</span>
                <div class="shine"></div>
            </div>

            <div class="glass-choice-card" onclick="handleOrderTypeChoice('hall')">
                <div class="choice-icon hall-icon">
                    <i class="fa-solid fa-chair"></i>
                </div>
                <span class="choice-label">صالة</span>
                <div class="shine"></div>
            </div>
        </div>
        
        <style>
            .glass-choice-card {
                background: rgba(255, 255, 255, 0.05);
                backdrop-filter: blur(10px);
                border: 1px solid rgba(255, 255, 255, 0.1);
                border-radius: 20px;
              
                cursor: pointer;
                transition: all 0.5s cubic-bezier(0.23, 1, 0.32, 1);
                display: flex;
                flex-direction: column;
                align-items: center;
             
                position: relative;
                overflow: hidden;
                box-shadow: 0 10px 30px rgba(0,0,0,0.2);
                transform-style: preserve-3d;
            }

            .glass-choice-card:hover {
                transform: translateY(-10px) rotateX(10deg);
                background: rgba(255, 255, 255, 0.1);
                border-color: rgba(255, 255, 255, 0.3);
                box-shadow: 0 20px 50px rgba(0,0,0,0.4);
            }

            .choice-icon {
                width: 70px;
                height: 70px;
                border-radius: 50%;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 30px;
                color: white;
                box-shadow: 0 8px 15px rgba(0,0,0,0.2);
                transform: translateZ(30px);
                transition: all 0.3s;
            }

            .takeaway-icon { background: linear-gradient(135deg, #1e3c72, #2a5298); }
            .delivery-icon { background: linear-gradient(135deg, #11998e, #38ef7d); }
            .hall-icon { background: linear-gradient(135deg, #833ab4, #fd1d1d, #fcb045); }

            .choice-label {
                font-size: 1.1rem;
                font-weight: 800;
                color: #fff;
                transform: translateZ(20px);
                text-shadow: 0 2px 4px rgba(0,0,0,0.3);
            }

            

            .glass-choice-card:hover .shine {
                transform: translate(50%, 50%);
            }

            #premiumModalOverlay .premium-modal-card {
                background: rgba(15, 23, 42, 0.9) !important;
                border: 1px solid rgba(255, 255, 255, 0.1) !important;
              
            }
        </style>
    `;
    const modal = createModal('📋 اختيار نظام الطلب', content, true);
    document.body.appendChild(modal);
}
 window.handleOrderTypeChoice = function (type) {
    const modal = document.getElementById('premiumModalOverlay');
    if (modal) modal.remove();

    if (type === 'hall') {
        saveOrderDraft(); 
        sessionStorage.setItem('isNavigatingInternal', 'true');
        const editingNumber = localStorage.getItem('editingInvoiceNumber');
        if (editingNumber) {
            localStorage.setItem('editingInvoiceNumber', editingNumber);
        }
        window.location.href = 'hall_tables.html';
        return;
    }

    // بمجرد اختيار تيك اواي أو توصيل، نقوم فوراً بإلغاء أي طاولة مختارة مسبقاً
    localStorage.removeItem('selected_table');
    if (typeof currentTableInfo !== 'undefined') {
        currentTableInfo = null;
    }

    if (type === 'تيك اواي' || type === 'takeaway') {
        setOrderType('تيك اواي');
    } else {
        openDeliveryWindow();
    }
};

function addRow(itemName, price, label = '') {
    // التحقق من المخزون قبل الإضافة
    const quantityToAdd = selectedQuantity ? parseFloat(selectedQuantity) : 1;
    if (!checkStockAvailability(itemName, quantityToAdd, label)) {
        return;
    }

    const table = document.querySelector("#data-table tbody");
    if (!table) return;

    const quantity = quantityToAdd;
    const rowTotal = price * quantity;

    const tr = document.createElement("tr");
    // حفظ الاسم الأساسي والسعر في data attributes لضمان دقة المخزون والعمليات
    tr.setAttribute('data-base-name', itemName);
    tr.setAttribute('data-item-label', label || '');
    tr.setAttribute('data-original-price', price);
    tr.setAttribute('data-item-discount', '0'); // الخصم الافتراضي 0%

    tr.innerHTML = `
    <td style="text-align:center;"><input type="checkbox" class="select-item" style="width:30px; height:25px;"></td>
    <td>${Number(rowTotal.toFixed(2))}</td>
    <td>${price}</td>
    <td data-qty="${quantity}">${formatQuantity(quantity)}</td>
    <td class="name-with-border">${itemName}${label ? ' - ' + label : ''}</td>
    `;

    // Add size data attribute if needed (logic can be expanded)
    // tr.setAttribute('data-size', ...);

    table.appendChild(tr);

    // Reset quantity selection
    clearQuantity();

    // Update Totals
    updateTotals();

    // Scroll to new row
    setTimeout(() => {
        if (table.scrollHeight > table.clientHeight) {
            table.scrollTop = table.scrollHeight;
        }
    }, 10);
}

function deleteSelectedRows() {
    const tableBody = document.querySelector("#data-table tbody");
    if (!tableBody) return;

    const checkboxes = tableBody.querySelectorAll('input[type="checkbox"]:checked');
    const itemsToRevert = [];

    checkboxes.forEach(checkbox => {
        const row = checkbox.closest("tr");
        const itemName = row.getAttribute('data-base-name') || row.cells[4].innerText.replace(' 📝', '').trim();
        const itemLabel = row.getAttribute('data-item-label') || '';
        const quantity = parseFloat(row.cells[3].innerText) || 0;

        // Check if this item was already deducted (sent to kitchen in hall order)
        if (window.initialHallOrderItems) {
            const initialItem = window.initialHallOrderItems.find(i => i.name === itemName && (i.label === itemLabel || (i.item_label || '') === itemLabel));
            if (initialItem) {
                // We revert only what was already deducted
                const qtyToRevert = Math.min(quantity, initialItem.qty || initialItem.quantity || 0);
                if (qtyToRevert > 0) {
                    itemsToRevert.push({ name: itemName, label: itemLabel, qty: qtyToRevert });
                    // Update initialHallOrderItems to reflect the deletion
                    if (initialItem.qty !== undefined) initialItem.qty -= qtyToRevert;
                    if (initialItem.quantity !== undefined) initialItem.quantity -= qtyToRevert;
                }
            }
        }

        row.remove();
    });

    if (itemsToRevert.length > 0 && typeof revertInventoryStock === 'function') {
        revertInventoryStock(itemsToRevert);
    }

    updateTotals();
}
function goBack() {
    window.history.back();
}
function updateTotals() {
    let totalSandwiches = 0;
    let subTotalAmount = 0;

    const isStaffOrder = localStorage.getItem('isStaffOrder') === 'true';

    const rows = document.querySelectorAll("#data-table tbody tr");
    rows.forEach(row => {
        // Cells: 0=Check, 1=Total, 2=Price, 3=Qty, 4=Name
        const qtyCell = row.cells[3];
        const qty = parseFloat(qtyCell.getAttribute('data-qty')) || parseFloat(qtyCell.innerText) || 0;
        const originalPrice = parseFloat(row.getAttribute('data-original-price')) || parseFloat(row.cells[2].innerText) || 0;
        const noteExtraPrice = parseFloat(row.getAttribute('data-note-price')) || 0;
        const itemDiscountPercent = parseFloat(row.getAttribute('data-item-discount')) || 0;

        // السعر الفعلي للقطعة (سعر الصنف + السعر الإضافي للملاحظة)
        const unitPriceWithNote = originalPrice + noteExtraPrice;

        // حساب السعر بعد خصم الصنف
        const discountAmount = (unitPriceWithNote * itemDiscountPercent) / 100;
        const priceAfterDiscount = unitPriceWithNote - discountAmount;

        // حساب الإجمالي للصنف (يُحسب السعر الإضافي حسب الكمية بالكامل)
        const itemTotal = priceAfterDiscount * qty;

        // تحديث خلية الإجمالي في الجدول
        row.cells[1].innerText = isStaffOrder ? '0.00' : Number(itemTotal.toFixed(2));

        subTotalAmount += itemTotal;
        totalSandwiches += qty;
    });

    let deliveryFee = 0;
    if (currentSaleType === 'توصيل' && !isStaffOrder) {
        const deliveryFeeElement = document.getElementById("deliveryFee");
        // Get fee from label text (which is set by updateDeliveryFeeElements)
        deliveryFee = deliveryFeeElement ? (parseFloat(deliveryFeeElement.innerText) || 0) : 0;

        // Fallback to client data if 0
        if (deliveryFee === 0 && currentClientData && currentClientData.deliveryFee) {
            deliveryFee = parseFloat(currentClientData.deliveryFee);
        }
    }

    // حساب الخصم العام على الطلب
    const discountAmount = isStaffOrder ? 0 : (subTotalAmount * currentDiscountPercentage) / 100;

    // حساب خدمة وضريبة الصالة إذا كان طلب صالة
    let hallServiceAmount = 0;
    let hallTaxAmount = 0;
    const selectedTableData = JSON.parse(localStorage.getItem('selected_table') || '{}');

    if (currentSaleType.includes('صالة') && selectedTableData.hallId && !isStaffOrder) {
        const hServicePercent = parseFloat(selectedTableData.hallService) || 0;
        const hTaxPercent = parseFloat(selectedTableData.hallTax) || 0;

        hallServiceAmount = (subTotalAmount * hServicePercent) / 100;
        hallTaxAmount = (subTotalAmount * hTaxPercent) / 100;

        // Show/Hide rows
        const serviceRow = document.getElementById('hallServiceRow');
        const taxRow = document.getElementById('hallTaxRow');
        const serviceVal = document.getElementById('hallServiceAmount');
        const taxVal = document.getElementById('hallTaxAmount');

        if (serviceRow) serviceRow.style.display = hallServiceAmount > 0 ? 'flex' : 'none';
        if (taxRow) taxRow.style.display = hallTaxAmount > 0 ? 'flex' : 'none';
        if (serviceVal) serviceVal.innerText = hallServiceAmount.toFixed(2);
        if (taxVal) taxVal.innerText = hallTaxAmount.toFixed(2);
    } else {
        const serviceRow = document.getElementById('hallServiceRow');
        const taxRow = document.getElementById('hallTaxRow');
        if (serviceRow) serviceRow.style.display = 'none';
        if (taxRow) taxRow.style.display = 'none';
    }

    // الإجمالي بعد الخصم وإضافة رسوم التوصيل والخدمة والضريبة
    const finalTotal = isStaffOrder ? 0 : (subTotalAmount - discountAmount) + deliveryFee + hallServiceAmount + hallTaxAmount;

    // Update UI
    const totalSandwichesElement = document.getElementById("totalSandwiches");
    if (totalSandwichesElement) totalSandwichesElement.innerText = totalSandwiches;

    // عرض قيمة الخصم
    const discountAmountElement = document.getElementById("discountAmount");
    if (discountAmountElement) {
        discountAmountElement.innerText = isStaffOrder ? '0.00' : discountAmount.toFixed(2);
    }

    const totalAmountElement = document.getElementById("totalAmountt");
    if (totalAmountElement) totalAmountElement.innerText = Number(finalTotal.toFixed(2));
}

function resetOrderToTakeAway() {
    // 1. Clear Table
    const tableBody = document.querySelector("#data-table tbody");
    if (tableBody) tableBody.innerHTML = '';

    // 2. Reset Client Data
    currentSaleType = 'تيك اواي';
    currentClientData = null;

    // 3. Reset Discount
    currentDiscountPercentage = 0;

    // 4. Reset Staff Order
    localStorage.removeItem('isStaffOrder');
    localStorage.removeItem('staffOrderName');

    // 5. Clear URL Params
    if (window.history.pushState) {
        const newUrl = window.location.protocol + "//" + window.location.host + window.location.pathname;
        window.history.pushState({ path: newUrl }, '', newUrl);
    }

    // 6. Update UI
    updateClientInfoDisplay(null);
    localStorage.removeItem('selected_table');
    updateTotals();
    clearQuantity();
    updateOrderHeader();
}

// ==========================================
// 4. Invoice Saving & Printing
// ==========================================

async function generateInvoiceNumber() {
    // 1. التحقق مما إذا كانت الفاتورة قيد التعديل
    const editingNumber = localStorage.getItem('editingInvoiceNumber');
    if (editingNumber) {
        localStorage.removeItem('editingInvoiceNumber');
        return parseInt(editingNumber);
    }

    // 2. الحصول على الرقم فوراً من الذاكرة المحلية (بدون انتظار شبكي لتسريع الأداء)
    const localLast = parseInt(localStorage.getItem('lastInvoiceNumber')) || 0;
    const invoices = JSON.parse(localStorage.getItem('invoices') || '[]');
    const maxInLocalInvoices = invoices.reduce((max, inv) => Math.max(max, parseInt(inv.number) || 0), 0);
    let lastInvoiceNumber = Math.max(localLast, maxInLocalInvoices);

    let newInvoiceNumber = lastInvoiceNumber + 1;
    localStorage.setItem('lastInvoiceNumber', newInvoiceNumber);

    // 3. مزامنة رقم الفاتورة مع السيرفر في الخلفية (غير محظور للواجهة)
    if (window.DB && typeof DB.getLatestInvoiceNumber === 'function') {
        DB.getLatestInvoiceNumber().then(serverLast => {
            if (serverLast >= newInvoiceNumber) {
                const corrected = serverLast + 1;
                localStorage.setItem('lastInvoiceNumber', corrected);
            }
        }).catch(() => {});
    }

    return newInvoiceNumber;
}
 function getNextInvoiceNumber() {
    const editingNumber = localStorage.getItem('editingInvoiceNumber');
    if (editingNumber) return parseInt(editingNumber);

    // قراءة أحدث رقم فاتورة من الذاكرة المحلية أو من مصفوفة الفواتير المحفوظة لضمان التزامن
    let invoices = [];
    try { invoices = JSON.parse(localStorage.getItem('invoices')) || []; } catch(e) {}
    const maxInvoices = invoices.reduce((max, inv) => Math.max(max, parseInt(inv.number) || 0), 0);
    let localLast = parseInt(localStorage.getItem('lastInvoiceNumber')) || 0;
    
    let correctLast = Math.max(localLast, maxInvoices);
    return correctLast + 1;
}

async function saveInvoice() {
    const tableRows = document.querySelectorAll("#data-table tbody tr");
    if (tableRows.length === 0) {
        return null;
    }

    const isStaffOrder = localStorage.getItem('isStaffOrder') === 'true';
    const staffName = localStorage.getItem('staffOrderName') || 'موظف غير معروف';

    // 1. Collect Items
    const items = [];
    let subTotal = 0;
    tableRows.forEach(row => {
        const cells = row.cells;
        // Cells: 0=Check, 1=Total, 2=Price, 3=Qty, 4=Name
        const itemName = row.getAttribute('data-base-name') || cells[4].innerText.replace(' 📝', '').trim();
        const itemLabel = row.getAttribute('data-item-label') || '';
        const quantity = parseFloat(cells[3].innerText) || 0;
        const price = parseFloat(cells[2].innerText) || 0;
        const itemDiscount = parseFloat(row.getAttribute('data-item-discount')) || 0;
        const total = parseFloat(cells[1].innerText) || 0;
        const originalPrice = parseFloat(row.getAttribute('data-original-price')) || price;

        // Check for notes
        const note = row.getAttribute('data-note') || '';
        const notePrice = parseFloat(row.getAttribute('data-note-price')) || 0;
        const effectivePrice = originalPrice + notePrice;

        const itemType = row.getAttribute('data-item-type') || 'product';
        const dealId = row.getAttribute('data-deal-id') || null;
        const dealComponentsRaw = row.getAttribute('data-deal-components');
        let dealComponents = null;
        try {
            if (dealComponentsRaw) dealComponents = JSON.parse(dealComponentsRaw);
        } catch (e) { }

        items.push({
            name: itemName,
            label: itemLabel,
            qty: quantity,
            price: isStaffOrder ? 0 : effectivePrice,
            basePrice: isStaffOrder ? 0 : originalPrice,
            notePrice: isStaffOrder ? 0 : notePrice,
            total: isStaffOrder ? 0 : total,
            note: note,
            itemDiscount: isStaffOrder ? 0 : itemDiscount,
            priceAfterDiscount: isStaffOrder ? 0 : (effectivePrice * (1 - itemDiscount / 100)),
            type: itemType,
            dealId: dealId,
            components: dealComponents
        });
        subTotal += total;
    });

    // 2. Calculate Totals
    let deliveryFee = 0;
    if (currentSaleType === 'توصيل' && !isStaffOrder) {
        const deliveryFeeElement = document.getElementById("deliveryFee");
        deliveryFee = deliveryFeeElement ? (parseFloat(deliveryFeeElement.innerText) || 0) : 0;
        if (deliveryFee === 0 && currentClientData && currentClientData.deliveryFee) {
            deliveryFee = parseFloat(currentClientData.deliveryFee);
        }
    }

    // حساب الخصم
    const discountAmount = isStaffOrder ? 0 : (subTotal * currentDiscountPercentage) / 100;

    // حساب خدمة وضريبة الصالة
    let hallServiceAmount = 0;
    let hallTaxAmount = 0;
    let hallServicePercent = 0;
    let hallTaxPercent = 0;

    const selectedTableData = JSON.parse(localStorage.getItem('selected_table') || '{}');
    if (currentSaleType.includes('صالة') && selectedTableData.hallId && !isStaffOrder) {
        hallServicePercent = parseFloat(selectedTableData.hallService) || 0;
        hallTaxPercent = parseFloat(selectedTableData.hallTax) || 0;
        hallServiceAmount = (subTotal * hallServicePercent) / 100;
        hallTaxAmount = (subTotal * hallTaxPercent) / 100;
    }

    const finalTotal = isStaffOrder ? 0 : (subTotal - discountAmount) + deliveryFee + hallServiceAmount + hallTaxAmount;

    // 3. Generate or get existing invoice number
    const invoiceNumber = await generateInvoiceNumber();
    const timestamp = new Date().toLocaleString('ar-EG');

    let tableNum = '';
    let tableLocation = '';
    const selectedTable = localStorage.getItem('selected_table');
    if (selectedTable) {
        try {
            const tableObj = JSON.parse(selectedTable);
            tableNum = tableObj.tableNumber || '';
            tableLocation = tableObj.location || '';
        } catch (e) { }
    }

    // Fallback split if needed
    if (!tableNum && currentSaleType.startsWith('صالة')) {
        tableNum = currentSaleType.split(' طاوله رقم ')[1] || currentSaleType.split(' طاولة ')[1] || '';
    }

    const paymentInfo = window.currentPaymentInfo || { method: 'كاش', paid: finalTotal, change: 0 };

    let cashierName = 'غير محدد';
    try {
        const currentUserData = localStorage.getItem('currentUser');
        if (currentUserData) {
            const currentUser = JSON.parse(currentUserData);
            cashierName = currentUser.fullName || currentUser.username || 'غير محدد';
        }
    } catch (e) { }

    const invoice = {
        number: invoiceNumber,
        timestamp: timestamp,
        date: timestamp,
        saleType: isStaffOrder ? 'طلب موظفين' : (currentSaleType.startsWith('صالة') ? 'صالة' : currentSaleType),
        tableNumber: tableNum,
        location: tableLocation,
        client: currentClientData,
        clientName: isStaffOrder ? staffName : (currentClientData ? currentClientData.name : ''),
        clientPhone: currentClientData ? currentClientData.phone : '',
        clientAddress: currentClientData ? currentClientData.address : '',
        items: items,
        subtotal: isStaffOrder ? 0 : subTotal,
        discountPercentage: isStaffOrder ? 0 : currentDiscountPercentage,
        discountAmount: isStaffOrder ? 0 : discountAmount,
        deliveryFee: isStaffOrder ? 0 : deliveryFee,
        hallServiceAmount: isStaffOrder ? 0 : hallServiceAmount,
        hallTaxAmount: isStaffOrder ? 0 : hallTaxAmount,
        total: isStaffOrder ? 0 : finalTotal,
        paymentMethod: isStaffOrder ? 'مجاني' : paymentInfo.method,
        amountPaid: isStaffOrder ? 0 : paymentInfo.paid,
        change: isStaffOrder ? 0 : paymentInfo.change,
        cashier: cashierName,
        staffName: isStaffOrder ? staffName : '',
        isStaffOrder: isStaffOrder,
        driver: '',
        status: 'paid' // Default status for new/edited invoices
    };

    // 4. Save to LocalStorage
    let invoices = JSON.parse(localStorage.getItem('invoices')) || [];

    const maxOrdersLimit = parseInt(localStorage.getItem('maxOrdersLimit')) || 0;
    const maxTotalSalesLimit = parseFloat(localStorage.getItem('maxTotalSalesLimit')) || 0;

    // Check if this invoice number already exists (editing case)
    const existingIndex = invoices.findIndex(inv => inv.number === invoiceNumber);
    if (existingIndex !== -1) {
        // الحفاظ على تاريخ الإنشاء الأصلي عند التعديل لضمان بقاء الفاتورة في نفس اليوم بالتقارير
        invoice.date = invoices[existingIndex].date || invoices[existingIndex].timestamp || invoice.date;
        invoice.timestamp = invoices[existingIndex].timestamp || invoice.timestamp;

        // إدارة المخزون عند التعديل: استرجاع الكميات القديمة قبل حفظ الجديدة
        revertInventoryStock(invoices[existingIndex].items);
        invoices[existingIndex] = invoice;
    } else {
        // Add new invoice - Check Limits First

        // 1. Max Orders Count Limit
        if (maxOrdersLimit > 0) {
            while (invoices.length >= maxOrdersLimit) {
                invoices.shift();
            }
        }

        // 2. Max Total Sales Value Limit
        if (maxTotalSalesLimit > 0) {
            let currentTotal = invoices.reduce((sum, inv) => sum + (parseFloat(inv.total) || 0), 0) + invoice.total;
            while (currentTotal > maxTotalSalesLimit && invoices.length > 0) {
                const removedInv = invoices.shift();
                currentTotal -= (parseFloat(removedInv.total) || 0);
            }
        }

        invoices.push(invoice);
    }

    // إدارة المخزون: الخصم الذكي لتجنب التكرار مع "تجهيز المطبخ"
    let itemsToDeduct = items.map(idx => ({ name: idx.name, qty: idx.qty, label: idx.label, type: idx.type || 'product', components: idx.components || null }));

    if (invoice.saleType === 'صالة' && window.initialHallOrderItems && window.initialHallOrderItems.length > 0) {
        // إذا كان أوردر صالة وتم إرساله للمطبخ سابقاً، نخصم فقط الزيادات التي تمت بعد آخر تجهيز
        const initialMap = new Map();
        window.initialHallOrderItems.forEach(i => {
            const k = i.name + (i.note || '');
            initialMap.set(k, (initialMap.get(k) || 0) + (parseFloat(i.quantity) || parseFloat(i.qty) || 0));
        });

        const finalItemsToDeduct = [];
        items.forEach(item => {
            const k = item.name + (item.note || '');
            const oldQty = initialMap.get(k) || 0;
            if (item.qty > oldQty) {
                finalItemsToDeduct.push({ name: item.name, qty: item.qty - oldQty, label: item.label });
            }
        });
        itemsToDeduct = finalItemsToDeduct;
    }

    // تنفيذ الخصم النهائي
    if (itemsToDeduct.length > 0) {
        decrementInventoryStock(itemsToDeduct);
    }

    localStorage.setItem('invoices', JSON.stringify(invoices));

    // PUSH TO DATABASE (Background - Non-blocking for UI)
    if (window.DB) {
        // We push ONLY the current invoice for significant performance gain
        DB.push('invoices', invoice).catch(err => console.error("Sync Error:", err));
        DB.request('/settings', 'POST', { key: 'lastInvoiceNumber', value: invoiceNumber.toString() }).catch(err => console.error("Sync Error:", err));
    }

    return invoiceNumber;
}

async function printInvoice(forceFull = false, excludeKitchen = false) {
    try {
        const isEditMode = !!localStorage.getItem('editingInvoiceNumber');

        // 1. توليد رقم الفاتورة وجلب بيانات الأصناف فوراً من الواجهة بدون انتظار السيرفر
        const savedInvoiceNumber = await generateInvoiceNumber();
        if (!savedInvoiceNumber) return false;

        const isStaffOrder = localStorage.getItem('isStaffOrder') === 'true';
        const staffName = localStorage.getItem('staffOrderName') || 'موظف غير معروف';

        // تجميع عناصر الفاتورة فوراً من الجدول (In-Memory)
        const tableRows = document.querySelectorAll("#data-table tbody tr");
        if (tableRows.length === 0) return false;

        const items = [];
        let subTotal = 0;
        tableRows.forEach(row => {
            const cells = row.cells;
            const itemName = row.getAttribute('data-base-name') || cells[4].innerText.replace(' 📝', '').trim();
            const itemLabel = row.getAttribute('data-item-label') || '';
            const quantity = parseFloat(cells[3].innerText) || 0;
            const price = parseFloat(cells[2].innerText) || 0;
            const itemDiscount = parseFloat(row.getAttribute('data-item-discount')) || 0;
            const total = parseFloat(cells[1].innerText) || 0;
            const originalPrice = parseFloat(row.getAttribute('data-original-price')) || price;

            const note = row.getAttribute('data-note') || '';
            const notePrice = parseFloat(row.getAttribute('data-note-price')) || 0;
            const effectivePrice = originalPrice + notePrice;

            items.push({
                name: itemName,
                label: itemLabel,
                qty: quantity,
                price: isStaffOrder ? 0 : effectivePrice,
                basePrice: isStaffOrder ? 0 : originalPrice,
                notePrice: isStaffOrder ? 0 : notePrice,
                total: isStaffOrder ? 0 : total,
                note: note,
                itemDiscount: isStaffOrder ? 0 : itemDiscount,
                priceAfterDiscount: isStaffOrder ? 0 : (effectivePrice * (1 - itemDiscount / 100))
            });
            subTotal += total;
        });

        // حساب الإجماليات سريعا 
        let deliveryFee = 0;
        if (currentSaleType === 'توصيل' && !isStaffOrder) {
            const deliveryFeeElement = document.getElementById("deliveryFee");
            deliveryFee = deliveryFeeElement ? (parseFloat(deliveryFeeElement.innerText) || 0) : 0;
            if (deliveryFee === 0 && currentClientData && currentClientData.deliveryFee) {
                deliveryFee = parseFloat(currentClientData.deliveryFee);
            }
        }

        const discountAmount = isStaffOrder ? 0 : (subTotal * currentDiscountPercentage) / 100;
        let hallServiceAmount = 0, hallTaxAmount = 0;
        const selectedTableData = JSON.parse(localStorage.getItem('selected_table') || '{}');
        if (currentSaleType.includes('صالة') && selectedTableData.hallId && !isStaffOrder) {
            hallServiceAmount = (subTotal * (parseFloat(selectedTableData.hallService) || 0)) / 100;
            hallTaxAmount = (subTotal * (parseFloat(selectedTableData.hallTax) || 0)) / 100;
        }

        const finalTotal = isStaffOrder ? 0 : (subTotal - discountAmount) + deliveryFee + hallServiceAmount + hallTaxAmount;
        const timestamp = new Date().toLocaleString('ar-EG');

        let cashierName = 'غير محدد';
        try {
            const currentUserData = localStorage.getItem('currentUser');
            if (currentUserData) {
                const currentUser = JSON.parse(currentUserData);
                cashierName = currentUser.fullName || currentUser.username || 'غير محدد';
            }
        } catch (e) { }

        // كائن الفاتورة الجاهز للطباعة فوراً
        const invoiceToPrint = {
            number: savedInvoiceNumber,
            timestamp: timestamp,
            date: timestamp,
            saleType: isStaffOrder ? 'طلب موظفين' : (currentSaleType.startsWith('صالة') ? 'صالة' : currentSaleType),
            tableNumber: selectedTableData.tableNumber || '',
            location: selectedTableData.location || '',
            client: currentClientData,
            clientName: isStaffOrder ? staffName : (currentClientData ? currentClientData.name : ''),
            clientPhone: currentClientData ? currentClientData.phone : '',
            clientAddress: currentClientData ? currentClientData.address : '',
            items: items,
            subtotal: isStaffOrder ? 0 : subTotal,
            discountPercentage: isStaffOrder ? 0 : currentDiscountPercentage,
            discountAmount: isStaffOrder ? 0 : discountAmount,
            deliveryFee: isStaffOrder ? 0 : deliveryFee,
            hallServiceAmount: isStaffOrder ? 0 : hallServiceAmount,
            hallTaxAmount: isStaffOrder ? 0 : hallTaxAmount,
            total: isStaffOrder ? 0 : finalTotal,
            paymentMethod: isStaffOrder ? 'مجاني' : (window.currentPaymentInfo?.method || 'كاش'),
            amountPaid: isStaffOrder ? 0 : (window.currentPaymentInfo?.paid || finalTotal),
            change: isStaffOrder ? 0 : (window.currentPaymentInfo?.change || 0),
            cashier: cashierName,
            staffName: isStaffOrder ? staffName : '',
            isStaffOrder: isStaffOrder,
            driver: '',
            status: 'paid',
            isNewOrder: !isEditMode
        };

        // ⚡ ضبط وضع الطباعة وقراءته بالطريقة الصحيحة
        localStorage.setItem('printMode', 'separate');
        const _printMode = localStorage.getItem('printMode') || 'separate';
        const isHallOrder = invoiceToPrint.saleType?.includes('صالة');
        
        if (isEditMode && !forceFull) {
            printKitchenInvoiceAuto(invoiceToPrint);
        } else if (_printMode === 'merged') {
            printBothInvoicesCombined(invoiceToPrint);
        } else {
            // 1. ⚡ إجباري وفوري: طباعة فاتورة الكاشير أولاً بأقصى سرعة
            await printInvoiceContentAuto(invoiceToPrint);

            // 2. ⚡ إجباري وفوري: طباعة فاتورة المطبخ مباشرة بعدها دون أي تأخير
            if (!excludeKitchen || !isHallOrder) {
                await printKitchenInvoiceAuto(invoiceToPrint);
            }
        }

        // 🔄 الحفظ أولاً قبل مسح الشاشة (FIX: منع اختفاء الفاتورة عند العودة للشاشة)
        try {
            await saveInvoice();
        } catch (saveErr) {
            console.error("Save Error:", saveErr);
        }

        // ⚡ تفريغ الشاشة والمسودة للطلب التالي (بعد الحفظ مباشرة)
        resetOrderToTakeAway();
        clearOrderDraft();
        localStorage.removeItem('editingInvoiceNumber');
        localStorage.removeItem('tempInvoiceBackup');

        return true;
    } catch (error) {
        console.error("Print Error:", error);
        if (typeof showPremiumAlert === 'function') {
            showPremiumAlert("❌ حدث خطأ أثناء إرسال أمر الطباعة: " + error.message, "error");
        }
        return false;
    }
}

// الطباعة المدمجة: فاتورة الكاشير وفاتورة المطبخ في ملف واحد مع فاصل صفحات
function printBothInvoicesCombined(invoice) {
    const savedLogo = localStorage.getItem('shopLogo');
    const logoPath = savedLogo && savedLogo.trim() !== "" ? savedLogo : "logo.png";

    const savedSlogan = localStorage.getItem('shopSlogan');
    const sloganHtml = savedSlogan && savedSlogan.trim() !== "" ? `<div class="slogan">${savedSlogan}</div>` : '';

    const dateObj = new Date();
    const date = dateObj.toLocaleDateString('ar-EG');
    const time = dateObj.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

    let cashierName = 'غير محدد';
    try {
        const currentUserData = localStorage.getItem('currentUser');
        if (currentUserData) {
            const currentUser = JSON.parse(currentUserData);
            cashierName = currentUser.fullName || currentUser.username || 'غير محدد';
        }
    } catch (e) {
        console.error('Error getting current user:', e);
    }

    const isStaffOrder = invoice.isStaffOrder || false;
    const staffName = invoice.staffName || 'موظف';

    const totalSandwiches = invoice.items.reduce((sum, item) => sum + item.qty, 0);
    let clientInfo = '';
    if (isStaffOrder) {
        clientInfo = `
            <div style="border-top: 1px dashed #000; margin: 5px 0;"></div>
            <div style="text-align: center; font-weight: bold; font-size: 13px;">
                👤 طلب موظف: ${staffName}
            </div>
            <hr>
        `;
    } else if (invoice.saleType === 'توصيل' && invoice.client) {
        const driverDisplay = invoice.driver ? `<div style="margin-top:5px; border-top: 1px dashed #ccc; padding-top:2px;">السائق: <strong>${invoice.driver}</strong></div>` : '';
        clientInfo = `
            <div style="border-top: 1px dashed #000; margin: 5px 0;"></div>
            <div style="text-align: right; font-weight: bold; font-size: 12px;">
             ${driverDisplay}
            <div>تليفون: ${invoice.client.phone || '---'}</div>
                <div>العميل: ${invoice.client.name || '---'}</div>
                <div>العنوان: ${invoice.client.address || '---'}</div>
                
                <div style="display: flex; gap: 10px; margin-top: 2px;">
                    <span>عمارة: ${invoice.client.building || '-'}</span>
                    <span>دور: ${invoice.client.floor || '-'}</span>
                    <span>شقة: ${invoice.client.apartment || '-'}</span>
                </div>
               
            </div>
            <hr>
        `;
    }
    // ============ فاتورة الكاشير ============
    let cashierItemsHtml = invoice.items.map(item => {
        const hasDiscount = item.itemDiscount && item.itemDiscount > 0;
        const priceDisplay = hasDiscount
            ? `<span style="text-decoration: line-through; color: #000000ff;">${item.price.toFixed(2)}</span> <span style="color: #000000ff; font-weight: bold;">${item.priceAfterDiscount.toFixed(2)}</span>`
            : item.price.toFixed(2);

        const discountLabel = hasDiscount ? `<span style="font-size: 9px; color: #000000ff;"> (خصم ${item.itemDiscount}%)</span>` : '';

        if (isStaffOrder) {
            return `
            <tr>
                <td style="text-align: right;">${item.name}${item.label ? ' - ' + item.label : ''} ${item.note ? `<span style="font-size: 10px; font-weight: bold;">(${item.note})</span>` : ''}</td>
                <td style="text-align: center;" colspan="3">${formatQuantityInvoice(item.qty)}</td>
            </tr>
            `;
        }

        return `
        <tr>
            <td style="text-align: right;">${item.name}${item.label ? ' - ' + item.label : ''}${discountLabel} ${item.note ? `<span style="font-size: 10px; font-weight: bold;">(${item.note})</span>` : ''}</td>
            <td style="text-align: center;">${formatQuantityInvoice(item.qty)}</td>
            <td style="text-align: center;">${priceDisplay}</td>
            <td style="text-align: center;">${item.total.toFixed(2)}</td>
        </tr>
    `;
    }).join('');



    // ============ فاتورة المطبخ ============
    let kitchenItemsHtml = invoice.items.map(item => {
        const isNegative = item.qty < 0;
        const displayQty = Math.abs(item.qty);
        // totalSandwiches += item.qty; // Already calculated above

        const noteText = item.note ? `<span style="font-size: 10px; font-weight: bold;">(${item.note})</span>` : '';
        const minusLabel = isNegative ? ' <span style="font-weight:bold; font-size:14px;"></span>' : '';

        return `
            <tr>
            <td style="text-align: center; padding: 8px; font-weight: bold; font-size: 13px;">
                 ${isNegative ? '-' : ''}${formatQuantityInvoice(displayQty)}
            </td>
                <td style="text-align: right; padding: 8px; font-weight: bold; width:80px;">
                    ${item.name}${minusLabel}${noteText}
                </td>
              
            </tr>
        `;
    }).join('');

    const cashierPrinter = localStorage.getItem('cashierPrinterName') || 'foul';
    const kitchenPrinter = localStorage.getItem('kitchenPrinterName') || 'foul1';

    const headerPrices = isStaffOrder ? `
        <th style="text-align: right;">الصنف</th>
        <th style="text-align: right;" colspan="3">الكمية</th>
    ` : `
        <th style="text-align: right; width: 65%;">الصنف</th>
        <th style="text-align: center; max-width: 5%;">الكمية</th>
        <th style="text-align: center; max-width: 15%;">السعر</th>
        <th style="text-align: center; max-width: 10%;">إجمالي</th>
    `;

    const totalsHtml = isStaffOrder ? `
        <div style="text-align: center; font-weight: bold; font-size: 14px; margin-top: 10px; border-top: 2px solid #000; padding-top: 10px;">
            طلب داخلي (مجاني)
        </div>
    ` : `
        <div class="grand-total" ><span>الإجمالي:</span> <span>${invoice.subtotal.toFixed(2)} ج.م</span></div>
        ${invoice.discountAmount > 0 ? `<div class="grand-total"><span>خصم (${invoice.discountPercentage}%):</span> <span>-${invoice.discountAmount.toFixed(2)} ج.م</span></div>` : ''}
        ${invoice.deliveryFee ? `<div class="grand-total"><span>توصيل:</span> <span>+${invoice.deliveryFee.toFixed(2)} ج.م</span></div>` : ''}
        ${invoice.hallServiceAmount ? `<div class="grand-total"><span>الخدمة:</span> <span>+${invoice.hallServiceAmount.toFixed(2)} ج.م</span></div>` : ''}
        ${invoice.hallTaxAmount ? `<div class="grand-total"><span>الضريبة:</span> <span>+${invoice.hallTaxAmount.toFixed(2)} ج.م</span></div>` : ''}
        
        <div class="grand-total" style="font-size: 13px;"><span>الاجمالي النهائي:</span> <span>${invoice.total.toFixed(2)} ج.م</span></div>

        <div class="grand-total" style="  border-style:dashed;"><span>طريقة الدفع:</span> <span>${invoice.paymentMethod || 'كاش'}</span></div>
    `;

    // ============ HTML المدمج ============
    const combinedHtml = `
        <!DOCTYPE html>
        <html lang="ar" dir="rtl">
        <head>
            <meta charset="UTF-8">
            <title>${cashierPrinter}</title>
            <style>
                @media print {
                    @page { size: 80mm auto; margin: 0; }
                    body { font-family: 'Tahoma', sans-serif; margin: 0; padding: 0; direction: rtl; width: 75mm; }
                    .page-break { page-break-after: always; display: block;   margin: 2px 0; }
                }
                body { font-family: 'Tahoma', sans-serif; margin: 0; padding: 2mm; width: 98%; direction: rtl; text-align: center; font-size: 11px; line-height: 1.4; color: #000; }
                
                .invoice-page { padding: 0; }
                .logo { width: 100%; height: auto; max-height: 120px; margin-bottom: 8px; filter: grayscale(1); }
                .slogan { font-weight: bold; font-size: 15px; margin-bottom: 8px; font-family: 'Cairo', sans-serif; border-bottom: 1px solid #000; padding-bottom: 5px; white-space: pre-line; }
                
                .black-box {
                    border: 1px solid #000;
                    padding: 6px;
                    margin: 4px 0;
                    font-weight: 800;
                    border-radius: 6px;
                    background: #f0f0f0;
                    -webkit-print-color-adjust: exact;
                }
                
                .flex-between { display: flex; justify-content: space-between; align-items: center; }
                
                table { width: 98%; border-collapse: collapse; margin: 8px 0; }
                th { border: 2px solid #000; font-weight: 900;   font-size: 12px; }
                td {  border: 1px solid #9e9a9a; font-weight: bold; font-size: 10px; }
                
                .totals-box {
                    border: 1px solid #000;
            border: 2px solid #000;            margin: 3px 0;
                    font-weight: 800;
                    display: flex;
                    justify-content: space-between;
                    border-radius: 4px;
                    font-size: 12px;
                }
                
                .grand-total {
                    border: 2px solid #000;
                    padding: 8px;
                    margin: 3px 0;
                    
                    font-weight: 900;
                    display: flex;
                    justify-content: space-between;
                    border-radius: 8px;
                    font-size: 13px;
                    background: #fff;
                    color: #000;
                    -webkit-print-color-adjust: exact;
                }
                
                .footer { margin-top: 5px; font-size: 13px; font-weight: 900;    }
                
                /* Kitchen Specific */
                .kitchen-header {
                    font-size: 15px;
                    font-weight: 900;
                    border: 2px solid #000;
                    padding: 8px;
                    margin-bottom: 10px;
                    border-radius: 10px;
                }
                .invoice-pagee{ margin-top:7px;}
                .info-box {
                    border: 1px solid #000;
                    border-radius: 8px;
                    padding: 6px;
                    margin-bottom: 8px;
                    font-weight: 800;
                    font-size: 12px;
                    text-align: right;
                }
                
                .kitchen-table th { font-size: 14px; background:#000; color:#fff; }
                .kitchen-table td { font-size: 10px; padding: 4px 1px; font-weight: bold; }
                .footer-line{ font-size:15px; font-weight: bold;}
                
                .item-note { font-size: 11px; font-weight: bold; background: #eee; padding: 2px 4px; border-radius: 4px; display: block; margin-top: 2px; }
            </style>
        </head>
        <body>
            <!-- =========== فاتورة الكاشير =========== -->
            <div class="invoice-page">
                <img src="${logoPath}" class="logo">
                ${sloganHtml}
                
                <div class="black-box" style="background:none;">
                    <div class="flex-between" >
                        <span>رقم الفاتورة: ${invoice.number}</span>
                        <span>${invoice.saleType}${invoice.tableNumber ? ' (طاولة ' + invoice.tableNumber + ')' : ''}</span>
                    </div>
                </div>
                
                <div class="black-box" style="background:none;">
                    <div class="flex-between">
                        <span>الكاشير: ${cashierName}</span>
                        <span>${date} ${time}</span>
                    </div>
                </div>
                ${clientInfo}
                
                <table>
                    <thead>
                        <tr>
                            ${headerPrices}
                        </tr>
                    </thead>
                    <tbody>
                        ${cashierItemsHtml}
                    </tbody>
                </table>

                ${totalsHtml}
                
                <div class="footer">❤️ شكراً لزيارتكم ❤️</div>
            </div>

            <!-- =========== فاصل صفحات =========== -->
            <div class="page-break"></div>

            <!-- =========== فاتورة المطبخ =========== -->
            <div class="invoice-pagee">
                <div class="kitchen-header">** ${invoice.saleType}${invoice.isNewOrder ? ' (جديد)' : ''}${invoice.tableNumber ? ' - ط ' + invoice.tableNumber : ''} **</div>
                
                <div class="info-box">
                    <div class="flex-between">
                        <span>الفاتورة: </span>
                        <span>#${invoice.number}</sapn>
                    </div>
                    <div class="flex-between">
                    <span>${time}</span>
                    <div style="margin-top:4px;"> ${date}</div>
                </div>
                </div>
                
                ${isStaffOrder ? `<div style="font-size: 18px; font-weight: 900; margin: 10px 0; border: 1px solid #000; padding: 5px;">👤 ${staffName}</div>` : ''}

                <table class="kitchen-table">
                    <thead>
                        <tr>
                            <th style="width: 20%;  text-align: right;">الكمية</th>
                            <th style="width: 80%;  text-align: right;"> الصنــــــــــــــــــــف</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${kitchenItemsHtml}
                    </tbody>
                </table>
                <div class="footer-line">إجمالي الأصناف: ${totalSandwiches}</div>
            </div>
        </body>
        </html>
    `;

    // ⚡ وضع الدمج: استخراج الطابعة الافتراضية المحددة للدمج
    const _defaultMergedPrinter = (function() {
        const savedDefault = localStorage.getItem('defaultMergedPrinter');
        if (savedDefault && !savedDefault.toLowerCase().includes('fax') && !savedDefault.toLowerCase().includes('pdf')) return savedDefault;
        try {
            const locs = JSON.parse(localStorage.getItem('printerLocations') || '[]');
            const cashLoc = locs.find(l => l && (l.invoiceType === 'cash' || !l.invoiceType) && l.printer && !l.printer.toLowerCase().includes('fax'));
            if (cashLoc) return cashLoc.printer;
            const anyLoc = locs.find(l => l && l.printer && !l.printer.toLowerCase().includes('fax') && !l.printer.toLowerCase().includes('pdf'));
            if (anyLoc) return anyLoc.printer;
        } catch(e) {}
        return localStorage.getItem('cashierPrinterName') || 'مطبخ';
    })();

    // ⚡ 1. الطباعة الفورية الصامتة عبر المتصفح (Chrome kiosk-printing) — تبدأ في أقل من 10ms
    try {
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = 'none';
        iframe.style.visibility = 'hidden';
        document.body.appendChild(iframe);

        const doc = iframe.contentWindow.document;
        doc.open();
        doc.write(combinedHtml);
        doc.close();

        iframe.contentWindow.focus();
        iframe.contentWindow.print();
        setTimeout(() => {
            if (document.body.contains(iframe)) document.body.removeChild(iframe);
        }, 1000);
    } catch(e) {
        console.warn('Fast merged iframe print error:', e);
    }

    // ⚡ 2. إرسال أمر الطباعة أيضاً لسيرفر الطباعة كضمان للطابعة الافتراضية المحددة
    if (_defaultMergedPrinter && typeof sendToPrintServer === 'function') {
        sendToPrintServer(_defaultMergedPrinter, combinedHtml, {
            action: 'requestAction:cashier',
            skipRouter: true
        }).catch(() => {});
    }
}

// ... (printInvoiceContent remains unchanged) ...

function printReprintKitchenInvoice(invoice) {
    // Helper to format date/time
    const dateObj = new Date();
    const date = dateObj.toLocaleDateString('ar-EG');
    const time = dateObj.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

    let totalSandwiches = 0;
    let rowsHTML = invoice.items.map(item => {
        totalSandwiches += item.qty;
        // Note is now appended to the name
        const noteText = item.note ? `<span style="font-size: 10px; font-weight: bold;">(${item.note})</span>` : '';
        return `
            <tr>
                <td style="text-align: right; padding: 8px; font-weight: bold;">${item.name}${noteText}</td>
                <td style="text-align: center; padding: 8px; font-weight: bold;">${item.price.toFixed(2)}</td>
                <td style="text-align: center; padding: 8px; font-weight: bold; font-size: 18px;">${item.qty}</td>
            </tr>
        `;
    }).join('');

    const kitchenPrinter = localStorage.getItem('kitchenPrinterName') || 'foul1';

    const html = `
        <!DOCTYPE html>
        <html dir="rtl" lang="ar">
        <head>
            <meta charset="UTF-8">
            <title>${kitchenPrinter}</title>
            <style>
                @media print {
                    @page { size: 70mm auto; margin: 0; }
                    body { font-family: 'Tahoma', sans-serif; margin: 0; padding: 5px; direction: rtl; width: 98%; }
                }
                body { font-family: 'Tahoma', sans-serif; margin: 0; padding: 5px; direction: rtl; text-align: center; }
                
                .header-black {
                    background: #000;
                    color: #fff;
                    padding: 10px;
                    font-size: 24px;
                    font-weight: bold;
                    border-radius: 8px;
                    margin-bottom: 10px;
                }
                
                .info-box {
                    border: 2px solid #000;
                    border-radius: 8px;
                    padding: 10px;
                    margin-bottom: 10px;
                    font-weight: bold;
                    font-size: 16px;
                }
                
                .info-row { display: flex; justify-content: space-between; margin-bottom: 5px; }
                
                table { width: 98%; border-collapse: collapse; margin-bottom: 10px; }
                th { background: #000; color: #fff; padding: 8px; font-size: 18px; }
                td { border-bottom: 1px dashed #ccc; font-size: 16px; font-weight: bold;}
                
                .footer-line {
                    border-top: 2px solid #000;
                    padding-top: 5px;
                    font-weight: bold;
                    font-size: 18px;
                }
            </style>
        </head>
        <body>
            <div class="header-black">${invoice.saleType}${invoice.tableNumber ? ' - طاولة ' + invoice.tableNumber : ''}</div>
            
            <div class="info-box">
                <div class="info-row">
                    <span>رقم الفاتورة:</span>
                    <span>#${invoice.number}</span>
                </div>
                <div class="info-row">
                    <span>التاريخ:</span>
                    <span>${date}</span>
                </div>
                <div class="info-row">
                    <span>الوقت:</span>
                    <span>${time}</span>
                </div>
            </div>
            
            <div style="border-top: 2px solid #000; margin-bottom: 10px;"></div>

            <table>
                <thead>
                    <tr>
                        <th style="width: 45%;">الصنف</th>
                        <th style="width: 25%;">السعر</th>
                        <th style="width: 30%;">الكمية</th>
                    </tr>
                </thead>
                <tbody>
                    ${rowsHTML}
                </tbody>
            </table>
            
            <div style="border-top: 1px dashed #ccc; margin-bottom: 10px;"></div>
            
            <div class="footer-line">إجمالي القطع: ${totalSandwiches}</div>
        </body>
        </html>
    `;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = 'none';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(html);
    doc.close();

    iframe.onload = () => {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
        setTimeout(() => {
            if (document.body.contains(iframe)) document.body.removeChild(iframe);
        }, 1000);
    };
}

// ============================================================
// تحديد طابعة الكاشير:
// الأولوية الأولى والمطلقة: الطابعة المحددة بنوع "كاش" في شاشة إعدادات الطباعة
// ============================================================
let _windowsDefaultPrinterCache = null;
async function fetchWindowsDefaultPrinter() {
    if (_windowsDefaultPrinterCache !== null) return _windowsDefaultPrinterCache;
    try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 2000);
        const r = await fetch('http://localhost:3001/default-printer', { signal: ctrl.signal });
        clearTimeout(tid);
        if (r.ok) {
            const data = await r.json();
            if (data && data.name && data.name.trim()) {
                _windowsDefaultPrinterCache = data.name.trim();
                return _windowsDefaultPrinterCache;
            }
        }
    } catch(e) {}
    _windowsDefaultPrinterCache = '';
    return '';
}

function resolveCashierPrinter() {
    let printerLocationsList = [];
    try {
        printerLocationsList = JSON.parse(localStorage.getItem('printerLocations') || '[]');
    } catch(e) { printerLocationsList = []; }

    // 1. 🥇 الأولوية المطلقة: أي موقع مضاف في إعدادات الطباعة ونوعه 'cash'
    const cashLoc = printerLocationsList.find(loc =>
        loc && loc.invoiceType === 'cash' && loc.printer &&
        !loc.printer.toLowerCase().includes('fax') && !loc.printer.toLowerCase().includes('pdf')
    );
    if (cashLoc) return cashLoc.printer;

    // 2. 🥈 الطابعة المخزنة في cashierPrinterName
    const storedCashier = localStorage.getItem('cashierPrinterName');
    if (storedCashier && storedCashier.trim() && storedCashier !== 'foul' &&
        !storedCashier.toLowerCase().includes('fax') && !storedCashier.toLowerCase().includes('pdf')) {
        return storedCashier;
    }

    // 3. 🥉 فحص قواعد التوجيه V2
    try {
        const v2 = JSON.parse(localStorage.getItem('printRoutingRulesV2') || '{}');
        const salesRules = v2['Index1.html'] || v2['index1.html'] || v2['index.html'] || {};
        const cashierLocIds = salesRules['requestAction:cashier'] || salesRules['processFinalPrint'] || salesRules['cash'] || [];
        if (Array.isArray(cashierLocIds) && cashierLocIds.length > 0) {
            const locObj = printerLocationsList.find(l =>
                cashierLocIds.includes(l.id) || cashierLocIds.includes(l.alias) || cashierLocIds.includes(l.printer)
            );
            if (locObj && locObj.printer &&
                !locObj.printer.toLowerCase().includes('fax') && !locObj.printer.toLowerCase().includes('pdf')) {
                return locObj.printer;
            }
            const directName = cashierLocIds.find(id => id && !id.startsWith('loc_') &&
                !id.toLowerCase().includes('fax') && !id.toLowerCase().includes('pdf'));
            if (directName) return directName;
        }
    } catch(e) {}

    // 4. موقع اسمه أو وصفه يحتوي على كاش أو كاشير
    const aliasLoc = printerLocationsList.find(loc =>
        loc && loc.printer &&
        !loc.printer.toLowerCase().includes('fax') && !loc.printer.toLowerCase().includes('pdf') &&
        ((loc.alias || '').includes('كاش') || (loc.alias || '').toLowerCase().includes('cash'))
    );
    if (aliasLoc) return aliasLoc.printer;

    // 5. طابعة الويندوز الافتراضية
    if (_windowsDefaultPrinterCache) return _windowsDefaultPrinterCache;
    const winDef = localStorage.getItem('_winDefaultPrinter');
    if (winDef && !winDef.toLowerCase().includes('fax') && !winDef.toLowerCase().includes('pdf')) {
        return winDef;
    }

    // 6. أي موقع طباعة حقيقي متاح
    const anyRealLoc = printerLocationsList.find(loc =>
        loc && loc.printer &&
        !loc.printer.toLowerCase().includes('fax') && !loc.printer.toLowerCase().includes('pdf')
    );
    if (anyRealLoc) return anyRealLoc.printer;

    return '';
}

async function resolveCashierPrinterAsync() {
    // 1. فحص الدالة المتزامنة أولاً (إذا وُجد موقع كاش في الإعدادات، يتم استخدامه فوراً)
    const syncResolved = resolveCashierPrinter();
    if (syncResolved) return syncResolved;

    // 2. إذا لم يكن هناك موقع كاش، محاولة جلب طابعة الويندوز الافتراضية
    const winDefault = await fetchWindowsDefaultPrinter();
    if (winDefault) {
        localStorage.setItem('_winDefaultPrinter', winDefault);
        return winDefault;
    }

    return '';
}

// ============================================================
// إعدادات وتوليد قالب الفاتورة الموحد لكافة الشاشات (مخصص لكل نوع)
// ============================================================
function getInvoiceTemplateSettings(invoiceType = null) {
    let s = {};
    try {
        const stored = localStorage.getItem('invoiceTemplateSettings');
        if (stored) s = JSON.parse(stored);
    } catch(e) {}
    if (!s || typeof s !== 'object') s = {};

    const defaultShopName = localStorage.getItem('shopName') || 'الرفاعي';
    const defaultSubtitle = localStorage.getItem('shopSlogan') || 'احلي مشويات في مصر';
    const defaultLogo = s.logoData || localStorage.getItem('shopLogo') || 'logo.png';

    // إذا كان المطلوب إعدادات المطبخ
    if (invoiceType === 'kitchen') {
        const kCfg = (s.kitchen && typeof s.kitchen === 'object') ? s.kitchen : (s.kitchenOrderType ? s : {});
        return {
            kitchenOrderType: kCfg.kitchenOrderType || { size: 18, bold: true },
            kitchenInfoRow:   kCfg.kitchenInfoRow   || { size: 12, bold: true },
            kitchenItem:      kCfg.kitchenItem      || { size: 15, bold: true },
            kitchenFooter:    kCfg.kitchenFooter    || { size: 15, bold: true }
        };
    }

    // إعدادات افتراضية لفواتير الكاشير
    const baseCashier = {
        shopName: defaultShopName,
        shopSubtitle: defaultSubtitle,
        thankYouMsg: 'شكراً لزيارتكم',
        logoData: defaultLogo,

        shopNameFont: { size: 18, bold: true },
        shopSubtitleFont: { size: 14, bold: true },
        infoRow: { size: 12, bold: true },
        clientInfo: { size: 12, bold: true },
        tableHeader: { size: 12, bold: true },
        tableItem: { size: 12, bold: true },
        totalsRow: { size: 13, bold: true },
        finalTotal: { size: 14, bold: true },
        paymentMethod: { size: 12, bold: true },
        thankYouFont: { size: 13, bold: true }
    };

    // التحقق من وجود إعدادات خاصة بنوع الفاتورة (delivery / hall / takeaway)
    if (invoiceType && s[invoiceType] && typeof s[invoiceType] === 'object') {
        return Object.assign({}, baseCashier, { logoData: defaultLogo }, s[invoiceType]);
    }

    // دعم رجعي في حال كانت الإعدادات مخزنة بشكل مسطح
    if (s.shopNameFont) {
        return Object.assign({}, baseCashier, s, { logoData: defaultLogo });
    }

    return baseCashier;
}
window.getInvoiceTemplateSettings = getInvoiceTemplateSettings;

 