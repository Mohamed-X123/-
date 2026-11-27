
// ==========================================
// Invoice Edit Functionality
// ==========================================

// Check if we're editing an invoice from invoice_monitor.html
window.addEventListener('DOMContentLoaded', function () {
    const urlParams = new URLSearchParams(window.location.search);
    const editInvoiceNumber = urlParams.get('editInvoice');

    if (editInvoiceNumber) {
        loadInvoiceForEdit(parseInt(editInvoiceNumber));
    }

    // Attach listener to exit button to cancel edit
    const exitBtn = document.querySelector('a[href="index.html"]');
    if (exitBtn) {
        exitBtn.addEventListener('click', function (e) {
            cancelInvoiceEdit();
        });
    }
});

// Restore invoice backup when leaving without printing (only if NOT navigating internally)
window.addEventListener('beforeunload', function () {
    if (sessionStorage.getItem('isNavigatingInternal') === 'true') {
        sessionStorage.removeItem('isNavigatingInternal');
        return;
    }

    const backup = localStorage.getItem('tempInvoiceBackup');
    if (backup) {
        const invoiceBackup = JSON.parse(backup);
        let invoices = JSON.parse(localStorage.getItem('invoices')) || [];

        // Check if invoice was already saved (printed)
        const exists = invoices.find(inv => inv.number === invoiceBackup.number);

        if (!exists) {
            // Invoice was not printed, restore it
            invoices.push(invoiceBackup);
            // Sort to maintain chronological order
            invoices.sort((a, b) => a.number - b.number);
            localStorage.setItem('invoices', JSON.stringify(invoices));
        }

        // Clean up backup and editing flag
        localStorage.removeItem('tempInvoiceBackup');
        localStorage.removeItem('editingInvoiceNumber');
    }
});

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
}

function loadInvoiceForEdit(invoiceNumber) {
    let invoices = JSON.parse(localStorage.getItem('invoices')) || [];
    const invoice = invoices.find(inv => inv.number === invoiceNumber);

    if (!invoice) {
        // Check if already in backup
        const backup = localStorage.getItem('tempInvoiceBackup');
        if (backup) {
            const backupInv = JSON.parse(backup);
            if (backupInv.number === invoiceNumber) {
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

    // Set sale type and client data
    if (typeof currentSaleType !== 'undefined') {
        currentSaleType = invoice.saleType;
    }
    if (typeof currentClientData !== 'undefined') {
        currentClientData = invoice.client;
        if (typeof applyClientData === 'function' && invoice.client) {
            applyClientData(invoice.client);
        }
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
