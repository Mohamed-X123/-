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
        btn.className = `product-btn ${isStopped ? 'stopped-product' : ''}`;
        btn.setAttribute('data-item', product.name);
        btn.setAttribute('data-item-name', product.name);
        btn.setAttribute('data-item-type', 'product');

        if (product.color) btn.style.background = product.color;
        if (product.textColor) btn.style.color = product.textColor;

        btn.innerHTML = `
            ${product.name}
            ${isStopped ? '<span class="stopped-badge">متوقف</span>' : ''}
        `;
        updateInventoryOutOfStockBadge(btn, product);

        // عند النقر على الزر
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
let currentSaleType = 'بيع مباشر';
let currentClientData = null;
let currentPrescriptionNumber = '';
let selectedQuantity = ''; // For keypad input
let selectedInvoicesForDriver = [];
let currentDriverReport = null;
let currentDiscountPercentage = 0; // نسبة الخصم الحالية
const PRINT_PASSWORD = "171280";

// ==========================================
// 2. Initialization & Event Listeners
// ==========================================

document.addEventListener('DOMContentLoaded', function () {
    sessionStorage.removeItem('isNavigatingInternal');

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
    installMobileSalesSwipeGuard();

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

function installMobileSalesSwipeGuard() {
    let activePointer = null;
    let suppressNextButtonClick = false;
    let resetTimer;

    document.addEventListener('pointerdown', event => {
        if (event.pointerType !== 'touch' && !window.matchMedia('(max-width: 768px)').matches) return;
        clearTimeout(resetTimer);
        suppressNextButtonClick = false;
        activePointer = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            moved: false
        };
    }, true);

    document.addEventListener('pointermove', event => {
        if (!activePointer || event.pointerId !== activePointer.id) return;
        if (Math.hypot(event.clientX - activePointer.x, event.clientY - activePointer.y) > 10) {
            activePointer.moved = true;
        }
    }, true);

    const finishPointer = event => {
        if (!activePointer || event.pointerId !== activePointer.id) return;
        suppressNextButtonClick = activePointer.moved;
        activePointer = null;

        if (suppressNextButtonClick) {
            clearTimeout(resetTimer);
            resetTimer = setTimeout(() => {
                suppressNextButtonClick = false;
            }, 800);
        }
    };

    document.addEventListener('pointerup', finishPointer, true);
    document.addEventListener('pointercancel', finishPointer, true);

    document.addEventListener('click', event => {
        if (!suppressNextButtonClick || event.detail === 0 || !(event.target instanceof Element)) return;

        const clickedButton = event.target.closest('#indexProductsGrid .index-prod-btn, #indexCategories .cat-btn');
        if (clickedButton) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
        suppressNextButtonClick = false;
        clearTimeout(resetTimer);
    }, true);
}

// Auto re-render when DB updates local cache
window.addEventListener('db-updated', function () {
    console.log("🔄 db-updated received in script.js: Refreshing categories and products...");
    if (document.getElementById('indexCategories')) {
        renderIndexCategories();
    }
    renderProductsFromStorage();
});

function setupEventListeners() {
    const barcodeInput = document.getElementById('pharmacyBarcodeInput');
    const activeIngredientSearch = document.getElementById('pharmacyActiveIngredientSearch');
    if (activeIngredientSearch) {
        activeIngredientSearch.addEventListener('input', () => {
            const query = activeIngredientSearch.value.trim().toLocaleLowerCase();
            if (!query) {
                const emptyMessage = document.getElementById('indexProductsEmpty');
                if (emptyMessage) emptyMessage.textContent = '';
                renderIndexCategories();
                return;
            }

            const grid = document.getElementById('indexProductsGrid');
            if (!grid) return;
            grid.innerHTML = '';
            const matches = getStoredProducts().filter(product =>
                String(product.activeIngredient || '').toLocaleLowerCase().includes(query)
            );
            matches.forEach(product => appendProductButtonToGrid(
                grid,
                product,
                () => activeIngredientSearch.dispatchEvent(new Event('input'))
            ));

            const emptyMessage = document.getElementById('indexProductsEmpty');
            if (emptyMessage) {
                emptyMessage.textContent = matches.length
                    ? ''
                    : `لا توجد أدوية مسجلة للمادة الفعالة "${activeIngredientSearch.value.trim()}".`;
            }
        });
    }

    if (barcodeInput) {
        barcodeInput.addEventListener('keydown', event => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            const barcode = barcodeInput.value.trim();
            if (!barcode) return;

            const product = getStoredProducts().find(item => String(item.barcode || '').trim() === barcode);
            if (!product) {
                showPremiumAlert(`لا يوجد صنف مسجل بالباركود ${barcode}.`, 'error');
                barcodeInput.select();
                return;
            }

            const priceOption = Array.isArray(product.prices)
                ? (product.prices.find(option => !option.label) || product.prices[0])
                : null;
            const price = Number(priceOption?.price ?? product.price);
            if (!Number.isFinite(price)) {
                showPremiumAlert('لا يوجد سعر صالح لهذا الصنف.', 'error');
                return;
            }

            addRow(product.name, price, priceOption?.label || '');
            barcodeInput.value = '';
        });
    }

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

    // Click a row to toggle it, or drag across rows to apply the same selection.
    let activeRowSelection = null;
    const setInvoiceRowSelected = (row, selected) => {
        const checkbox = row?.querySelector('input.select-item[type="checkbox"]');
        if (!checkbox || checkbox.checked === selected) return;
        checkbox.checked = selected;
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const getInvoiceRowAtPoint = (x, y) => {
        const tableBody = document.querySelector('#data-table tbody');
        if (!tableBody) return null;
        const bodyRect = tableBody.getBoundingClientRect();
        if (x < bodyRect.left || x > bodyRect.right || y < bodyRect.top || y > bodyRect.bottom) return null;
        return Array.from(tableBody.rows).find(row => {
            const rect = row.getBoundingClientRect();
            return y >= rect.top && y <= rect.bottom;
        }) || null;
    };

    document.addEventListener('pointerdown', event => {
        if (event.button !== undefined && event.button !== 0) return;
        if (!(event.target instanceof Element)) return;
        const tableBody = document.querySelector('#data-table tbody');
        if (!tableBody || event.target.closest('button, a, input, select, textarea, [contenteditable="true"]')) return;
        const row = event.target.closest('#data-table tbody tr') || getInvoiceRowAtPoint(event.clientX, event.clientY);
        const checkbox = row?.querySelector('input.select-item[type="checkbox"]');
        if (!row || !checkbox) return;

        activeRowSelection = {
            pointerId: event.pointerId,
            selected: !checkbox.checked
        };
        document.body.classList.add('pos-row-drag-selecting');
        setInvoiceRowSelected(row, activeRowSelection.selected);
    });

    document.addEventListener('pointermove', event => {
        if (!activeRowSelection || event.pointerId !== activeRowSelection.pointerId) return;
        const target = document.elementFromPoint(event.clientX, event.clientY);
        const row = (target instanceof Element ? target.closest('#data-table tbody tr') : null) ||
            getInvoiceRowAtPoint(event.clientX, event.clientY);
        if (row) setInvoiceRowSelected(row, activeRowSelection.selected);
    });

    const stopRowSelection = event => {
        if (!activeRowSelection || (event && event.pointerId !== activeRowSelection.pointerId)) return;
        activeRowSelection = null;
        document.body.classList.remove('pos-row-drag-selecting');
    };
    document.addEventListener('pointerup', stopRowSelection);
    document.addEventListener('pointercancel', stopRowSelection);

    // Keep keyboard and assistive-technology activation working.
    document.addEventListener('click', function (event) {
        if (event.detail !== 0 || !(event.target instanceof Element)) return;
        const row = event.target.closest('#data-table tbody tr');
        const checkbox = row?.querySelector('input.select-item[type="checkbox"]');
        if (checkbox) setInvoiceRowSelected(row, !checkbox.checked);
    });

    // Enable/Disable Note button and keep the selected-row highlight in sync.
    document.addEventListener('change', function (e) {
        if (e.target && e.target.classList.contains('select-item')) {
            const row = e.target.closest('#data-table tbody tr');
            if (row) {
                row.classList.toggle('pos-selected-row', e.target.checked);
                row.setAttribute('aria-selected', String(e.target.checked));
            }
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
    checkedBoxes.forEach(cb => {
        cb.checked = false;
        const row = cb.closest('tr');
        if (row) {
            row.classList.remove('pos-selected-row');
            row.setAttribute('aria-selected', 'false');
        }
    });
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
    const urlParams = new URLSearchParams(window.location.search);
    const clientDataString = urlParams.get('client');
    const selectedTable = localStorage.getItem('selected_table');
    const editingNumber = localStorage.getItem('editingInvoiceNumber');

    if (editingNumber) {
        const invoices = JSON.parse(localStorage.getItem('invoices') || '[]');
        const invoice = invoices.find(item => String(item.number) === String(editingNumber));
        if (invoice) {
            const hallSelectionForEdit = sessionStorage.getItem('invoiceEditSelectedTableFor') === String(editingNumber);
            let selectedHallTable = null;
            if (hallSelectionForEdit && selectedTable) {
                selectedHallTable = JSON.parse(selectedTable);
            }

            const tableBody = document.querySelector('#data-table tbody');
            if (tableBody) {
                tableBody.innerHTML = '';
                (invoice.items || []).forEach(item => {
                    restoreDraftRow({
                        itemName: item.name,
                        baseName: item.name,
                        price: parseFloat(item.basePrice ?? item.price) || 0,
                        quantity: parseFloat(item.qty) || 1,
                        itemDiscount: parseFloat(item.itemDiscount) || 0,
                        note: item.note || '',
                        notePrice: parseFloat(item.notePrice) || 0
                    });
                });
            }

            currentDiscountPercentage = parseFloat(invoice.discountPercentage) || 0;
            currentPrescriptionNumber = invoice.prescriptionNumber || '';
            currentClientData = invoice.client || (
                invoice.clientName || invoice.clientPhone || invoice.clientAddress
                    ? {
                        name: invoice.clientName || '',
                        phone: invoice.clientPhone || '',
                        address: invoice.clientAddress || '',
                        deliveryFee: parseFloat(invoice.deliveryFee) || 0
                    }
                    : null
            );
            currentSaleType = invoice.saleType || 'تيك اواي';
            if (selectedHallTable && selectedHallTable.type === 'hall') {
                const locSuffix = selectedHallTable.location ? ` [${selectedHallTable.location}]` : '';
                currentSaleType = `صالة - طاولة ${selectedHallTable.tableNumber}${locSuffix}`;
            } else if (currentSaleType.includes('صالة') && invoice.tableNumber) {
                currentSaleType = `صالة - طاولة رقم ${invoice.tableNumber}`;
                localStorage.setItem('selected_table', JSON.stringify({
                    type: 'hall',
                    tableNumber: invoice.tableNumber,
                    tableId: invoice.tableId || '',
                    hallId: invoice.hallId || '',
                    hallService: invoice.hallServicePercent || 0,
                    hallTax: invoice.hallTaxPercent || 0,
                    location: invoice.location || ''
                }));
            } else if (currentSaleType === 'توصيل') {
                currentClientData = currentClientData || { name: '', phone: '', address: '' };
                currentClientData.deliveryFee = parseFloat(invoice.deliveryFee) || 0;
            }

            const deliveryFeeElement = document.getElementById('deliveryFee');
            if (deliveryFeeElement) deliveryFeeElement.textContent = String(parseFloat(invoice.deliveryFee) || 0);
            window.currentPaymentInfo = {
                method: invoice.paymentMethod || 'كاش',
                paid: parseFloat(invoice.amountPaid) || parseFloat(invoice.total) || 0,
                change: parseFloat(invoice.change) || 0
            };
            updateOrderHeader();
            updateTotals();
            return;
        }
        console.error(`تعذر تحميل الفاتورة رقم ${editingNumber} للتعديل.`);
    }

    // Load the draft only for a new order; editing must restore the selected invoice.
    loadOrderDraft();

    localStorage.removeItem('selected_table');
    localStorage.removeItem('isStaffOrder');
    localStorage.removeItem('staffOrderName');
    currentPrescriptionNumber = '';
    setOrderType('بيع مباشر');

    if (clientDataString) {
        try {
            const clientData = JSON.parse(decodeURIComponent(clientDataString));
            applyClientData(clientData);
        } catch (e) {
            console.error("Error parsing client data:", e);
        }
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
    tr.setAttribute('data-base-name', item.baseName || item.itemName || '');
    tr.setAttribute('data-item-label', item.label || '');
    tr.setAttribute('data-original-price', item.price);
    tr.setAttribute('data-item-discount', item.itemDiscount || 0);
    tr.setAttribute('data-note', item.note || '');
    tr.setAttribute('data-note-price', item.notePrice || 0);

    const noteColor = (parseFloat(item.notePrice) || 0) > 0 ? '#d97706' : '#ff9100';
    tr.innerHTML = `
        <td style="text-align:center;"><input type="checkbox" class="select-item" ></td>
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
    tr.setAttribute('data-base-name', item.baseName || item.itemName || '');
    tr.setAttribute('data-item-label', item.label || '');
    tr.setAttribute('data-original-price', item.price);
    tr.setAttribute('data-item-discount', item.itemDiscount || 0);
    tr.setAttribute('data-note', item.note || '');
    tr.setAttribute('data-note-price', item.notePrice || 0);
    tr.setAttribute('data-is-pending', 'true');

    const noteColor = (parseFloat(item.notePrice) || 0) > 0 ? '#d97706' : '#ff9100';
    tr.innerHTML = `
        <td style="text-align:center;"><input type="checkbox" class="select-item" ></td>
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
    if (type === 'بيع مباشر' || type === 'تيك اواي' || type === 'توصيل') {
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
                header.innerHTML = `نوع البيع: 💊 بيع مباشر`;
                header.style.background = 'linear-gradient(135deg, #1e3c72 0%, #2a5298 100%)';
            }
        }
    }
}

window.openOrderTypeModal = function openOrderTypeModal() {
    const content = `
        <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 15px; padding: 10px; perspective: 1000px;">
            <div class="glass-choice-card" onclick="handleOrderTypeChoice('direct')">
                <div class="choice-icon" style="background: linear-gradient(135deg, #1e3c72, #2a5298);">
                    <i class="fa-solid fa-capsules"></i>
                </div>
                <span class="choice-label">بيع مباشر</span>
                <div class="shine"></div>
            </div>

            <div class="glass-choice-card" onclick="handleOrderTypeChoice('delivery')">
                <div class="choice-icon delivery-icon">
                    <i class="fa-solid fa-motorcycle"></i>
                </div>
                <span class="choice-label">توصيل</span>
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

      if (type === 'direct') {
          setOrderType('بيع مباشر');
          closeDeliveryModal();
          return;
      }

      if (type === 'delivery') {
          localStorage.removeItem('selected_table');
          if (typeof currentTableInfo !== 'undefined') currentTableInfo = null;
          openDeliveryWindow();
      }
};

function addRow(itemName, price, label = '') {
    const product = getStoredProducts().find(item => item.name === itemName);
    if (product && product.requiresPrescription && !currentPrescriptionNumber) {
        const prescriptionNumber = window.prompt(`أدخل رقم الروشتة لصرف ${product.name}:`);
        if (!prescriptionNumber || !prescriptionNumber.trim()) {
            showPremiumAlert(`يلزم إدخال رقم الروشتة قبل صرف ${product.name}.`, 'error');
            return;
        }
        currentPrescriptionNumber = prescriptionNumber.trim();
    }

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
    <td style="text-align:left;"><input type="checkbox" class="select-item" style="width:41px; height:35px;"></td>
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
function calculateItemPieceCount(qty) {
    const value = Math.abs(parseFloat(qty) || 0);
    if (value <= 0) return 0;

    // الكميات العادية أكبر من أو تساوي 1 تعتبر قطعًا؛ الكميات بالكيلوجرام
    // مثل 0.5 و2.4 تُحسب: أقل من كيلو قطعة واحدة، وكل جزء كامل أو باقٍ قطعة واحدة.
    if (value < 1) return 1;
    const wholeKilograms = Math.floor(value);
    const remainder = value - wholeKilograms;
    return wholeKilograms + (remainder > 0 ? 1 : 0);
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
        totalSandwiches += calculateItemPieceCount(qty);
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
    currentSaleType = 'بيع مباشر';
    currentClientData = null;
    currentPrescriptionNumber = '';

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
    // Check if we're editing
    const editingNumber = localStorage.getItem('editingInvoiceNumber');
    if (editingNumber) return parseInt(editingNumber);

    // Otherwise, next number is last + 1
    let lastInvoiceNumber = parseInt(localStorage.getItem('lastInvoiceNumber')) || 0;
    return lastInvoiceNumber + 1;
}

function saveInvoiceRecordLocally(invoice) {
    const invoices = JSON.parse(localStorage.getItem('invoices') || '[]');
    const existingIndex = invoices.findIndex(item => String(item.number) === String(invoice.number));
    const record = { ...invoice };

    if (existingIndex >= 0) {
        const existing = invoices[existingIndex];
        record.date = existing.date || existing.timestamp || record.date;
        record.timestamp = existing.timestamp || record.timestamp;
        record.original_customer_order_num =
            existing.original_customer_order_num || record.original_customer_order_num;
        revertInventoryStock(existing.items);
        invoices[existingIndex] = record;
    } else {
        const maxOrdersLimit = parseInt(localStorage.getItem('maxOrdersLimit')) || 0;
        const maxTotalSalesLimit = parseFloat(localStorage.getItem('maxTotalSalesLimit')) || 0;

        if (maxOrdersLimit > 0) {
            while (invoices.length >= maxOrdersLimit) invoices.shift();
        }

        if (maxTotalSalesLimit > 0) {
            let currentTotal = invoices.reduce((sum, item) => sum + (parseFloat(item.total) || 0), 0) +
                (parseFloat(record.total) || 0);
            while (currentTotal > maxTotalSalesLimit && invoices.length > 0) {
                const removedInvoice = invoices.shift();
                currentTotal -= parseFloat(removedInvoice.total) || 0;
            }
        }

        invoices.push(record);
    }

    const itemsToDeduct = getInvoiceItemsToDeduct(record);
    if (itemsToDeduct.length > 0) decrementInventoryStock(itemsToDeduct);

    localStorage.setItem('invoices', JSON.stringify(invoices));
    return record;
}

function getInvoiceItemsToDeduct(invoice) {
    const deals = getStoredDeals();
    let itemsToDeduct = [];
    invoice.items.forEach(item => {
        if (item.isDeal || item.dealId) {
            const deal = deals.find(d => d.id === item.dealId) || deals.find(d => d.name === item.name);
            const components = deal && Array.isArray(deal.components) ? deal.components : [];
            components.forEach(component => {
                itemsToDeduct.push({
                    name: component.productName,
                    qty: (Number(item.qty) || 1) * (Number(component.quantity) || 1),
                    label: ''
                });
            });
            if (!components.length) itemsToDeduct.push({ name: item.name, qty: item.qty, label: item.label });
        } else {
            itemsToDeduct.push({ name: item.name, qty: item.qty, label: item.label });
        }
    });

    if (invoice.saleType === 'صالة' && window.initialHallOrderItems && window.initialHallOrderItems.length > 0) {
        const initialMap = new Map();
        window.initialHallOrderItems.forEach(item => {
            const key = item.name + (item.note || '');
            initialMap.set(key, (initialMap.get(key) || 0) + (parseFloat(item.quantity) || parseFloat(item.qty) || 0));
        });

        itemsToDeduct = [];
        invoice.items.forEach(item => {
            const key = item.name + (item.note || '');
            const previousQuantity = initialMap.get(key) || 0;
            if (item.qty > previousQuantity) {
                itemsToDeduct.push({ name: item.name, qty: item.qty - previousQuantity, label: item.label });
            }
        });
    }

    return itemsToDeduct;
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
            isDeal: row.getAttribute('data-is-deal') === 'true',
            dealId: row.getAttribute('data-deal-id') || ''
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
        prescriptionNumber: currentPrescriptionNumber,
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
        invoice.original_customer_order_num =
            invoices[existingIndex].original_customer_order_num || invoice.original_customer_order_num;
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
    const itemsToDeduct = getInvoiceItemsToDeduct(invoice);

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

let invoicePrintInProgress = false;

function calculateInvoiceEditChanges(currentItems) {
    let backup = null;
    try {
        backup = JSON.parse(localStorage.getItem('tempInvoiceBackup') || 'null');
    } catch (error) {
        backup = null;
    }

    let originalItems = backup && Array.isArray(backup.items) ? backup.items : [];

    // نسخة احتياطية إذا فُتح التعديل من شاشة المراقبة ولم تُحفظ نسخة backup مسبقًا.
    if (originalItems.length === 0) {
        const editingNumber = localStorage.getItem('editingInvoiceNumber');
        if (editingNumber) {
            try {
                const invoices = JSON.parse(localStorage.getItem('invoices') || '[]');
                const originalInvoice = invoices.find(inv => String(inv.number) === String(editingNumber));
                if (originalInvoice && Array.isArray(originalInvoice.items)) {
                    originalItems = originalInvoice.items;
                }
            } catch (error) {}
        }
    }

    const normalizeKey = item => [
        String(item.name || item.baseName || '').trim(),
        String(item.label || '').trim(),
        String(item.note || '').trim()
    ].join('|');

    // مطابقة صفوف الصنف واحدًا لآخر. لا ندمج الصفوف المتطابقة؛ هكذا يظهر كل صف
    // أضيف حديثًا منفصلًا حتى لو كان الصنف نفسه موجودًا مرتين تحت بعض.
    const originals = (originalItems || []).map(item => ({
        item: { ...item },
        quantity: parseFloat(item.qty ?? item.quantity) || 0,
        matched: false
    })).filter(entry => entry.quantity !== 0);

    const changes = [];

    (currentItems || []).forEach(rawItem => {
        const currentItem = { ...rawItem };
        const quantity = parseFloat(currentItem.qty ?? currentItem.quantity) || 0;
        if (quantity === 0) return;

        const key = normalizeKey(currentItem);
        let originalIndex = originals.findIndex(entry =>
            !entry.matched && normalizeKey(entry.item) === key && entry.quantity === quantity
        );
        if (originalIndex < 0) {
            originalIndex = originals.findIndex(entry =>
                !entry.matched && normalizeKey(entry.item) === key
            );
        }

        if (originalIndex < 0) {
            changes.push({ ...currentItem, qty: quantity, kitchenChangeType: 'إضافة' });
            return;
        }

        const originalEntry = originals[originalIndex];
        originalEntry.matched = true;
        const oldQuantity = originalEntry.quantity;

        if (quantity > oldQuantity) {
            changes.push({
                ...currentItem,
                qty: quantity - oldQuantity,
                kitchenChangeType: 'زيادة'
            });
        } else if (quantity < oldQuantity) {
            changes.push({
                ...currentItem,
                qty: -(oldQuantity - quantity),
                kitchenChangeType: 'إنقاص'
            });
        }
    });

    originals.forEach(entry => {
        if (!entry.matched) {
            changes.push({
                ...entry.item,
                qty: -entry.quantity,
                kitchenChangeType: 'حذف كلي'
            });
        }
    });

    return changes.filter(item => (parseFloat(item.qty) || 0) !== 0);
}

async function printInvoice(forceFull = false, excludeKitchen = false, options = {}) {
    if (invoicePrintInProgress) {
        console.warn('تجاهل طلب طباعة مكرر أثناء تنفيذ الطباعة الحالية.');
        return false;
    }
    invoicePrintInProgress = true;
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
            prescriptionNumber: currentPrescriptionNumber,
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

        // Commit locally before closing the checkout; remote persistence continues in the background.
        const savedInvoice = saveInvoiceRecordLocally(invoiceToPrint);
        const syncInvoiceRecord = async () => {
            if (!window.DB) return false;
            const saved = await DB.push('invoices', savedInvoice);
            if (!saved && typeof showPremiumAlert === 'function') {
                showPremiumAlert(
                    `تم حفظ الفاتورة رقم ${savedInvoice.number} محليًا، لكن تعذر تأكيد حفظها في قاعدة البيانات.`,
                    'error'
                );
            }
            return saved;
        };
        const handleSyncError = error => {
            console.error('تعذر حفظ الفاتورة في قاعدة البيانات:', error);
            if (typeof showPremiumAlert === 'function') {
                showPremiumAlert(`تم حفظ الفاتورة رقم ${savedInvoice.number} محليًا، لكن تعذر مزامنتها مع قاعدة البيانات.`, 'error');
            }
            return false;
        };
        const isHallOrder = invoiceToPrint.saleType?.includes('صالة');

        const printReceipts = async () => {
            const suppliedKitchenItems = Array.isArray(options.kitchenItems) ? options.kitchenItems : null;
            let hallKitchenItems = null;
            if (!isEditMode && isHallOrder && typeof getHallOrderChanges === 'function') {
                const hallChanges = getHallOrderChanges();
                if (hallChanges && hallChanges.hasChanges) {
                    // In a follow-up hall order, never convert existing/old rows into deletions.
                    // Only newly added items or quantity increases belong on the kitchen follow-up ticket.
                    hallKitchenItems = [
                        ...hallChanges.added.map(item => ({ ...item, qty: parseFloat(item.quantity || item.qty) || 0, kitchenChangeType: 'إضافة' })),
                        ...hallChanges.modified.filter(change => change.changeType === 'زيادة').map(change => ({ ...change, qty: (parseFloat(change.newQuantity) || 0) - (parseFloat(change.oldQuantity) || 0), kitchenChangeType: 'زيادة' }))
                    ].filter(item => (parseFloat(item.qty) || 0) > 0);
                }
            }
            const editKitchenItems = isEditMode
                ? calculateInvoiceEditChanges(invoiceToPrint.items)
                : null;
            const kitchenItems = isEditMode ? editKitchenItems : (suppliedKitchenItems || hallKitchenItems);
            const shouldPrintKitchen = isEditMode
                ? (kitchenItems && kitchenItems.length > 0)
                : (kitchenItems
                    ? kitchenItems.length > 0
                    : (!excludeKitchen || !isHallOrder));
            const shouldPrintCashier = !isEditMode;

            const results = [];
            const printReceipt = async (type, print) => {
                try {
                    results.push({ type, printed: await print() });
                } catch (error) {
                    console.error(`تعذر إرسال ${type === 'cashier' ? 'إيصال الكاشير' : 'تذكرة المطبخ'} للطابعة:`, error);
                    results.push({ type, printed: false });
                }
            };

            if (shouldPrintCashier) {
                await printReceipt('cashier', () => printInvoiceContentAuto(invoiceToPrint));
            }
            if (shouldPrintKitchen) {
                const activeTable = (() => {
                    try { return JSON.parse(localStorage.getItem('selected_table') || '{}'); }
                    catch (error) { return {}; }
                })();
                const hallFollowUp = !isEditMode && isHallOrder &&
                    (activeTable.occupied === true || activeTable.occupied === 1 || activeTable.occupied === '1');
                const kitchenInvoice = kitchenItems
                    ? {
                                ...invoiceToPrint,
                        saleType: isEditMode
                            ? 'تعديل فاتورة'
                            : (hallFollowUp
                                ? `تابع صالة - طاولة ${activeTable.tableNumber || invoiceToPrint.tableNumber || ''}`
                                : invoiceToPrint.saleType),
                        tableNumber: activeTable.tableNumber || invoiceToPrint.tableNumber || '',
                        location: activeTable.location || invoiceToPrint.location || '',
                        isUpdate: hallFollowUp,
                        items: kitchenItems
                    }
                    : invoiceToPrint;
                await printReceipt('kitchen', () => printKitchenInvoiceAuto(
                    kitchenInvoice,
                    false,
                    {
                        file: 'Index1.html',
                        action: 'requestAction:kitchen',
                        hideTotalPieces: isEditMode
                    }
                ));
            }

            results.filter(result => !result.printed).forEach(result => {
                const message = result.type === 'kitchen'
                    ? `تم حفظ الفاتورة رقم ${savedInvoice.number}، لكن تعذر إرسال تذكرة المطبخ للطابعة.`
                    : `تم حفظ الفاتورة رقم ${savedInvoice.number}، لكن تعذر إرسال إيصال الكاشير للطابعة.`;
                console.error(message);
                if (typeof showPremiumAlert === 'function') showPremiumAlert(message, 'error');
            });
            return results.every(result => result.printed);
        };

        const resetPrintedOrder = () => {
            resetOrderToTakeAway();
            clearOrderDraft();
            localStorage.removeItem('editingInvoiceNumber');
            localStorage.removeItem('tempInvoiceBackup');
            sessionStorage.removeItem('invoiceEditSelectedTableFor');
            sessionStorage.removeItem('invoiceEditHallSelection');
        };

        if (options.closeAfterSave) {
            resetPrintedOrder();
            setTimeout(() => {
                void Promise.all([
                    syncInvoiceRecord().catch(handleSyncError),
                    printReceipts()
                ]).catch(error => {
                    console.error('تعذر استكمال طباعة الفاتورة:', error);
                    if (typeof showPremiumAlert === 'function') {
                        showPremiumAlert(`تم حفظ الفاتورة رقم ${savedInvoice.number} محليًا، لكن تعذر استكمال الطباعة.`, 'error');
                    }
                });
            }, 0);
            return true;
        }

        const savePromise = syncInvoiceRecord().catch(handleSyncError);
        if (!await printReceipts()) {
            throw new Error('تم حفظ الطلب محليًا، لكن تعذرت طباعة إحدى الفواتير.');
        }
        await savePromise;

        resetPrintedOrder();

        return true;
    } catch (error) {
        console.error("Print Error:", error);
        if (typeof showPremiumAlert === 'function') {
            showPremiumAlert("❌ حدث خطأ أثناء إرسال أمر الطباعة: " + error.message, "error");
        }
        return false;
    } finally {
        invoicePrintInProgress = false;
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

    // Keep combined output on the print server only; sending it through both
    // the browser and the server produced two identical cashier tickets.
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

function resolveCashierPrinter() {
    let printerLocationsList = [];
    try {
        printerLocationsList = JSON.parse(localStorage.getItem('printerLocations') || '[]');
    } catch(e) { printerLocationsList = []; }

    const isPrintablePrinter = printer =>
        printer && !printer.toLowerCase().includes('fax') && !printer.toLowerCase().includes('pdf');

    // Prefer a printer explicitly configured for cashier receipts.
    const cashLoc = printerLocationsList.find(loc =>
        loc && loc.invoiceType === 'cash' && isPrintablePrinter(loc.printer)
    );
    if (cashLoc) return cashLoc.printer;

    // Prefer a named cashier printer over an untyped location.
    const aliasLoc = printerLocationsList.find(loc =>
        loc && isPrintablePrinter(loc.printer) &&
        ((loc.alias || '').includes('كاش') || (loc.alias || '').toLowerCase().includes('cash'))
    );
    if (aliasLoc) return aliasLoc.printer;

    const storedCashier = localStorage.getItem('cashierPrinterName');
    if (storedCashier && storedCashier !== 'foul' && isPrintablePrinter(storedCashier)) {
        return storedCashier;
    }

    // Keep legacy setups working without accidentally selecting a kitchen printer.
    const untypedLoc = printerLocationsList.find(loc =>
        loc && !loc.invoiceType && isPrintablePrinter(loc.printer) &&
        !(loc.alias || '').toLowerCase().includes('kitchen') &&
        !(loc.alias || '').includes('مطبخ')
    );
    if (untypedLoc) return untypedLoc.printer;

    return '';
}

async function resolvePrinterFromServer(invoiceType) {
    const apiOrigin = window.POS_API_ORIGIN ||
        (window.location.protocol === 'file:' ? 'http://localhost:3001' : window.location.origin);
    try {
        const response = await fetch(`${apiOrigin}/printers`);
        if (!response.ok) {
            throw new Error(`تعذر جلب قائمة الطابعات (${response.status}).`);
        }
        const printers = await response.json();
        if (!Array.isArray(printers)) {
            throw new Error('استجابة قائمة الطابعات غير صالحة.');
        }

        const pattern = invoiceType === 'kitchen'
            ? /kitchen|مطبخ/i
            : /cashier|cash|كاش/i;
        const printer = printers.find(item =>
            item && typeof item.name === 'string' && pattern.test(item.name)
        );
        return printer ? printer.name : '';
    } catch (error) {
        console.error(`[Print] تعذر تحديد طابعة ${invoiceType === 'kitchen' ? 'المطبخ' : 'الكاشير'} من الخادم:`, error);
        return '';
    }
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
        phoneNumbers: '',
        logoData: defaultLogo,
        logoWidth: parseInt(s.logoWidth) || 100,
        logoHeight: parseInt(s.logoHeight) || 140,
        logoOffsetX: parseInt(s.logoOffsetX) || 0,
        logoOffsetY: parseInt(s.logoOffsetY) || 0,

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

function buildUnifiedInvoiceHtml(invoice, options = {}) {
    const saleTypeStr = (invoice.saleType || '').trim();
    const isDelivery = saleTypeStr.includes('توصيل') || saleTypeStr.toLowerCase() === 'delivery';
    const isHall = saleTypeStr.includes('صالة') || Boolean(invoice.tableNumber);

    let invoiceType = 'takeaway';
    if (isDelivery) invoiceType = 'delivery';
    else if (isHall) invoiceType = 'hall';

    const tpl = getInvoiceTemplateSettings(invoiceType);
    const fs = key => (tpl[key] ? tpl[key].size : 12) + 'px';
    const fw = key => (tpl[key] && tpl[key].bold) ? 'bold' : 'normal';

    const logoPath = tpl.logoData || 'logo.png';
    const shopName = tpl.shopName || '';
    const phoneNumbers = String(tpl.phoneNumbers || '')
        .split(/[,\r\n]+/)
        .map(value => value.trim())
        .filter(Boolean)
        .join('\n');
    const shopSubtitle = phoneNumbers || tpl.shopSubtitle || '';
    const thankYouMsg = tpl.thankYouMsg || 'شكراً لزيارتكم';
    const logoWidth = Math.max(30, Math.min(100, parseInt(tpl.logoWidth) || 100));
    const logoHeight = Math.max(30, Math.min(200, parseInt(tpl.logoHeight) || 140));
    const logoOffsetX = Math.max(-100, Math.min(100, parseInt(tpl.logoOffsetX) || 0));
    const logoOffsetY = Math.max(-250, Math.min(250, parseInt(tpl.logoOffsetY) || 0));

    // Format date and time
    let dateStr = '';
    let timeStr = '';
    try {
        let dateObj = null;
        if (invoice.date) {
            dateObj = invoice.date instanceof Date ? invoice.date : new Date(invoice.date);
        } else if (invoice.timestamp) {
            dateObj = new Date(invoice.timestamp);
        } else {
            dateObj = new Date();
        }
        if (isNaN(dateObj.getTime())) dateObj = new Date();
        dateStr = invoice.dateStr || dateObj.toLocaleDateString('ar-EG');
        timeStr = invoice.timeStr || dateObj.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    } catch(e) {
        const now = new Date();
        dateStr = now.toLocaleDateString('ar-EG');
        timeStr = now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    }

    // Cashier
    let cashierName = invoice.cashier;
    if (!cashierName) {
        try {
            const currentUserData = localStorage.getItem('currentUser');
            if (currentUserData) {
                const currentUser = JSON.parse(currentUserData);
                cashierName = currentUser.fullName || currentUser.username || 'المدير العام';
            } else {
                cashierName = 'المدير العام';
            }
        } catch (e) {
            cashierName = 'المدير العام';
        }
    }
    // Sale type badge in Header Box
    let saleTypeBadge = saleTypeStr || 'بيع مباشر';
    if (isHall) {
        saleTypeBadge = `صالة${invoice.tableNumber ? ' (طاولة ' + invoice.tableNumber + (invoice.location ? ' [' + invoice.location + ']' : '') + ')' : ''}`;
    } else if (isDelivery) {
        saleTypeBadge = 'توصيل';
    } else if (!saleTypeBadge || saleTypeBadge === 'takeaway') {
        saleTypeBadge = 'بيع مباشر';
    }

    // Client / Delivery details
    let clientInfoHtml = '';
    if (isDelivery) {
        const clientObj = invoice.client || {};
        const phone = clientObj.phone || invoice.clientPhone || invoice.phone || '---';
        const name = clientObj.name || invoice.clientName || '---';
        const address = clientObj.address || invoice.clientAddress || '---';
        const building = clientObj.building || invoice.clientBuilding || '-';
        const floor = clientObj.floor || invoice.clientFloor || '-';
        const apartment = clientObj.apartment || invoice.clientApartment || '-';
        const note = clientObj.note || invoice.clientNote || '';
        const driver = invoice.driver || invoice.driverName || '';

        const driverDisplay = driver ? `<div style="margin-bottom:3px; border-bottom: 1px dashed #ccc; padding-bottom:2px;">السائق: <strong>${driver}</strong></div>` : '';

        clientInfoHtml = `
            <div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
            <div style="text-align: right; font-weight: ${fw('clientInfo')}; font-size: ${fs('clientInfo')}; line-height: 1.4;">
                ${driverDisplay}
                <div>تليفون: ${phone}</div>
                <div>العميل: ${name}</div>
                <div>العنوان: ${address}</div>
                <div style="display: flex; gap: 10px; margin-top: 2px;">
                    <span>عمارة: ${building}</span>
                    <span>دور: ${floor}</span>
                    <span>شقة: ${apartment}</span>
                </div>
                ${note && note !== '-' ? `<div style="margin-top:2px;">الملاحظة: ${note}</div>` : ''}
            </div>
            <div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
        `;
    }

    const prescriptionNumber = String(invoice.prescriptionNumber || '').trim();
    const escapedPrescriptionNumber = prescriptionNumber.replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
    const prescriptionInfoHtml = prescriptionNumber
        ? `<div class="black-box" style="font-size:${fs('infoRow')}; font-weight:${fw('infoRow')};">رقم الروشتة: ${escapedPrescriptionNumber}</div>`
        : '';

    // Items table
    const itemsHtml = (invoice.items || []).map(item => {
        const noteHtml = item.note ? `<div style="font-size: 10px; font-weight: bold; color: #222;">(${item.note})</div>` : '';
        const labelHtml = item.label ? ' - ' + item.label : '';
        const qtyDisplay = typeof formatQuantityInvoice === 'function' ? formatQuantityInvoice(item.qty) : item.qty;
        const priceVal = parseFloat(item.price || 0).toFixed(2);
        const totalVal = parseFloat(item.total || 0).toFixed(2);
        return `
            <tr>
                <td style="text-align: right; font-size: ${fs('tableItem')}; font-weight: ${fw('tableItem')}; padding: 3px 2px;">
                    ${item.name || ''}${labelHtml}${noteHtml}
                </td>
                <td style="text-align: center; font-size: ${fs('tableItem')}; font-weight: ${fw('tableItem')}; padding: 3px 2px;">
                    ${qtyDisplay}
                </td>
                <td style="text-align: center; font-size: ${fs('tableItem')}; font-weight: ${fw('tableItem')}; padding: 3px 2px;">
                    ${priceVal}
                </td>
                <td style="text-align: center; font-size: ${fs('tableItem')}; font-weight: ${fw('tableItem')}; padding: 3px 2px;">
                    ${totalVal}
                </td>
            </tr>
        `;
    }).join('');

    // Totals calculations
    const subtotalVal = parseFloat(invoice.subtotal != null ? invoice.subtotal : (invoice.total || 0)).toFixed(2);
    const totalVal = parseFloat(invoice.total || 0).toFixed(2);
    const discountAmount = parseFloat(invoice.discountAmount || 0);
    const discountPct = invoice.discountPercentage || 0;
    const deliveryFee = parseFloat(invoice.deliveryFee || 0);
    const hallService = parseFloat(invoice.hallServiceAmount || 0);
    const hallTax = parseFloat(invoice.hallTaxAmount || 0);

    const discountHtml = discountAmount > 0
        ? `<div class="totals-box" style="font-size: ${fs('totalsRow')}; font-weight: ${fw('totalsRow')};">خصم الفاتورة (%${discountPct}): ${discountAmount.toFixed(2)} ج.م</div>`
        : '';

    const deliveryFeeHtml = (isDelivery && deliveryFee > 0)
        ? `<div class="totals-box" style="font-size: ${fs('totalsRow')}; font-weight: ${fw('totalsRow')};">خدمة التوصيل: ${deliveryFee.toFixed(2)} ج.م</div>`
        : '';

    const hallExtrasHtml = isHall ? `
        ${hallService > 0 ? `<div class="totals-box" style="font-size: ${fs('totalsRow')}; font-weight: ${fw('totalsRow')};">الخدمة: +${hallService.toFixed(2)} ج.م</div>` : ''}
        ${hallTax > 0 ? `<div class="totals-box" style="font-size: ${fs('totalsRow')}; font-weight: ${fw('totalsRow')};">الضريبة: +${hallTax.toFixed(2)} ج.م</div>` : ''}
    ` : '';

    const subtotalLabel = isDelivery ? 'الإجمالي العام' : 'الإجمالي';

    const titlePrinter = options.cashierPrinter || 'فاتورة';

    return `
        <!DOCTYPE html>
        <html lang="ar" dir="rtl">
        <head>
            <meta charset="UTF-8">
            <meta http-equiv="X-UA-Compatible" content="IE=edge">
            <title>${titlePrinter}</title>
            <style>
                @page {
                    size: auto;
                    margin: 0mm !important;
                }
                @media print {
                    @page {
                        size: auto;
                        margin: 0mm !important;
                    }
                    html, body {
                        width: 100% !important;
                        max-width: 100% !important;
                        margin: 0 !important;
                        padding: 0 1mm !important;
                        background: #fff !important;
                        color: #000 !important;
                    }
                }
                * {
                    box-sizing: border-box;
                }
                body {
                    font-family: 'Tahoma', 'Cairo', Arial, sans-serif;
                    margin: 0 auto;
                    padding: 0 1mm;
                    direction: rtl;
                    text-align: center;
                    width: 100%;
                    max-width: 100%;
                    color: #000;
                    background: #fff;
                }
                .logo-wrap {
                    width: 100%;
                    min-height: ${logoHeight}px;
                    display: flex;
                    justify-content: center;
                    align-items: flex-start;
                    overflow: visible;
                }
                .logo-frame {
                    flex: none;
                    width: ${logoWidth}%;
                    height: ${logoHeight}px;
                    margin-bottom: 3px;
                    transform: translate(${logoOffsetX}%, ${logoOffsetY}px);
                }
                .logo {
                    display: block;
                    width: 100%;
                    height: 100%;
                    max-height: none;
                    object-fit: contain;
                }
                .shop-name {
                    font-size: ${fs('shopNameFont')};
                    font-weight: ${fw('shopNameFont')};
                    margin-bottom: 2px;
                }
                .shop-subtitle {
                    font-size: ${fs('shopSubtitleFont')};
                    font-weight: ${fw('shopSubtitleFont')};
                    margin-bottom: 4px;
                    white-space: pre-line;
                }
                .black-box {
                    border: 1px solid #000;
                    color: #000;
                    padding: 3px 5px;
                    margin: 2px 0;
                    border-radius: 4px;
                    width: 100%;
                }
                .flex-between {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                }
                table {
                    width: 100%;
                    border-collapse: collapse;
                    margin: 4px 0;
                }
                th {
                    border-bottom: 2px solid #000;
                    font-size: ${fs('tableHeader')};
                    font-weight: ${fw('tableHeader')};
                    padding: 3px 2px;
                }
                td {
                    border-bottom: 1px dashed #000;
                }
                .totals-box {
                    border: 2px solid #000;
                    color: #000;
                    padding: 3px 5px;
                    margin: 2px 0;
                    display: flex;
                    justify-content: center;
                    border-radius: 4px;
                    width: 100%;
                }
                .footer {
                    margin-top: 8px;
                }
            </style>
        </head>
        <body>
            ${logoPath ? `<div class="logo-wrap"><div class="logo-frame"><img src="${logoPath}" class="logo" onerror="this.style.display='none'"></div></div>` : ''}
            ${shopName ? `<div class="shop-name">${shopName}</div>` : ''}
            ${shopSubtitle ? `<div class="shop-subtitle">${shopSubtitle}</div>` : ''}

            <div style="border-top: 1px dashed #000; margin: 4px 0;"></div>

            <div class="black-box">
                <div class="flex-between">
                    <span style="font-size: ${fs('infoRow')}; font-weight: ${fw('infoRow')};">رقم الفاتورة: ${invoice.number || invoice.invoiceNumber || ''}</span>
                    <span style="font-size: ${fs('infoRow')}; font-weight: ${fw('infoRow')};">${saleTypeBadge}</span>
                </div>
            </div>

            <div class="black-box">
                <div class="flex-between">
                    <span style="font-size: ${fs('infoRow')}; font-weight: ${fw('infoRow')};">الكاشير: ${cashierName}</span>
                    <span style="font-size: ${fs('infoRow')}; font-weight: ${fw('infoRow')};">${timeStr} ${dateStr}</span>
                </div>
            </div>

            ${clientInfoHtml}
            ${prescriptionInfoHtml}

            <table>
                <thead>
                    <tr>
                        <th style="width: 42%; text-align: right;">الصنــــــــــــف</th>
                        <th style="width: 16%; text-align: center;">الكمية</th>
                        <th style="width: 18%; text-align: center;">السعر</th>
                        <th style="width: 24%; text-align: center;">الإجمالي</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsHtml}
                </tbody>
            </table>

            <div class="totals-box" style="font-size: ${fs('totalsRow')}; font-weight: ${fw('totalsRow')};">${subtotalLabel}: ${subtotalVal} ج.م</div>
            ${discountHtml}
            ${deliveryFeeHtml}
            ${hallExtrasHtml}
            <div class="totals-box" style="font-size: ${fs('finalTotal')}; font-weight: ${fw('finalTotal')};">الإجمالي النهائي: ${totalVal} ج.م</div>

            <div style="border-top: 1px dashed #000; margin: 6px 0;"></div>
            <div class="totals-box" style="font-size: ${fs('paymentMethod')}; font-weight: ${fw('paymentMethod')}; border-style: dashed;">طريقة الدفع: ${invoice.paymentMethod || 'كاش'}</div>

            <div class="footer" style="font-size: ${fs('thankYouFont')}; font-weight: ${fw('thankYouFont')};">🖤 ${thankYouMsg} 🖤</div>
            <div style="border-top: 1px dashed #000; margin-top: 8px;"></div>
        </body>
        </html>
    `;
}
window.buildUnifiedInvoiceHtml = buildUnifiedInvoiceHtml;

async function resolveBranchPrinter(branchId, role) {
    const apiOrigin = window.POS_API_ORIGIN ||
        (window.location.protocol === 'file:' ? 'http://localhost:3001' : window.location.origin);
    const response = await fetch(`${apiOrigin}/api/branches/${encodeURIComponent(branchId)}/printers`, {
        cache: 'no-store'
    });
    if (!response.ok) throw new Error(`تعذر تحميل طابعة الفرع (HTTP ${response.status})`);
    const assignments = await response.json();
    const assignment = Array.isArray(assignments)
        ? assignments.find(item => item.role === role)
        : null;
    if (!assignment || !assignment.printer_name) {
        throw new Error(`لم يتم تعيين طابعة ${role} لهذا الفرع`);
    }
    return String(assignment.printer_name);
}

async function printInvoiceContent(invoice, options = {}) {
    if (typeof options === 'boolean') {
        options = { isReprint: options };
    }
    if (arguments.length >= 3 && typeof arguments[2] === 'object') {
        options = { ...arguments[2], isReprint: !!arguments[1] };
    }
    const branchId = String(options.branch_id || invoice.branch_id || '');
    let cashierPrinter = '';
    if (branchId) {
        try {
            cashierPrinter = await resolveBranchPrinter(branchId, 'invoice');
        } catch (error) {
            console.warn('[CashierPrint] لا توجد طابعة فرع مخصصة للفواتير؛ سيتم استخدام طابعة الكاشير المضافة:', error);
            cashierPrinter = resolveCashierPrinter() || await resolvePrinterFromServer('cash');
        }
    } else {
        cashierPrinter = resolveCashierPrinter() || await resolvePrinterFromServer('cash');
    }
    if (!cashierPrinter) {
        console.error('[CashierPrint] لم يتم تعيين طابعة كاشير؛ تم إيقاف طباعة الفاتورة بدل إرسالها إلى طابعة المطبخ.');
        return false;
    }

    // توليد HTML الموحد للفاتورة
    const htmlContent = buildUnifiedInvoiceHtml(invoice, { ...options, cashierPrinter });

    const curFile = (options.file || (window.PrintRouter && window.PrintRouter.currentFile ? window.PrintRouter.currentFile() : 'Index1.html')).toLowerCase();
    const isSalesScreen = curFile.includes('index1') || curFile === 'index.html';

    if (typeof sendToPrintServer !== 'function') {
        console.error('[CashierPrint] خدمة الطباعة غير متاحة.');
        return false;
    }

    // استخدام مسار الطباعة الموجه فقط؛ الطباعة عبر iframe بالتوازي كانت تطبع نسخة ثانية.
    const sent = await sendToPrintServer(cashierPrinter, htmlContent, {
        file: curFile,
        action: options.action || 'requestAction:cashier',
        targetPrinter: isSalesScreen ? cashierPrinter : undefined,
        bypassRouter: !!options.bypassRouter,
        allowDuplicate: !!options.allowDuplicate,
        skipRouter: true,
        branch_id: branchId,
        print_role: branchId ? 'invoice' : (options.print_role || '')
    });
    if (!sent) {
        console.error(`[CashierPrint] تعذر تأكيد طباعة الفاتورة على "${cashierPrinter}".`);
    }
    return sent;
}
window.printInvoiceContentAuto = async function(inv, isReprint = false, opts = {}) {
    return await printInvoiceContent(inv, isReprint, opts);
};

// دالة جديدة لطباعة فاتورة العميل والمطبخ مع بعض
function printCombinedInvoice(invoice) {
    const savedLogo = localStorage.getItem('shopLogo');
    const logoPath = savedLogo && savedLogo.trim() !== "" ? savedLogo : "logo.png";

    const savedSlogan = localStorage.getItem('shopSlogan');
    const sloganHtml = savedSlogan && savedSlogan.trim() !== "" ? `<div class="slogan">${savedSlogan}</div>` : '';

    // Helper to format date/time
    const dateObj = new Date();
    const date = dateObj.toLocaleDateString('ar-EG');
    const time = dateObj.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

    // Get current cashier name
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

    const totalSandwiches = invoice.items.reduce((sum, item) => sum + item.qty, 0);

    // Build items HTML for cashier invoice
    let itemsHtml = invoice.items.map(item => `
        <tr>
            <td style="text-align: right;">${item.name} ${item.note ? `<span style="font-size: 10px; font-weight: bold;">(${item.note})</span>` : ''}</td>
            <td style="text-align: center;">${item.qty}</td>
            <td style="text-align: center;">${item.price.toFixed(2)}</td>
            <td style="text-align: center;">${item.total.toFixed(2)}</td>
        </tr>
    `).join('');

    // Build items HTML for kitchen invoice
    let kitchenItemsHtml = invoice.items.map(item => {
        const noteText = item.note ? `<span style="font-size: 30px; font-weight: bold;">(${item.note})</span>` : '';
        return `
            <tr>
                <td style="text-align: right; padding: 8px; font-weight: bold;">${item.name}${noteText}</td>
                <td style="text-align: center; padding: 8px; font-weight: bold;">${item.price.toFixed(2)}</td>
                <td style="text-align: center; padding: 8px; font-weight: bold; font-size: 18px;">${item.qty}</td>
            </tr>
        `;
    }).join('');

    // Client info for delivery orders
    let clientInfo = '';
    if (invoice.saleType === 'توصيل' && invoice.client) {
        clientInfo = `
            <div style="border-top: 1px dashed #000; margin: 5px 0;"></div>
            <div style="text-align: right; font-weight: bold; font-size: 12px;">
                <div>العميل: ${invoice.client.name || '---'}</div>
                <div>العنوان: ${invoice.client.address || '---'}</div>
                <div>تليفون: ${invoice.client.phone || '---'}</div>
                <div style="display: flex; gap: 10px; margin-top: 2px;">
                    <span>عمارة: ${invoice.client.building || '-'}</span>
                    <span>دور: ${invoice.client.floor || '-'}</span>
                    <span>شقة: ${invoice.client.apartment || '-'}</span>
                </div>
                               <div style="display: flex; gap: 10px; margin-top: 2px;">

                                    <span>الملاحظة: ${note}</span>

                </div>
            </div>
        `;
    }

    const htmlContent = `
        <!DOCTYPE html>
        <html lang="ar" dir="rtl">
        <head>
            <meta charset="UTF-8">
            <title>فاتورة رقم ${invoice.number}</title>
            <style>
                @media print {
                    @page { size: 80mm auto; margin: 5px; }
                    body { font-family: 'Tahoma', sans-serif; margin-lift: 5px;  direction: rtl; width: 98%; }
                }
                body { font-family: 'Tahoma', sans-serif; margin: 0; padding: 5px; direction: rtl; text-align: center; font-size: 12px; }
                
                .logo { width: 90%; height: 150px; margin-bottom: 5px; }
                .title { font-weight: bold; font-size: 14px; margin-bottom: 5px; }
                
                .black-box {
                    border: 1px solid #000;
                    color: #000;
                    padding: 5px;
                    margin: 3px 0;
                    font-weight: bold;
                    border-radius: 4px;
                }
                
                .flex-between { display: flex; justify-content: space-between; }
                
                table { width: 98%; border-collapse: collapse; margin: 5px 0; }
                th { border-bottom: 2px solid #000; font-weight: bold; padding: 2px; }
                td { padding: 2px; font-weight: bold; border-bottom: 1px dashed #ccc; }
                
                .totals-box {
                    border: 2px solid #000;
                    color: #000;
                    padding: 5px;
                    margin: 2px 0;
                    font-weight: bold;
                    display: flex;
                    justify-content: center;
                    border-radius: 4px;
                    font-size: 13px;
                }
                
                .footer { margin-top: 10px; font-size: 12px; font-weight: bold; }
                
                .page-break {
                    page-break-after: always;
                    border-top: 2px dashed #000;
                    margin: 15px 0;
                }
                
                .kitchen-header {
                    background: #000;
                    color: #fff;
                    padding: 10px;
                    font-size: 24px;
                    font-weight: bold;
                    border-radius: 8px;
                    margin: 10px 0;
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
                
                .kitchen-table th { background: #000; color: #fff; padding: 8px; font-size: 18px; }
                .kitchen-table td { font-size: 16px; }
                
                .footer-line {
                    border-top: 2px solid #000;
                    padding-top: 5px;
                    font-weight: bold;
                    font-size: 18px;
                }
            </style>
        </head>
        <body>
            <img src="${logoPath}" class="logo">
            ${sloganHtml}
            
            <div style="border-top: 1px dashed #000; margin-bottom: 5px;"></div>
            
            <div class="black-box">
                <div class="flex-between">
                    <span>الفاتورة: ${invoice.number}</span>
                    <span>مركز البيع: ${invoice.saleType}${invoice.tableNumber ? ' - طاولة ' + invoice.tableNumber : ''}</span>
                </div>
            </div>
            
            <div class="black-box">
                <div class="flex-between">
                    <span>الكاشير: ${cashierName}</span>
                    <span>${date} - ${time}</span>
                </div>
            </div>

            <table>
                <thead>
                    <tr>
                        <th style="width: 40%; text-align: right;">الصنف</th>
                        <th style="width: 15%;">الكمية</th>
                        <th style="width: 20%;">السعر</th>
                        <th style="width: 25%;">الإجمالي</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsHtml}
                </tbody>
            </table>

             <div class="totals-box">الإجمالي العام: ${invoice.subtotal.toFixed(2)} ج.م</div>
            ${invoice.discountAmount > 0 ? `<div class="totals-box">خصم الفاتورة (${invoice.discountPercentage}%): ${invoice.discountAmount.toFixed(2)} ج.م</div>` : ''}
            ${invoice.deliveryFee ? `<div class="totals-box">خدمة التوصيل: ${invoice.deliveryFee.toFixed(2)} ج.م</div>` : ''}
            <div class="totals-box" style="font-size: 13px;">الإجمالي النهائي: ${invoice.total.toFixed(2)} ج.م</div>

            <div style="border-top: 1px dashed #000; margin: 5px 0;"></div>
            <div class="totals-box">طريقة الدفع: ${invoice.paymentMethod || 'كاش'}</div>
           

            ${clientInfo}
            
            <div style="border-top: 1px dashed #000; margin-top: 10px;"></div>
             
            <!-- فاصل بين الفاتورتين -->
            <div class="page-break"></div>
            
            <!-- فاتورة المطبخ -->
            <div class="kitchen-header">${invoice.saleType}${invoice.isNewOrder ? ' جديد' : ''}${invoice.tableNumber ? ' - طاولة ' + invoice.tableNumber : ''}</div>
            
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

            <table class="kitchen-table">
                <thead>
                    <tr>
                        <th style="width: 45%;">الصنف</th>
                        <th style="width: 25%;">السعر</th>
                        <th style="width: 30%;">الكمية</th>
                    </tr>
                </thead>
                <tbody>
                    ${kitchenItemsHtml}
                </tbody>
            </table>
            
            <div style="border-top: 1px dashed #ccc; margin-bottom: 10px;"></div>
            
            <div class="footer-line">إجمالي القطع: ${totalSandwiches}</div>
            <!-- مساحة إضافية لضمان طول الفاتورة وسهولة القطع -->
            <div style="height: 50px;"></div>
        </body>
        </html>
    `;

    // Create hidden iframe for printing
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
    doc.write(htmlContent);
    doc.close();

    // Wait for content to load then print
    iframe.contentWindow.focus();
    setTimeout(() => {
        iframe.contentWindow.print();
        // Remove iframe after printing
        setTimeout(() => {
            if (iframe.parentNode) document.body.removeChild(iframe);
        }, 10);
    }, 5);
}

// دالة جديدة لطباعة الفاتورتين تلقائياً بدون نوافذ منبثقة
function printBothInvoicesAutomatically(invoice) {
    // 1. طباعة فاتورة الكاشير أولاً
    printInvoiceContentAuto(invoice);

    // 2. طباعة فاتورة المطبخ بعد ثانية واحدة لضمان عدم تداخل النوافذ (تم رفع الوقت لضمان الاستقرار)
    setTimeout(() => {
        printKitchenInvoiceAuto(invoice);
    }, 10);
}

const ThemeManager = {
    currentYear: new Date().getFullYear(),

    themes: {
        classic: {
            name: "Classic",
            vars: {
                '--main-bg': 'linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%)',
                '--container-bg': '#0c0c0c',
                '--text-primary': '#333333',
                '--text-secondary': '#666666',
                '--accent-color': '#4a90e2',
                '--btn-primary-bg': 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                '--btn-primary-text': '#ffffff',
                '--btn-success-bg': 'linear-gradient(135deg, #28a745 0%, #218838 100%)',
                '--btn-danger-bg': 'linear-gradient(135deg, #dc3545 0%, #c82333 100%)',
                '--btn-info-bg': 'linear-gradient(135deg, #17a2b8 0%, #138496 100%)',
                '--btn-warning-bg': 'linear-gradient(135deg, #ffc107 0%, #e0a800 100%)',
                '--card-shadow': '0 10px 40px rgba(0, 0, 0, 0.1)',
                '--border-radius': '15px',
                '--input-bg': '#ffffff',
                '--input-border': '#e0e0e0',
                '--header-bg': '#ffffff',
                '--header-text': '#667eea',
                '--table-head-bg': 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                '--table-row-hover': '#f5f5f5',
                '--sidebar-bg': '#ffffff',
                '--calculator-bg': '#ffffff',
                '--numpad-btn-bg': '#f0f2f5',
                '--numpad-btn-text': '#333333'
            }
        },
        ultra3d2025: {
            name: "Ultra 3D Max (Dark)",
            type: 'dark',
            vars: {
                // 3D Max Inspired Theme - High Depth, Metallic/Plastic Feel
                '--main-bg': '#1a1a1c',
                '--container-bg': '#030303',
                '--container-bgf': '#f6f6ff',
                '--text-primary': '#ffffff',
                '--text-secondary': '#b0b0b0',
                '--accent-color': '#00bcd4',
                '--btn-primary-bg': 'linear-gradient(135deg, #3a3a3c 0%, #1a1a1c 100%)',
                '--btn-primary-bgg': 'linear-gradient(135deg, #fdfdff 0%, #ffffff 100%)',
                '--btn-primary-text': '#00bcd4',
                '--btn-success-bg': 'linear-gradient(135deg, #28a745 0%, #1e7e34 100%)',
                '--btn-danger-bg': 'linear-gradient(135deg, #dc3545 0%, #a71d2a 100%)',
                '--btn-info-bg': 'linear-gradient(135deg, #17a2b8 0%, #117a8b 100%)',
                '--btn-warning-bg': 'linear-gradient(135deg, #ffc107 0%, #d39e00 100%)',
                '--card-shadow': '10px 10px 20px #0e0e0f, -10px -10px 20px #222225',
                '--border-radius': '12px',
                '--input-bg': '#222224',
                '--input-border': '#3a3a3c',
                '--header-bg': '#1a1a1c',
                '--header-text': '#00bcd4',
                '--table-head-bg': '#3a3a3c',
                '--table-row-hover': '#38383a',
                '--sidebar-bg': '#1a1a1c',
                '--calculator-bg': '#252526',
                '--numpad-btn-bg': '#333333',
                '--numpad-btn-text': '#ffffff'
            }
        },
        light3d2025: {
            name: "Ultra 3D Max (Light)",
            type: 'light',
            vars: {
                '--main-bg': '#f0f2f5',
                '--container-bg': '#fcf6f6',
                '--container-bgf': '#020202',
                '--text-primary': '#1a1a1a',
                '--text-secondary': '#666666',
                '--accent-color': '#007bff',
                '--btn-primary-bg': 'linear-gradient(135deg, #007bff 0%, #0056b3 100%)',
                '--btn-primary-text': '#ffffff',
                '--btn-success-bg': 'linear-gradient(135deg, #28a745 0%, #218838 100%)',
                '--btn-danger-bg': 'linear-gradient(135deg, #dc3545 0%, #c82333 100%)',
                '--btn-info-bg': 'linear-gradient(135deg, #17a2b8 0%, #138496 100%)',
                '--btn-warning-bg': 'linear-gradient(135deg, #ffc107 0%, #e0a800 100%)',
                '--card-shadow': '0 8px 30px rgba(0,0,0,0.08)',
                '--border-radius': '12px',
                '--input-bg': '#ffffff',
                '--input-border': '#dee2e6',
                '--header-bg': '#ffffff',
                '--header-text': '#007bff',
                '--table-head-bg': '#4a5568',
                '--table-row-hover': '#d1d9e6',
                '--sidebar-bg': '#e6eaf0',
                '--calculator-bg': '#e6eaf0',
                '--numpad-btn-bg': '#e6eaf0',
                '--numpad-btn-text': '#2d3748'
            }
        }
    },

    init: function () {
        console.log("🚀 Theme Engine Initialized. Year: " + this.currentYear);
        this.loadPreference();
    },

    loadPreference: function () {
        // 1. Check LocalStorage
        const savedTheme = localStorage.getItem('selectedTheme');
        if (savedTheme && this.themes[savedTheme]) {
            console.log("💾 Loading Saved Theme:", savedTheme);
            this.applyTheme(this.themes[savedTheme], savedTheme);
            return;
        }

        // 2. Fallback to Auto
        this.applyAutoTheme();
    },

    applyAutoTheme: function () {
        let selectedThemeKey = 'classic';

        // Auto-Upgrade Logic
        if (this.currentYear >= 2025) {
            selectedThemeKey = 'ultra3d2025'; // Switch to 3D Dark by default
            console.log("🧊 Applying Ultra 3D Max Theme (Auto)");
        }

        this.applyTheme(this.themes[selectedThemeKey], selectedThemeKey);
    },

    applyTheme: function (theme, themeKey) {
        const root = document.documentElement;

        // Remove old theme classes
        document.body.classList.remove('theme-classic', 'theme-modern2025', 'theme-ultra-3d-max', 'theme-light-3d-max', 'theme-ultra3d2025', 'theme-light3d2025');

        // Apply new theme class
        const safeClassName = `theme-${themeKey}`;
        document.body.classList.add(safeClassName);

        // Apply Variables
        Object.entries(theme.vars).forEach(([key, value]) => {
            root.style.setProperty(key, value);
        });

        // Dynamic Global Overrides for 100% theme coverage
        const styleId = 'theme-dynamic-overrides';
        let styleTag = document.getElementById(styleId);
        if (!styleTag) {
            styleTag = document.createElement('style');
            styleTag.id = styleId;
            document.head.appendChild(styleTag);
        }

        // Inject styles that force variables on common UI elements
        styleTag.textContent = `
                       
           
            input, select, textarea, .form-grouppp input { 
                background: var(--input-bg) !important; 
                color: var(--text-primary) !important; 
                border-color: var(--input-border) !important; 
            }
         
            .btn-danger, .calc-btn.clear, .btn-footer, .btn-danger-btn { 
                background: var(--btn-danger-bg) !important; 
                color: white !important; 
            }
            .btn-botoom { 
                background: var(--btn-warning-bg) !important; 
                color: white !important; 
            }
            .numpad button, .calc-btn, .btn-left-btn, .btn-botoom-btnn, .btn-footerr { 
                background: var(--btn-primary-bg) !important; 
                color: white !important; 
                border: 1px solid rgba(255,255,255,0.2) !important;
                box-shadow: 0 4px 6px rgba(0,0,0,0.1) !important;
                transition: transform 0.2s, box-shadow 0.2s !important;
                border-radius: 12px !important;
            }
            button:disabled {
                opacity: 0.4 !important;
                filter: grayscale(1) !important;
                cursor: not-allowed !important;
                transform: none !important;
                box-shadow: none !important;
            }
            .numpad button:hover, .calc-btn:hover, .btn-left-btn:hover, .btn-botoom-btnn:hover, .btn-footerr:hover, .btn-botoom:hover, .btn-footer:hover, .btn-footer-save:hover {
                transform: translateY(-2px) !important;
                box-shadow: 0 6px 12px rgba(0,0,0,0.15) !important;
                filter: brightness(1.1) !important;
            }
            
            
            table td {
                 border-bottom: 3px solid var(--input-border) !important;
                 font-weight: bold !important;
                  
             }
             
                
            
            .footer-stats-container {
                flex: 1;
                display: flex;
                flex-direction: column;
                gap: 6px;
                padding: 10px;
                justify-content: center;
                min-width: 250px;
            }
            .stat-row {
                display: flex;
                flex-direction: row-reverse;
                justify-content: space-between;
                align-items: center;
                background: var(--input-bg);
                border: 1px solid var(--input-border);
                border-radius: 8px;
                padding: 6px 15px;
                height: 27px;
                box-shadow: inset 0 2px 4px rgba(0,0,0,0.1);
            }
            .total-row {
                height: 100% ;
                background: var(--btn-primary-bg) !important;
                border-color: rgba(255,255,255,0.2) !important;
                box-shadow: 0 4px 8px rgba(0,0,0,0.2) !important;
            }
            .stat-label {
                color: var(--text-primary) !important;
                font-size: 16px;
                font-weight: bold;
                margin: 0;
            }
            .total-row .stat-label, .total-row .stat-value {
                color: white !important;
                font-size: 20px;
            }
            .stat-value {
                color: #00e5ff !important;
                font-size: 20px;
                font-weight: 900;
                font-family: 'Segoe UI', Tahoma, sans-serif;
            }
            .btn-botoom-left {
                flex-shrink: 0;
            }
            .quantity-display {
                 font-weight: 800 !important;
                font-size: 28px !important;
            }
            
            #index-cats-wrap h4 {
                color: var(--header-text) !important;
            }
        `;

        // Update Toggle Icon
        const icon = document.getElementById('themeIcon');
        if (icon) {
            icon.textContent = theme.type === 'dark' ? '☀️' : '🌙'; // If dark, show sun to switch to light
        }

        // Save current selection key
        this.currentThemeKey = themeKey;
        localStorage.setItem('selectedTheme', themeKey);
    },

    toggleTheme: function () {
        if (this.currentThemeKey === 'ultra3d2025') {
            this.applyTheme(this.themes.light3d2025, 'light3d2025');
        } else {
            this.applyTheme(this.themes.ultra3d2025, 'ultra3d2025');
        }
    }
}; document.addEventListener('DOMContentLoaded', () => {
    ThemeManager.init();
});
document.addEventListener("DOMContentLoaded", () => {
    const tbody = document.querySelector("#data-table tbody");
    const container = document.querySelector("#log");
    if (!tbody || !container) return;
    const interactionArea = document.querySelector(".btn-right") || container;

    let isPointerDown = false;
    let isDragging = false;
    let activePointerId = null;
    let startY = 0;
    let startScrollTop = 0;

    const setTableScrollTop = (value) => {
        const maxScrollTop = container.scrollHeight - container.clientHeight;
        container.scrollTop = Math.max(0, Math.min(maxScrollTop, value));
    };

    document.addEventListener("wheel", (e) => {
        if (!(e.target instanceof Element) || !e.target.closest(".btn-right")) return;

        const currentScrollTop = container.scrollTop;
        const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE
            ? e.deltaY * 16
            : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
                ? e.deltaY * container.clientHeight
                : e.deltaY;
        setTableScrollTop(currentScrollTop + delta);
        if (container.scrollTop !== currentScrollTop) e.preventDefault();
    }, { capture: true, passive: false });

    document.addEventListener("pointerdown", (e) => {
        if (!(e.target instanceof Element) || !e.target.closest(".btn-right")) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (e.target.closest("button, input, select, textarea, a, [role='button']")) {
            return;
        }

        isPointerDown = true;
        isDragging = false;
        activePointerId = e.pointerId;
        startY = e.clientY;
        startScrollTop = container.scrollTop;
    }, true);

    document.addEventListener("pointermove", (e) => {
        if (!isPointerDown || e.pointerId !== activePointerId) return;

        const distance = e.clientY - startY;
        if (!isDragging && Math.abs(distance) < 4) return;

        isDragging = true;
        e.preventDefault();
        setTableScrollTop(startScrollTop - distance);
    }, true);

    const stopPointerScroll = () => {
        isPointerDown = false;
        isDragging = false;
        activePointerId = null;
    };

    document.addEventListener("pointerup", stopPointerScroll, true);
    document.addEventListener("pointercancel", stopPointerScroll, true);
    window.addEventListener("blur", stopPointerScroll);

    let touchStartY = 0;
    let touchStartScrollTop = 0;
    let isTouchScrolling = false;

    interactionArea.addEventListener("touchstart", (e) => {
        if (e.touches.length !== 1) return;
        touchStartY = e.touches[0].clientY;
        touchStartScrollTop = container.scrollTop;
        isTouchScrolling = false;
    }, { passive: true });

    interactionArea.addEventListener("touchmove", (e) => {
        if (e.touches.length !== 1) return;

        const distance = e.touches[0].clientY - touchStartY;
        if (!isTouchScrolling && Math.abs(distance) < 4) return;

        isTouchScrolling = true;
        setTableScrollTop(touchStartScrollTop - distance);
        if (container.scrollTop !== touchStartScrollTop) e.preventDefault();
    }, { passive: false });

    interactionArea.addEventListener("touchend", () => {
        isTouchScrolling = false;
    });

    interactionArea.addEventListener("touchcancel", () => {
        isTouchScrolling = false;
    });
});
// طباعة فاتورة الكاشير تلقائياً — موحدة بالكامل عبر printInvoiceContent و buildUnifiedInvoiceHtml
async function printInvoiceContentAuto(invoice, isReprint = false, options = {}) {
    return await printInvoiceContent(invoice, { ...options, isReprint });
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

    let clientInfo = '';
    if (invoice.saleType === 'توصيل' && invoice.client) {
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
                               <div style="display: flex; gap: 10px; margin-top: 2px;">

                                    <span>الملاحظة: ${invoice.client.note || '-'}</span>

                </div>
            </div>
            <hr>
        `;
    }

    let itemsHtml = invoice.items.map(item => `
        <tr>
            <td style="text-align: right;">${item.name} ${item.note ? `<span style="font-size: 10px; font-weight: bold;">(${item.note})</span>` : ''}</td>
            <td style="text-align: center;">${formatQuantityInvoice(item.qty)}</td>
            <td style="text-align: center;">${item.price.toFixed(2)}</td>
            <td style="text-align: center;">${item.total.toFixed(2)}</td>
        </tr>
    `).join('');

    const cashierPrinter = resolveCashierPrinter();

    const htmlContent = `
        <!DOCTYPE html>
        <html lang="ar" dir="rtl">
        <head>
            <meta charset="UTF-8">
            <title>${cashierPrinter || 'فاتورة'}</title>
            <style>
                @media print {
                    @page { size: 80mm auto; margin: 0; }
                    body { font-family: 'Tahoma', sans-serif; margin: 0; padding: 0; direction: rtl; width: 72mm; }
                }
                body { font-family: 'Tahoma', sans-serif; margin: 0; padding: 0; direction: rtl; text-align: center; font-size: 11px; }
                .invoice-page { padding: 5px; }
                .logo { width: 100%; height: auto; max-height: 150px; margin-bottom: 5px; }
                .slogan { font-weight: bold; font-size: 16px; margin-bottom: 5px; font-family: 'Traditional Arabic', serif; white-space: pre-line; }
                .black-box { border: 1px solid #000; color: #000; padding: 5px; margin: 3px 0; font-weight: bold; border-radius: 4px; }
                .flex-between { display: flex;  justify-content: space-between; }
                table { width: 98%; border-collapse: collapse; margin: 5px 0; }
                th { border-bottom: 2px solid #000; font-weight: bold; padding: 2px; }
                td { padding: 2px; font-weight: bold; border-bottom: 1px dashed #ccc; }
                .totals-box { border: 2px solid #000; color: #000; padding: 5px; margin: 2px 0; font-weight: bold; display: flex; justify-content: center; border-radius: 4px; font-size: 13px; }
                .footer { margin-top: 10px; font-size: 12px; font-weight: bold; }
            </style>
        </head>
        <body>
            <div class="invoice-page">
                <img src="${logoPath}" class="logo">
                ${sloganHtml}
                <div style="border-top: 1px dashed #000; margin-bottom: 5px;"></div>
                ${isReprint ? `<div class="black-box" style="background:#fff; color:#000; font-size:14px; padding:2px;">- نسخة -</div>` : ''}
                <div class="black-box">
                    <div class="flex-between">
                        <span>الفاتورة: #${invoice.number}</span>
                        <span>مركز البيع: ${invoice.saleType}${invoice.tableNumber ? ' - طاولة ' + invoice.tableNumber +']' : '' }</span>
                        </div>
                        <div class="flex-between">
                        <span style="text-align:left;"> ${invoice.location ? ' [' + invoice.location + ']' : ''}</span>
                    </div>
                </div>
                <div class="black-box">
                    <div class="flex-between">
                        <span>الكاشير: ${cashierName}</span>
                        ${date} - ${time}
                    </div>
                </div>
                ${clientInfo}
                <table>
                    <thead>
                        <tr>
                            <th style="width: 50%; text-align: right;">الصنــــــــــــــف</th>
                            <th style="width: 10%;">الكمية</th>
                            <th style="width: 15%;">السعر</th>
                            <th style="width: 25%;">الإجمالي</th>
                        </tr>
                    </thead>
                    <tbody>${itemsHtml}</tbody>
                </table>
                <div class="totals-box">الإجمالي العام: ${parseFloat(invoice.subtotal || invoice.total || 0).toFixed(2)} ج.م</div>
                ${(invoice.discountAmount || invoice.discount || 0) > 0 ? `<div class="totals-box">خصم الفاتورة (${invoice.discountPercentage || 0}%): ${parseFloat(invoice.discountAmount || invoice.discount || 0).toFixed(2)} ج.م</div>` : ''}
                ${invoice.deliveryFee ? `<div class="totals-box">خدمة التوصيل: ${parseFloat(invoice.deliveryFee).toFixed(2)} ج.م</div>` : ''}
                <div class="totals-box">الإجمالي النهائي: ${parseFloat(invoice.total || 0).toFixed(2)} ج.م</div>

            <div style="border-top: 1px dashed #000; margin: 5px 0;"></div>
            <div class="totals-box">طريقة الدفع: ${invoice.paymentMethod || 'كاش'}</div>
             </div>
        </body>
        </html>
    `;

    const curFile = (options.file || (window.PrintRouter && window.PrintRouter.currentFile ? window.PrintRouter.currentFile() : 'Index1.html')).toLowerCase();
    const isSales = curFile.includes('index1') || curFile === 'index.html';

    // التوجيه الذكي: إذا كان محدد لهذه الشاشة والزر طابعة في جدول التوجيه، التزم بها بدقة
    if (window.PrintRouter && typeof window.PrintRouter.print === 'function' && (!options.skipRouter || (window.PrintRouter.hasRule && window.PrintRouter.hasRule(curFile, options.action || 'requestAction:cashier')))) {
        const routed = await window.PrintRouter.print(htmlContent, {
            file: curFile,
            action: options.action || 'requestAction:cashier',
            fallbackPrinter: cashierPrinter
        });
        if (routed) return;
    }

    const sent = await sendToPrintServer(cashierPrinter, htmlContent, { 
        file: curFile,
        action: options.action || 'requestAction:cashier',
        targetPrinter: isSales ? cashierPrinter : undefined,
        skipRouter: isSales
    });
    if (sent) return;

    // منع فتح نافذة PDF نهائياً في شاشة البيع أو تطبيق Electron
    if (isSales || (window.ElectronBridge && window.ElectronBridge.isElectron)) {
        console.warn('[CashierPrint] تم إرسال الفاتورة للطابعة الصامتة. تم منع الـ iframe لتفادي فتح نافذة PDF.');
        return;
    }

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed'; iframe.style.right = '0'; iframe.style.bottom = '0';
    iframe.style.width = '0'; iframe.style.height = '0'; iframe.style.border = 'none';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow.document;
    doc.open(); doc.write(htmlContent); doc.close();
    const originalTitle = document.title;
    document.title = cashierPrinter;
    iframe.contentWindow.focus();
    setTimeout(() => {
        iframe.contentWindow.print();
        setTimeout(() => {
            document.title = originalTitle;
            if (iframe.parentNode) document.body.removeChild(iframe);
        }, 10);
    }, 5);
}



// طباعة فاتورة المطبخ تلقائياً
async function printKitchenInvoiceAuto(invoice, isReprint = false, options = {}) {
    const dateObj = new Date();
    const date = dateObj.toLocaleDateString('ar-EG');
    const time = dateObj.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

    // دالة توحيد الحروف العربية لمطابقة أدق بين اسم الصنف والمنتج
    function cleanArabic(str) {
        if (!str) return '';
        return String(str).trim().toLowerCase()
            .replace(/[أإآ]/g, 'ا')
            .replace(/[ة]/g, 'ه')
            .replace(/[ى]/g, 'ي')
            .replace(/\s+/g, ' ');
    }

    // ===== نظام توجيه الطباعة حسب برنتر كل صنف =====
    let allProducts = [];
    try {
        // الأولوية لقائمة الأصناف المحفوظة حديثًا؛ قائمة الواجهة قد تكون قديمة في صفحات المزامنة.
        const stored = localStorage.getItem('products');
        if (stored) allProducts = JSON.parse(stored);

        const inMemoryProducts = [];
        if (Array.isArray(window._ap_products)) inMemoryProducts.push(...window._ap_products);
        if (Array.isArray(window.products)) inMemoryProducts.push(...window.products);

        inMemoryProducts.forEach(product => {
            if (!product || !product.name) return;
            const key = cleanArabic(product.name);
            const existingIndex = allProducts.findIndex(p => cleanArabic(p && p.name) === key);
            if (existingIndex >= 0) {
                const storedLocations = allProducts[existingIndex].printerLocations;
                const hasStoredLocations = Array.isArray(storedLocations) && storedLocations.length > 0;
                allProducts[existingIndex] = {
                    ...allProducts[existingIndex],
                    ...product,
                    printerLocations: hasStoredLocations
                        ? storedLocations
                        : (Array.isArray(product.printerLocations) ? product.printerLocations : [])
                };
            } else {
                allProducts.push(product);
            }
        });
    } catch (e) { allProducts = []; }

    // جلب مواقع البرنترات المتاحة
    let printerLocationsList = [];
    try {
        printerLocationsList = JSON.parse(localStorage.getItem('printerLocations') || '[]');
    } catch (e) { printerLocationsList = []; }

    // طابعة المطبخ الافتراضية كـ fallback للأصناف التي لم يحدد لها طابعة (تأخذ من توجيه شاشة البيع أولاً)
    let defaultKitchenPrinter = '';
    try {
        const v2 = JSON.parse(localStorage.getItem('printRoutingRulesV2') || '{}');
        const salesRules = v2['Index1.html'] || v2['index.html'] || {};
        const kitchenLocIds = salesRules['requestAction:kitchen'] || salesRules['default'] || [];
        if (Array.isArray(kitchenLocIds) && kitchenLocIds.length > 0) {
            const locObj = printerLocationsList.find(l => kitchenLocIds.includes(l.id) || kitchenLocIds.includes(l.alias) || kitchenLocIds.includes(l.printer));
            if (locObj && locObj.printer && !locObj.printer.toLowerCase().includes('fax') && !locObj.printer.toLowerCase().includes('pdf')) {
                defaultKitchenPrinter = locObj.printer;
            }
        }
    } catch (e) {}

    if (!defaultKitchenPrinter) {
        const kitchenLoc = printerLocationsList.find(l =>
            l && l.printer && !l.printer.toLowerCase().includes('fax') && !l.printer.toLowerCase().includes('pdf') &&
            (l.invoiceType === 'kitchen' || (l.alias || '').includes('مطبخ') || (l.alias || '').toLowerCase().includes('kitchen'))
        );
        if (kitchenLoc) {
            defaultKitchenPrinter = kitchenLoc.printer;
        } else {
            const storedK = localStorage.getItem('kitchenPrinterName');
            if (storedK && storedK !== 'foul1' && !storedK.toLowerCase().includes('fax') && !storedK.toLowerCase().includes('pdf')) {
                defaultKitchenPrinter = storedK;
            }
        }
    }

    // تجميع الأصناف حسب البرنتر المخصص لكل منهم
    // printerGroups: { printerName -> [items] }
    const printerGroups = {};

    for (const item of (invoice.items || [])) {
        const cleanItemName = cleanArabic(item.name);
        const cleanBaseName = cleanArabic(item.baseName || item.name);

        // ابحث عن المنتج في قاعدة البيانات بالاسم أو الاسم الأساسي أو الكود
        const product = allProducts.find(p => {
            if (!p) return false;
            if (item.id && (p.id === item.id || String(p.id) === String(item.id))) return true;
            const cleanPName = cleanArabic(p.name);
            if (cleanPName === cleanItemName || cleanPName === cleanBaseName) return true;
            if (item.label) {
                if (cleanPName === cleanArabic(item.name + ' - ' + item.label) || cleanPName === cleanArabic(item.name + ' (' + item.label + ')')) return true;
            }
            return false;
        });

        // قراءة البرنترات المحددة للمنتج (معالجة إن كانت Array أو JSON String)
        let rawLocations = product ? product.printerLocations : [];
        if (typeof rawLocations === 'string') {
            try { rawLocations = JSON.parse(rawLocations); } catch (e) { rawLocations = []; }
        }
        if (!Array.isArray(rawLocations)) rawLocations = [];

        let assignedPrinters = [];

        // 1. فحص البرنترات المحددة للمنتج مباشرة
        for (const locId of rawLocations) {
            if (!locId) continue;
            const locObj = printerLocationsList.find(l => {
                if (!l) return false;
                if (String(l.id) === String(locId)) return true;
                if (l.alias === locId || l.printer === locId) return true;
                if (cleanArabic(l.alias) === cleanArabic(locId) || cleanArabic(l.printer) === cleanArabic(locId)) return true;
                return false;
            });
            // ⚠️ FIX: إذا لم يُعثر على الموقع في القائمة الحالية (اسم قديم/محذوف)، 
            // نستخدم طابعة المطبخ الافتراضية بدلاً من إرسال الأمر لاسم طابعة غير معروف
            if (!locObj) {
                console.warn(`[KitchenPrint] ⚠️ موقع طباعة غير معروف: "${locId}" — سيتم استخدام طابعة المطبخ الافتراضية بدلاً منه`);
                if (defaultKitchenPrinter && !assignedPrinters.includes(defaultKitchenPrinter)) {
                    assignedPrinters.push(defaultKitchenPrinter);
                }
                continue;
            }
            const printerName = locObj.printer;
            if (printerName && !assignedPrinters.includes(printerName) && !printerName.toLowerCase().includes('fax') && !printerName.toLowerCase().includes('pdf')) {
                assignedPrinters.push(printerName);
            }
        }

        // 2. إذا لم يكن للصنف طابعة محددة خاصة به، يتم إرساله لطابعة المطبخ الافتراضية لضمان عدم ضياع الصنف
        if (assignedPrinters.length === 0 && defaultKitchenPrinter) {
            assignedPrinters.push(defaultKitchenPrinter);
        }

        // أضف الصنف لكل برنتر محدد له
        for (const printerName of assignedPrinters) {
            if (!printerGroups[printerName]) {
                printerGroups[printerName] = [];
            }
            printerGroups[printerName].push(item);
        }
    }

    const branchId = String(options.branch_id || invoice.branch_id || '');
    if (branchId) {
        try {
            const branchKitchenPrinter = await resolveBranchPrinter(branchId, 'kitchen');
            for (const printerName of Object.keys(printerGroups)) delete printerGroups[printerName];
            printerGroups[branchKitchenPrinter] = invoice.items || [];
        } catch (error) {
            console.warn('[KitchenPrint] لا توجد طابعة مطبخ مخصصة للفرع؛ سيتم استخدام برنترات الأصناف والطابعة الافتراضية:', error);
        }
    }

    // إذا لم تكن هناك أي مجموعات طابعات
    if (Object.keys(printerGroups).length === 0) {
        if (defaultKitchenPrinter && invoice.items && invoice.items.length > 0) {
            printerGroups[defaultKitchenPrinter] = invoice.items;
        } else {
            console.warn("لم يتم تعيين طابعة مطبخ؛ تعذرت طباعة تذكرة المطبخ.");
            return false;
        }
    }

    // دالة مساعدة لبناء HTML فاتورة المطبخ / القسم
    function buildKitchenHtml(items, printerName) {
        const tpl = typeof getInvoiceTemplateSettings === 'function' ? getInvoiceTemplateSettings('kitchen') : {};
        const fs = key => (tpl[key] ? tpl[key].size : 12) + 'px';
        const fw = key => (tpl[key] && tpl[key].bold) ? 'bold' : 'normal';

        const totalSandwiches = items.reduce((sum, item) => sum + calculateItemPieceCount(item.qty), 0);
        const rowsHTML = items.map(item => {
            const isNegative = item.qty < 0;
            const displayQty = Math.abs(item.qty);
            const noteText = item.note ? `<span style="font-size: 10px; font-weight: bold;">(${item.note})</span>` : '';
            const changeType = item.kitchenChangeType || '';
            const changeText = changeType
                ? `<span style="font-size: 10px; font-weight: 900; color:#000;"> [${changeType}]</span>`
                : '';
            return `
                <tr>
                    <td style="text-align: center; padding: 6px; font-weight: ${fw('kitchenItem')}; font-size: ${fs('kitchenItem')};">
                         ${isNegative ? '-' : ''}${formatQuantityInvoice(displayQty)}
                    </td>
                    <td style="text-align: right; padding: 6px; font-weight: ${fw('kitchenItem')}; font-size: ${fs('kitchenItem')};">
                        ${item.name}${item.label ? ' - ' + item.label : ''}${changeText}${noteText}
                    </td>
                </tr>
            `;
        }).join('');

        return `
        <!DOCTYPE html>
        <html dir="rtl" lang="ar">
        <head>
            <meta charset="UTF-8">
            <meta http-equiv="X-UA-Compatible" content="IE=edge">
            <title>${printerName}</title>
            <style>
                @page {
                    size: auto;
                    margin: 0mm !important;
                }
                @media print {
                    @page {
                        size: auto;
                        margin: 0mm !important;
                    }
                    html, body {
                        width: 100% !important;
                        max-width: 100% !important;
                        margin: 0 !important;
                        padding: 0 1mm !important;
                        background: #fff !important;
                        color: #000 !important;
                    }
                }
                * {
                    box-sizing: border-box;
                }
                body {
                    font-family: 'Tahoma', 'Cairo', Arial, sans-serif;
                    margin: 0 auto;
                    padding: 0 1mm;
                    direction: rtl;
                    text-align: center;
                    width: 100%;
                    max-width: 100%;
                    font-size: 11px;
                    color: #000;
                    background: #fff;
                }
                .invoice-page { padding: 2px 0; width: 100%; }
                .header-black { color: #000; padding: 3px; font-size: ${fs('kitchenOrderType')}; font-weight: ${fw('kitchenOrderType')}; border-radius: 8px; margin-bottom: 3px; }
                .info-box { border: 2px solid #000; border-radius: 8px; padding: 3px 6px; margin-bottom: 3px; font-weight: ${fw('kitchenInfoRow')}; font-size: ${fs('kitchenInfoRow')}; width: 100%; }
                .info-row { display: flex; justify-content: space-between; margin-bottom: 3px; }
                table { width: 100%; border-collapse: collapse; margin-bottom: 6px; }
                th { border-bottom: 2px solid #000; font-weight: bold; padding: 2px; text-align: right; }
                tr { border-bottom: 1px dashed #000000; }
                .footer-line { border-top: 2px solid #000; padding-top: 5px; font-weight: ${fw('kitchenFooter')}; font-size: ${fs('kitchenFooter')}; }
            </style>
        </head>
        <body>
            <div class="invoice-page">
            ${isReprint ? `<div class="header-black" style=" background:#fff; color:#000; border: 2px solid #000;">- نسخة -</div>` : ''}
                <div class="header-black">**${invoice.saleType}${invoice.isNewOrder ? ' جديد' : ''}${invoice.tableNumber ? ' - طاولة ' + invoice.tableNumber + (invoice.location ? ' [' + invoice.location + ']' : '') : ''}${invoice.tableNumber && invoice.isUpdate ? ' - تابع الطاولة' : ''}**</div>
                ${invoice.isStaffOrder ? `<div style="font-size: 16px; font-weight: 900; margin: 5px 0; border: 1px solid #000; padding: 3px;">👤 الموظف: ${invoice.staffName}</div>` : ''}
                <div class="info-box">
                    <div class="info-row">
                        <span>رقم الفاتورة:</span>
                        <span>#${invoice.number}</span>
                    </div>
                    <div class="info-row">
                        <span>التاريخ:</span>
                        <span>${date}</span>
                        <span>الوقت:</span>
                        <span>${time}</span>
                    </div>
                </div>
                <div style="border-top: 2px solid #000; margin-bottom: 10px;"></div>
                <table>
                    <thead>
                        <tr>
                            <th style="width: 25%; text-align: center;">الكمية</th>
                            <th style="width: 75%; text-align: right;">الصنــــــــــــف</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHTML}</tbody>
                </table>
                 ${(isReprint || options.hideTotalPieces) ? '' : `<div class="footer-line">إجمالي القطع: ${totalSandwiches}</div>`}
            </div>
        </body>
        </html>
    `;
    }

    const curFile = (options.file || (window.PrintRouter && window.PrintRouter.currentFile ? window.PrintRouter.currentFile() : 'Index1.html')).toLowerCase();
    const isSales = curFile.includes('index1') || curFile === 'index.html';

    let attemptedPrinterCount = 0;
    let printedPrinterCount = 0;

    // طباعة كل بون على طابعته المحددة بتتابع منظم
    for (const [printerName, items] of Object.entries(printerGroups)) {
        if (!items || items.length === 0) continue;
        if (!printerName || printerName.toLowerCase().includes('fax')) {
            console.warn('[KitchenPrint] تم تخطي طابعة الفاكس.');
            continue;
        }
        attemptedPrinterCount++;
        const html = buildKitchenHtml(items, printerName);
        console.log(`[KitchenPrint] 🖨️ طباعة ${items.length} صنف على طابعة: "${printerName}"`);

        // إذا كان الصنف يحدد برينتر بعينه، الالتزام به صارمًا ولا يجوز تحويله
        // عبر قواعد التوجيه العامة — سواء كان الموقع كاش أو مطبخ أو غيره.
        const sent = await sendToPrintServer(printerName, html, {
            file: curFile,
            action: options.action || 'requestAction:kitchen',
            targetPrinter: printerName,
            bypassRouter: true,
            skipRouter: true,
            allowDuplicate: !!options.allowDuplicate,
            branch_id: branchId,
            print_role: branchId ? 'kitchen' : (options.print_role || '')
        });
        if (sent) {
            printedPrinterCount++;
            // مهلة 300 ملي ثانية بين كل طابعة وأخرى لضمان استلام Spooler
            await new Promise(r => setTimeout(r, 300));
            continue;
        }

        if (isSales || (window.ElectronBridge && window.ElectronBridge.isElectron)) {
            continue;
        }

        // في الشاشات الأخرى: يمكن استخدام iframe كـ fallback
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed'; iframe.style.right = '0'; iframe.style.bottom = '0';
        iframe.style.width = '0'; iframe.style.height = '0'; iframe.style.border = 'none';
        document.body.appendChild(iframe);
        const doc = iframe.contentWindow.document;
        doc.open(); doc.write(html); doc.close();
        const originalTitle = document.title;
        document.title = printerName;
        iframe.contentWindow.focus();
        await new Promise(resolve => setTimeout(() => {
            iframe.contentWindow.print();
            setTimeout(() => {
                document.title = originalTitle;
                if (iframe.parentNode) document.body.removeChild(iframe);
                resolve();
            }, 10);
        }, 5));
        printedPrinterCount++;
        await new Promise(r => setTimeout(r, 300));
    }

    return attemptedPrinterCount > 0 && printedPrinterCount === attemptedPrinterCount;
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
                <td style="text-align: center; padding: 8px; font-weight: bold; font-size: 18px;">${formatQuantityInvoice(item.qty)}</td>
            </tr>
        `;
    }).join('');

    const html = `
        <!DOCTYPE html>
        <html dir="rtl" lang="ar">
        <head>
            <meta charset="UTF-8">
            <title>فاتورة المطبخ</title>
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
                    font-size: 54px;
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
                td { border-bottom: 1px dashed #ccc; font-weight: bold; font-size: 16px; }
                
                .footer-line {
                    border-top: 2px solid #000;
                    padding-top: 5px;
                    font-weight: bold;
                    font-size: 18px;
                }
            </style>
        </head>
        <body>
            <div class="header-black">${invoice.saleType}</div>
            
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

    // Create hidden iframe for printing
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

    // Wait for content to load then print
    iframe.contentWindow.focus();
    setTimeout(() => {
        iframe.contentWindow.print();
        // Remove iframe after printing
        setTimeout(() => {
            document.body.removeChild(iframe);
        }, 10);
    }, 5);
}


function printReprintKitchenInvoice(invoice) {
    // Helper to format date/time
    const dateObj = new Date();
    const date = dateObj.toLocaleDateString('ar-EG');
    const time = dateObj.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

    let totalSandwiches = 0;
    let rowsHTML = invoice.items.map(item => {
        totalSandwiches += item.qty;
        return `
            <tr>
                <td style="text-align: right; padding: 8px; font-weight: bold;">${item.name}${item.label ? ' - ' + item.label : ''}</td>
                <td style="text-align: center; padding: 8px; font-weight: bold;">${item.note || '---'}</td>
                <td style="text-align: center; padding: 8px; font-weight: bold; font-size: 18px;">${formatQuantityInvoice(item.qty)}</td>
            </tr>
        `;
    }).join('');

    const html = `
        <!DOCTYPE html>
            <html dir="rtl" lang="ar">
                <head>
                    <meta charset="UTF-8">
                        <title>فاتورة المطبخ</title>
                        <style>
                            @media print {
                                @page {size: 80mm auto; margin: 0; }
                                body {font-family: 'Tahoma', sans-serif; margin: 0; padding: 5px; direction: rtl; width: 98%; }
                            }
                            body {font-family: 'Tahoma', sans-serif; margin: 0; padding: 5px; direction: rtl; text-align: center; }

                            .header {
                                background: #000;
                                color: #fff;
                                padding: 10px;
                                font-size: 24px;
                                font-weight: bold;
                                border-radius: 8px;
                                margin-bottom: 10px;
                            }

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

                            .info-row {display: flex; justify-content: space-between; margin-bottom: 5px; }

                            table {width: 98%; border-collapse: collapse; margin-bottom: 10px; }
                            th {background: #000; color: #fff; padding: 8px; font-size: 18px; }
                            td {border - bottom: 1px dashed #ccc; font-size: 16px; }

                            .footer-line {
                                border - top: 2px solid #000;
                            padding-top: 5px;
                            font-weight: bold;
                            font-size: 18px;
                }
                        </style>
                </head>
                <body>
                    <div class="header-black">${invoice.saleType}</div>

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
                                <th style="width: 40%;">الصنف</th>
                                <th style="width: 30%;">الحجم/ملاحظة</th>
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
        }, 10);
    };
}

// ==========================================
// 5. UI Helper Functions
// ==========================================

function updateClientInfoDisplay(client) {
    const headerDisplay = document.getElementById('orderHeaderDisplay');
    const deliveryFeeLabel = document.getElementById('deliveryFeeLabel');
    if (!headerDisplay) return;

    const nextInvNum = getNextInvoiceNumber();

    // فحص إذا كان الطلب طلب موظف مجاني
    const isStaffOrder = localStorage.getItem('isStaffOrder') === 'true';
    const staffName = localStorage.getItem('staffOrderName');
    if (isStaffOrder && staffName) {
        headerDisplay.style.background = 'linear-gradient(to bottom, #1e3c72 0%, #2a5298 100%)';
        headerDisplay.style.color = '#fff';
        headerDisplay.style.boxShadow = '0 4px 15px rgba(0,0,0,0.3), inset 0 1px 1px rgba(255,255,255,0.2)';
        headerDisplay.innerHTML = `<div style="padding: 8px 15px; display: flex; align-items: center; justify-content: center; gap: 10px;">
            <span>🎫 فاتورة رقم: <strong style="color:#fff;">#${nextInvNum}</strong></span> | 
            <span style="background: rgba(16, 185, 129, 0.25); color: #34d399; padding: 2px 10px; border-radius: 12px; font-weight: bold; border: 1px solid rgba(52, 211, 153, 0.4);">🎁 طلب موظف مجاني</span> | 
            <span>👤 الموظف: <strong style="color:#fff;">${staffName}</strong></span>
        </div>`;
        updateDeliveryFeeElements(0, false);
        if (deliveryFeeLabel) deliveryFeeLabel.style.display = 'none';
        return;
    }

    if (client && client.name && currentSaleType === 'توصيل') {
        // حساب عدد الأيام منذ آخر طلب
        const phone = client.phone;
        let statusColor = '#00e5ff'; // اللون الافتراضي (سيان) للعملاء الجدد أو اليوميين

        if (phone) {
            const allInvoices = JSON.parse(localStorage.getItem("allInvoicesHistory")) || [];
            const todayInvoices = JSON.parse(localStorage.getItem("invoices")) || [];
            const combined = [...todayInvoices, ...allInvoices];

            let latestTimestamp = 0;
            combined.forEach(inv => {
                if (inv.client && (inv.client.phone === phone)) {
                    const ts = new Date(inv.archiveDate || inv.date || inv.timestamp).getTime();
                    // نلاحظ أننا نهتم بالفواتير السابقة فقط (التي تاريخها أصغر من الآن بشكل ملحوظ إذا أردنا استثناء الطلب الحالي لو كان محفوظاً)
                    // لكن بما أننا في شاشة "بدء طلب جديد"، فغالباً الفواتير في السجل هي طلبات قديمة.
                    if (ts > latestTimestamp) latestTimestamp = ts;
                }
            });

            if (latestTimestamp > 0) {
                const diffMs = new Date().getTime() - latestTimestamp;
                const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

                if (diffDays <= 2) {
                    statusColor = '#00e5ff'; // سيان (أقل من يومين)
                } else if (diffDays <= 7) {
                    statusColor = '#0000ff'; // أزرق (من 3 إلى 7 أيام)
                } else {
                    statusColor = '#ff5555'; // أحمر (أكثر من أسبوع) - استخدمت درجة أحمر فاتحة قليلاً لتكون واضحة
                }
            }
        }

        headerDisplay.style.background = 'linear-gradient(to bottom, #1e3c72 0%, #2a5298 100%)';
        headerDisplay.style.color = statusColor;
        headerDisplay.style.boxShadow = '0 4px 15px rgba(0,0,0,0.3), inset 0 1px 1px rgba(255,255,255,0.2)';
        headerDisplay.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; width: 98%; padding: 5px 15px;">
                <span style="font-size: 1.1em; letter-spacing: 0.5px;">
                    🎫 فاتورة رقم: <strong style="color:#fff;">#${nextInvNum}</strong> | 
                    🛵 توصيل | 
                    العميل: <strong style="color:#fff;">${client.name}</strong> | 
                    📞: ${client.phone || '---'}
                </span>
                <button onclick="editClientData()" style="background: rgba(255,255,255,0.15); border: 1px solid rgba(255,255,255,0.3); border-radius: 50%; width: 35px; height: 35px; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.2s; box-shadow: 0 2px 5px rgba(0,0,0,0.2);" title="تعديل بيانات العميل" onmouseover="this.style.transform='scale(1.1)'; this.style.background='rgba(255,255,255,0.25)';" onmouseout="this.style.transform='scale(1)'; this.style.background='rgba(255,255,255,0.15)';">✏️</button>
            </div>
        `;
        updateDeliveryFeeElements(client.deliveryFee, true);

        // إظهار label خدمة التوصيل
        if (deliveryFeeLabel) {
            deliveryFeeLabel.style.display = '';
        }
    } else if (currentSaleType.startsWith('صالة')) {
        const tablePart = currentSaleType.split(' - ')[1] || currentSaleType;
        headerDisplay.style.background = 'linear-gradient(to bottom, #1e3c72 0%, #2a5298 100%)';
        headerDisplay.style.color = '#fff';
        headerDisplay.style.boxShadow = '0 4px 15px rgba(0,0,0,0.3), inset 0 1px 1px rgba(255,255,255,0.2)';
        headerDisplay.innerHTML = `<div style="padding: 8px 15px;">🎫 فاتورة رقم: <strong style="color:#fff;">#${nextInvNum}</strong> | 🪑 ${tablePart}${client && client.name ? ` | العميل: <strong style="color:#fff;">${client.name}</strong>` : ''}</div>`;
        updateDeliveryFeeElements(0, false);
        if (deliveryFeeLabel) deliveryFeeLabel.style.display = 'none';
    } else {
        headerDisplay.style.background = 'linear-gradient(to bottom, #1e3c72 0%, #2a5298 100%)';
        headerDisplay.style.color = '#00e5ff'; // اللون الافتراضي
        headerDisplay.style.boxShadow = '0 4px 15px rgba(0,0,0,0.3), inset 0 1px 1px rgba(255,255,255,0.2)';

        const typeIcon = currentSaleType === 'توصيل' ? '🛵' : (currentSaleType === 'بيع مباشر' ? '💊' : '🛒');
        const typeText = currentSaleType === 'توصيل' ? 'توصيل' : (currentSaleType === 'بيع مباشر' ? 'بيع مباشر' : 'تيك آواي');

        headerDisplay.innerHTML = `<div style="padding: 8px 15px;">🎫 فاتورة رقم: <strong style="color:#fff;">#${nextInvNum}</strong> | ${typeIcon} ${typeText}${client && client.name ? ` | العميل: <strong style="color:#fff;">${client.name}</strong>` : ''}</div>`;
        updateDeliveryFeeElements(0, false);

        // إخفاء label خدمة التوصيل
        if (deliveryFeeLabel) {
            deliveryFeeLabel.style.display = 'none';
        }
    }
}

function editClientData() {
    if (!currentClientData) {
        showErrorMessage("لا توجد بيانات عميل للتعديل");
        return;
    }
    const originalClientPhone = String(currentClientData.phone || '').trim();

    // جلب قائمة المناطق وأسعارها
    const areaPricing = JSON.parse(localStorage.getItem('area_pricing') || localStorage.getItem('areaPricing') || '[]');
    let areaOptionsHtml = `<option value="">-- اختر المنطقة --</option>`;
    areaPricing.forEach(area => {
        const areaName = typeof area === 'object' ? (area.name || '') : area;
        const areaPrice = typeof area === 'object' ? (area.price || 0) : 0;
        const isSelected = (currentClientData.area === areaName || (currentClientData.deliveryFee == areaPrice && !currentClientData.area)) ? 'selected' : '';
        areaOptionsHtml += `<option value="${areaPrice}" data-name="${areaName}" ${isSelected}>${areaName} (${areaPrice} ج.م)</option>`;
    });

    const currentNotes = currentClientData.notes || currentClientData.note || (document.getElementById('noteText') ? document.getElementById('noteText').value : '');

    const modalContent = `
        <div class="premium-edit-container" style="text-align: right; direction: rtl;">
            <style>
                .premium-edit-grid {
                    display: grid;
                    gap: 5px;
                }
                .premium-edit-container .form-group {
                    margin-bottom: 5px;
                }
                .premium-edit-container label {
                    display: block;
                    margin-bottom: 5px;
                    font-weight: 800;
                    font-size: 14px;
                     
                }
                .premium-edit-container input, .premium-edit-container select, .premium-edit-container textarea {
                    width: 100%;
                    
                    border: 2px solid var(--input-border, #e0e0e0);
                    border-radius: 12px;
                    font-size: 16px;
                    background: var(--main-bg, #fdfdfd);
                    color: var(--text-primary, #333);
                    box-shadow: inset 0 2px 4px rgba(0,0,0,0.05);
                    transition: all 0.3s ease;
                    height: auto !important;
                     font-weight: 800;
                    box-sizing: border-box;
                }
                .premium-edit-container input:focus, .premium-edit-container select:focus, .premium-edit-container textarea:focus {
                    outline: none;
                    border-color: #667eea;
                    box-shadow: 0 0 0 4px rgba(102, 126, 234, 0.15), inset 0 2px 4px rgba(0,0,0,0.05);
                    background: var(--container-bg, #fff);
                    transform: translateY(-2px);
                }
                .premium-actions {
                    display: flex;
                    gap: 15px;
                    margin-top: 25px;
                    grid-column: span 2;
                }
                .ffull-width {
                    width: 100% !important;
                    grid-column: span 2;
                    text-align: right;
                }
                .premium-btn {
                    flex: 1;
                    padding: 14px;
                    border: none;
                    border-radius: 12px;
                    font-weight: 900;
                    font-size: 16px;
                    cursor: pointer;
                    transition: all 0.2s;
                    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
                    color: white;
                }
                .form-grouppp {
                    display: flex;
                    width: 100%;
                    justify-content: space-between;
                }
                .form-groupd {
                    margin: 5px;
                    flex: 1;
                }
                .premium-btn:active {
                    transform: translateY(2px);
                    box-shadow: 0 2px 6px rgba(0,0,0,0.1);
                }
                .btn-save {
                    background: linear-gradient(135deg, #11998e 0%, #38ef7d 100%);
                }
                .btn-cancel {
                    background: linear-gradient(135deg, #eb3349 0%, #f45c43 100%);
                } 
                .full-width { grid-column: span 2; }
                .readonly-field {
                    background-color: rgba(0, 0, 0, 0.06) !important;
                    cursor: not-allowed !important;
                    font-weight: bold;
                    color: #10b981 !important;
                }
            </style>
            
            <div class="premium-edit-grid">
                <div class="form-group">
                    <label>👤 اسم العميل</label>
                    <input type="text" id="editClientName" value="${currentClientData.name || ''}" placeholder="أدخل اسم العميل">
                </div>
                
                <div class="form-group">
                    <label>📞 رقم الهاتف</label>
                    <input type="text" id="editClientPhone" value="${currentClientData.phone || ''}" placeholder="أدخل رقم التليفون">
                </div>
                
                <div class="form-group full-width">
                    <label>📍 العنوان بالتفصيل</label>
                    <input type="text" class="ffull-width" id="editClientAddress" value="${currentClientData.address || ''}" placeholder="الحي، الشارع، المعلم">
                </div>
                
                <div class="form-grouppp">
                    <div class="form-groupd">
                        <label>🏢 العمارة</label>
                        <input type="text" id="editClientBuilding" value="${currentClientData.building || ''}">
                    </div>
                    <div class="form-groupd">
                        <label>🪜 الدور</label>
                        <input type="text" id="editClientFloor" value="${currentClientData.floor || ''}">
                    </div>
                    <div class="form-groupd">
                        <label>🚪 الشقة</label>
                        <input type="text" id="editClientApartment" value="${currentClientData.apartment || ''}">
                    </div>
                </div>

                <div class="form-group full-width">
                    <label>🗺️ المنطقة</label>
                    <select id="editClientArea">
                        ${areaOptionsHtml}
                    </select>
                </div>

                <div class="form-group full-width">
                    <label>🛵 سعر الخدمة / التوصيل (تتغير تلقائياً حسب المنطقة ولا يمكن تعديلها مباشرة)</label>
                    <input type="text" id="editClientDeliveryFee" class="readonly-field" value="${currentClientData.deliveryFee || 0}" readonly tabindex="-1" placeholder="سعر الخدمة">
                </div>

                <div class="form-group full-width">
                    <label>📝 ملاحظات</label>
                    <textarea id="editClientNotes" rows="2" placeholder="أدخل ملاحظات العميل أو الطلب">${currentNotes}</textarea>
                </div>
                
                <div class="premium-actions">
                    <button type="button" id="saveClientEditBtn" class="premium-btn btn-save">✅ حفظ التعديلات</button>
                    <button type="button" id="cancelClientEditBtn" class="premium-btn btn-cancel">❌ إلغاء</button>
                </div>
            </div>
        </div>
    `;

    const modal = createModal('✏️ تعديل بيانات العميل', modalContent, true);
    const modalCard = modal.querySelector('.premium-modal-card');
    const modalBody = modalCard?.children[1];
    if (modalCard) {
        modalCard.style.width = '920px';
        
        modalCard.style.maxWidth = '95%';
        modalCard.style.maxHeight = '100vw';
    }
    if (modalBody) {
        modalBody.style.padding = '10px';
       
    }
    document.body.appendChild(modal);

    // ربط تغيير المنطقة بتحديث سعر الخدمة تلقائياً وعدم السماح بتغييرها يدوياً
    const areaSelectElem = document.getElementById('editClientArea');
    const feeInputElem = document.getElementById('editClientDeliveryFee');
    if (areaSelectElem && feeInputElem) {
        areaSelectElem.onchange = function() {
            const selectedOpt = areaSelectElem.options[areaSelectElem.selectedIndex];
            if (selectedOpt && selectedOpt.value !== '') {
                feeInputElem.value = selectedOpt.value;
            }
        };
    }

    document.getElementById('cancelClientEditBtn').onclick = () => modal.remove();

    document.getElementById('saveClientEditBtn').onclick = async () => {
        const newName = document.getElementById('editClientName').value.trim();
        const newPhone = document.getElementById('editClientPhone').value.trim();
        const newAddress = document.getElementById('editClientAddress').value.trim();
        const newBuilding = document.getElementById('editClientBuilding').value.trim();
        const newFloor = document.getElementById('editClientFloor').value.trim();
        const newApartment = document.getElementById('editClientApartment').value.trim();
        
        const selectedOpt = areaSelectElem ? areaSelectElem.options[areaSelectElem.selectedIndex] : null;
        const newArea = (selectedOpt && selectedOpt.value !== '') ? (selectedOpt.getAttribute('data-name') || selectedOpt.text) : (currentClientData.area || '');
        const newDeliveryFee = parseFloat(feeInputElem ? feeInputElem.value : 0) || 0;
        const newNotes = document.getElementById('editClientNotes').value.trim();

        if (!newName || !newPhone) {
            showErrorMessage("يرجى إدخال الاسم ورقم الهاتف على الأقل");
            return;
        }

        const updatedClient = {
            ...currentClientData,
            name: newName,
            phone: newPhone,
            address: newAddress,
            building: newBuilding,
            floor: newFloor,
            apartment: newApartment,
            area: newArea,
            deliveryFee: newDeliveryFee,
            notes: newNotes,
            note: newNotes
        };

        let clients;
        try {
            clients = JSON.parse(localStorage.getItem('clients') || '[]');
            if (!Array.isArray(clients)) throw new Error('قائمة العملاء ليست بصيغة صحيحة');
        } catch (error) {
            console.error('تعذر قراءة قائمة العملاء قبل حفظ التعديلات:', error);
            showErrorMessage('تعذر حفظ بيانات العميل: قائمة العملاء غير صالحة.');
            return;
        }

        const originalPhoneDigits = normalizeDeliveryPhone(originalClientPhone);
        const newPhoneDigits = normalizeDeliveryPhone(newPhone);
        const duplicatePhoneClient = clients.find(client =>
            normalizeDeliveryPhone(client.phone) === newPhoneDigits &&
            normalizeDeliveryPhone(client.phone) !== originalPhoneDigits
        );
        if (duplicatePhoneClient) {
            showErrorMessage("رقم الهاتف الجديد مسجل لعميل آخر.");
            return;
        }
        const existingClientIndex = clients.findIndex(client =>
            normalizeDeliveryPhone(client.phone) === originalPhoneDigits
        );
        const matchingNewPhoneIndex = existingClientIndex < 0 ? clients.findIndex(client => {
            const phoneDigits = normalizeDeliveryPhone(client.phone);
            return phoneDigits === newPhoneDigits;
        }) : -1;
        if (existingClientIndex >= 0) clients[existingClientIndex] = { ...clients[existingClientIndex], ...updatedClient };
        else if (matchingNewPhoneIndex >= 0) clients[matchingNewPhoneIndex] = { ...clients[matchingNewPhoneIndex], ...updatedClient };
        else clients.push(updatedClient);

        let deliveryClients = null;
        const savedDeliveryClients = localStorage.getItem('delivery_clients');
        if (savedDeliveryClients) {
            try {
                deliveryClients = JSON.parse(savedDeliveryClients);
                if (!Array.isArray(deliveryClients)) throw new Error('قائمة عملاء التوصيل ليست بصيغة صحيحة');
                const deliveryClientIndex = deliveryClients.findIndex(client =>
                    normalizeDeliveryPhone(client.phone) === originalPhoneDigits
                );
                if (deliveryClientIndex >= 0) {
                    deliveryClients[deliveryClientIndex] = { ...deliveryClients[deliveryClientIndex], ...updatedClient };
                }
            } catch (error) {
                console.error('تعذر قراءة قائمة عملاء التوصيل قبل حفظ التعديلات:', error);
                showErrorMessage('تعذر حفظ بيانات العميل: قائمة عملاء التوصيل غير صالحة.');
                return;
            }
        }

        const saveButton = document.getElementById('saveClientEditBtn');
        saveButton.disabled = true;
        const originalButtonText = saveButton.textContent;
        saveButton.textContent = 'جاري الحفظ...';
        try {
            localStorage.setItem('clients', JSON.stringify(clients));
            if (deliveryClients) localStorage.setItem('delivery_clients', JSON.stringify(deliveryClients));
            currentClientData = updatedClient;
            const mainNoteText = document.getElementById('noteText');
            if (mainNoteText) mainNoteText.value = newNotes;
            updateClientInfoDisplay(currentClientData);
            updateDeliveryFeeElements(newDeliveryFee, true);
            updateTotals();
            window.dispatchEvent(new Event('storage'));
            modal.remove();

            if (window.DB && typeof DB.push === 'function') {
                const saved = await DB.push('clients', clients);
                if (!saved) throw new Error('الخادم لم يؤكد حفظ بيانات العملاء');
            }

            showSuccessMessage("تم حفظ تعديلات العميل بنجاح");
        } catch (error) {
            console.error('تعذر حفظ تعديلات العميل:', error);
            if (modal.isConnected) modal.remove();
            showErrorMessage(`تم حفظ التعديلات على هذا الجهاز، لكن تعذرت مزامنتها مع قاعدة البيانات: ${error.message}`);
        }
    };
}


 
function updateDeliveryFeeElements(feeValue, isDeliveryOrder) {
    const deliveryRow = document.getElementById('deliveryRow');
    const deliveryFeeValue = document.getElementById('deliveryFee');
    const displayFeeSpan = document.getElementById('display-delivery-fee');
    const deliveryFeeTitleP = displayFeeSpan ? displayFeeSpan.closest('p') : null;

    const fee = Number(feeValue || 0);
    const feeText = Number(fee.toFixed(2));

    if (isDeliveryOrder) {
        if (deliveryRow) deliveryRow.style.display = 'flex';
        if (deliveryFeeValue) deliveryFeeValue.innerText = feeText;
        if (displayFeeSpan) displayFeeSpan.innerText = feeText + ' ج.م';
        if (deliveryFeeTitleP) deliveryFeeTitleP.style.display = '';
    } else {
        if (deliveryRow) deliveryRow.style.display = 'none';
        if (displayFeeSpan) displayFeeSpan.innerText = '---';
        if (deliveryFeeTitleP) deliveryFeeTitleP.style.display = 'none';
    }
    updateTotals();
}

function clearDailyInvoices() {
    showPremiumPasswordPrompt("أدخل كلمة السر لمسح الجرد", () => {
        showPremiumConfirm("هل أنت متأكد من مسح جميع الفواتير وتصفير العداد؟", () => {
            localStorage.removeItem("invoices");
            localStorage.setItem("lastInvoiceNumber", 0);
            showPremiumAlert("تم مسح الجرد وتصفير العداد بنجاح ✅", "success");
            setTimeout(() => location.reload(), 1500);
        });
    });
}

function showSuccessMessage(message) {
    const overlay = createMessageOverlay(message, 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)');
    document.body.appendChild(overlay);
    setTimeout(() => document.body.removeChild(overlay), 2000);
}

function showErrorMessage(message) {
    const overlay = createMessageOverlay(message, 'linear-gradient(135deg, #eb3349 0%, #f45c43 100%)');
    document.body.appendChild(overlay);
    setTimeout(() => document.body.removeChild(overlay), 3000);
}

function createMessageOverlay(message, background) {
    const overlay = document.createElement('div');
    overlay.style.cssText = `position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.7); z-index: 10000; display: flex; justify-content: center; align-items: center;`;

    const msgDiv = document.createElement('div');
    msgDiv.style.cssText = `background: ${background}; color: white; padding: 40px 60px; border-radius: 20px; font-size: 28px; font-weight: bold; box-shadow: 0 10px 40px rgba(0, 0, 0, 0.3);`;
    msgDiv.innerText = message;

    overlay.appendChild(msgDiv);
    return overlay;
}

// Keypad Functions
function appendQuantity(number) {
    if (selectedQuantity === '' || selectedQuantity === '0') selectedQuantity = number.toString();
    else selectedQuantity += number.toString();
    updateQuantityDisplay();
}

function clearQuantity() {
    selectedQuantity = '';
    updateQuantityDisplay();
}

function formatQuantityArabic(q) {
    const val = parseFloat(q);
    if (isNaN(val)) return q;
    if (val === 0) return "0";

    const integerPart = Math.floor(val);
    const decimalPart = parseFloat((val - integerPart).toFixed(3));

    if (decimalPart === 0) return integerPart.toString();

    let fraction = "";
    if (decimalPart === 0.25) fraction = " وربع";
    else if (decimalPart === 0.5) fraction = " ونص";
    else if (decimalPart === 0.75) fraction = " و3/4";
    else fraction = " و" + (decimalPart * 1000).toString() + "ج";

    if (integerPart === 0) return fraction.replace(" و", "").trim();
    return integerPart.toString() + fraction;
}

function formatQuantityInvoice(q) {
    const val = parseFloat(q);
    if (isNaN(val) || val === 0) return q;
    if (Number.isInteger(val)) return val.toString();
    return val.toFixed(3) + " (" + formatQuantityArabic(val) + ")";
}

function formatQuantity(q) {
    const val = parseFloat(q);
    if (isNaN(val)) return q;
    if (val === 0) return "0";
    return Number.isInteger(val) ? val.toString() : val.toFixed(3);
}

function updateQuantityDisplay() {
    const el = document.getElementById("quantity");
    if (el) {
        const quantity = String(selectedQuantity || '').trim();
        const val = parseFloat(quantity);
        el.textContent = quantity && !isNaN(val) ? formatQuantity(val) : 'الكمية';
    }
}

function openGramsModal() {
    const content = `
      
        <h2 style="font-size: 1.4rem; color: #ffffff; text-align: center; margin-top: 0; margin-bottom: 8px; font-weight: 700;">⚖️ إدخال الوزن (بالجرام)</h2>
        <div style="text-align: center; color: rgba(255, 255, 255, 0.6); font-size: 0.9rem; margin-bottom: 18px;">أدخل الوزن (مثلاً: 250 للربع، 500 للنصف)</div>
        
        <div style="display:flex; flex-direction:column; gap:15px;">
            <div class="form-group">
                <input id="gramInput" class="input" type="text" value="0" readonly style="width: 100%; padding: 12px; background: rgba(0, 0, 0, 0.3); border: 2px solid rgba(255, 255, 255, 0.1); border-radius: 14px; color: #ff9100; font-weight: 700; font-size: 2.2rem; text-align: center; box-sizing: border-box; font-family: monospace; outline: none;">
            </div>
            
            <div class="numpad-grid" style="display:grid; grid-template-columns: repeat(3, 1fr); gap:10px;">
                ${[7, 8, 9, 4, 5, 6, 1, 2, 3].map(n => `<button class="btn btn-ghost" style="background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 14px; color: #ffffff; font-size: 1.3rem; font-weight: 600; padding: 14px 0; cursor: pointer; outline: none;" onclick="
                    const inp = document.getElementById('gramInput');
                    inp.value = (inp.value === '0') ? '${n}' : inp.value + '${n}';
                ">${n}</button>`).join('')}
                
                <button class="btn danger" style="background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 14px; color: #ff4d4d; font-size: 1.1rem; font-weight: 600; padding: 14px 0; cursor: pointer; outline: none;" onclick="document.getElementById('gramInput').value = '0'">C</button>
                
                <button class="btn btn-ghost" style="background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 14px; color: #ffffff; font-size: 1.3rem; font-weight: 600; padding: 14px 0; cursor: pointer; outline: none;" onclick="
                    const inp = document.getElementById('gramInput');
                    inp.value = (inp.value === '0') ? '0' : inp.value + '0';
                ">0</button>
                
                <button class="btn primary confirm-btn" style="background: linear-gradient(135deg, #ff9800 0%, #f57c00 100%); border: none; border-radius: 14px; color: #fff; font-size: 1.1rem; font-weight: 600; padding: 14px 0; cursor: pointer; outline: none; box-shadow: 0 4px 15px rgba(245, 124, 0, 0.3);" onclick="applyGrams()">تأكيد</button>
            </div>
        </div>
   
    `;

    // إزالة أي نافذة سابقة لمنع التكرار
    const existingModal = document.getElementById('gramsModal');
    if (existingModal) existingModal.remove();

    const modal = createModal(' ', content, true);
    modal.id = 'gramsModal';
    document.body.appendChild(modal);
}

// دالة التطبيق والتأكيد لضمان عمل الزر بالشكل السليم
if (typeof window.applyGrams !== 'function') {
    window.applyGrams = function () {
        const inputElem = document.getElementById('gramInput');
        if (!inputElem) return;
        const gramVal = parseFloat(inputElem.value) || 0;
        
        if (gramVal <= 0) {
            if (typeof showPremiumAlert === 'function') {
                showPremiumAlert('يرجى إدخال الوزن بالجرام', 'error');
            } else {
                alert('يرجى إدخال الوزن بالجرام');
            }
            return;
        }

        const currentQty = parseFloat(typeof selectedQuantity !== 'undefined' ? selectedQuantity : 0) || 0;
        const integerPart = Math.floor(currentQty);
        const newQty = integerPart + (gramVal / 1000);
        selectedQuantity = newQty.toString();

        if (typeof updateQuantityDisplay === 'function') {
            updateQuantityDisplay();
        }
        
        // إغلاق النافذة
        const modal = document.getElementById('gramsModal');
        if (modal) modal.remove();
    }
}

// ==========================================
// 6. Product & Category Management with Reorder & Color Customizer
// ==========================================

// Ensure CSS styles for reordering and color customizer exist
(function injectCustomizerStyles() {
    if (document.getElementById('pos-customizer-styles')) return;
    const style = document.createElement('style');
    style.id = 'pos-customizer-styles';
    style.textContent = `
        /* Pressing Feedback & Free Drag Animations */
        .pos-pressing-feedback {
            transform: scale(0.95) !important;
            box-shadow: 0 0 0 3px #3b82f6, 0 0 20px rgba(59, 130, 246, 0.6) !important;
            transition: transform 0.2s, box-shadow 0.2s !important;
        }
        .pos-free-dragging {
            opacity: 0.92 !important;
            cursor: grabbing !important;
            pointer-events: none !important;
            user-select: none !important;
        }
            .body, .card, .icon-bar {
    transition: none !important; /* إلغاء الانتقال العام عند التحميل الفوري */
}
        .pos-drag-placeholder {
            animation: pulsePlaceholder 0.8s infinite alternate ease-in-out;
        }
        @keyframes pulsePlaceholder {
            0% { opacity: 0.35; transform: scale(0.98); }
            100% { opacity: 0.75; transform: scale(1); }
        }
        .pos-reorder-toolbar {
            position: absolute;
            top: -38px;
            left: 50%;
            transform: translateX(-50%);
            display: flex;
            align-items: center;
            gap: 4px;
            background: rgba(15, 23, 42, 0.95);
            backdrop-filter: blur(8px);
            border: 1px solid #3b82f6;
            border-radius: 20px;
            padding: 3px 6px;
            box-shadow: 0 4px 15px rgba(0,0,0,0.5);
            z-index: 200;
            white-space: nowrap;
        }
        .pos-reorder-btn {
            background: #1e293b;
            color: #fff;
            border: 1px solid rgba(255,255,255,0.2);
            border-radius: 50%;
            width: 26px;
            height: 26px;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            font-size: 13px;
            font-weight: bold;
            transition: all 0.2s;
            user-select: none;
        }
        .pos-reorder-btn:hover {
            background: #3b82f6;
            transform: scale(1.15);
        }
        .pos-reorder-btn.done-btn {
            background: #10b981;
            border-radius: 12px;
            width: auto;
            padding: 0 8px;
            font-size: 11px;
        }
        .pos-reorder-btn.done-btn:hover {
            background: #059669;
        }
        /* Custom Color Picker Modal */
        #posColorPickerModal {
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0, 0, 0, 0.65);
            backdrop-filter: blur(8px);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 999999999;
            direction: rtl;
            font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif;
            animation: fadeInModal 0.25s ease-out;
        }
        @keyframes fadeInModal {
            from { opacity: 0; transform: scale(0.96); }
            to { opacity: 1; transform: scale(1); }
        }
        .pos-color-modal-card {
        
            background: linear-gradient(145deg, #1e293b 0%, #0f172a 100%);
            border: 1px solid rgba(255, 255, 255, 0.15);
            border-radius: 20px;
            width: 90%;
            max-width: 480px;
            padding: 24px;
            box-shadow: 0 25px 60px rgba(0, 0, 0, 0.6), 0 0 30px rgba(59, 130, 246, 0.2);
            color: #990000;
        }
        .pos-color-swatch {
            width: 32px;
            height: 32px;
            border-radius: 50%;
            cursor: pointer;
            border: 2px solid rgba(255, 255, 255, 0.3);
            transition: all 0.2s;
            display: inline-block;
        }
        .pos-color-swatch:hover, .pos-color-swatch.active {
            transform: scale(1.2);
            border-color: #fff;
            box-shadow: 0 0 10px rgba(255,255,255,0.6);
        }
    `;
    document.head.appendChild(style);
})();

function getStoredCategories() {
    try {
        const raw = JSON.parse(localStorage.getItem('categories')) || [];
        if (!Array.isArray(raw)) return [];
        return raw.map(c => typeof c === 'string' ? { name: c, color: '#4d3ddd', textColor: '#ffffff' } : {
            ...c,
            name: c.name || '',
            color: c.color || '#4d3ddd',
            textColor: c.textColor || '#ffffff'
        });
    } catch (e) { return []; }
}

function getStoredSubcategories() {
    try {
        const raw = JSON.parse(localStorage.getItem('subcategories')) || [];
        if (!Array.isArray(raw)) return [];
        return raw.map(s => ({
            ...s,
            color: s.color || '#0ea5e9',
            textColor: s.textColor || '#ffffff'
        }));
    } catch (e) { return []; }
}

function getStoredDeals() {
    try {
        const raw = JSON.parse(localStorage.getItem('deals')) || [];
        if (!Array.isArray(raw)) return [];
        return raw.filter(deal => deal && deal.status !== 'disabled').filter(deal => {
            if (deal.expiryType !== 'temporary' || !deal.expiryDate) return true;
            const expiry = new Date(deal.expiryDate).getTime();
            return !Number.isFinite(expiry) || expiry >= Date.now();
        });
    } catch (e) { return []; }
}

function getStoredProducts() {
    try {
        const raw = JSON.parse(localStorage.getItem('products')) || [];
        if (!Array.isArray(raw)) return [];
        const normalizeHierarchyValue = value => {
            if (value === null || value === undefined) return '';
            const normalized = String(value).trim();
            return normalized.toLowerCase() === 'null' || normalized.toLowerCase() === 'undefined'
                ? ''
                : normalized;
        };
        return raw.map(p => ({
            ...p,
            name: p.name || '',
            category: normalizeHierarchyValue(p.category),
            subcategory: normalizeHierarchyValue(p.subcategory),
            subSubcategory: normalizeHierarchyValue(p.subSubcategory),
            prices: Array.isArray(p.prices) ? p.prices.map(pr => {
                if (typeof pr === 'object' && pr !== null) return pr;
                return { price: Number(pr) || 0, label: '' };
            }) : [{ price: Number(p.price) || 0, label: '' }],
            color: p.color || '#11998e',
            textColor: p.textColor || '#ffffff',
            fontSize: Number(p.fontSize) || 16,
            image: p.image || null,
            stockQuantity: p.stockQuantity,
            lowStockThreshold: p.lowStockThreshold,
            recipe: Array.isArray(p.recipe) ? p.recipe : []
        }));
    } catch (e) { return []; }
}

function setProductButtonContent(button, product, badgeText = '') {
    button.replaceChildren();
    button.style.flexDirection = 'column';
    button.classList.remove('has-product-image');

    const name = document.createElement('span');
    name.textContent = product.name;
    name.className = 'index-product-name';
    name.style.color = product.textColor || '#ffffff';
    button.appendChild(name);
    if (badgeText) {
        const badge = document.createElement('span');
        badge.className = 'stopped-badge';
        badge.textContent = badgeText;
        button.appendChild(badge);
    }
}

function updateInventoryOutOfStockBadge(button, product) {
    const isInventoryControlEnabled = localStorage.getItem('inventoryControlEnabled') !== 'false';
    const badge = button.querySelector('.inventory-out-badge');
    const hasSplitStock = Array.isArray(product.prices) && product.prices.some(price => price && price.label);
    const stockValues = hasSplitStock
        ? product.prices.map(price => Number(price.stockQuantity) || 0)
        : [Number(product.stockQuantity)];
    const hasStockData = hasSplitStock || (product.stockQuantity !== undefined && product.stockQuantity !== null);
    const isOutOfStock = hasStockData && stockValues.every(Number.isFinite) &&
        stockValues.reduce((total, stock) => total + stock, 0) <= 0;

    if (!isInventoryControlEnabled || !isOutOfStock) {
        if (badge) badge.remove();
        return;
    }

    if (badge) return;

    if (getComputedStyle(button).position === 'static') {
        button.style.position = 'relative';
    }

    const outBadge = document.createElement('span');
    outBadge.className = 'inventory-out-badge';
    outBadge.textContent = 'نفذت';
    button.appendChild(outBadge);
}

function refreshInventoryOutOfStockBadges() {
    const productsByName = new Map(getStoredProducts().map(product => [product.name, product]));
    document.querySelectorAll('[data-item-type="product"][data-item-name]').forEach(button => {
        const product = productsByName.get(button.getAttribute('data-item-name'));
        if (product) updateInventoryOutOfStockBadge(button, product);
    });
}

window.addEventListener('storage', event => {
    if (event.key === 'products' || event.key === 'inventoryControlEnabled') {
        refreshInventoryOutOfStockBadges();
    }
});

// -------------------------------------------------------------
// Long Press Manager (2s = Reorder, 4s = Color Customization)
// -------------------------------------------------------------
let activeReorderItem = null;

function disableReorderMode() {
    if (activeReorderItem) {
        activeReorderItem.classList.remove('pos-reordering');
        activeReorderItem.removeAttribute('draggable');
        const toolbar = activeReorderItem.querySelector('.pos-reorder-toolbar');
        if (toolbar) toolbar.remove();
        activeReorderItem = null;
    }
}

document.addEventListener('click', (e) => {
    if (!e.target.closest('.pos-reordering') && !e.target.closest('.pos-reorder-toolbar')) {
        disableReorderMode();
    }
});

// -------------------------------------------------------------
// Unified Touch & Mouse Free Drag & Drop + Long Press Customizer
// -------------------------------------------------------------
let globalActiveDrag = null;

// ==========================================
// نظام التحكم بالضغط المطول (نصف ثانية للتحريك، 4 ثوانٍ للتخصيص والحجم)
// ==========================================

function attachLongPressItemHandler(btn, itemType, itemData, container, refreshCallback) {
    let pressTimer = null;
    let colorTimer = null;
    let isReorderActive = false;
    let isDragging = false;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let grabOffsetX = 0;
    let grabOffsetY = 0;
    let originalChildNodes = null;
    let dragVisual = null;

    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    btn.style.userSelect = 'none';

    function clearTimers() {
        if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
        if (colorTimer) { clearTimeout(colorTimer); colorTimer = null; }
        btn.classList.remove('pos-pressing-feedback');
    }

    btn.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        if (activePointerId !== null) return;
        activePointerId = e.pointerId;
        btn.setPointerCapture(e.pointerId);
        startX = e.clientX;
        startY = e.clientY;
        isReorderActive = false;
        isDragging = false;
        clearTimers();

        btn.classList.add('pos-pressing-feedback');
        window.addEventListener('pointermove', handlePointerMove, { capture: true, passive: false });
        window.addEventListener('pointerup', handlePointerUp, true);
        window.addEventListener('pointercancel', handlePointerCancel, true);

        // Start reorder mode after a short hold so dragging feels responsive.
        pressTimer = setTimeout(() => {
            isReorderActive = true;
            isDragging = true;
            btn.classList.remove('pos-pressing-feedback');
            btn.classList.add('pos-free-dragging');

            if (navigator.vibrate) navigator.vibrate(50);

            const rect = btn.getBoundingClientRect();
            originalChildNodes = Array.from(container.childNodes);
            grabOffsetX = rect.width / 2;
            grabOffsetY = rect.height / 2;
            dragVisual = btn.cloneNode(true);
            dragVisual.classList.add('pos-free-dragging');
            dragVisual.setAttribute('aria-hidden', 'true');
            dragVisual.style.position = 'fixed';
            dragVisual.style.zIndex = '9999999';
            dragVisual.style.pointerEvents = 'none';
            dragVisual.style.margin = '0';
            dragVisual.style.width = `${rect.width}px`;
            dragVisual.style.height = `${rect.height}px`;
            dragVisual.style.left = (startX - grabOffsetX) + 'px';
            dragVisual.style.top = (startY - grabOffsetY) + 'px';
            document.body.appendChild(dragVisual);
            btn.style.visibility = 'hidden';
        }, 500);

        colorTimer = setTimeout(() => {
            clearTimers();
            if (isDragging) endFreeDrag(false);
            openColorAndFontCustomizerModal(btn, itemType, itemData, refreshCallback);
        }, 4000); // 4000 ملي ثانية = 4 ثوانٍ
    });

    const handlePointerMove = e => {
        if (e.pointerId !== activePointerId) return;
        if (!isDragging) {
            if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) clearTimers();
            return;
        }
        if (colorTimer) { clearTimeout(colorTimer); colorTimer = null; }
        e.preventDefault();
        dragVisual.style.left = (e.clientX - grabOffsetX) + 'px';
        dragVisual.style.top = (e.clientY - grabOffsetY) + 'px';
        const elementBelow = document.elementFromPoint(e.clientX, e.clientY);
        const targetBtn = elementBelow instanceof Element
            ? elementBelow.closest(`[data-item-type="${itemType}"]`)
            : null;
        if (!targetBtn || targetBtn === btn || targetBtn.parentNode !== container) return;

        const targetRect = targetBtn.getBoundingClientRect();
        const containerStyle = window.getComputedStyle(container);
        const columns = containerStyle.gridTemplateColumns.split(' ').length;
        const horizontalLayout = containerStyle.display.includes('grid')
            ? columns > 1
            : containerStyle.flexDirection.startsWith('row');
        const sameGridRow = Math.abs((targetRect.top + targetRect.height / 2) - e.clientY) < targetRect.height;
        const insertAfter = horizontalLayout && sameGridRow
            ? (containerStyle.direction === 'rtl'
                ? e.clientX < targetRect.left + targetRect.width / 2
                : e.clientX > targetRect.left + targetRect.width / 2)
            : e.clientY > targetRect.top + targetRect.height / 2;
        const referenceNode = insertAfter ? targetBtn.nextSibling : targetBtn;
        if (referenceNode !== btn && referenceNode !== btn.nextSibling) {
            container.insertBefore(btn, referenceNode);
        }
    };

    function endFreeDrag(saveChanges) {
        clearTimers();
        if (isDragging) {
            isDragging = false;
            btn.classList.remove('pos-free-dragging');
            if (!saveChanges && originalChildNodes) {
                container.append(...originalChildNodes);
            }
            btn.style.visibility = '';
            dragVisual?.remove();
            dragVisual = null;
            originalChildNodes = null;
            if (saveChanges) saveContainerOrder(container, itemType);
        }
    }

    const finishPointer = (e, saveChanges) => {
        if (e.pointerId !== activePointerId) return;
        clearTimers();
        const dragged = isDragging;
        if (dragged) {
            endFreeDrag(saveChanges);
            e.preventDefault();
            e.stopPropagation();
        }
        isReorderActive = dragged && saveChanges;
        activePointerId = null;
        window.removeEventListener('pointermove', handlePointerMove, true);
        window.removeEventListener('pointerup', handlePointerUp, true);
        window.removeEventListener('pointercancel', handlePointerCancel, true);
    };

    const handlePointerUp = e => finishPointer(e, true);
    const handlePointerCancel = e => {
        finishPointer(e, false);
        clearTimers();
        btn.classList.remove('pos-free-dragging');
    };

    const originalClick = btn.onclick;
    btn.onclick = function(e) {
        if (isReorderActive) { e.stopPropagation(); isReorderActive = false; return false; }
        if (typeof originalClick === 'function') return originalClick.call(this, e);
    };
}

// ==========================================
// نافذة تخصيص اللون وحجم الخط (من 14 إلى 40) مع الحفظ التلقائي
// ==========================================
function openColorAndFontCustomizerModal(btn, itemType, itemData, refreshCallback) {
    const existing = document.getElementById('posColorFontModal');
    if (existing) existing.remove();

    let curBgColor = itemData.color || '#3b82f6';
    let curTextColor = itemData.textColor || '#ffffff';
    let curFontSize = itemData.fontSize || 16; // الافتراضي

    const typeTitle = itemType === 'category' ? 'القسم' : (itemType === 'subcategory' ? 'الفرع' : 'الصنف');

    const modal = document.createElement('div');
    modal.id = 'posColorFontModal';
    modal.innerHTML = `
        <div class="pos-color-modal-backdrop" style="position:fixed; inset:0; display:flex; justify-content:center; align-items:center; z-index:999999; direction:rtl; background:rgba(2,6,23,0.48);">
            <div class="pos-color-modal-panel" style="position:relative; background:linear-gradient(145deg, #1e293b 0%, #0f172a 100%); border:1px solid rgba(255,255,255,0.2); border-radius:20px; width:90%; max-width:420px; max-height:calc(100vh - 24px); overflow:auto; padding:24px; box-shadow:0 25px 60px rgba(0,0,0,0.8); color:#fff; font-family:'Cairo',sans-serif;">
                
                <div id="colorModalDragHandle" style="display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:15px; cursor:move; touch-action:none;">
                    <h3 style="margin:0; font-size:1.1rem; color:#fff;">🎨 تخصيص لون وحجم خط ${typeTitle}: "${itemData.name}"</h3>
                    <span id="closeModalX" style="cursor:pointer; font-size:22px; color:#aaa;">&times;</span>
                </div>

                <!-- معاينة مباشرة -->
                <div style="margin-bottom:20px; text-align:center; background:rgba(0,0,0,0.3); padding:15px; border-radius:12px;">
                    <div id="livePreview" style="position:relative; display:inline-flex; min-width:140px; min-height:70px; max-width:100%; align-items:center; justify-content:center; overflow:hidden; padding:10px 20px; border-radius:8px; background:${curBgColor}; color:${curTextColor}; font-size:${curFontSize}px; font-weight:bold;">
                        <span id="livePreviewName" style="position:relative; z-index:1;"> </span>
                    </div>
                </div>

                <!-- اختيار لون الخلفية -->
                <div style="margin-bottom:15px;">
                    <label style="font-size:13px; display:block; margin-bottom:5px; color:#cbd5e1;">لون الخلفية:</label>
                    <input type="color" id="pickerBg" value="${curBgColor.startsWith('#') ? curBgColor : '#3b82f6'}" style="width:100%; height:40px; border:none; border-radius:8px; cursor:pointer; background:transparent;">
                </div>

                <!-- اختيار لون الخط -->
                <div style="margin-bottom:15px;">
                    <label style="font-size:13px; display:block; margin-bottom:5px; color:#cbd5e1;">لون الكتابة:</label>
                    <input type="color" id="pickerText" value="${curTextColor.startsWith('#') ? curTextColor : '#ffffff'}" style="width:100%; height:40px; border:none; border-radius:8px; cursor:pointer; background:transparent;">
                </div>

                <!-- شريط تحكم حجم الخط (من 14 إلى 40) -->
                <div style="margin-bottom:20px;">
                    <div style="display:flex; justify-content:space-between; font-size:13px; color:#cbd5e1; margin-bottom:5px;">
                        <span>حجم الخط:</span>
                        <span id="fontSizeVal" style="font-weight:bold; color:#38bdf8;">${curFontSize}px</span>
                    </div>
                    <input type="range" id="pickerFontSize" min="14" max="40" value="${curFontSize}" style="width:100%; cursor:pointer;">
                </div>

                <!-- الأزرار -->
                <div style="display:flex; gap:10px;">
                    <button id="saveCustomBtn" style="flex:1; padding:12px; background:linear-gradient(135deg, #10b981 0%, #059669 100%); color:#fff; border:none; border-radius:10px; font-size:16px; font-weight:bold; cursor:pointer;">💾 حفظ وتطبيق</button>
                    <button id="cancelCustomBtn" style="padding:12px 20px; background:rgba(255,255,255,0.1); color:#fff; border:none; border-radius:10px;font-size:16px; font-weight:bold; cursor:pointer;">إلغاء</button>
                </div>
            </div>
        </div>
    `;

    document.body.appendChild(modal);

    const preview = modal.querySelector('#livePreview');
    const previewName = modal.querySelector('#livePreviewName');
    const pickerBg = modal.querySelector('#pickerBg');
    const pickerText = modal.querySelector('#pickerText');
    const pickerFontSize = modal.querySelector('#pickerFontSize');
    const fontSizeVal = modal.querySelector('#fontSizeVal');
    previewName.textContent = itemData.name;
    previewName.style.color = curTextColor;
    // التحديث الفوري أثناء التعديل
    pickerBg.oninput = (e) => { curBgColor = e.target.value; preview.style.background = curBgColor; };
    pickerText.oninput = (e) => {
        curTextColor = e.target.value;
        preview.style.color = curTextColor;
        previewName.style.color = curTextColor;
    };
    pickerFontSize.oninput = (e) => {
        curFontSize = e.target.value;
        fontSizeVal.textContent = curFontSize + 'px';
        preview.style.fontSize = curFontSize + 'px';
    };

    const closeModal = () => modal.remove();
    modal.querySelector('#closeModalX').onclick = closeModal;
    modal.querySelector('#cancelCustomBtn').onclick = closeModal;
    modal.addEventListener('click', event => {
        if (event.target === modal || event.target.classList.contains('pos-color-modal-backdrop')) closeModal();
    });

    const dragHandle = modal.querySelector('#colorModalDragHandle');
    const modalPanel = modal.querySelector('.pos-color-modal-panel');
    dragHandle.addEventListener('pointerdown', event => {
        if (event.button !== 0 || event.target.closest('#closeModalX')) return;
        const rect = modalPanel.getBoundingClientRect();
        const offsetX = event.clientX - rect.left;
        const offsetY = event.clientY - rect.top;

        const movePanel = moveEvent => {
            const left = Math.max(0, Math.min(window.innerWidth - modalPanel.offsetWidth, moveEvent.clientX - offsetX));
            const top = Math.max(0, Math.min(window.innerHeight - modalPanel.offsetHeight, moveEvent.clientY - offsetY));
            modalPanel.style.position = 'fixed';
            modalPanel.style.left = `${left}px`;
            modalPanel.style.top = `${top}px`;
            modalPanel.style.margin = '0';
        };
        const stopMoving = stopEvent => {
            if (stopEvent.pointerId !== event.pointerId) return;
            window.removeEventListener('pointermove', movePanel);
            window.removeEventListener('pointerup', stopMoving);
            window.removeEventListener('pointercancel', stopMoving);
        };

        window.addEventListener('pointermove', movePanel);
        window.addEventListener('pointerup', stopMoving);
        window.addEventListener('pointercancel', stopMoving);
        event.preventDefault();
    });

    // الحفظ في localStorage والتطبيق الفوري
    modal.querySelector('#saveCustomBtn').onclick = async () => {
        itemData.color = curBgColor;
        itemData.textColor = curTextColor;
        itemData.fontSize = parseInt(curFontSize);

        // تطبيق مباشر على الزر الحالي
        btn.style.background = curBgColor;
        btn.style.color = curTextColor;
        btn.style.fontSize = curFontSize + 'px';
        const productName = btn.querySelector('.index-product-name');
        if (productName) productName.style.color = curTextColor;

        // الحفظ الدائم حسب النوع في localStorage
        let updatedItems;
        if (itemType === 'category') {
            const cats = getStoredCategories();
            const target = cats.find(c => c.name === itemData.name);
            if (target) { target.color = curBgColor; target.textColor = curTextColor; target.fontSize = itemData.fontSize; }
            localStorage.setItem('categories', JSON.stringify(cats));
            updatedItems = ['categories', cats];
        } else if (itemType === 'subcategory') {
            const subs = getStoredSubcategories();
            const target = subs.find(s => s.name === itemData.name);
            if (target) { target.color = curBgColor; target.textColor = curTextColor; target.fontSize = itemData.fontSize; }
            localStorage.setItem('subcategories', JSON.stringify(subs));
            updatedItems = ['subcategories', subs];
        } else if (itemType === 'product') {
            const prods = getStoredProducts();
            const target = prods.find(p => p.name === itemData.name);
            if (target) { target.color = curBgColor; target.textColor = curTextColor; target.fontSize = itemData.fontSize; }
            localStorage.setItem('products', JSON.stringify(prods));
            updatedItems = ['products', prods];
        }

        if (updatedItems && window.DB && typeof DB.push === 'function') {
            try {
                if (!await DB.push(updatedItems[0], updatedItems[1])) {
                    throw new Error(`تعذر حفظ ${typeTitle} على قاعدة البيانات`);
                }
            } catch (error) {
                console.error('تعذر حفظ تخصيص الصنف:', error);
                if (typeof showPremiumAlert === 'function') {
                    showPremiumAlert(error.message || 'تعذر حفظ التخصيص على قاعدة البيانات', 'error');
                }
                return;
            }
        }

        closeModal();
        if (typeof showPremiumAlert === 'function') {
            showPremiumAlert('✅ تم حفظ الألوان وحجم الخط بنجاح!', 'success');
        }
        if (typeof refreshCallback === 'function') refreshCallback();
    };
}

function saveContainerOrder(container, itemType) {
    try {
        if (itemType === 'category') {
            const currentButtons = Array.from(container.querySelectorAll('.cat-btn'));
            const namesInOrder = currentButtons.map(b => b.getAttribute('data-item-name')).filter(Boolean);
            const allCats = getStoredCategories();

            const reordered = [];
            namesInOrder.forEach(name => {
                const found = allCats.find(c => c.name === name);
                if (found) reordered.push(found);
            });
            // Append any not visible
            allCats.forEach(c => {
                if (!reordered.some(r => r.name === c.name)) reordered.push(c);
            });

            localStorage.setItem('categories', JSON.stringify(reordered));
            if (window.DB && typeof DB.push === 'function') {
                DB.push('categories', reordered);
            }
            showPremiumAlert('✅ تم حفظ ترتيب الأقسام بنجاح', 'success');
        } else if (itemType === 'subcategory') {
            const currentButtons = Array.from(container.querySelectorAll('[data-item-type="subcategory"]'));
            const namesInOrder = currentButtons.map(b => b.getAttribute('data-item-name')).filter(Boolean);
            const allSubs = getStoredSubcategories();

            const relevantSubs = allSubs.filter(s => namesInOrder.includes(s.name));
            const otherSubs = allSubs.filter(s => !namesInOrder.includes(s.name));

            const reorderedRelevant = [];
            namesInOrder.forEach(name => {
                const found = relevantSubs.find(s => s.name === name);
                if (found) reorderedRelevant.push(found);
            });

            const finalSubs = [...reorderedRelevant, ...otherSubs];
            localStorage.setItem('subcategories', JSON.stringify(finalSubs));
            if (window.DB && typeof DB.push === 'function') {
                DB.push('subcategories', finalSubs);
            }
            showPremiumAlert('✅ تم حفظ ترتيب الفروع بنجاح', 'success');
        } else if (itemType === 'product') {
            const currentButtons = Array.from(container.querySelectorAll('[data-item-type="product"]'));
            const namesInOrder = currentButtons.map(b => b.getAttribute('data-item-name')).filter(Boolean);
            const allProds = getStoredProducts();

            const relevantProds = allProds.filter(p => namesInOrder.includes(p.name));
            const otherProds = allProds.filter(p => !namesInOrder.includes(p.name));

            const reorderedRelevant = [];
            namesInOrder.forEach(name => {
                const found = relevantProds.find(p => p.name === name);
                if (found) reorderedRelevant.push(found);
            });

            const finalProds = [...reorderedRelevant, ...otherProds];
            localStorage.setItem('products', JSON.stringify(finalProds));
            if (window.DB && typeof DB.push === 'function') {
                DB.push('products', finalProds);
            }
            showPremiumAlert('✅ تم حفظ ترتيب الأصناف بنجاح', 'success');
        }
    } catch (err) {
        console.error("Save order error:", err);
    }
}

// -------------------------------------------------------------
// Color Customizer Modal (Background Color + Text Color)
// -------------------------------------------------------------
function openColorCustomizerModal(btn, itemType, itemData, refreshCallback) {
    const existing = document.getElementById('posColorPickerModal');
    if (existing) existing.remove();

    let curBgColor = itemData.color || '#3b82f6';
    let curTextColor = itemData.textColor || '#ffffff';

    const modal = document.createElement('div');
    modal.id = 'posColorPickerModal';

    const typeTitle = itemType === 'category' ? 'القسم' : (itemType === 'subcategory' ? 'الفرع' : 'الصنف');

    // Preset background colors
    const bgPresets = [
        '#3b82f6', '#8b5cf6', '#10b981', '#ef4444', '#f97316',
        '#06b6d4', '#1e293b', '#475569', '#881337', '#eab308',
        '#6366f1', '#ec4899', '#0d9488', '#18181b'
    ];

    // Preset text colors
    const textPresets = [
        '#ffffff', '#111827', '#fbbf24', '#4ade80', '#38bdf8', '#f87171'
    ];

    modal.innerHTML = `
    <div style="position: fixed;
      top: 0;
    left: 0;
    width: 100%;
    height: 100%;
     display: flex;
     align-items: center;     /* توسيط عمودي */
    z-index: 9999;">
        <div style="background: linear-gradient(145deg, #1e293b 0%, #0f172a 100%);
    border: 1px solid rgba(255, 255, 255, 0.15);
    border-radius: 20px;
    width: 90%;
    max-width: 480px;
    padding: 24px;
    box-shadow: 0 25px 60px rgba(0, 0, 0, 0.6), 0 0 30px rgba(59, 130, 246, 0.2);
    color: #fff;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:18px;">
                <h3 style="margin:0; font-size:1.25rem; color:#fff; display:flex; align-items:center; gap:8px;">
                    <span>🎨</span> تخصيص لون ${typeTitle}: "${itemData.name}"
                </h3>
                <span id="closeColorModalBtn" style="cursor:pointer; font-size:24px; opacity:0.7;">&times;</span>
            </div>

            <!-- Live Preview -->
            <div style="margin-bottom:20px; text-align:center;">
                <label style="font-size:16px; color:rgba(255,255,255,0.7); display:block; margin-bottom:8px;">معاينة المظهر المباشر:</label>
                <div id="liveColorPreview" style="display:inline-block; padding:12px 24px; border-radius:10px; font-weight:bold; font-size:16px; background:${curBgColor}; color:${curTextColor}; border:1px solid rgba(255,255,255,0.2); box-shadow:0 8px 20px rgba(0,0,0,0.3); transition:all 0.2s;">
                    ${itemData.name}
                </div>
            </div>

            <!-- Background Color Section -->
            <div style="margin-bottom:18px;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                    <span style="font-weight:600; font-size:14px; color:#e2e8f0;">لون الخلفية:</span>
                    <input type="color" id="customBgColorInput" value="${curBgColor.startsWith('#') ? curBgColor : '#3b82f6'}" style="cursor:pointer; width:34px; height:34px; border:none; border-radius:50%; background:transparent;">
                </div>
                <div style="display:flex; flex-wrap:wrap; gap:8px;">
                    ${bgPresets.map(c => `
                        <span class="pos-color-swatch bg-swatch ${c === curBgColor ? 'active' : ''}" data-color="${c}" style="background:${c};"></span>
                    `).join('')}
                </div>
            </div>

            <!-- Text Color Section -->
            <div style="margin-bottom:24px;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                    <span style="font-weight:600; font-size:14px; color:#e2e8f0;">لون الكلام (النص الداخلي):</span>
                    <input type="color" id="customTextColorInput" value="${curTextColor.startsWith('#') ? curTextColor : '#ffffff'}" style="cursor:pointer; width:34px; height:34px; border:none; border-radius:50%; background:transparent;">
                </div>
                <div style="display:flex; flex-wrap:wrap; gap:8px;">
                    ${textPresets.map(c => `
                        <span class="pos-color-swatch text-swatch ${c === curTextColor ? 'active' : ''}" data-color="${c}" style="background:${c};"></span>
                    `).join('')}
                </div>
            </div>

            <!-- Actions -->
            <div style="display:flex; gap:12px;">
                <button id="saveColorCustomBtn" style="flex:1; padding:12px; background:linear-gradient(135deg, #10b981 0%, #059669 100%); color:#fff; border:none; border-radius:12px; font-weight:bold; font-size:15px; cursor:pointer; box-shadow:0 6px 20px rgba(16,185,129,0.3); transition:all 0.2s;">
                    💾 حفظ وتطبيق
                </button>
                <button id="cancelColorCustomBtn" style="padding:12px 20px; background:rgba(255,255,255,0.1); color:#fff; border:1px solid rgba(255,255,255,0.2); border-radius:12px; font-weight:600; font-size:15px; cursor:pointer;">
                    إلغاء
                </button>
            </div>
        </div>
        </div>
    `;

    document.body.appendChild(modal);

    const preview = modal.querySelector('#liveColorPreview');
    const customBg = modal.querySelector('#customBgColorInput');
    const customText = modal.querySelector('#customTextColorInput');

    // BG Swatches Click
    modal.querySelectorAll('.bg-swatch').forEach(sw => {
        sw.onclick = () => {
            modal.querySelectorAll('.bg-swatch').forEach(s => s.classList.remove('active'));
            sw.classList.add('active');
            curBgColor = sw.getAttribute('data-color');
            customBg.value = curBgColor;
            preview.style.background = curBgColor;
        };
    });

    customBg.oninput = (e) => {
        curBgColor = e.target.value;
        modal.querySelectorAll('.bg-swatch').forEach(s => s.classList.remove('active'));
        preview.style.background = curBgColor;
    };

    // Text Swatches Click
    modal.querySelectorAll('.text-swatch').forEach(sw => {
        sw.onclick = () => {
            modal.querySelectorAll('.text-swatch').forEach(s => s.classList.remove('active'));
            sw.classList.add('active');
            curTextColor = sw.getAttribute('data-color');
            customText.value = curTextColor;
            preview.style.color = curTextColor;
        };
    });

    customText.oninput = (e) => {
        curTextColor = e.target.value;
        modal.querySelectorAll('.text-swatch').forEach(s => s.classList.remove('active'));
        preview.style.color = curTextColor;
    };

    // Close
    const closeModal = () => modal.remove();
    modal.querySelector('#closeColorModalBtn').onclick = closeModal;
    modal.querySelector('#cancelColorCustomBtn').onclick = closeModal;

    // Save and Persist
    modal.querySelector('#saveColorCustomBtn').onclick = () => {
        itemData.color = curBgColor;
        itemData.textColor = curTextColor;

        // Apply immediately to the live button
        btn.style.background = curBgColor;
        btn.style.color = curTextColor;

        if (itemType === 'category') {
            const cats = getStoredCategories();
            const target = cats.find(c => c.name === itemData.name);
            if (target) {
                target.color = curBgColor;
                target.textColor = curTextColor;
            }
            localStorage.setItem('categories', JSON.stringify(cats));
            if (window.DB && typeof DB.push === 'function') DB.push('categories', cats);
        } else if (itemType === 'subcategory') {
            const subs = getStoredSubcategories();
            const target = subs.find(s => s.name === itemData.name);
            if (target) {
                target.color = curBgColor;
                target.textColor = curTextColor;
            }
            localStorage.setItem('subcategories', JSON.stringify(subs));
            if (window.DB && typeof DB.push === 'function') DB.push('subcategories', subs);
        } else if (itemType === 'product') {
            const prods = getStoredProducts();
            const target = prods.find(p => p.name === itemData.name);
            if (target) {
                target.color = curBgColor;
                target.textColor = curTextColor;
            }
            localStorage.setItem('products', JSON.stringify(prods));
            if (window.DB && typeof DB.push === 'function') DB.push('products', prods);
        }

        closeModal();
        showPremiumAlert(`✅ تم تغيير لون ${typeTitle} "${itemData.name}" والكلام الداخلي بنجاح!`, 'success');

        if (typeof refreshCallback === 'function') {
            refreshCallback();
        }
    };
}

// -------------------------------------------------------------
// Render Products & Categories Integration
// -------------------------------------------------------------
function renderProductsFromStorage() {
    const container = document.getElementById('productsGrid');
    if (!container) return;

    const fragment = document.createDocumentFragment();
    const products = getStoredProducts();

    products.forEach(p => {
        const btn = document.createElement('button');
        btn.className = 'btn-center-cen';
        btn.style.background = p.color;
        btn.style.color = p.textColor || '#fff';
        btn.style.fontSize = `${p.fontSize}px`;
        setProductButtonContent(btn, p);
        updateInventoryOutOfStockBadge(btn, p);
        btn.setAttribute('data-item', p.name);
        btn.setAttribute('data-item-name', p.name);
        btn.setAttribute('data-item-type', 'product');
        btn.setAttribute('data-prices', JSON.stringify(p.prices));

        btn.onclick = function () { showPriceOptions(this); };

        attachLongPressItemHandler(btn, 'product', p, container, renderProductsFromStorage);

        fragment.appendChild(btn);
    });

    container.innerHTML = '';
    container.appendChild(fragment);
}

function renderIndexCategories() {
    const wrap = document.getElementById('indexCategories');
    if (!wrap) return;

    const selectedCategoryName = wrap.querySelector('.cat-btn.btn-active')?.dataset.itemName;
    const fragment = document.createDocumentFragment();
    const cats = getStoredCategories();

    cats.forEach(c => {
        const btn = document.createElement('button');
        btn.className = 'cat-btn';
        btn.textContent = c.name;
        btn.setAttribute('data-item-name', c.name);
        btn.setAttribute('data-item-type', 'category');

        const isDefault = !c.color || c.color === '#4d3ddd' || c.color === '#4D3DDD';
        btn.style.background = isDefault ? 'var(--btn-primary-bg, #4d3ddd)' : c.color;
        btn.style.color = c.textColor || 'var(--btn-primary-text, white)';
        btn.style.fontSize = `${c.fontSize || 16}px`;
        btn.style.border = '1px solid var(--input-border, rgba(255,255,255,0.1))';
        btn.style.borderRadius = 'var(--border-radius, 8px)';

        btn.onclick = function () {
            const allBtns = wrap.querySelectorAll('.cat-btn');
            allBtns.forEach(b => b.classList.remove('btn-active'));
            btn.classList.add('btn-active');

            renderCategoryContent(c.name);
        };

        attachLongPressItemHandler(btn, 'category', c, wrap, renderIndexCategories);

        fragment.appendChild(btn);
    });

    wrap.innerHTML = '';
    wrap.appendChild(fragment);

    const selectedCategory = cats.find(category => category.name === selectedCategoryName) || cats[0];
    if (selectedCategory) {
        const selectedButton = Array.from(wrap.querySelectorAll('.cat-btn'))
            .find(button => button.dataset.itemName === selectedCategory.name);
        if (selectedButton) {
            selectedButton.classList.add('btn-active');
            renderCategoryContent(selectedCategory.name);
        }
    }
}

function renderCategoryContent(categoryName) {
    const grid = document.getElementById('indexProductsGrid');
    if (!grid) return;

    const fragment = document.createDocumentFragment();
    const allSubs = getStoredSubcategories();
    const categorySubs = allSubs.filter(s => s.parentCategory === categoryName && (!s.parentSubcategory || s.parentSubcategory === ''));
    const categoryDirectProducts = getStoredProducts().filter(p => p.category === categoryName && (!p.subcategory || p.subcategory === ''));
    const categoryDeals = getStoredDeals().filter(deal => deal.category === categoryName && (!deal.subcategory || deal.subcategory === ''));

    categoryDeals.forEach(deal => appendDealButtonToGrid(fragment, deal, () => renderCategoryContent(categoryName)));

    // 1. Render Subcategories first
    categorySubs.forEach(sub => {
        const btn = document.createElement('button');
        btn.className = 'index-prod-btn';
        btn.setAttribute('data-item-name', sub.name);
        btn.setAttribute('data-item-type', 'subcategory');
        btn.innerHTML = `<span style="font-size:0.8em; opacity:0.8; display:block;"></span>${sub.name}`;
        btn.style.background = sub.color || '#0ea5e9';
        btn.style.color = sub.textColor || 'white';
        btn.style.fontSize = `${sub.fontSize || 16}px`;
        btn.style.border = '2px dashed rgba(255,255,255,0.3)';
        btn.style.borderRadius = 'var(--border-radius, 6px)';
        btn.onclick = function () {
            renderSubcategoryProducts(categoryName, sub.name);
        };

        attachLongPressItemHandler(btn, 'subcategory', sub, grid, () => renderCategoryContent(categoryName));

        fragment.appendChild(btn);
    });

    // 2. Render Direct Products
    categoryDirectProducts.forEach(p => {
        const btn = document.createElement('button');
        btn.className = 'index-prod-btn';
        btn.setAttribute('data-item', p.name);
        btn.setAttribute('data-item-name', p.name);
        btn.setAttribute('data-item-type', 'product');
        btn.style.position = 'relative';
        btn.style.overflow = 'hidden';

        const isOutOfStock = p.stockQuantity !== undefined && p.stockQuantity <= 0;

        setProductButtonContent(btn, p);
        updateInventoryOutOfStockBadge(btn, p);

        btn.style.background = p.color || 'var( #00ffea)';
        btn.style.color = p.textColor || 'white';
        btn.style.fontSize = `${p.fontSize || 16}px`;
        if (isOutOfStock) btn.style.opacity = '0.9';

         btn.setAttribute('data-prices', JSON.stringify(p.prices));
        btn.onclick = function () { showPriceOptions(this); };

        attachLongPressItemHandler(btn, 'product', p, grid, () => renderCategoryContent(categoryName));

        fragment.appendChild(btn);
    });

    grid.innerHTML = '';
    grid.appendChild(fragment);
}

function renderSubcategoryProducts(categoryName, subcategoryName) {
    const grid = document.getElementById('indexProductsGrid');
    if (!grid) return;
    grid.innerHTML = '';

    // 1. Show Nested Subcategories (Level 2)
    const allSubs = getStoredSubcategories();
    const nestedSubs = allSubs.filter(s => s.parentCategory === categoryName && s.parentSubcategory === subcategoryName);

    nestedSubs.forEach(sub => {
        const btn = document.createElement('button');
        btn.className = 'index-prod-btn';
        btn.setAttribute('data-item-name', sub.name);
        btn.setAttribute('data-item-type', 'subcategory');
        btn.innerHTML = `<span style=" opacity:0.8; display:block;"></span>${sub.name}`;
        btn.style.background = sub.color || '#8b5cf6';
        btn.style.color = sub.textColor || 'white';
        btn.style.fontSize = `${sub.fontSize || 16}px`;
        btn.style.border = '2px dashed rgba(255,255,255,0.3)';
        btn.style.borderRadius = 'var(--border-radius, 6px)';
        btn.onclick = function () {
            renderSubSubcategoryProducts(categoryName, subcategoryName, sub.name);
        };

        attachLongPressItemHandler(btn, 'subcategory', sub, grid, () => renderSubcategoryProducts(categoryName, subcategoryName));

        grid.appendChild(btn);
    });

    // 2. Show Deals directly in this subcategory
    getStoredDeals()
        .filter(deal => deal.category === categoryName && deal.subcategory === subcategoryName)
        .forEach(deal => appendDealButtonToGrid(grid, deal, () => renderSubcategoryProducts(categoryName, subcategoryName)));

    // 3. Show Products direct in this subcategory (where subSubcategory is empty)
    const subProducts = getStoredProducts().filter(p => p.category === categoryName && p.subcategory === subcategoryName && (!p.subSubcategory || p.subSubcategory === ''));
    subProducts.forEach(p => {
        appendProductButtonToGrid(grid, p, () => renderSubcategoryProducts(categoryName, subcategoryName));
    });
}

function renderSubSubcategoryProducts(categoryName, subcategoryName, subSubcategoryName) {
    const grid = document.getElementById('indexProductsGrid');
    if (!grid) return;
    grid.innerHTML = '';

    getStoredDeals()
        .filter(deal => deal.category === categoryName && deal.subcategory === subSubcategoryName)
        .forEach(deal => appendDealButtonToGrid(grid, deal, () => renderSubSubcategoryProducts(categoryName, subcategoryName, subSubcategoryName)));

    const subSubProducts = getStoredProducts().filter(p => p.category === categoryName && p.subcategory === subcategoryName && p.subSubcategory === subSubcategoryName);
    subSubProducts.forEach(p => {
        appendProductButtonToGrid(grid, p, () => renderSubSubcategoryProducts(categoryName, subcategoryName, subSubcategoryName));
    });
}

function appendDealButtonToGrid(grid, deal, refreshFn) {
    const btn = document.createElement('button');
    btn.className = 'index-prod-btn';
    btn.setAttribute('data-item', deal.name);
    btn.setAttribute('data-item-name', deal.name);
    btn.setAttribute('data-item-type', 'deal');
    btn.setAttribute('data-deal-id', deal.id || '');
    btn.style.position = 'relative';
    btn.style.overflow = 'hidden';

    setProductButtonContent(btn, {
        name: `🎁 ${deal.name}`,
        textColor: deal.textColor || '#ffffff',
        fontSize: deal.fontSize
    });

    btn.style.background = deal.color || '#7c3aed';
    btn.style.color = deal.textColor || '#ffffff';
    btn.style.fontSize = `${deal.fontSize || 16}px`;
    btn.onclick = function () { addDealRow(deal); };

    attachLongPressItemHandler(btn, 'deal', deal, grid, refreshFn);
    grid.appendChild(btn);
}

function addDealRow(deal) {
    if (!deal || deal.status === 'disabled') return;

    const quantity = selectedQuantity ? parseFloat(selectedQuantity) : 1;
    const dealQuantity = Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
    const components = Array.isArray(deal.components) ? deal.components : [];

    for (const component of components) {
        const componentQty = dealQuantity * (parseFloat(component.quantity) || 1);
        if (!checkStockAvailability(component.productName, componentQty, '')) return;
    }

    const table = document.querySelector('#data-table tbody');
    if (!table) return;

    const price = Number(deal.price) || 0;
    const tr = document.createElement('tr');
    tr.setAttribute('data-base-name', deal.name);
    tr.setAttribute('data-item-label', 'عرض');
    tr.setAttribute('data-original-price', price);
    tr.setAttribute('data-item-discount', '0');
    tr.setAttribute('data-is-deal', 'true');
    tr.setAttribute('data-deal-id', deal.id || '');
    tr.setAttribute('data-deal-components', JSON.stringify(components));
    tr.innerHTML = `
    <td style="text-align:left;"><input type="checkbox" class="select-item" style="width:41px; height:35px;"></td>
    <td>${Number((price * dealQuantity).toFixed(2))}</td>
    <td>${price}</td>
    <td data-qty="${dealQuantity}">${formatQuantity(dealQuantity)}</td>
    <td class="name-with-border">🎁 ${deal.name} - عرض</td>
    `;
    table.appendChild(tr);
    clearQuantity();
    updateTotals();
}

function appendProductButtonToGrid(grid, p, refreshFn) {
    const btn = document.createElement('button');
    btn.className = 'index-prod-btn';
    btn.setAttribute('data-item', p.name);
    btn.setAttribute('data-item-name', p.name);
    btn.setAttribute('data-item-type', 'product');
    btn.style.position = 'relative';
    btn.style.overflow = 'hidden';

    const isOutOfStock = p.stockQuantity !== undefined && p.stockQuantity <= 0;

    setProductButtonContent(btn, p);
    updateInventoryOutOfStockBadge(btn, p);

    btn.style.background = p.color || 'var( #11998e)';
    btn.style.color = p.textColor || 'white';
    btn.style.fontSize = `${p.fontSize || 16}px`;
    if (isOutOfStock) btn.style.opacity = '0.6';

     btn.setAttribute('data-prices', JSON.stringify(p.prices));
    btn.onclick = function () { showPriceOptions(this); };

    attachLongPressItemHandler(btn, 'product', p, grid, refreshFn);

    grid.appendChild(btn);
}

// --- وظائف نظام إدارة المخازن والجرد ---

function getSellableBatchQuantity(target) {
    if (!target || !Array.isArray(target.batches)) return null;
    const today = new Date().toISOString().slice(0, 10);
    return target.batches.reduce((total, batch) => {
        const expiryDate = String(batch.expiryDate || '');
        const isSellableDate = Boolean(expiryDate) && expiryDate >= today;
        return isSellableDate ? total + Math.max(0, Number(batch.quantity) || 0) : total;
    }, 0);
}

function consumeTrackedBatches(target, quantity) {
    const available = getSellableBatchQuantity(target);
    if (available === null || available + 0.0001 < quantity) return false;
    const today = new Date().toISOString().slice(0, 10);
    const batches = target.batches
        .filter(batch => Number(batch.quantity) > 0 && batch.expiryDate && batch.expiryDate >= today)
        .sort((a, b) => {
            if (!a.expiryDate) return b.expiryDate ? 1 : 0;
            if (!b.expiryDate) return -1;
            return a.expiryDate.localeCompare(b.expiryDate);
        });
    let remaining = quantity;
    for (const batch of batches) {
        const deduction = Math.min(Number(batch.quantity) || 0, remaining);
        batch.quantity = Number(((Number(batch.quantity) || 0) - deduction).toFixed(3));
        remaining = Number((remaining - deduction).toFixed(3));
        if (remaining <= 0.0001) break;
    }
    return remaining <= 0.0001;
}

function restoreTrackedBatchQuantity(target, quantity) {
    if (!target || !Array.isArray(target.batches)) return false;
    const today = new Date().toISOString().slice(0, 10);
    const batch = target.batches
        .filter(item => item.expiryDate && item.expiryDate >= today)
        .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate))[0] || target.batches[0];
    if (!batch) return false;
    batch.quantity = Number(((Number(batch.quantity) || 0) + quantity).toFixed(3));
    return true;
}

function checkStockAvailability(itemName, requestedQty, itemLabel = '') {
    const isEnabled = localStorage.getItem('inventoryControlEnabled') !== 'false';
    const products = JSON.parse(localStorage.getItem('products')) || [];
    const product = products.find(p => p.name === itemName);
    if (!product) return true; // غير خاضع للرقابة

    const selectedVariation = itemLabel && Array.isArray(product.prices)
        ? product.prices.find(price => price.label === itemLabel)
        : null;
    const hasTrackedBatches = Array.isArray(selectedVariation?.batches) || Array.isArray(product.batches);
    const selectedStock = Number(selectedVariation?.stockQuantity ?? product.stockQuantity) || 0;
    if (isEnabled && selectedStock > 0 && !hasTrackedBatches) {
        showPremiumAlert(`سجّل رقم التشغيلة وتاريخ الصلاحية لصنف ${product.name} قبل بيعه.`, 'error');
        return false;
    }
    if (!isEnabled && !hasTrackedBatches) return true;
    if (currentSaleType.includes('صالة') && !hasTrackedBatches) return true;

    // دالة داخلية للتحقق من صنف معين (سواء كان المنتج نفسه أو مكوناته)
    function getAvailable(pName, pLabel) {
        const p = products.find(x => x.name === pName);
        if (!p) return 999999; // إذا لم يوجد سجل للمكون، نفترض توفره

        const variation = pLabel && Array.isArray(p.prices)
            ? p.prices.find(pr => pr.label === pLabel)
            : null;
        const batchTarget = Array.isArray(variation?.batches) ? variation : p;
        const batchQuantity = getSellableBatchQuantity(batchTarget);
        if (batchQuantity !== null) return batchQuantity;

        if (pLabel && p.prices) {
            if (variation && (variation.stockQuantity !== undefined)) return variation.stockQuantity || 0;
        }
        return p.stockQuantity || 0;
    }

    // إذا كان المنتج له مكونات (Recipe)، نتحقق من توفر كل مكون
    if (product.recipe && product.recipe.length > 0) {
        for (const ingredient of product.recipe) {
            const factor = ingredient.factor || 1;
            const needed = requestedQty * factor;
            const available = getAvailable(ingredient.name, null); // غالباً الخامات بدون ليبل

            if (available < needed) {
                showPremiumAlert(`⚠️ عذراً، لا يوجد مخزون كافٍ من المادة الخام: "${ingredient.name}". المتاح هو ${available} فقط، والوجبة تستهلك ${factor} من الخام.`, 'error');
                return false;
            }
        }
        // إذا كان للفرد مخزون خاص به أيضاً (مخزون حقيقي)، نتحقق منه إذا لم يكن 0
        // (في حالة ربع فرخة، لو اليوزر حط مخزون 0 لربع فرخة بس فيه فراخ، نعدي. لو حط رقم زي 5، لازم نلتزم بيه)
        if (product.stockQuantity > 0) {
            const availableSelf = getAvailable(itemName, itemLabel);
            if (requestedQty > availableSelf) {
                showPremiumAlert(`⚠️ عذراً، الكمية المتاحة من "${itemName}" هي ${availableSelf} فقط.`, 'error');
                return false;
            }
        }
        return true;
    }

    // المنطق الأصلي للمنتجات العادية (بدون Recipe)
    let availableStock = getAvailable(itemName, itemLabel);

    // حساب الكمية الموجودة حالياً في الجدول لهذا الصنف
    let currentInTable = 0;
    const rows = document.querySelectorAll("#data-table tbody tr");
    rows.forEach(row => {
        const rowName = row.getAttribute('data-base-name') || row.cells[4].innerText.replace(' 📝', '').trim();
        const rowLabel = row.getAttribute('data-item-label') || '';
        if (rowName === itemName && rowLabel === itemLabel) {
            currentInTable += parseFloat(row.cells[3].innerText) || 0;
        }
    });

    const totalNeeded = currentInTable + requestedQty;

    if (availableStock <= 0) {
        showPremiumAlert(`⚠️ عذراً، صنف "${itemName}${itemLabel ? ' - ' + itemLabel : ''}" نفذ من المخزن!`, 'error');
        return false;
    }

    if (totalNeeded > availableStock) {
        showPremiumAlert(`⚠️ عذراً، الكمية المتاحة من "${itemName}${itemLabel ? ' - ' + itemLabel : ''}" هي ${availableStock} فقط.`, 'error');
        return false;
    }

    return true;
}

function decrementInventoryStock(items) {
    // We always decrement whether enabled or not, as per user request
    // The "enabled" flag only controls warnings/alerts in checkStockAvailability

    let products = JSON.parse(localStorage.getItem('products')) || [];
    let updated = false;

    console.log("📢 [Inventory] Starting deduction for", items.length, "items");

    console.log("📢 بدء عملية خصم المخزن لدفعة مكونة من:", items.length, "أصناف");

    // دالة داخلية للخصم المتداخل (Recipe)
    function deduct(itemName, qty, itemLabel = null) {
        const product = products.find(p => p.name === itemName);
        if (!product) return;

        // الخصم من النوع المحدد إذا وجد
        let variationFound = false;
        if (itemLabel && product.prices) {
            const variation = product.prices.find(pr => pr.label === itemLabel);
            if (variation && variation.stockQuantity !== undefined) {
                if (Array.isArray(variation.batches)) {
                    if (!consumeTrackedBatches(variation, qty)) return;
                    variation.stockQuantity = variation.batches.reduce((sum, batch) => sum + (Number(batch.quantity) || 0), 0);
                } else {
                    variation.stockQuantity = parseFloat(((Number(variation.stockQuantity) || 0) - qty).toFixed(3));
                }
                // مزامنة المخزون الكلي
                product.stockQuantity = parseFloat((product.prices.reduce((sum, pr) => sum + (Number(pr.stockQuantity) || 0), 0)).toFixed(3));
                variationFound = true;
            }
        }

        if (!variationFound && Array.isArray(product.batches)) {
            if (!consumeTrackedBatches(product, qty)) return;
            product.stockQuantity = product.batches.reduce((sum, batch) => sum + (Number(batch.quantity) || 0), 0);
            if (Array.isArray(product.prices) && product.prices.length > 0) {
                const baseVariation = product.prices.find(pr => !pr.label) || product.prices[0];
                if (baseVariation) baseVariation.stockQuantity = product.stockQuantity;
            }
            variationFound = true;
        }

        // إذا لم يتم العثور على نوع محدد، نخصم من المخزون العام
        if (!variationFound) {
            product.stockQuantity = parseFloat(((Number(product.stockQuantity) || 0) - qty).toFixed(3));
            // إذا كان المنتج له "أنواع" ولكننا خصمنا من العام، ينبغي توزيع الخصم أو خصمه من النوع الأساسي (بدون ليبل)
            if (product.prices && product.prices.length > 0) {
                const baseVariation = product.prices.find(pr => !pr.label) || product.prices[0];
                if (baseVariation) {
                    baseVariation.stockQuantity = parseFloat(((Number(baseVariation.stockQuantity) || 0) - qty).toFixed(3));
                }
            }
        }

        console.log(`✅ [Inventory] Deducted ${qty} from ${itemName}${itemLabel ? ' (' + itemLabel + ')' : ''}. New Stock: ${product.stockQuantity}`);
        updated = true;

        if (product.stockQuantity <= (product.lowStockThreshold || 5)) {
            console.warn(`⚠️ [Inventory] Low Stock for: ${product.name} (${product.stockQuantity})`);
        }

        // إذا كان الصنف له مكونات (Recipe)، نخصم منها أيضاً
        if (product.recipe && Array.isArray(product.recipe)) {
            product.recipe.forEach(ingredient => {
                if (ingredient.name === itemName) {
                    console.error(`🚨 [Inventory] Infinite recursion detected! Product ${itemName} has itself as an ingredient.`);
                    return;
                }
                console.log(`🔗 [Inventory] Deducting ingredient: ${ingredient.name} (Factor: ${ingredient.factor || 1}, Base Qty: ${qty})`);
                deduct(ingredient.name, qty * (ingredient.factor || 1));
            });
        }
    }

    items.forEach(item => {
        deduct(item.name, (item.qty || 1), item.label);
    });

    if (updated) {
        localStorage.setItem('products', JSON.stringify(products));
        if (window.DB) {
            DB.push('products', products).catch(err => console.error("Inventory Sync Failed:", err));
        }
        // تحديث أزرار المنتجات في الشاشة إذا كانت معروضة
        const catBtn = document.querySelector('#indexCategories .btn-active');
        const currentCategory = catBtn ? catBtn.innerText : null;
        if (currentCategory) renderCategoryContent(currentCategory);
    }
} function revertInventoryStock(items) {
    // We always revert whether enabled or not, as per user request

    let products = JSON.parse(localStorage.getItem('products')) || [];
    let updated = false;

    function revert(itemName, qty, itemLabel = null) {
        const product = products.find(p => p.name === itemName);
        if (!product) return;

        // الإرجاع للنوع المحدد إذا وجد
        let variationFound = false;
        if (itemLabel && product.prices) {
            const variation = product.prices.find(pr => pr.label === itemLabel);
            if (variation && variation.stockQuantity !== undefined) {
                if (Array.isArray(variation.batches)) {
                    restoreTrackedBatchQuantity(variation, qty);
                    variation.stockQuantity = variation.batches.reduce((sum, batch) => sum + (Number(batch.quantity) || 0), 0);
                } else {
                    variation.stockQuantity = parseFloat(((Number(variation.stockQuantity) || 0) + qty).toFixed(3));
                }
                // مزامنة المخزون الكلي
                product.stockQuantity = parseFloat((product.prices.reduce((sum, pr) => sum + (Number(pr.stockQuantity) || 0), 0)).toFixed(3));
                variationFound = true;
            }
        }

        if (!variationFound && Array.isArray(product.batches)) {
            restoreTrackedBatchQuantity(product, qty);
            product.stockQuantity = product.batches.reduce((sum, batch) => sum + (Number(batch.quantity) || 0), 0);
            if (Array.isArray(product.prices) && product.prices.length > 0) {
                const baseVariation = product.prices.find(pr => !pr.label) || product.prices[0];
                if (baseVariation) baseVariation.stockQuantity = product.stockQuantity;
            }
            variationFound = true;
        }

        if (!variationFound) {
            product.stockQuantity = parseFloat(((Number(product.stockQuantity) || 0) + qty).toFixed(3));
            if (product.prices && product.prices.length > 0) {
                const baseVariation = product.prices.find(pr => !pr.label) || product.prices[0];
                if (baseVariation) {
                    baseVariation.stockQuantity = parseFloat(((Number(baseVariation.stockQuantity) || 0) + qty).toFixed(3));
                }
            }
        }

        updated = true;

        // إذا كان الصنف له مكونات، نسترجعها أيضاً
        if (product.recipe && Array.isArray(product.recipe)) {
            product.recipe.forEach(ingredient => {
                revert(ingredient.name, qty * (ingredient.factor || 1));
            });
        }
    }

    items.forEach(item => {
        revert(item.name, (item.qty || 1), item.label);
    });

    if (updated) {
        localStorage.setItem('products', JSON.stringify(products));
        if (window.DB) {
            DB.push('products', products).catch(err => console.error("Inventory Revert Failed:", err));
        }
    }
}
// وظيفة لتحريك الصفوف
function moveRow(direction) {
    var table = document.getElementById("data-table");
    var checkboxes = table.querySelectorAll('input[type="checkbox"]:checked');

    checkboxes.forEach(function (checkbox) {
        var row = checkbox.closest("tr");
        if (direction === 'up' && row.previousElementSibling && row.previousElementSibling.rowIndex > 0) {
            // إذا تم اختيار التحريك لأعلى، والتأكد من أن الصف ليس الأول
            row.parentNode.insertBefore(row, row.previousElementSibling);
        } else if (direction === 'down' && row.nextElementSibling) {
            // إذا تم اختيار التحريك لأسفل، والتأكد من أن الصف ليس الأخير
            row.parentNode.insertBefore(row.nextElementSibling, row);
        }
    });
}



function showPriceOptions(btn) {
    const itemName = btn.getAttribute('data-item');
    let prices = [];
    try {
        prices = JSON.parse(btn.getAttribute('data-prices')) || [];
    } catch (e) { }

    // Filter valid prices
    prices = prices.map(p => {
        if (typeof p === 'object' && p !== null) return p;
        return { price: Number(p) || 0, label: '' };
    }).filter(p => !isNaN(p.price) && p.price > 0);

    if (prices.length === 0) {
        showErrorMessage("لا توجد أسعار لهذا الصنف");
        return;
    }

    // If only one price, add directly
    if (prices.length === 1) {
        addRow(itemName, prices[0].price, prices[0].label);
        return;
    }

    // Show Popup
    const overlay = document.getElementById('overlay') || createOverlay();
    const popup = document.getElementById('pricePopup') || createPricePopup();

    popup.innerHTML = `<h3 style="text-align:center">${itemName}</h3>`;

    prices.forEach(prObj => {
        const price = prObj.price;
        const label = prObj.label || '';
        const pBtn = document.createElement('button');
        pBtn.textContent = `${price.toFixed(2)} ج.م ${label ? '(' + label + ')' : ''}`;
        pBtn.className = 'price-option-btn';
        pBtn.style.cssText = 'display:block;width:100%;margin:5px 0;padding:12px;background:var(--btn-primary-bg, #11998e);color:white;border:none;border-radius:12px;cursor:pointer;font-weight:bold;font-size:1.1em;box-shadow:0 4px 8px rgba(0,0,0,0.1);transition:transform 0.1s;';
        pBtn.onmousedown = function () { this.style.transform = 'scale(0.98)'; };
        pBtn.onmouseup = function () { this.style.transform = 'scale(1)'; };
        pBtn.onclick = function () {
            addRow(itemName, price, label);
            closePricePopup();
        };
        popup.appendChild(pBtn);
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.textContent = "إلغاء";
    cancelBtn.style.cssText = 'display:block;width:100%;margin-top:10px;padding:8px;background:#ccc;border:none;border-radius:5px;cursor:pointer;';
    cancelBtn.onclick = closePricePopup;
    popup.appendChild(cancelBtn);

    overlay.style.display = 'block';
    popup.style.display = 'block';
}

function createOverlay() {
    const div = document.createElement('div');
    div.id = 'overlay';
    div.className = 'overlay';
    div.style.display = 'none';
    document.body.appendChild(div);
    return div;
}

function createPricePopup() {
    const div = document.createElement('div');
    div.id = 'pricePopup';
    div.className = 'price-popup';
    div.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:white;padding:20px;border-radius:10px;box-shadow:0 0 20px rgba(0,0,0,0.5);z-index:10001;display:none;min-width:250px;';
    document.body.appendChild(div);
    return div;
}

function closePricePopup() {
    const overlay = document.getElementById('overlay');
    const popup = document.getElementById('pricePopup');
    if (overlay) overlay.style.display = 'none';
    if (popup) popup.style.display = 'none';
}

// ==========================================
// 7. Driver & Reports Logic
// ==========================================

function openAssignDriverPopup() {
    let invoices = JSON.parse(localStorage.getItem("invoices")) || [];
    let unassigned = invoices.filter(inv => inv.saleType === 'توصيل' && !inv.driver);

    if (unassigned.length === 0) {
        showPremiumAlert("لا توجد فواتير توصيل غير معينة!", "info");
        return;
    }

    // Populate driver select from localStorage
    const drivers = JSON.parse(localStorage.getItem('drivers')) || [];
    let driverOptions = '<option value="">اختر السائق</option>';
    if (drivers.length > 0) {
        driverOptions += drivers.map(d => `<option value="${d.name}">${d.name}</option>`).join('');
    } else {
        driverOptions += '<option value="كريم">كريم</option><option value="صلاح">صلاح</option><option value="محمد">محمد</option>';
    }

    const modal = createModal('🛵 تعيين سائق', `
        <div id="invoiceList" style="max-height: 300px; overflow-y: auto; text-align: right; margin-bottom: 20px; border: 1px solid #ddd; padding: 10px; border-radius: 5px;">
            <!--Invoices will be listed here-->
        </div>
        
        <select id="driverSelect" style="width: 100%; padding: 12px; margin-bottom: 20px; border: 2px solid #ddd; border-radius: 8px; font-size: 16px;">
            ${driverOptions}
        </select>

        <div style="display: flex; gap: 10px;">
            <button onclick="saveDriverToInvoice()" style="flex: 1; padding: 12px; background: linear-gradient(135deg, #11998e 0%, #38ef7d 100%); color: white; border: none; border-radius: 8px; font-weight: bold; cursor: pointer;">حفظ</button>
            <button id="closeAssignDriverBtn" style="flex: 1; padding: 12px; background: linear-gradient(135deg, #eb3349 0%, #f45c43 100%); color: white; border: none; border-radius: 8px; font-weight: bold; cursor: pointer;">إلغاء</button>
        </div>
    `);
    document.body.appendChild(modal);

    const list = document.getElementById("invoiceList");
    unassigned.forEach(inv => {
        const div = document.createElement("div");
        div.style.cssText = "padding:10px;border-bottom:1px solid #eee;cursor:pointer;transition:0.2s;";
        div.innerHTML = `
            <div style="font-weight:bold;">فاتورة #${inv.number} <span style="float:left;color:#28a745;">${inv.total.toFixed(2)} ج.م</span></div>
            <div style="font-size:12px;color:#666;">${inv.clientAddress || 'لا يوجد عنوان'}</div>
    `;

        div.onclick = function () {
            if (this.classList.contains('selected')) {
                this.classList.remove('selected');
                this.style.background = 'white';
                selectedInvoicesForDriver = selectedInvoicesForDriver.filter(i => i.number !== inv.number);
            } else {
                this.classList.add('selected');
                this.style.background = '#e0d9ff';
                selectedInvoicesForDriver.push(inv);
            }
        };
        list.appendChild(div);
    });

    document.getElementById("closeAssignDriverBtn").onclick = () => {
        modal.remove();
        selectedInvoicesForDriver = [];
    };
}

function saveDriverToInvoice() {
    const driverName = document.getElementById("driverSelect").value;
    if (!driverName) { showPremiumAlert("اختر السائق", "warning"); return; }
    if (selectedInvoicesForDriver.length === 0) { showPremiumAlert("اختر فاتورة واحدة على الأقل", "warning"); return; }

    let invoices = JSON.parse(localStorage.getItem("invoices")) || [];

    selectedInvoicesForDriver.forEach(sel => {
        const inv = invoices.find(i => i.number === sel.number);
        if (inv) inv.driver = driverName;
    });

    localStorage.setItem("invoices", JSON.stringify(invoices));
    if (window.DB) {
        DB.push('invoices', invoices).catch(err => console.error("Driver Assignment Sync Failed:", err));
    }

    // Print logic here if needed (omitted for brevity, can be added back)

    showPremiumAlert(`تم تحميل ${selectedInvoicesForDriver.length} فاتورة على ${driverName}`, 'success');
    // Close the modal (which is the last child of body)
    document.body.lastChild.remove();
    selectedInvoicesForDriver = [];
}

function showDriverReports() {
    const drivers = JSON.parse(localStorage.getItem('drivers')) || [];
    let options = '<option value="">اختر السائق</option>';

    if (drivers.length > 0) {
        options += drivers.map(d => `<option value="${d.name}">${d.name}</option>`).join('');
    } else {
        // Fallback if no drivers registered yet
        options += '<option value="كريم">كريم</option><option value="صلاح">صلاح</option><option value="محمد">محمد</option>';
    }

    const modal = createModal('📊 تقارير السائقين', `
        <select id="driverReportsSelect" style="width: 100%; padding: 12px; margin-bottom: 20px; border: 2px solid #ddd; border-radius: 8px; font-size: 16px; outline: none; transition: 0.3s;">
            ${options}
        </select>

        <div id="driverReportsContent" style="text-align: right; margin-bottom: 20px; padding: 15px; background: #f8f9fa; border-radius: 10px; border: 1px solid #e9ecef; min-height: 100px;">
            <!-- سيتم ملؤها ديناميكياً -->
            <p style="text-align: center; color: #888;">اختر سائقاً لعرض التقرير</p>
        </div>

        <div style="margin-bottom: 20px; padding: 15px; background: #fff3cd; border-radius: 10px; border: 1px solid #ffeeba;">
            <h4 style="margin: 0 0 10px 0; color: #856404; font-size: 16px;">🗑️ إزالة السائق من الفاتورة</h4>
            <input type="number" id="removeInvoiceNumber" placeholder="أدخل رقم الفاتورة" style="width: 90%; padding: 10px; border: 1px solid #ccc; border-radius: 5px;">
            <button onclick="removeDriverFromInvoice()" style="width: 100%; padding: 10px; background: #ffc107; color: #333; border: none; border-radius: 5px; font-weight: bold; cursor: pointer; margin-top: 10px;">إزالة</button>
        </div>

        <div style="display: flex; gap: 10px;">
            <button id="printDriverReportBtn" style="flex: 1; padding: 12px; background: linear-gradient(135deg, #11998e 0%, #38ef7d 100%); color: white; border: none; border-radius: 8px; font-weight: bold; cursor: pointer; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">🖨️ طباعة</button>
            <button id="closeDriverReportBtn" style="flex: 1; padding: 12px; background: linear-gradient(135deg, #eb3349 0%, #f45c43 100%); color: white; border: none; border-radius: 8px; font-weight: bold; cursor: pointer; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">إلغاء</button>
        </div>
    `);
    document.body.appendChild(modal);

    document.getElementById("closeDriverReportBtn").onclick = () => modal.remove();

    const select = document.getElementById("driverReportsSelect");
    select.addEventListener("change", handleDriverReportSelect);

    document.getElementById("printDriverReportBtn").onclick = () => {
        if (currentDriverReport) {
            printDriverReport(currentDriverReport);
        } else {
            showPremiumAlert("يرجى اختيار سائق أولاً", 'warning');
        }
    };
}

function handleDriverReportSelect() {
    const driverName = this.value;
    const content = document.getElementById("driverReportsContent");
    if (!driverName) {
        content.innerHTML = '<p style="text-align: center; color: #888;">اختر سائقاً لعرض التقرير</p>';
        currentDriverReport = null;
        return;
    }

    let invoices = JSON.parse(localStorage.getItem("invoices")) || [];
    let driverInvoices = invoices.filter(inv => inv.driver === driverName);

    if (driverInvoices.length === 0) {
        content.innerHTML = `<p style="text-align: center; color: #dc3545;">لا توجد فواتير مسجلة للسائق ${driverName}</p>`;
        currentDriverReport = null;
        return;
    }

    let total = driverInvoices.reduce((sum, i) => sum + i.total, 0);
    let delivery = driverInvoices.reduce((sum, i) => sum + (i.deliveryFee || 0), 0);

    currentDriverReport = { driverName, invoices: driverInvoices, total, delivery };

    content.innerHTML = `
        <div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
            <span>السائق:</span> <strong>${driverName}</strong>
        </div>
        <div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
            <span>عدد الفواتير:</span> <strong>${driverInvoices.length}</strong>
        </div>
        <div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
            <span>إجمالي التوصيل:</span> <strong>${delivery.toFixed(2)} ج.م</strong>
        </div>
        <div style="border-top: 1px dashed #ccc; margin: 5px 0;"></div>
        <div style="display: flex; justify-content: space-between; font-size: 18px; color: #28a745;">
            <span>الإجمالي الكلي:</span> <strong>${total.toFixed(2)} ج.م</strong>
        </div>
    `;
}

function printDriverReport(report) {
    const dateObj = new Date();
    const date = dateObj.toLocaleDateString('ar-EG');
    const time = dateObj.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

    const html = `
        <!DOCTYPE html>
            <html dir="rtl" lang="ar">
                <head>
                    <meta charset="UTF-8">
                        <title>تقرير السائق</title>
                        <style>
                            @media print {
                                @page {size: 80mm auto; margin: 0; }
                                body {font-family: 'Tahoma', sans-serif; margin: 0; padding: 5px; direction: rtl; width: 98%; }
                            }
                            body {font-family: 'Tahoma', sans-serif; margin: 0; padding: 5px; direction: rtl; text-align: center; }
                            .header {background: #000; color: #fff; padding: 10px; font-weight: bold; font-size: 18px; border-radius: 5px; margin-bottom: 10px; }
                            .info {border: 1px solid #000; padding: 10px; border-radius: 5px; margin-bottom: 10px; font-weight: bold; }
                            .details {text-align: right; margin-bottom: 10px; }
                            .footer {margin-top: 20px; border-top: 2px solid #000; padding-top: 10px; font-weight: bold; }
                        </style>
                </head>
                <body>
                    <div class="header">تقرير تسليم سائق</div>

                    <div class="info">
                        <div>السائق: ${report.driverName}</div>
                        <div>التاريخ: ${date}</div>
                        <div>الوقت: ${time}</div>
                    </div>

                    <div class="details">
                        <table style="width: 98%; border-collapse: collapse;">
                            <thead>
                                <tr style="background: #eee;">
                                    <th style="border: 1px solid #000; padding: 5px;">رقم الفاتورة</th>
                                    <th style="border: 1px solid #000; padding: 5px;">العنوان</th>
                                    <th style="border: 1px solid #000; padding: 5px;">المبلغ</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${report.invoices.map(inv => `
                            <tr>
                                <td style="border: 1px solid #000; padding: 5px; text-align: center;">${inv.number}</td>
                                <td style="border: 1px solid #000; padding: 5px; font-size: 12px;">${inv.clientAddress || '---'}</td>
                                <td style="border: 1px solid #000; padding: 5px; text-align: center;">${inv.total.toFixed(2)}</td>
                            </tr>
                        `).join('')}
                            </tbody>
                        </table>
                    </div>

                    <div class="info">
                        <div>عدد الفواتير: ${report.invoices.length}</div>
                        <div>إجمالي التوصيل: ${report.delivery.toFixed(2)}</div>
                        <div style="font-size: 20px; margin-top: 5px;">الإجمالي المطلوب: ${report.total.toFixed(2)} ج.م</div>
                    </div>

                    <div class="footer">
                        توقيع السائق: ........................
                    </div>
                </body>
            </html>
    `;

    // Create hidden iframe for printing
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

    // Wait for content to load then print
    iframe.contentWindow.focus();
    setTimeout(() => {
        iframe.contentWindow.print();
        // Remove iframe after printing
        setTimeout(() => {
            document.body.removeChild(iframe);
        }, 1000);
    }, 500);
}

function removeDriverFromInvoice() {
    const invNum = document.getElementById("removeInvoiceNumber").value;
    if (!invNum) return;

    let invoices = JSON.parse(localStorage.getItem("invoices")) || [];
    let inv = invoices.find(i => i.number == invNum);

    if (inv && inv.driver) {
        inv.driver = '';
        localStorage.setItem("invoices", JSON.stringify(invoices));
        if (window.DB) {
            DB.push('invoices', invoices).catch(err => console.error("Driver Removal Sync Failed:", err));
        }
        showPremiumAlert("تم إزالة السائق من الفاتورة", "success");
    } else {
        showPremiumAlert("الفاتورة غير موجودة أو ليس لها سائق", "error");
    }
}

function reprintInvoice() {
    // Password Modal
    const passwordModal = createModal('🔐 إعادة طباعة الفاتورة', `
        <input type="text" id="p-word-input" placeholder="أدخل كلمة السر" style="width: 90%; padding: 15px; margin: 10px 0; border: 2px solid rgba(255,255,255,0.3); border-radius: 10px; font-size: 16px; background: rgba(255,255,255,0.95); color: #333; -webkit-text-security: disc;" autocomplete="off">
            <div style="display: flex; gap: 10px; margin-top: 20px;">
                <button id="passwordSubmitBtn" style="flex: 1; padding: 12px; background: linear-gradient(135deg, #11998e 0%, #38ef7d 100%); color: white; border: none; border-radius: 10px; font-size: 16px; font-weight: bold; cursor: pointer;">✅ تأكيد</button>
                <button id="passwordCancelBtn" style="flex: 1; padding: 12px; background: linear-gradient(135deg, #eb3349 0%, #f45c43 100%); color: white; border: none; border-radius: 10px; font-size: 16px; font-weight: bold; cursor: pointer;">❌ إلغاء</button>
            </div>
    `);
    document.body.appendChild(passwordModal);

    document.getElementById("passwordCancelBtn").onclick = () => passwordModal.remove();

    document.getElementById("passwordSubmitBtn").onclick = () => {
        const password = document.getElementById("p-word-input").value;
        if (password !== PRINT_PASSWORD) {
            showPremiumAlert("❌ كلمة السر غير صحيحة", 'error');
            return;
        }
        passwordModal.remove();
        showReprintSelectionModal();
    };
}

function showReprintSelectionModal() {
    const allInvoices = JSON.parse(localStorage.getItem("invoices")) || [];
    if (allInvoices.length === 0) {
        showPremiumAlert('لا توجد فواتير محفوظة للطباعة.', 'info');
        return;
    }

    const options = allInvoices.map(inv =>
        `<option value="${inv.number}">رقم ${inv.number} — ${inv.total.toFixed(2)} ج.م</option>`
    ).join('');

    const modal = createModal('📄 اختر الفاتورة', `
        <select id="invoiceSelect" style="width: 95%; padding: 15px; margin: 15px 0; border: 2px solid rgba(255,255,255,0.3); border-radius: 10px; font-size: 16px; background: rgba(255,255,255,0.95); color: #333; cursor: pointer;">
            ${options}
        </select>
        <div style="display: flex; gap: 10px; margin-top: 20px;">
            <button id="printBtn" style="flex: 1; padding: 15px; background: linear-gradient(135deg, #11998e 0%, #38ef7d 100%); color: white; border: none; border-radius: 10px; font-size: 18px; font-weight: bold; cursor: pointer;">🖨️ طباعة</button>
            <button id="closeBtn" style="flex: 1; padding: 15px; background: linear-gradient(135deg, #eb3349 0%, #f45c43 100%); color: white; border: none; border-radius: 10px; font-size: 18px; font-weight: bold; cursor: pointer;">❌ إلغاء</button>
        </div>
    `);
    document.body.appendChild(modal);

    document.getElementById("closeBtn").onclick = () => modal.remove();

    document.getElementById("printBtn").onclick = () => {
        const selectedNum = document.getElementById("invoiceSelect").value;
        const invoice = allInvoices.find(inv => inv.number == selectedNum);
        modal.remove();
        if (invoice) showPrintTypeModal(invoice);
    };
}

function showPrintTypeModal(invoice) {
    const modal = createModal('اختر نوع الطباعة', `
        <button id="kitchenPrintBtn" style="width: 100%; padding: 18px; margin: 10px 0; background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%); color: white; border: none; border-radius: 12px; font-size: 18px; font-weight: bold; cursor: pointer;">🍽️ فاتورة المطبخ</button>
        <button id="cashierPrintBtn" style="width: 100%; padding: 18px; margin: 10px 0; background: linear-gradient(135deg, #4facfe 0%, #00f2fe 100%); color: white; border: none; border-radius: 12px; font-size: 18px; font-weight: bold; cursor: pointer;">💰 فاتورة الكاشير</button>
        <button id="cancelPrintBtn" style="width: 100%; padding: 15px; margin: 10px 0; background: rgba(255,255,255,0.2); color: white; border: 2px solid rgba(255,255,255,0.3); border-radius: 12px; font-size: 16px; font-weight: bold; cursor: pointer;">إلغاء</button>
    `);
    document.body.appendChild(modal);

    document.getElementById("cancelPrintBtn").onclick = () => modal.remove();
    document.getElementById("kitchenPrintBtn").onclick = () => {
        modal.remove();
        printReprintKitchenInvoice(invoice);
    };
    document.getElementById("cashierPrintBtn").onclick = () => {
        modal.remove();
        printInvoiceContent(invoice); // Use standard print function for cashier
    };
}

function dailyReport() {
    showPremiumPasswordPrompt("أدخل كلمة السر للجرد", () => {
        const invoices = JSON.parse(localStorage.getItem("invoices")) || [];
        if (invoices.length === 0) {
            showPremiumAlert("لا توجد فواتير محفوظة", "warning");
            return;
        }

        let totalSales = invoices.reduce((sum, inv) => sum + inv.total, 0);

        const modal = createModal('📌 تقرير الجرد', `
            <div style="font-size: 18px; margin-bottom: 20px;">
                <p>عدد الفواتير: <strong>${invoices.length}</strong></p>
                <p>إجمالي المبيعات: <strong>${totalSales.toFixed(2)} جنيه</strong></p>
            </div>
            <div style="display: flex; gap: 10px; justify-content: center;">
                <button id="printReportBtn" style="padding: 10px 20px; background: linear-gradient(135deg, #11998e 0%, #38ef7d 100%); color: white; border: none; border-radius: 5px; cursor: pointer; font-weight: bold;">🖨️ طباعة التقرير</button>
                <button id="closeReportBtn" style="padding: 10px 20px; background: #dc3545; color: #fff; border: none; border-radius: 5px; cursor: pointer; font-weight: bold;">إغلاق</button>
            </div>
        `);
        document.body.appendChild(modal);

        document.getElementById("closeReportBtn").onclick = () => modal.remove();

        document.getElementById("printReportBtn").onclick = () => {
            printDailyReportContent(invoices, totalSales);
        };
    });
}

function printDailyReportContent(invoices, totalSales) {
    const dateObj = new Date();
    const date = dateObj.toLocaleDateString('ar-EG');
    const time = dateObj.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

    const html = `
        < !DOCTYPE html >
            <html dir="rtl" lang="ar">
                <head>
                    <meta charset="UTF-8">
                        <title>تقرير الجرد اليومي</title>
                        <style>
                            @media print {
                                @page {size: 80mm auto; margin: 0; }
                            body {font - family: 'Tahoma', sans-serif; margin: 0; padding: 5px; direction: rtl; width: 98%; }
                }
                            body {font - family: 'Tahoma', sans-serif; margin: 0; padding: 5px; direction: rtl; text-align: center; }
                            .header-black {background: #000; color: #fff; padding: 10px; font-size: 20px; font-weight: bold; border-radius: 8px; margin-bottom: 10px; }
                            .info-box {border: 2px solid #000; border-radius: 8px; padding: 10px; margin-bottom: 10px; font-weight: bold; font-size: 16px; }
                        </style>
                </head>
                <body>
                    <div class="header-black">تقرير الجرد اليومي</div>
                    <div class="info-box">
                        <div>التاريخ: ${date}</div>
                        <div>الوقت: ${time}</div>
                    </div>
                    <div class="info-box">
                        <div>عدد الفواتير: ${invoices.length}</div>
                        <div style="font-size: 20px; margin-top: 5px;">الإجمالي: ${totalSales.toFixed(2)} ج.م</div>
                    </div>
                    <div style="margin-top: 20px; font-weight: bold;">توقيع المدير</div>
                    <div style="margin-top: 30px;">__________________</div>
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
        }, 10);
    };

}

function createModal(title, content, allowOutsideClick = true, showCloseButton = true) {
    const div = document.createElement("div");
    div.id = "premiumModalOverlay";
    div.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(0,0,0,0.6);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 10000;
        backdrop-filter: blur(12px);
        perspective: 1000px;
        font-family: 'Cairo', sans-serif;
    `;

    // Feature: Close on outside click (if allowed)
    if (allowOutsideClick) {
        div.onclick = function (e) {
            if (e.target === div) div.remove();
        };
    }

    div.innerHTML = `
        <div class="premium-modal-card" style="position: relative; background: rgba(15, 23, 42, 0.95); backdrop-filter: blur(25px); border: 1px solid rgba(255,255,255,0.15); border-radius: 40px; width: 620px; max-width: 95%; text-align: center; box-shadow: 0 40px 120px rgba(0,0,0,0.7); overflow: hidden; transform-style: preserve-3d;">
            ${showCloseButton ? `<button onclick="this.closest('#premiumModalOverlay').remove()" style="position: absolute; top: 20px; left: 20px; background: rgba(255,255,255,0.1); border: none; width: 40px; height: 40px; border-radius: 50%; color: white; cursor: pointer; z-index: 101; display: flex; align-items: center; justify-content: center; font-size: 20px; transition: 0.3s; pointer-events: auto;">✕</button>` : ''}
            <div style="background: linear-gradient(135deg, #6366f1 0%, #a855f7 100%); padding: 30px; color: white; border-bottom: 1px solid rgba(255,255,255,0.1);">
                <h2 style="margin: 0; font-size: 24px; font-weight: 900; letter-spacing: 0.5px; text-shadow: 0 2px 4px rgba(0,0,0,0.3);">${title}</h2>
            </div>
            <div style="padding: 40px; color: #fff; max-height: 70vh; overflow-y: auto;">
                ${content}
            </div>
        </div>
    `;
    return div;
}

// ==========================================
// Voice Recognition System
// ==========================================

let recognition = null;
let isListening = false;

// Initialize Voice Recognition
 
// Start Voice Recognition
function startVoiceRecognition() {
    if (!recognition) {
        if (!initVoiceRecognition()) return;
    }

    if (isListening) {
        recognition.stop();
        return;
    }

    try {
        recognition.start();
    } catch (error) {
        console.error('Error starting recognition:', error);
        showErrorMessage('حدث خطأ في بدء التعرف الصوتي.');
    }
}

// Reset Voice Button
function resetVoiceButton() {
    isListening = false;
    const btn = document.getElementById('voiceRecognitionBtn');
    const voiceText = document.getElementById('voiceText');
    const voicePulse = document.getElementById('voicePulse');

    if (btn) {
        btn.classList.remove('listening');
        btn.style.background = 'linear-gradient(135deg, #28a745 0%, #20c997 100%)';
    }
    if (voiceText) voiceText.textContent = 'تسجيل صوتي';
    if (voicePulse) voicePulse.style.display = 'none';
}

// Process Voice Command
 function initVoiceRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    
    if (!SpeechRecognition) {
        alert('متصفحك لا يدعم التعرف الصوتي، يرجى استخدام Google Chrome');
        return false;
    }

    try {
        recognition = new SpeechRecognition();
        recognition.lang = 'ar-EG'; // اللهجة المصرية والعربية
        recognition.continuous = false;
        recognition.interimResults = false;

        recognition.onstart = function() {
            isListening = true;
            updateVoiceButtonState(true);
            console.log('🎤 بدأ الاستماع...');
        };

        recognition.onresult = function(event) {
            const transcript = event.results[0][0].transcript.trim();
            console.log("🗣️ النص المسموع:", transcript);
            processVoiceCommand(transcript);
        };

        recognition.onerror = function(event) {
            console.error('❌ خطأ في التعرف الصوتي:', event.error);
            
            if (event.error === 'not-allowed') {
                alert('يرجى السماح للمتصفح بالوصول إلى الميكروفون.');
            } else if (event.error === 'service-not-allowed') {
                alert('خدمة التعرف الصوتي غير مسموحة. تأكد أنك تشغل الصفحة عبر localhost وليس ملف محلي file://');
            } else {
                alert('حدث خطأ في الصوت: ' + event.error);
            }
            stopVoiceRecognition();
        };

        recognition.onend = function() {
            stopVoiceRecognition();
            console.log('⏹️ توقف الاستماع.');
        };

        return true;
    } catch (e) {
        console.error('خطأ أثناء تهيئة الميكروفون:', e);
        return false;
    }
}

function startVoiceRecognition() {
    // التحقق من أن الصفحة تعمل على بروتوكول آمن أو localhost
    if (window.location.protocol === 'file:') {
        alert('⚠️ تنبيه هاما مهندس محمد: متصفحات الويب تمنع تشغيل الصوت على الملفات المحلية (file://). يرجى تشغيل الصفحة عبر Live Server أو سيرفر محلي.');
    }

    if (!recognition) {
        if (!initVoiceRecognition()) return;
    }

    if (isListening) {
        try {
            recognition.stop();
        } catch(e) {}
        return;
    }

    try {
        recognition.start();
    } catch (error) {
        console.error('فشل بدء التسجيل:', error);
        // إعادة المحاولة بإعادة التهيئة
        if (initVoiceRecognition()) {
            try { recognition.start(); } catch(e) {}
        }
    }
}

function stopVoiceRecognition() {
    isListening = false;
    updateVoiceButtonState(false);
}

function updateVoiceButtonState(listening) {
    const btn = document.querySelector('button[onclick*="startVoiceRecognition"]') || document.getElementById('voiceRecognitionBtn');
    if (btn) {
        if (listening) {
            btn.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';
            btn.innerHTML = '🔴 جاري الاستماع...';
        } else {
            btn.style.background = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';
            btn.innerHTML = '🎤 صوتي ذكي';
        }
    }
}

// Show Price Selection Modal
function showPriceSelectionModal(product, recognizedText) {
    // Create modal HTML
    const modalHTML = `
        <div id="voicePriceModal" style="
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0,0,0,0.7);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 10000;
        ">
            <div style="
                background: white;
                padding: 30px;
                border-radius: 15px;
                box-shadow: 0 10px 40px rgba(0,0,0,0.3);
                max-width: 500px;
                width: 90%;
            ">
                <h2 style="color: #667eea; margin-bottom: 20px; text-align: center;">
                    ✅ تم التعرف على: ${recognizedText}
                </h2>
                <h3 style="color: #333; margin-bottom: 20px; text-align: center;">
                    اختر السعر المناسب
                </h3>
                <div id="priceOptions" style="display: flex; flex-direction: column; gap: 10px; margin-bottom: 20px;">
                    ${product.prices.map((price, index) => `
                        <button onclick="selectVoicePrice('${product.name}', ${price}, ${index})" style="
                            padding: 15px;
                            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                            color: white;
                            border: none;
                            border-radius: 10px;
                            font-size: 18px;
                            font-weight: 600;
                            cursor: pointer;
                            transition: all 0.3s;
                        " onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform='scale(1)'">
                            السعر ${index + 1}: ${price.toFixed(2)} ج.م
                        </button>
                    `).join('')}
                </div>
                <button onclick="closeVoicePriceModal()" style="
                    width: 100%;
                    padding: 12px;
                    background: #dc3545;
                    color: white;
                    border: none;
                    border-radius: 10px;
                    font-size: 16px;
                    font-weight: 600;
                    cursor: pointer;
                ">
                    إلغاء
                </button>
            </div>
        </div>
    `;

    // Add modal to page
    const modalDiv = document.createElement('div');
    modalDiv.innerHTML = modalHTML;
    document.body.appendChild(modalDiv);
}

// Select Voice Price
function selectVoicePrice(productName, price, priceIndex) {
    closeVoicePriceModal();

    // Add directly to invoice without note modal
    addRow(productName, price);
    showSuccessMessage(`✅ تم إضافة ${productName} للفاتورة`);
}

// Close Voice Price Modal
function closeVoicePriceModal() {
    const modal = document.getElementById('voicePriceModal');
    if (modal) {
        modal.parentElement.remove();
    }
}

// Show Note Modal
function showNoteModal(productName, price) {
    const modalHTML = `
        <div id="voiceNoteModal" style="
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0,0,0,0.7);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 10000;
        ">
            <div style="
                background: white;
                padding: 30px;
                border-radius: 15px;
                box-shadow: 0 10px 40px rgba(0,0,0,0.3);
                max-width: 500px;
                width: 90%;
            ">
                <h2 style="color: #667eea; margin-bottom: 20px; text-align: center;">
                     ${productName}
                </h2>
                <h3 style="color: #28a745; margin-bottom: 20px; text-align: center;">
                    السعر: ${price.toFixed(2)} ج.م
                </h3>
                <label style="display: block; margin-bottom: 10px; font-weight: 600; color: #333;">
                    ملاحظة (اختياري):
                </label>
                <textarea id="voiceNoteInput" placeholder="أضف ملاحظة..." style="
                    width: 100%;
                    padding: 12px;
                    border: 2px solid #e0e0e0;
                    border-radius: 10px;
                    font-size: 16px;
                    min-height: 100px;
                    margin-bottom: 20px;
                    resize: vertical;
                "></textarea>
                <div style="display: flex; gap: 10px;">
                    <button onclick="confirmVoiceProduct('${productName}', ${price})" style="
                        flex: 1;
                        padding: 15px;
                        background: linear-gradient(135deg, #28a745 0%, #20c997 100%);
                        color: white;
                        border: none;
                        border-radius: 10px;
                        font-size: 18px;
                        font-weight: 600;
                        cursor: pointer;
                    ">
                        ✅ إضافة
                    </button>
                    <button onclick="closeVoiceNoteModal()" style="
                        flex: 1;
                        padding: 15px;
                        background: #dc3545;
                        color: white;
                        border: none;
                        border-radius: 10px;
                        font-size: 18px;
                        font-weight: 600;
                        cursor: pointer;
                    ">
                        ❌ إلغاء
                    </button>
                </div>
            </div>
        </div>
    `;

    const modalDiv = document.createElement('div');
    modalDiv.innerHTML = modalHTML;
    document.body.appendChild(modalDiv);

    // Focus on note input
    setTimeout(() => {
        const noteInput = document.getElementById('voiceNoteInput');
        if (noteInput) noteInput.focus();
    }, 100);
}

// Confirm Voice Product
function confirmVoiceProduct(productName, price) {
    const noteInput = document.getElementById('voiceNoteInput');
    const note = noteInput ? noteInput.value.trim() : '';

    closeVoiceNoteModal();

    // Add to invoice using existing addRow function
    addRow(productName, price);

    // If there's a note, add it to the last row
    if (note) {
        const table = document.querySelector("#data-table tbody");
        if (table && table.rows.length > 0) {
            const lastRow = table.rows[table.rows.length - 1];
            const nameCell = lastRow.cells[4];

            // Store note in data attribute
            lastRow.setAttribute('data-note', note);

            // Update display
            nameCell.innerHTML = `${productName}<br><span style="color: #dc3545; font-size: 12px;">(${note})</span>`;
        }
    }

    // Show success message
    showSuccessMessage(`✅ تم إضافة ${productName} للفاتورة`);
}

// Close Voice Note Modal
function closeVoiceNoteModal() {
    const modal = document.getElementById('voiceNoteModal');
    if (modal) {
        modal.parentElement.remove();
    }
}

// Setup Voice Recognition Button
document.addEventListener('DOMContentLoaded', function () {
    const voiceBtn = document.getElementById('voiceRecognitionBtn');
    if (voiceBtn) {
        voiceBtn.addEventListener('click', startVoiceRecognition);
    }
});

// زيادة الكمية للأصناف المحددة
function increaseQuantity() {
    const tableBody = document.querySelector("#data-table tbody");
    if (!tableBody) return;

    const checkboxes = tableBody.querySelectorAll('input[type="checkbox"]:checked');
    if (checkboxes.length === 0) {
        return;
    }

    let allSuccess = true;
    checkboxes.forEach(checkbox => {
        const row = checkbox.closest("tr");
        const itemName = row.getAttribute('data-base-name') || row.cells[4].innerText.replace(' 📝', '').trim();
        const itemLabel = row.getAttribute('data-item-label') || '';

        // التحقق من المخزون قبل الزيادة
        if (!checkStockAvailability(itemName, 1, itemLabel)) {
            allSuccess = false;
            return;
        }

        const qtyCell = row.cells[3];
        const priceCell = row.cells[2];
        const totalCell = row.cells[1];

        // قراءة الكمية من السمة أو من النص
        let qty = parseFloat(qtyCell.getAttribute('data-qty')) || parseFloat(qtyCell.innerText) || 0;
        const originalPrice = parseFloat(row.getAttribute('data-original-price')) || parseFloat(priceCell.innerText) || 0;
        const notePrice = parseFloat(row.getAttribute('data-note-price')) || 0;
        const unitPrice = originalPrice + notePrice;

        qty++;

        qtyCell.setAttribute('data-qty', qty);
        qtyCell.innerText = formatQuantity(qty);
        totalCell.innerText = (qty * unitPrice).toFixed(2);
    });

    updateTotals();
}

// إنقاص الكمية للأصناف المحددة
function decreaseQuantity() {
    const tableBody = document.querySelector("#data-table tbody");
    if (!tableBody) return;

    const checkboxes = tableBody.querySelectorAll('input[type="checkbox"]:checked');
    if (checkboxes.length === 0) {
        return;
    }

    checkboxes.forEach(checkbox => {
        const row = checkbox.closest("tr");
        const qtyCell = row.cells[3];
        const priceCell = row.cells[2];
        const totalCell = row.cells[1];

        // قراءة الكمية من السمة أو من النص
        let qty = parseFloat(qtyCell.getAttribute('data-qty')) || parseFloat(qtyCell.innerText) || 0;
        const originalPrice = parseFloat(row.getAttribute('data-original-price')) || parseFloat(priceCell.innerText) || 0;
        const notePrice = parseFloat(row.getAttribute('data-note-price')) || 0;
        const unitPrice = originalPrice + notePrice;

        if (qty > 1) {
            qty--;

            qtyCell.setAttribute('data-qty', qty);
            qtyCell.innerText = formatQuantity(qty);
            totalCell.innerText = (qty * unitPrice).toFixed(2);
        }
    });

    updateTotals();
}


// ==========================================
// 10. Auto Backup System
// ==========================================
// (تم تعطيل النسخ التلقائي بناءً على طلب المستخدم)

// ==========================================
// 8. Delivery Modal & Client Search Logic
// ==========================================

let currentFoundClientData = null;

function openDeliveryWindow() {
    const modal = document.getElementById('deliveryModal');
    const input = document.getElementById('clientInput');
    if (modal) {
        modal.style.display = 'flex';
        document.body.style.overflow = 'hidden';
        if (input) {
            input.value = '';
            window.currentFoundClient = null;
            currentFoundClientData = null;
            updateClientDisplay(null, 'incomplete');
            setTimeout(() => input.focus(), 100);
        }
    }
}

function closeDeliveryModal() {
    const modal = document.getElementById('deliveryModal');
    if (modal) modal.style.display = 'none';
    document.body.style.overflow = '';
    window.currentFoundClient = null;
    window.currentFoundClientData = null;
    currentFoundClientData = null;
}

document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const deliveryModal = document.getElementById('deliveryModal');
    if (deliveryModal && deliveryModal.style.display === 'flex') closeDeliveryModal();
});

function appendToInput(char) {
    const input = document.getElementById('clientInput');
    if (input) {
        input.value += char;
        searchClient();
    }
}

function clearInput() {
    const input = document.getElementById('clientInput');
    if (input) {
        input.value = '';
        searchClient();
    }
}

function deleteLastChar() {
    const input = document.getElementById('clientInput');
    if (input) {
        input.value = input.value.slice(0, -1);
        searchClient();
    }
}

function normalizeDeliveryPhone(value) {
    return String(value || '')
        .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
        .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
        .replace(/\D/g, '');
}

function getDeliverySearchClients() {
    const clients = [];
    for (const key of ['clients', 'delivery_clients']) {
        const stored = localStorage.getItem(key);
        if (!stored) continue;

        const parsed = JSON.parse(stored);
        if (!Array.isArray(parsed)) {
            throw new Error(`قائمة العملاء "${key}" ليست بصيغة صحيحة`);
        }
        clients.push(...parsed.filter(client => client && typeof client === 'object'));
    }

    const seenPhones = new Set();
    return clients.filter(client => {
        const phone = normalizeDeliveryPhone(client.phone);
        if (!phone) return true;
        if (seenPhones.has(phone)) return false;
        seenPhones.add(phone);
        return true;
    });
}

function updateClientDisplay(client, searchState = client ? 'found' : 'incomplete') {
    const searchMsg = document.getElementById('searchMessage');
    const enterButton = document.getElementById('searchEnterBtn');
    const addButton = document.getElementById('addClientFromSearchBtn');
    const displayValue = (id, value) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
    };

    window.currentFoundClient = client || null;
    window.currentFoundClientData = client || null;
    currentFoundClientData = client || null;

    if (client) {
        displayValue('display-name', client.name || '---');
        displayValue('display-phone', client.phone || '---');
        displayValue('display-address', client.address || '---');
        displayValue('display-building', client.building || '---');
        displayValue('display-delivery-fee', (Number(client.deliveryFee) || 0).toFixed(2) + ' ج.م');
        displayValue('display-note', client.note || 'لا توجد ملاحظات');
    } else {
        displayValue('display-name', '---');
        displayValue('display-phone', '---');
        displayValue('display-address', '---');
        displayValue('display-building', '---');
        displayValue('display-delivery-fee', '---');
        displayValue('display-note', '---');
    }

    if (searchMsg) {
        const states = {
            found: ['تم العثور على العميل بنجاح. اضغط دخول للمتابعة.', '#28a745'],
            incomplete: ['اكتب رقمين على الأقل من رقم الهاتف للبحث.', '#ff9800'],
            'not-found-phone': ['لا توجد أرقام مسجلة بهذا الرقم. اضغط «إضافة عميل جديد» لتسجيله.', '#dc3545'],
            'not-found-name': ['لا يوجد عميل بهذا الاسم.', '#dc3545'],
            error: ['تعذر تحميل بيانات العملاء. راجع الاتصال أو أعد تحميل الصفحة.', '#dc3545']
        };
        const [message, color] = states[searchState] || states.incomplete;
        searchMsg.textContent = message;
        searchMsg.style.color = color;
    }

    if (enterButton) enterButton.style.display = client ? '' : 'none';
    if (addButton) addButton.style.display = searchState === 'not-found-phone' ? '' : 'none';
}

function searchClient() {
    const inputElem = document.getElementById('clientInput');
    if (!inputElem) return null;
    const query = inputElem.value.trim();
    const isPhoneQuery = /^[\d٠-٩۰-۹\s()+-]+$/.test(query);
    const phoneQuery = normalizeDeliveryPhone(query);

    if ((isPhoneQuery && phoneQuery.length < 2) || (!isPhoneQuery && query.length < 2)) {
        updateClientDisplay(null, 'incomplete');
        return null;
    }

    let clients;
    try {
        clients = getDeliverySearchClients();
    } catch (error) {
        console.error('تعذر قراءة قائمة العملاء للبحث:', error);
        updateClientDisplay(null, 'error');
        return null;
    }

    let foundClient = null;
    if (isPhoneQuery) {
        const phoneMatches = clients.filter(client =>
            normalizeDeliveryPhone(client.phone).includes(phoneQuery)
        );
        foundClient = phoneMatches.find(client =>
            normalizeDeliveryPhone(client.phone).startsWith(phoneQuery)
        ) || phoneMatches[0] || null;
    } else {
        const normalizedQuery = query.toLocaleLowerCase();
        foundClient = clients.find(client =>
            String(client.name || '').toLocaleLowerCase().includes(normalizedQuery)
        ) || null;
    }

    updateClientDisplay(foundClient, foundClient ? 'found' : (isPhoneQuery ? 'not-found-phone' : 'not-found-name'));
    return foundClient;
}

 

 
// Ensure search runs on typing as well
document.addEventListener('DOMContentLoaded', () => {
    const clientInput = document.getElementById('clientInput');
    if (clientInput) {
        clientInput.addEventListener('input', searchClient);
        clientInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                searchClientAndProceed();
            }
        });
    }
});

async function sendToPrintServer(printerName, htmlContent, options = {}) {
    if (printerName && printerName.toLowerCase().includes('pdf')) {
        console.warn(`[PrintServer] PDF printers are not supported: "${printerName}"`);
        return false;
    }

    // 0. التوجيه الذكي حسب شاشة توجيه الطابعات والقواعد المحددة
    const file = (options.file || (window.PrintRouter && window.PrintRouter.currentFile ? window.PrintRouter.currentFile() : 'Index1.html')).toLowerCase();
    const isSales = file.includes('index1') || file === 'index.html';

    if (window.PrintRouter && typeof window.PrintRouter.print === 'function' &&
        !options.bypassRouter && (!options.skipRouter || !isSales)) {
        try {
            let action = options.action;
            if (!action && window.sessionStorage) {
                try {
                    const s = JSON.parse(sessionStorage.getItem('printRoutingAction') || '{}');
                    if (s.action) action = s.action;
                } catch(e) {}
            }
            if (!action) {
                action = (printerName && (printerName.toLowerCase().includes('kitchen') || printerName.includes('مطبخ')))
                    ? 'requestAction:kitchen'
                    : 'requestAction:cashier';
            }

            const handled = await window.PrintRouter.print(htmlContent, { 
                action, 
                file, 
                fallbackPrinter: printerName,
                allowDuplicate: !!options.allowDuplicate,
                branch_id: options.branch_id || '',
                print_role: options.print_role || ''
            });
            if (handled) return true;
            if (window.PrintRouter.hasRule && window.PrintRouter.hasRule(file, action)) {
                return false;
            }
        } catch (e) {
            console.warn('[PrintRouter] fallback triggered:', e);
            if (options.action && window.PrintRouter.hasRule && window.PrintRouter.hasRule(file, options.action)) {
                return false;
            }
        }
    }

    // ======================================================
    // الأولوية الأولى: Electron Silent Print (بدون أي dialog)
    // ======================================================
    const runningInElectron = !!(window.ElectronBridge && window.ElectronBridge.isElectron);
    if (runningInElectron) {
        try {
            console.log(`[Electron] 🖨️ طباعة صامتة على: "${printerName}"`);
            const result = await window.ElectronBridge.silentPrint(htmlContent, printerName);
            if (result && result.success) {
                console.log(`[Electron] ✅ تمت الطباعة بنجاح (queued: ${result.queued || false})`);
                return true;
            } else {
                console.error(`[Electron] تعذرت الطباعة على "${printerName}": ${result?.error || 'فشل إرسال أمر الطباعة'}`);
                return false;
            }
        } catch (e) {
            console.error('[Electron] خطأ في الطباعة الصامتة:', e);
            return false;
        }
    }

    // ======================================================
    // التحقق من صحة اسم الطابعة قبل الإرسال
    // نرفض أي طابعة غير موجودة في قائمة printerLocations المعتمدة
    // ======================================================
    try {
        const knownLocations = JSON.parse(localStorage.getItem('printerLocations') || '[]');
        if (knownLocations.length > 0 && printerName) {
            const isKnown = knownLocations.some(l =>
                l.printer === printerName || l.alias === printerName || l.id === printerName
            );
            if (!isKnown) {
                const action = options.action || '';
                const isKitchenAction = action.includes('kitchen') || (printerName && (printerName.toLowerCase().includes('kitchen') || printerName.includes('مطبخ')));
                const fallbackLoc = isKitchenAction
                    ? knownLocations.find(l => l.invoiceType === 'kitchen' && l.printer && !l.printer.toLowerCase().includes('fax'))
                    : (knownLocations.find(l => l.invoiceType === 'cash' && l.printer && !l.printer.toLowerCase().includes('fax'))
                       || knownLocations.find(l => l.printer && !l.printer.toLowerCase().includes('fax') && !l.printer.toLowerCase().includes('pdf')));
                if (fallbackLoc) {
                    console.warn(`[PrintServer] ⚠️ طابعة غير معروفة: "${printerName}" — تم الاستبدال بـ "${fallbackLoc.printer}"`);
                    printerName = fallbackLoc.printer;
                } else {
                    console.warn(`[PrintServer] ❌ طابعة غير معروفة: "${printerName}" ولا يوجد بديل — تجاهل طلب الطباعة`);
                    return false;
                }
            }
        }
    } catch (e) {}

    try {
        if (typeof window.enqueuePrintJob === 'function') {
            return await window.enqueuePrintJob(printerName, htmlContent, options);
        }

        const payload = JSON.stringify({ printer: printerName, html: htmlContent });
        const request = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload
        };
        if (new TextEncoder().encode(payload).length <= 60 * 1024) request.keepalive = true;
        const response = await fetch(`${window.POS_API_ORIGIN}/print`, request);
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) {
            console.warn(`[PrintServer] ❌ Print rejected for: ${printerName}`, result);
            return false;
        }

        console.log(`✅ Server accepted print job for: ${printerName}`);
        return true;
    } catch (error) {
        // Never fall back to window.print in Electron: it opens a print dialog.
        if (runningInElectron) {
            console.error('[Electron] Silent printing could not be completed:', error);
            return false;
        }
        return false;
    }
}
// ==========================================
// Discount Functions
// ==========================================

/**
 * تطبيق خصم سريع بنسبة محددة
 * @param {number} percentage - نسبة الخصم (5, 10, 15, 100)
 */
function applyDiscount(percentage) {
    if (percentage < 0 || percentage > 100) {
        showPremiumAlert('نسبة الخصم يجب أن تكون بين 0 و 100', 'warning');
        return;
    }

    currentDiscountPercentage = percentage;
    updateTotals();

    // عرض رسالة تأكيد
    const discountAmountElement = document.getElementById("discountAmount");
    if (discountAmountElement) {
        discountAmountElement.style.animation = 'pulse 0.5s';
        setTimeout(() => {
            discountAmountElement.style.animation = '';
        }, 500);
    }
}

/**
 * فتح نافذة الخصم المخصص
 */
function openCustomDiscountModal() {
    const modal = document.getElementById('customDiscountModal');
    const input = document.getElementById('customDiscountInput');

    if (modal && input) {
        input.value = currentDiscountPercentage > 0 ? currentDiscountPercentage : '0';
        modal.style.display = 'block';
        setTimeout(() => {
            input.focus();
        }, 100);
    }
}

/**
 * إغلاق نافذة الخصم المخصص
 */
function closeCustomDiscountModal() {
    const modal = document.getElementById('customDiscountModal');
    if (modal) {
        modal.style.display = 'none';
    }
}

/**
 * إضافة رقم إلى حقل إدخال الخصم
 */
function appendToDiscountInput(digit) {
    const input = document.getElementById('customDiscountInput');
    if (input) {
        if (input.value === '0') {
            input.value = digit;
        } else {
            input.value += digit;
        }
    }
}

/**
 * مسح حقل إدخال الخصم
 */
function clearDiscountInput() {
    const input = document.getElementById('customDiscountInput');
    if (input) {
        input.value = '0';
    }
}

/**
 * حذف آخر رقم من حقل إدخال الخصم
 */
function deleteLastDiscountChar() {
    const input = document.getElementById('customDiscountInput');
    if (input && input.value.length > 0) {
        input.value = input.value.slice(0, -1);
        if (input.value === '') {
            input.value = '0';
        }
    }
}

/**
 * تطبيق الخصم المخصص
 */
function applyCustomDiscount() {
    const input = document.getElementById('customDiscountInput');
    if (input) {
        const percentage = parseFloat(input.value) || 0;

        if (percentage < 0 || percentage > 100) {
            showPremiumAlert('نسبة الخصم يجب أن تكون بين 0 و 100', 'error');
            return;
        }

        currentDiscountPercentage = percentage;
        updateTotals();
        closeCustomDiscountModal();

        // عرض رسالة تأكيد
        const discountAmountElement = document.getElementById("discountAmount");
        if (discountAmountElement) {
            discountAmountElement.style.animation = 'pulse 0.5s';
            setTimeout(() => {
                discountAmountElement.style.animation = '';
            }, 500);
        }
    }
}

// Custom Premium Alert — Modern Toast Notification System (Bottom-Left, Auto-dismiss 3s, No OK button needed)
function showPremiumAlert(message, type = 'info', callback = null) {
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

        // Slide in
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
            }, 5);
        }

        toast.onclick = dismissToast;

        // Auto dismiss after 3 seconds
        setTimeout(dismissToast, 3000);
    } catch (err) {
        console.error("Toast error:", err);
        if (callback && typeof callback === 'function') callback();
    }
}
window.showPremiumAlert = showPremiumAlert;

// Custom Premium Confirm
// Custom Premium Confirm with Promise and Callback support
function showPremiumConfirm(title, message, callback) {
    if (typeof message === 'function') {
        callback = message;
        message = title;
        title = 'تأكيد';
    } else if (typeof title === 'string' && !message) {
        message = title;
        title = 'تأكيد';
    }

    return new Promise((resolve) => {
        const content = `
            <div style="font-size: 1.1rem; line-height: 1.6; margin-bottom: 25px; color: #fff; text-align: center;">${message}</div>
            <div style="display: flex; gap: 15px;">
                <button id="confirmYesBtn" style="flex: 1; padding: 14px; background: linear-gradient(135deg, #10b981 0%, #059669 100%); color: white; border: none; border-radius: 15px; font-weight: 800; cursor: pointer; transition: 0.3s; box-shadow: 0 8px 15px rgba(16, 185, 129, 0.2); font-family: 'Cairo', sans-serif;">نعم، متأكد</button>
                <button id="confirmNoBtn" style="flex: 1; padding: 14px; background: rgba(255, 255, 255, 0.1); color: white; border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 15px; font-weight: 800; cursor: pointer; transition: 0.3s; font-family: 'Cairo', sans-serif;">إلغاء</button>
            </div>
        `;

        const modal = createModal(title, content, false);
        document.body.appendChild(modal);

        const yesBtn = document.getElementById('confirmYesBtn');
        const noBtn = document.getElementById('confirmNoBtn');

        yesBtn.focus();

        yesBtn.onclick = () => {
            modal.remove();
            if (callback && typeof callback === 'function') callback();
            resolve(true);
        };

        noBtn.onclick = () => {
            modal.remove();
            resolve(false);
        };

        // Close on Esc
        const handleEsc = (e) => {
            if (e.key === 'Escape') {
                modal.remove();
                document.removeEventListener('keydown', handleEsc);
                resolve(false);
            }
        };
        document.addEventListener('keydown', handleEsc);
    });
}

// Custom Password Prompt
function showPremiumPasswordPrompt(title, onValid) {
    const content = `
        <div style="margin-bottom: 20px;">
            <input type="text" id="prem-p-word-input" placeholder="أدخل كلمة السر" style="width: 100%; padding: 15px; border: 2px solid #ddd; border-radius: 10px; font-size: 18px; text-align: center; outline: none; -webkit-text-security: disc;" autocomplete="off">
        </div>
        <div style="display: flex; gap: 10px;">
            <button id="passSubmitBtn" style="flex: 1; padding: 12px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; border: none; border-radius: 10px; font-weight: bold; cursor: pointer;">تأكيد</button>
            <button id="passCancelBtn" style="flex: 1; padding: 12px; background: #6c757d; color: white; border: none; border-radius: 10px; font-weight: bold; cursor: pointer;">إلغاء</button>
        </div>
    `;

    const modal = createModal(title, content, false);
    document.body.appendChild(modal);

    const input = document.getElementById('prem-p-word-input');
    setTimeout(() => { if (input) input.focus(); }, 100);

    document.getElementById('passSubmitBtn').onclick = () => {
        const pass = input.value;
        if (pass === PRINT_PASSWORD) {
            modal.remove();
            if (onValid) onValid();
        } else {
            input.value = ''; // مسح الخانة فوراً
            showPremiumAlert('❌ كلمة السر غير صحيحة', 'error', () => {
                input.focus();
            });
        }
    };

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            document.getElementById('passSubmitBtn').click();
        } else if (e.key === 'Escape') {
            modal.remove();
        }
    });

    document.getElementById('passCancelBtn').onclick = () => modal.remove();
}

/**
 * Item Discount Functions
 */
function openItemDiscountModal() {
    const checkedBoxes = document.querySelectorAll('#data-table tbody input[type="checkbox"]:checked');
    if (checkedBoxes.length !== 1) {
        showPremiumAlert('يرجى اختيار صنف واحد فقط لتطبيق الخصم', 'error');
        return;
    }

    const row = checkedBoxes[0].closest('tr');
    const existingDiscount = row.getAttribute('data-item-discount') || '0';

    const modal = document.getElementById('itemDiscountModal');
    const input = document.getElementById('itemDiscountInput');
    if (modal && input) {
        input.value = existingDiscount;
        modal.style.display = 'block';
        setTimeout(() => input.focus(), 100);
    }
}

function closeItemDiscountModal() {
    const modal = document.getElementById('itemDiscountModal');
    if (modal) modal.style.display = 'none';
}

function appendToItemDiscountInput(digit) {
    const input = document.getElementById('itemDiscountInput');
    if (input) {
        if (input.value === '0') input.value = digit;
        else input.value += digit;
    }
}

function clearItemDiscountInput() {
    const input = document.getElementById('itemDiscountInput');
    if (input) input.value = '0';
}

function deleteLastItemDiscountChar() {
    const input = document.getElementById('itemDiscountInput');
    if (input && input.value.length > 0) {
        input.value = input.value.slice(0, -1);
        if (input.value === '') input.value = '0';
    }
}

function applyItemDiscount() {
    const input = document.getElementById('itemDiscountInput');
    const checkedBoxes = document.querySelectorAll('#data-table tbody input[type="checkbox"]:checked');

    if (input && checkedBoxes.length === 1) {
        const percentage = parseFloat(input.value) || 0;
        if (percentage < 0 || percentage > 100) {
            showPremiumAlert('نسبة الخصم يجب أن تكون بين 0 و 100', 'error');
            return;
        }

        const row = checkedBoxes[0].closest('tr');
        row.setAttribute('data-item-discount', percentage);

        // No longer updating discount cell UI as per user request

        updateTotals();
        closeItemDiscountModal();
        uncheckAllRows();
        showPremiumAlert('تم تطبيق خصم الصنف بنجاح', 'success');
    }
}

/**
 * Discount Selection Functions
 */
function openDiscountChoiceModal() {
    const modal = document.getElementById('discountChoiceModal');
    if (modal) modal.style.display = 'flex';
}

function closeDiscountChoiceModal() {
    const modal = document.getElementById('discountChoiceModal');
    if (modal) modal.style.display = 'none';
}

function selectDiscountType(type) {
    closeDiscountChoiceModal();
    if (type === 'order') {
        openCustomDiscountModal();
    } else if (type === 'item') {
        openItemDiscountModal();
    }
}

function uncheckAllRows() {
    document.querySelectorAll('#data-table tbody input[type="checkbox"]').forEach(cb => {
        cb.checked = false;
        const row = cb.closest('tr');
        if (row) {
            row.classList.remove('pos-selected-row');
            row.setAttribute('aria-selected', 'false');
        }
    });
    updateNoteButtonState();
}


// ==========================================
// 10. UI Helpers & Responsive Utilities
// ==========================================

function applyUIAutoScaling() {
    // Only apply to main Index screens (Sales & Home)
    const isSalesScreen = document.querySelector('.btn-oll');
    const isHomeScreen = document.querySelector('.card-grid');

    if (!isSalesScreen && !isHomeScreen) return;

    const width = window.innerWidth;
    const height = window.innerHeight;

    if (isSalesScreen && width <= 768) {
        document.body.style.zoom = "1";
        return;
    }

    // Standard baseline is 1920x1080 or at least high height
    // If the height is too small (e.g. laptop or small monitor), we scale down
    let scale = 1;

    if (isSalesScreen) {
        // Sales screen needs at least 800px height to look good
        const targetHeight = 820;
        const targetWidth = 1400;

        const hScale = height / targetHeight;
        const wScale = width / targetWidth;

        scale = Math.min(hScale, wScale);
    } else if (isHomeScreen) {
        // Home screen is more flexible but still shouldn't overflow
        if (height < 700) scale = 0.85;
        if (height < 600) scale = 0.75;
    }

    // Clamp scale
    scale = Math.min(1.0, Math.max(0.65, scale));

    if (scale < 1) {
        document.body.style.zoom = scale;
        // For browsers that don't support zoom well (like Firefox), we could use transform
        // but since this is usually WebView2/Chrome, zoom is better as it doesn't affect scrollbars as weirdly
    } else {
        document.body.style.zoom = "1";
    }
}
 