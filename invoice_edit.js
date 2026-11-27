
// ==========================================
// Invoice Edit Functionality
// ==========================================

// Check if we're editing an invoice from invoice_monitor.html
window.addEventListener('DOMContentLoaded', function () {
    const urlParams = new URLSearchParams(window.location.search);
    const editInvoiceNumber = urlParams.get('editInvoice');

    if (editInvoiceNumber) {
        loadInvoiceForEdit(parseInt(editInvoiceNumber));
        if (sessionStorage.getItem('invoiceEditSelectedTableFor') === editInvoiceNumber) {
            sessionStorage.removeItem('invoiceEditSelectedTableFor');
        }
    }

    if (localStorage.getItem('editingInvoiceNumber')) {
        const updateButton = document.getElementById('invoicePrintActionButton');
        if (updateButton) updateButton.textContent = 'تحديث الفاتورة';
    }
});

window.isInvoiceEditPending = function () {
    return !!localStorage.getItem('editingInvoiceNumber');
};

window.guardInvoiceEditNavigation = function () {
    if (!window.isInvoiceEditPending()) return true;

    const message = 'يجب الضغط على «تحديث الفاتورة» قبل مغادرة شاشة تعديل الفاتورة.';
    if (typeof window.showPremiumAlert === 'function') {
        window.showPremiumAlert(message, 'warning');
    } else {
        window.alert(message);
    }
    return false;
};

document.addEventListener('click', function (event) {
    if (!(event.target instanceof Element)) return;

    const navigationControl = event.target.closest('a, .nav-drawer-item');
    if (!navigationControl) return;

    if (navigationControl.classList.contains('nav-drawer-item')) {
        const targetPath = (navigationControl.dataset.navUrl || '').split('?')[0].toLowerCase();
        const currentPath = window.location.pathname.split('/').pop().toLowerCase();
        if (targetPath && targetPath === currentPath) return;
    }

    if (!window.guardInvoiceEditNavigation()) {
        event.preventDefault();
        event.stopImmediatePropagation();
    }
}, true);

window.addEventListener('beforeunload', function (event) {
    const editingNumber = localStorage.getItem('editingInvoiceNumber');
    if (sessionStorage.getItem('isNavigatingInternal') === 'true' ||
        !editingNumber ||
        sessionStorage.getItem('invoiceEditHallSelection') === editingNumber ||
        sessionStorage.getItem('invoiceEditSelectedTableFor') === editingNumber) return;

    event.preventDefault();
    event.returnValue = '';
});

function restoreUncommittedInvoiceEdit() {
    if (!window.isInvoiceEditPending()) return;
    if (sessionStorage.getItem('isNavigatingInternal') === 'true') return;
    if (sessionStorage.getItem('invoiceEditHallSelection') === localStorage.getItem('editingInvoiceNumber')) return;

    const backup = localStorage.getItem('tempInvoiceBackup');
    if (!backup) return;

    const invoiceBackup = JSON.parse(backup);
    const invoices = JSON.parse(localStorage.getItem('invoices')) || [];
    const exists = invoices.some(inv => String(inv.number) === String(invoiceBackup.number));

    if (!exists) {
        invoices.push(invoiceBackup);
        invoices.sort((a, b) => Number(a.number) - Number(b.number));
        localStorage.setItem('invoices', JSON.stringify(invoices));
    }

    localStorage.removeItem('tempInvoiceBackup');
    localStorage.removeItem('editingInvoiceNumber');
    sessionStorage.removeItem('invoiceEditSelectedTableFor');
}

window.addEventListener('pagehide', restoreUncommittedInvoiceEdit);

function cancelInvoiceEdit() {
    const editNum = localStorage.getItem('editingInvoiceNumber');
    const backup = localStorage.getItem('tempInvoiceBackup');

    if (editNum && backup) {
        const invoiceBackup = JSON.parse(backup);
        let invoices = JSON.parse(localStorage.getItem('invoices')) || [];
        const exists = invoices.find(inv => inv.number === invoiceBackup.number);

        if (!exists) {
            invoices.push(invoiceBackup);
            invoices.sort((a, b) => a.number - b.number);
            localStorage.setItem('invoices', JSON.stringify(invoices));
        }
    }

    localStorage.removeItem('editingInvoiceNumber');
    localStorage.removeItem('tempInvoiceBackup');
    localStorage.removeItem('posDraftItems'); // Clear draft too
    sessionStorage.removeItem('invoiceEditSelectedTableFor');
}

function loadInvoiceForEdit(invoiceNumber) {
    let invoices = JSON.parse(localStorage.getItem('invoices')) || [];
    const invoice = invoices.find(inv => String(inv.number) === String(invoiceNumber));

    if (!invoice) {
        // Check if already in backup
        const backup = localStorage.getItem('tempInvoiceBackup');
        if (backup) {
            const backupInv = JSON.parse(backup);
            if (String(backupInv.number) === String(invoiceNumber)) {
                // Already in edit mode, continue
                return;
            }
        }
        showPremiumAlert('❌ لم يتم العثور على الفاتورة!', 'error');
        return;
    }

    // التحقق من تحميل الفاتورة على سائق قبل السماح بالتعديل
    if (invoice.saleType?.includes('توصيل') && invoice.driver && invoice.driver.trim() !== '') {
        showPremiumAlert(`⚠️ لا يمكن تعديل فاتورة تم تحميلها على السائق: ${invoice.driver}`, 'error');
        setTimeout(() => {
            window.location.href = 'invoice_monitor.html';
        }, 1500);
        return;
    }

    // Clear current table
    const tableBody = document.querySelector("#data-table tbody");
    if (tableBody) {
        tableBody.innerHTML = '';
    }

    // Set client data before the sale type so delivery client data cannot override a selected hall table.
    if (typeof currentClientData !== 'undefined') {
        currentClientData = invoice.client;
        if (typeof applyClientData === 'function' && invoice.client) {
            applyClientData(invoice.client);
        }
    }
    if (typeof currentSaleType !== 'undefined') {
        const selectedHallForEdit = sessionStorage.getItem('invoiceEditSelectedTableFor') === String(invoiceNumber);
        const selectedTable = selectedHallForEdit
            ? JSON.parse(localStorage.getItem('selected_table') || 'null')
            : null;
        currentSaleType = selectedTable && selectedTable.type === 'hall'
            ? `صالة - طاولة ${selectedTable.tableNumber}${selectedTable.location ? ` [${selectedTable.location}]` : ''}`
            : invoice.saleType;
    }

    // Set overall discount
    if (typeof currentDiscountPercentage !== 'undefined') {
        currentDiscountPercentage = invoice.discountPercentage || 0;
    }

    // Update header display if function exists
    if (typeof updateOrderHeader === 'function') {
        updateOrderHeader();
    }

    // Add items to table
    invoice.items.forEach(item => {
        const tr = document.createElement("tr");
        const itemDiscount = item.itemDiscount || 0;
        const price = item.price || 0;
        const qty = item.qty || 0;
        const total = item.total || (price * qty * (1 - itemDiscount / 100));

        tr.setAttribute('data-original-price', price);
        tr.setAttribute('data-item-discount', itemDiscount);
        if (item.note) tr.setAttribute('data-note', item.note);

        // Required 5 columns: 0=Check, 1=Total, 2=Price, 3=Qty, 4=Name
        tr.innerHTML = `
            <td><input type="checkbox" class="select-item"></td>
            <td>${Number(total.toFixed(2))}</td>
            <td>${price}</td>
            <td data-qty="${qty}">${qty}</td>
            <td class="name-with-border">${item.name}${item.note ? ' <span class="note-indicator" style="color:red; font-size:12px;"> 📝</span>' : ''}</td>
        `;

        tableBody.appendChild(tr);
    });

    // Update totals
    if (typeof updateTotals === 'function') {
        updateTotals();
    }

    // Show success message
    console.log(`✅ تم تحميل الفاتورة #${invoiceNumber} للتعديل`);

    // Mark this invoice as being edited
    localStorage.setItem('editingInvoiceNumber', invoiceNumber);
    localStorage.setItem('tempInvoiceBackup', JSON.stringify(invoice));

    // Temporarily remove from display to avoid confusion
    const updatedInvoices = invoices.filter(inv => inv.number !== invoiceNumber);
    localStorage.setItem('invoices', JSON.stringify(updatedInvoices));
}
