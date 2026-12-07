(function () {
  // helpers
  function qs(id) { return document.getElementById(id); }
  function escapeAttributeValue(value) { return String(value ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function normalizeBarcode(value) { return String(value || '').trim(); }
  function isInventoryControlEnabled() { return localStorage.getItem('inventoryControlEnabled') !== 'false'; }
  function getExpiryWarningDays() { const savedValue = localStorage.getItem('expiryWarningDays'); if (savedValue === null || savedValue.trim() === '') return 90; const value = Number(savedValue); return Number.isFinite(value) && value >= 0 ? value : 90; }
  function getExpiryStatus(expiryDate) {
    if (!expiryDate) return { state: 'missing', days: null };
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const expiry = new Date(`${expiryDate}T00:00:00`);
    if (Number.isNaN(expiry.getTime())) return { state: 'invalid', days: null };
    const days = Math.ceil((expiry.getTime() - today.getTime()) / 86400000);
    if (days < 0) return { state: 'expired', days };
    if (days <= getExpiryWarningDays()) return { state: 'warning', days };
    return { state: 'valid', days };
  }
  function saveJSON(key, val) { localStorage.setItem(key, JSON.stringify(val)); }
  function loadJSON(key, fallback) { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; } }

  async function compressProductImages(products) {
    for (const product of products) {
      if (typeof product.image !== 'string' || !product.image.startsWith('data:image/') ||
          product.image.length <= 24 * 1024) continue;

      const image = await new Promise((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error(`تعذر تجهيز صورة المنتج ${product.name || ''}`));
        element.src = product.image;
      });
      const scale = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('تعذر تجهيز صور المنتجات للحفظ');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      let compressed = '';
      for (const quality of [0.58, 0.44, 0.32, 0.24, 0.16]) {
        compressed = canvas.toDataURL('image/jpeg', quality);
        if (compressed.length <= 24 * 1024) break;
      }
      if (!compressed || compressed.length > 32 * 1024) {
        throw new Error(`تعذر تقليل حجم صورة المنتج ${product.name || ''} بما يكفي للحفظ`);
      }
      product.image = compressed;
    }
  }

  let currentNewProductRecipe = [];

  function updateRecipeSummary(recipe, containerId) {
    const container = qs(containerId);
    if (!container) return;
    if (!recipe || recipe.length === 0) {
      container.innerHTML = 'لا توجد مكونات مرتبطة (يتم الخصم من رصيد المنتج نفسه فقط)';
      return;
    }
    container.innerHTML = recipe.map(r => `<span style="background:rgba(129,140,248,0.1); padding:2px 6px; border-radius:4px; margin:2px; display:inline-block;">• ${r.name}${r.label ? ' - ' + r.label : ''} (${r.factor})</span>`).join(' ');
  }

  function openRecipeModal(existingRecipe = [], onSave) {
    let tempRecipe = JSON.parse(JSON.stringify(existingRecipe));
    const sortedProds = [...window._ap_products].sort((a, b) => {
      if (a.isRaw && !b.isRaw) return -1;
      if (!a.isRaw && b.isRaw) return 1;
      return a.name.localeCompare(b.name)
    });

    const allOptions = [];
    sortedProds.forEach(p => {
      if (p.prices && p.prices.length > 0 && p.prices.some(pr => pr.label)) {
        p.prices.forEach(pr => {
          if (pr.label) {
            allOptions.push({ value: `${p.name}|${pr.label}`, display: `${getOptionLabel(p)} (${pr.label})` });
          }
        });
      } else {
        allOptions.push({ value: p.name, display: getOptionLabel(p) });
      }
    });

    function getOptionLabel(p) {
      return p.isRaw ? `[خامة] ${p.name}` : p.name;
    }

    function renderTempRows() {
      const container = qs('tempRecipeRows');
      if (!container) return;
      container.innerHTML = '';
      tempRecipe.forEach((item, idx) => {
        const row = document.createElement('div');
        row.className = 'price-row';
        row.style.marginBottom = '10px';
        row.style.display = 'flex';
        row.style.gap = '10px';
        const currentValue = item.label ? `${item.name}|${item.label}` : item.name;
        row.innerHTML = `
          <select class="input ingredient-select" style="flex:2" data-idx="${idx}">
            ${allOptions.map(opt => `<option value="${opt.value}" ${opt.value === currentValue ? 'selected' : ''}>${opt.display}</option>`).join('')}
          </select>
          <input type="number" step="0.001" class="input ingredient-factor" data-idx="${idx}" value="${item.factor}" style="flex:1" placeholder="الكمية">
          <button type="button" class="btn btn-ghost remove-ingredient" data-idx="${idx}" style="width:40px;">✕</button>
        `;
        container.appendChild(row);

        // SYNC STATE ON CHANGE
        row.querySelector('.ingredient-select').onchange = (e) => {
          const [name, label] = e.target.value.split('|');
          tempRecipe[idx].name = name;
          tempRecipe[idx].label = label || null;
        };
        row.querySelector('.ingredient-factor').oninput = (e) => {
          tempRecipe[idx].factor = parseFloat(e.target.value) || 0;
        };
      });
    }

    const content = `
        <div style="position: sticky; top: -10px; z-index: 10; background: var(--dark-bg); padding: 10px 0; margin-bottom: 10px;">
           <div class="form-group" style="margin-bottom: 0;">
              <div style="position: relative;">
                 <i class="fas fa-search" style="position: absolute; right: 15px; top: 50%; transform: translateY(-50%); color: var(--accent-primary); opacity: 0.5;"></i>
                 <input type="text" id="recipeSearch" class="input" placeholder="ابحث واضغط على النتيجة للإضافة السريعة..." style="width: 100%; padding-right: 40px; background: rgba(255,255,255,0.05); border-radius: 12px; height: 45px;">
                 <div id="recipeSearchResults" style="display: none; position: absolute; top: 110%; left: 0; right: 0; background: #1e293b; border: 1px solid rgba(255,255,255,0.2); border-radius: 12px; max-height: 250px; overflow-y: auto; z-index: 9999; box-shadow: 0 15px 35px rgba(0,0,0,0.8); margin-top: 5px;"></div>
              </div>
           </div>
        </div>
        <div id="tempRecipeRows" style="max-height: 300px; overflow-y: auto; padding: 5px;"></div>
        <button type="button" id="addIngredientRow" class="btn secondary" style="width:100%; margin-top:15px; background:rgba(255,255,255,0.05); border:1px dashed var(--accent-primary);">
          <i class="fas fa-plus"></i> إضافة مكون جديد
        </button>
        <div style="display:flex; gap:15px; margin-top:30px; border-top:1px solid rgba(255,255,255,0.1); padding-top:20px;">
          <button id="saveRecipe" class="btn primary" style="flex:1; height:45px;">✅ حفظ المكونات</button>
          <button id="cancelRecipe" class="btn btn-ghost" style="flex:1; height:45px;">إلغاء</button>
        </div>
      </div>
    `;

    const modal = createModal('🥘 إدارة مكونات الوجبة (Recipe)', content, true);
    document.body.appendChild(modal);
    renderTempRows();

    // SEARCH LOGIC
    const searchInput = qs('recipeSearch');
    const resultsContainer = qs('recipeSearchResults');

    searchInput.oninput = (e) => {
      const term = e.target.value.toLowerCase().trim();
      if (!term) {
        resultsContainer.style.display = 'none';
        return;
      }

      const filtered = allOptions.filter(opt => opt.display.toLowerCase().includes(term)).slice(0, 10);
      if (filtered.length === 0) {
        resultsContainer.innerHTML = '<div style="padding: 10px; color: rgba(255,255,255,0.3); text-align: center;">لا توجد نتائج</div>';
      } else {
        resultsContainer.innerHTML = filtered.map(opt => `
          <div class="search-result-item" data-value="${opt.value}" style="padding: 10px 15px; cursor: pointer; border-bottom: 1px solid rgba(255,255,255,0.05); transition: all 0.2s;">
            ${opt.display}
          </div>
        `).join('');

        resultsContainer.querySelectorAll('.search-result-item').forEach(item => {
          item.onmouseover = () => item.style.background = 'rgba(255,255,255,0.1)';
          item.onmouseout = () => item.style.background = 'transparent';
          item.onclick = () => {
            const rawVal = item.getAttribute('data-value');
            const [name, label] = rawVal.split('|');
            tempRecipe.push({ name, label: label || null, factor: 1 });
            
            searchInput.value = '';
            resultsContainer.style.display = 'none';
            renderTempRows();
            showPremiumAlert(`تم إضافة [${item.innerText.trim()}]`, 'success');
          };
        });
      }
      resultsContainer.style.display = 'block';
    };

    // Close results when clicking outside
    document.addEventListener('click', (e) => {
      if (!searchInput.contains(e.target) && !resultsContainer.contains(e.target)) {
        resultsContainer.style.display = 'none';
      }
    });

    qs('addIngredientRow').onclick = () => {
      tempRecipe.push({ name: sortedProds[0]?.name || '', factor: 1 });
      renderTempRows();
    };

    qs('tempRecipeRows').onclick = (e) => {
      const btn = e.target.closest('.remove-ingredient');
      if (btn) {
        const idx = btn.getAttribute('data-idx');
        tempRecipe.splice(idx, 1);
        renderTempRows();
      }
    };

    qs('saveRecipe').onclick = () => {
      const rows = qs('tempRecipeRows').querySelectorAll('.price-row');
      const finalRecipe = [];
      rows.forEach(row => {
        const rawVal = row.querySelector('.ingredient-select').value;
        const [name, label] = rawVal.split('|');
        const factor = parseFloat(row.querySelector('.ingredient-factor').value) || 0;
        if (name && factor > 0) {
          finalRecipe.push({ name, label: label || null, factor });
        }
      });
      onSave(finalRecipe);
      modal.remove();
      showPremiumAlert('تم تحديث قائمة المكونات', 'success');
    };

    qs('cancelRecipe').onclick = () => modal.remove();
  }

  /**
   * Legendary Custom Color Picker
   */
  function openCustomColorPicker(initialColor, onSelect) {
    const presets = [
      // Indigo & Blue
      '#ff0000', '#000', '#fff', '#00acfcff', '#ff00bfff',
      // Teal & Green
      '#2100ddff', '#fde400ff', '#14b8a6', '#10b981', '#34d399',
      // Rose & Pink
      '#f43f5e', '#fb7185', '#ec4899', '#f472b6', '#db2777',
      // Purple & Violet
      '#a855f7', '#c084fc', '#8b5cf6', '#7c3aed', '#6d28d9',
      // Orange & Amber
      '#f97316', '#fb923c', '#f59e0b', '#fbbf24', '#d97706',
      // Lime & Emerald
      '#84cc16', '#a3e635', '#059669', '#10b981', '#047857',
      // Slate & Steel
      '#1e293b', '#334155',
      // Special
    ];

    const content = `
      <div style="display:flex; flex-direction:column; gap:20px; align-items:center; text-align:center;">
        <div id="cp_preview" style="width:80px; height:80px; border-radius:50%; background:${initialColor}; border:4px solid rgba(255,255,255,0.1); box-shadow: 0 0 20px ${initialColor}44; transition:all 0.3s;"></div>
        
        <div style="display:grid; grid-template-columns: repeat(8, 1fr); gap:12px; padding:10px; max-height:200px; overflow-y:auto; scrollbar-width:none;">
          ${presets.map(c => `<div class="cp-preset" data-color="${c}" style="width:30px; height:30px; border-radius:50%; background:${c}; cursor:pointer; border:2px solid rgba(255,255,255,0.1); transition:0.2s;"></div>`).join('')}
        </div>

        <div style="width:100%; height:1px; background:rgba(255,255,255,0.1); margin:10px 0;"></div>

        <div class="form-group" style="width:100%; margin-bottom:0;">
          <label style="font-size:0.8rem; opacity:0.7;">اختر لوناً مخصصاً أو اكتبه بالعربي (مثلاً: أحمر)</label>
          <div style="display:flex; gap:10px;">
             <input type="text" id="cp_hexInput" value="${initialColor}" placeholder="مثلاً: #6366f1 أو أزرق" style="text-align:center; font-weight:800;">
             <input type="color" id="cp_realPicker" value="${initialColor}" style="width:50px; height:45px; padding:0; border:none; background:none;">
          </div>
        </div>

        <div style="display:flex; gap:10px; width:100%; margin-top:10px;">
          <button id="cp_confirm" class="btn btn-primary" style="flex:1; height:45px;">تأكيد اللون</button>
          <button id="cp_cancel" class="btn btn-secondary" style="flex:1; height:45px;">إلغاء</button>
        </div>
      </div>
      <style>
        .cp-preset:hover { transform: scale(1.2); border-color: white; }
        .cp-preset.active { border-color: white; box-shadow: 0 0 10px white; }
      </style>
    `;

    const modal = createModal('🎨 اختر اللون المفضل', content, true);
    document.body.appendChild(modal);

    const preview = qs('cp_preview');
    const hexInput = qs('cp_hexInput');
    const realPicker = qs('cp_realPicker');

    const updateUI = (color) => {
      preview.style.background = color;
      preview.style.boxShadow = `0 0 20px ${color}44`;
      hexInput.value = color.toUpperCase();
      realPicker.value = color;
    };

    const arabicColors = {
      'احمر': '#ff0000ff', 'احمر': '#f43f5e',
      'ازرق': '#0216cfff', 'ازرق': '#0ea5e9',
      'اخضر': '#2cb910ff', 'اخضر': '#10b981',
      'اصفر': '#ecf000ff', 'اصفر': '#f59e0b',
      'برتقالي': '#f97316',
      'بنفسجي': '#6e0accff',
      'أسود': '#020617', 'اسود': '#020617',
      'أبيض': '#ffffff', 'ابيض': '#ffffff',
      'رمادي': '#a0a0a0ff',
      'وردي': '#fb7185',
      'سماوي': '#38bdf8',
      'ليموني': '#84cc16',
      'نيلي': '#6366f1',
      'كحلي': '#110d49ff',
      'بني': '#682904ff'
    };

    document.querySelectorAll('.cp-preset').forEach(p => {
      p.onclick = () => {
        const c = p.dataset.color;
        updateUI(c);
        document.querySelectorAll('.cp-preset').forEach(x => x.classList.remove('active'));
        p.classList.add('active');
      };
    });

    hexInput.oninput = (e) => {
      let val = e.target.value.trim();
      // Check Arabic names
      if (arabicColors[val]) {
        updateUI(arabicColors[val]);
        return;
      }
      // Check Hex
      if (!val.startsWith('#') && /^[0-9A-Fa-f]{6}$/.test(val)) val = '#' + val;
      if (val.length === 7 && val.startsWith('#')) updateUI(val);
    };

    realPicker.oninput = (e) => updateUI(e.target.value);

    qs('cp_confirm').onclick = () => {
      onSelect(hexInput.value);
      modal.remove();
    };
    qs('cp_cancel').onclick = () => modal.remove();
  }

  /**
   * Helper to attach custom picker to an input
   */
  function attachCustomPickerToInput(id) {
    const input = qs(id);
    if (!input) return;
    const wrap = input.parentElement;
    if (!wrap || !wrap.classList.contains('color-picker-wrap')) return;

    // We keep the input but make it non-clickable
    input.style.pointerEvents = 'none';

    wrap.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openCustomColorPicker(input.value, (newColor) => {
        input.value = newColor;
        // Manually trigger change event
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
  }

  // normalize data
  function loadAdminData() {
    // Categories
    let rawCats = loadJSON('categories', ['الوجبات السريعة', 'السندوتشات البلدي', 'الاضافات']);
    if (!Array.isArray(rawCats)) rawCats = ['الوجبات السريعة', 'السندوتشات البلدي', 'الاضافات'];
    rawCats = rawCats.map(c => {
      if (typeof c === 'string') return { name: c, color: '#667eea' };
      return { ...c, name: c.name || '', color: c.color || '#667eea' };
    });

    // Subcategories (Branches)
    let rawSubs = loadJSON('subcategories', []);
    if (!Array.isArray(rawSubs)) rawSubs = [];

    // Products
    let rawProds = loadJSON('products', [
      { category: 'الوجبات السريعة', name: 'برجر لحم', prices: [75.00], color: '#764ba2' }
    ]);
    if (!Array.isArray(rawProds)) rawProds = [];

    let prods = rawProds.map(p => {
      let prices = [];
      if (Array.isArray(p.prices)) {
        prices = p.prices.map(item => {
          if (typeof item === 'object' && item !== null) return item;
          return { price: Number(item) || 0, label: '' };
        });
      } else if (p.price !== undefined) {
        prices = [{ price: Number(p.price) || 0, label: '' }];
      }

      return {
        ...p,
        category: p.category || '',
        subcategory: p.subcategory || '',
        subSubcategory: p.subSubcategory || '',
        name: p.name || '',
        prices: prices,
        color: p.color || '#764ba2',
        stockQuantity: p.stockQuantity !== undefined ? Number(p.stockQuantity) : 0,
        lowStockThreshold: p.lowStockThreshold !== undefined ? Number(p.lowStockThreshold) : 5,
        isRaw: !!p.isRaw,
        recipe: p.recipe || [],
        printerLocations: Array.isArray(p.printerLocations) ? p.printerLocations : [],
        image: p.image || null,
        barcode: p.barcode || '',
        activeIngredient: p.activeIngredient || '',
        strength: p.strength || '',
        dosageForm: p.dosageForm || '',
        unit: p.unit || '',
        requiresPrescription: p.requiresPrescription === true || p.requiresPrescription === 1,
        batches: Array.isArray(p.batches) ? p.batches : undefined
      };
    });

    window._ap_categories = rawCats;
    window._ap_subcategories = rawSubs;
    window._ap_products = prods;

    // legacy compatibility
    window.categories = window._ap_categories.map(c => c.name);
    window.products = window._ap_products.slice();
    updateCategorySelects();
  }

  async function persistCategories() {
    saveJSON('categories', window._ap_categories);
    window.categories = window._ap_categories.map(c => c.name);
    updateCategorySelects();
    if (window.DB) await DB.push('categories', window._ap_categories);
  }
  async function persistSubcategories() {
    saveJSON('subcategories', window._ap_subcategories);
    updateSubcategoryDropdown();
    if (window.DB) await DB.push('subcategories', window._ap_subcategories);
  }
  async function persistProducts() {
    window._ap_lastSaveTime = Date.now();
    await compressProductImages(window._ap_products);
    try {
      saveJSON('products', window._ap_products);
    } catch (error) {
      if (error && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED' || error.code === 22 || error.code === 1014)) {
        throw new Error('مساحة التخزين ممتلئة. قلّل حجم صور المنتجات أو احذف صوراً قديمة ثم حاول مرة أخرى.');
      }
      throw error;
    }

    window.products = window._ap_products.slice();
    updateCategorySelects();
    if (window.DB) {
      if (typeof window.DB.stopAutoSync === 'function') window.DB.stopAutoSync();
      try {
        if (!await DB.push('products', window._ap_products)) {
          throw new Error('الخادم لم يؤكد حفظ المنتجات');
        }
      } finally {
        if (typeof window.DB.startAutoSync === 'function') window.DB.startAutoSync();
      }
    }
  }

  // UI helpers: price rows
  function addPriceRow(containerEl, price = '', label = '', qty = '') {
    const row = document.createElement('div');
    row.className = 'price-row';
    row.innerHTML = `
      <input class="ap-price-input input" type="number" step="0.01" placeholder="سعر" value="${price}">
      <input class="ap-price-label input" type="text" placeholder="نوع (ورك/صدر)" value="${label}">
      <input class="ap-price-qty input" type="number" step="0.001" placeholder="الكمية" value="${qty}">
      <button type="button" class="btn btn-ghost ap-remove-price">✕</button>`;
    containerEl.appendChild(row);
    row.querySelector('.ap-remove-price').onclick = () => row.remove();
    return row;
  }
  function collectPricesFromContainer(container) {
    const wrap = container || document;
    const rows = Array.from(wrap.querySelectorAll('.price-row'));
    return rows.map(r => {
      const p = r.querySelector('.ap-price-input').value;
      const l = r.querySelector('.ap-price-label').value;
      const q = r.querySelector('.ap-price-qty').value;
      return { price: Number(p), label: l, stockQuantity: Number(q) || 0 };
    }).filter(item => !isNaN(item.price));
  }

  // renderers
  function renderCategoryList(filterName = null) {
    const wrap = qs('ap_categoryList'); if (!wrap) return;
    const statusBox = qs('categoryFilterStatus');
    const statusText = qs('categoryFilterText');

    wrap.innerHTML = '';

    if (!filterName) {
      if (statusBox) statusBox.style.display = 'none';
      return;
    }

    if (statusBox && statusText) {
      statusBox.style.display = 'block';
      statusText.textContent = `عرض ببيانات القسم: ${filterName}`;
    }

    const filtered = window._ap_categories.filter(c => c.name === filterName);

    filtered.forEach((c) => {
      const idx = window._ap_categories.indexOf(c);
      const div = document.createElement('div');
      div.className = 'cat-row';
      div.style.background = 'rgba(255,255,255,0.03)';
      div.style.border = '1px solid var(--border-glass)';
      div.style.padding = '8px 12px';
      div.style.borderRadius = '12px';
      div.innerHTML = `
        <div style="width:8px; height:25px; background:${c.color}; border-radius:4px; flex-shrink:0;"></div>
        <input data-idx="${idx}" class="input ap-cat-name-inline" value="${c.name}" style="flex:1; border:none; background:transparent; font-weight:800; font-size:0.95rem;" placeholder="اسم القسم">
         <div class="color-picker-wrap" style="width:45px; height:45px;">
            <input data-idx="${idx}" type="color" class="ap-cat-color-inline" value="${c.color}">
        </div>
        <div style="display:flex; gap:5px;">
            <button data-idx="${idx}" class="btn secondary ap-cat-edit"  style="padding:0; width:45px; height:40px; border-radius:12px; font-size:1rem; background:rgba(255,255,255,0.05);"><i class="fas fa-edit"></i></button>
            <button data-idx="${idx}" class="btn danger ap-cat-delete"style="padding:0; width:45px; height:40px; border-radius:12px; font-size:1rem; background:rgba(244,63,94,0.1);"><i class="fas fa-trash-alt"></i></button>
        </div>
      `;
      wrap.appendChild(div);
    });

    // Inline Edits
    wrap.querySelectorAll('.ap-cat-name-inline').forEach(input => {
      input.onchange = async (e) => {
        const idx = e.target.dataset.idx;
        const oldName = window._ap_categories[idx].name;
        const newName = e.target.value.trim();
        if (!newName || newName === oldName) return;

        await trackAction(async () => {
          window._ap_categories[idx].name = newName;
          window._ap_subcategories.forEach(s => { if (s.parentCategory === oldName) s.parentCategory = newName; });
          window._ap_products.forEach(p => { if (p.category === oldName) p.category = newName; });
          await persistCategories(); await persistSubcategories(); await persistProducts();
          showPremiumAlert('تم تحديث القسم بنجاح');
        });
      };
    });
    wrap.querySelectorAll('.ap-cat-color-inline').forEach(input => {
      input.onchange = async (e) => {
        const idx = e.target.dataset.idx;
        const cat = window._ap_categories[idx];
        cat.color = e.target.value;
        await trackAction(async () => { await persistCategories(); });
        renderCategoryList(cat.name); // Re-render to update button color
      };
    });
  }

  function renderSubcategoryList(filterValue = null, filterType = 'none') {
    const wrap = qs('ap_subcategoryList'); if (!wrap) return;
    const statusBox = qs('subcategoryFilterStatus');
    const statusText = qs('subcategoryFilterText');

    wrap.innerHTML = '';

    let filtered = [];
    if (!filterValue || filterType === 'none') {
      if (statusBox) statusBox.style.display = 'none';
      return; // Do nothing if no filter
    } else if (filterType === 'category') {
      if (statusBox) statusBox.style.display = 'block';
      if (statusText) statusText.textContent = `عرض أفرع القسم: ${filterValue}`;
      filtered = window._ap_subcategories.filter(s => s.parentCategory === filterValue);
    } else if (filterType === 'subcategory') {
      if (statusBox) statusBox.style.display = 'block';
      if (statusText) statusText.textContent = `عرض فروع الفرع: ${filterValue}`;
      filtered = window._ap_subcategories.filter(s => s.parentSubcategory === filterValue);
    } else if (filterType === 'selected_branch') {
      if (statusBox) statusBox.style.display = 'block';
      if (statusText) statusText.textContent = `إدارة الفرع: ${filterValue}`;

      // Show the branch itself first
      const branchItself = window._ap_subcategories.find(s => s.name === filterValue);
      if (branchItself) filtered.push(branchItself);

      // Then show children
      const children = window._ap_subcategories.filter(s => s.parentSubcategory === filterValue);
      filtered = filtered.concat(children);
    } else if (filterType === 'exact') {
      if (statusBox) statusBox.style.display = 'block';
      if (statusText) statusText.textContent = `عرض بيانات الفرع: ${filterValue}`;
      filtered = window._ap_subcategories.filter(s => s.name === filterValue);
    }

    filtered.forEach((s) => {
      const idx = window._ap_subcategories.indexOf(s);
      const isSubBranch = !!s.parentSubcategory;
      const div = document.createElement('div');
      div.className = 'sub-row';
      div.style.background = 'rgba(255,255,255,0.02)';
      div.style.border = '1px solid var(--border-glass)';
      div.style.borderRadius = '15px';
      div.style.padding = '15px';
      div.style.display = 'flex';
      div.style.flexDirection = 'column';
      div.style.alignItems = 'flex-start';
      if (isSubBranch) {
        div.style.marginRight = '25px';
        div.style.borderRight = '3px solid var(--secondary)';
      }

      const parentInfo = s.parentSubcategory ? `<i class="fas fa-reply fa-rotate-180" style="margin-left:3px; opacity:0.5; font-size:0.7rem;"></i> ${s.parentSubcategory}` : `<i class="fas fa-folder" style="margin-left:3px; opacity:0.5; font-size:0.7rem;"></i> ${s.parentCategory}`;
      div.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:flex-start; width:100%;">
            <div style="flex:1">
                <div style="font-size:0.65rem; color:var(--text-muted); font-weight:700; margin-bottom:5px; text-align:left; display:flex; align-items:center; gap:5px; flex-direction:row-reverse;">
                   ${parentInfo}
                </div>
                <input data-idx="${idx}" class="input ap-sub-name-inline" value="${s.name}" style="width:100%; border:none; background:transparent; font-weight:900; font-size:1.2rem; padding:0; text-align:right;">
            </div>
           
        </div>
        
         <div class="color-picker-wrap" style="width:45px; gap:10px; margin-top:15px; padding-top:12px; height:45px;">
                <input data-idx="${idx}" type="color" class="ap-sub-color-inline" value="${s.color || '#0ea5e9'}">
            </div>
        <div style="display:flex; gap:10px; margin-top:10px; width:100%;   ">
            <button data-idx="${idx}" class="btn secondary ap-sub-edit" title="تعديل" style="padding:0; width:45px; height:40px; border-radius:12px; font-size:1rem; background:rgba(255,255,255,0.05);"><i class="fas fa-edit"></i></button>
            <button data-idx="${idx}" class="btn danger ap-sub-delete" title="حذف" style="padding:0; width:45px; height:40px; border-radius:12px; font-size:1rem; background:rgba(244,63,94,0.1);"><i class="fas fa-trash-alt"></i></button>
        </div>
     
      `;
      wrap.appendChild(div);
    });

    // Inline Branch Edits
    wrap.querySelectorAll('.ap-sub-name-inline').forEach(input => {
      input.onchange = async (e) => {
        const idx = e.target.dataset.idx;
        const sub = window._ap_subcategories[idx];
        const oldName = sub.name;
        const newName = e.target.value.trim();
        if (!newName || newName === oldName) return;

        await trackAction(async () => {
          sub.name = newName;
          window._ap_products.forEach(p => {
            if (p.category === sub.parentCategory && p.subcategory === oldName) p.subcategory = newName;
            if (p.category === sub.parentCategory && p.subSubcategory === oldName) p.subSubcategory = newName;
          });
          window._ap_subcategories.forEach(s => {
            if (s.parentCategory === sub.parentCategory && s.parentSubcategory === oldName) s.parentSubcategory = newName;
          });
          await persistSubcategories(); await persistProducts();
          showPremiumAlert('تم تحديث الفرع بنجاح');
        });
      };
    });
    wrap.querySelectorAll('.ap-sub-color-inline').forEach(input => {
      input.onchange = async (e) => {
        const idx = e.target.dataset.idx;
        const sub = window._ap_subcategories[idx];
        sub.color = e.target.value;
        await trackAction(async () => { await persistSubcategories(); });

        // Re-render current view
        const currentSubFilter = qs('ap_subcategorySearchSelect').value;
        const currentCatFilter = qs('ap_categorySearchSelect').value;
        if (currentSubFilter) renderSubcategoryList(currentSubFilter, 'subcategory');
        else if (currentCatFilter) renderSubcategoryList(currentCatFilter, 'category');
      };
    });
  }

  function normalizeProductSearchText(value) {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f\u064b-\u065f\u0670\u06d6-\u06ed]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .toLocaleLowerCase('ar')
      .trim();
  }

  function renderProductsMatchingQuery(query) {
    const normalizedQuery = normalizeProductSearchText(query);
    if (!normalizedQuery) {
      renderProductList(null);
      return;
    }

    const filtered = window._ap_products.filter(product => [
      product.name,
      product.barcode,
      product.activeIngredient,
      product.strength,
      product.category,
      product.subcategory,
      product.subSubcategory
    ].some(value => normalizeProductSearchText(value).includes(normalizedQuery)));
    renderProductList(filtered);
  }

  function renderProductList(list = null) {
    const wrap = qs('ap_productList'); if (!wrap) return;
    const placeholder = qs('ap_listPlaceholder');

    if (!Array.isArray(list) || list.length === 0) {
      wrap.innerHTML = '';
      if (placeholder) {
        wrap.appendChild(placeholder);
        placeholder.style.display = 'block';
      }
      return;
    }

    if (placeholder) placeholder.style.display = 'none';
    wrap.innerHTML = '';

    list.forEach((p) => {
      const actualIdx = window._ap_products.indexOf(p);
      const card = document.createElement('div');
      card.className = 'product-card';

      const pricesHtml = p.prices.map(pr => `
        <div style="background:rgba(255,255,255,0.04); border:1px solid var(--border-glass); padding:5px 8px; border-radius:8px; display:flex; align-items:center; gap:8px;">
            <span style="font-weight:900; color:var(--accent); font-size:0.95rem;">${pr.price}</span>
            <span style="font-size:0.65rem; color:var(--text-muted); font-weight:700;">${pr.label || 'أساسي'}</span>
        </div>
      `).join('');

      card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:10px;">
            <div style="display:flex; gap:10px; align-items:center;">
                <div style="width:10px; height:35px; background:${p.color}; border-radius:4px;"></div>
                <div>
                    <h4 style="margin:0; font-size:1rem;">${p.name}</h4>
                    <div style="font-size:0.7rem; color:var(--text-muted); font-weight:700;">
                        ${p.category} ${p.subcategory ? ' » ' + p.subcategory : ''}
                    </div>
                </div>
            </div>
            ${p.isRaw ? `<span class="badge badge-success" style="font-size:0.6rem; padding:2px 6px;">خامة</span>` : ''}
        </div>

        <div style="display:flex; flex-wrap:wrap; gap:5px; margin:8px 0;">
            ${pricesHtml}
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; padding-top:10px; border-top:1px solid var(--border-glass);">
            <div style="display:flex; align-items:center; gap:8px;">
                <div class="color-picker-wrap">
                    <input data-idx="${actualIdx}" type="color" class="ap-prod-color-inline" value="${p.color}">
                </div>
                <div style="font-size:0.75rem; font-weight:800; color:var(--text-muted);">
                    المخزون: <span style="color:var(--text-main);">${parseFloat((p.stockQuantity || 0).toFixed(3))}</span>
                </div>
            </div>
            <div style="display:flex; gap:6px;">
                <button data-idx="${actualIdx}" class="btn secondary ap-prod-edit" style="width:34px; height:34px; border-radius:8px; padding:0; font-size:0.8rem;"><i class="fas fa-pencil-alt"></i></button>
                <button data-idx="${actualIdx}" class="btn danger ap-prod-delete" style="width:34px; height:34px; border-radius:8px; padding:0; font-size:0.8rem;"><i class="fas fa-trash-alt"></i></button>
            </div>
        </div>
      `;
      wrap.appendChild(card);
    });

    // Inline Product Edits
    wrap.querySelectorAll('.ap-prod-name-inline').forEach(input => {
      input.onchange = async (e) => {
        const idx = e.target.dataset.idx;
        const newName = e.target.value.trim();
        if (!newName) return;
        await trackAction(async () => {
          window._ap_products[idx].name = newName;
          await persistProducts();
        });
        showPremiumAlert('تم تحديث اسم المنتج');
      };
    });
    wrap.querySelectorAll('.ap-prod-color-inline').forEach(input => {
      input.onchange = async (e) => {
        const idx = e.target.dataset.idx;
        window._ap_products[idx].color = e.target.value;
        await trackAction(async () => { await persistProducts(); });
      };
    });
  }

  // --- Premium Edit Modals ---

  function openEditCategoryModal(idx) {
    const c = window._ap_categories[idx];
    const oldName = c.name;
    const content = `
      <div style="display:flex; flex-direction:column; gap:25px; text-align:right; padding:10px;">
        <div class="form-group">
          <label style="color:var(--text-muted); font-weight:800; font-size:0.9rem; margin-bottom:12px;">اسم القسم الجديد</label>
          <input id="editCatName" value="${c.name}" style="background:rgba(0,0,0,0.3); border-radius:16px;">
        </div>
        <div class="form-group">
          <label style="color:var(--text-muted); font-weight:800; font-size:0.9rem; margin-bottom:12px;">اختر لوناً مميزاً</label>
          <div class="color-picker-wrap">
            <input id="editCatColor" type="color" value="${c.color}">
          </div>
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:15px; margin-top:15px;">
          <button id="saveEditCat" class="btn btn-primary" style="height:55px;"><i class="fas fa-check"></i> حفظ</button>
          <button id="cancelEditCat" class="btn btn-secondary" style="height:55px;">إلغاء</button>
        </div>
      </div>
    `;
    const modal = createModal('✏️ تعديل القسم', content, true);
    document.body.appendChild(modal);

    qs('saveEditCat').onclick = async () => {
      const newName = qs('editCatName').value.trim();
      const newColor = qs('editCatColor').value;
      if (!newName) return showPremiumAlert('يرجى إدخال اسم القسم', 'error');

      await trackAction(async () => {
        if (newName !== oldName) {
          window._ap_subcategories.forEach(s => { if (s.parentCategory === oldName) s.parentCategory = newName; });
          window._ap_products.forEach(p => { if (p.category === oldName) p.category = newName; });
        }
        c.name = newName;
        c.color = newColor;
        await persistCategories();
        await persistSubcategories();
        await persistProducts();
      });

      // Update dropdown selection to match new name
      if (qs('ap_categorySearchSelect')) qs('ap_categorySearchSelect').value = newName;

      renderCategoryList(newName);
      renderSubcategoryList(newName, 'category');

      const filteredProds = window._ap_products.filter(p => p.category === newName);
      renderProductList(filteredProds);

      modal.remove();
      showPremiumAlert('تم تحديث القسم بنجاح', 'success');
    };
    qs('cancelEditCat').onclick = () => modal.remove();

    // Custom Picker Hook
    const colorWrap = modal.querySelector('.color-picker-wrap');
    const colorInput = qs('editCatColor');
    if (colorWrap && colorInput) {
      colorInput.style.pointerEvents = 'none';
      colorWrap.onclick = () => {
        openCustomColorPicker(colorInput.value, (newColor) => {
          colorInput.value = newColor;
        });
      };
    }
  }

  function openEditSubcategoryModal(idx) {
    const sub = window._ap_subcategories[idx];
    const oldName = sub.name;
    const catOptions = window._ap_categories.map(c => `<option value="${c.name}" ${c.name === sub.parentCategory ? 'selected' : ''}>${c.name}</option>`).join('');

    const content = `
      <div style="display:flex; flex-direction:column; gap:22px; text-align:right; padding:10px;">
        <div class="form-group">
          <label style="color:var(--text-muted); font-weight:800; font-size:0.9rem; margin-bottom:10px;">القسم الأساسي</label>
          <select id="editSubParent" style="background:rgba(0,0,0,0.3); border-radius:16px;">${catOptions}</select>
        </div>
        <div class="form-group">
          <label style="color:var(--text-muted); font-weight:800; font-size:0.9rem; margin-bottom:10px;">اسم الفرع</label>
          <input id="editSubName" value="${sub.name}" style="background:rgba(0,0,0,0.3); border-radius:16px;">
        </div>
        <div class="form-group">
          <label style="color:var(--text-muted); font-weight:800; font-size:0.9rem; margin-bottom:10px;">لون الفرع</label>
          <div class="color-picker-wrap">
            <input id="editSubColor" type="color" value="${sub.color || '#0ea5e9'}">
          </div>
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:15px; margin-top:10px;">
          <button id="saveEditSub" class="btn btn-primary" style="height:55px;"><i class="fas fa-save"></i> حفظ</button>
          <button id="cancelEditSub" class="btn btn-secondary" style="height:55px;">إلغاء</button>
        </div>
      </div>
    `;
    const modal = createModal('✏️ تعديل الفرع', content, true);
    document.body.appendChild(modal);

    qs('saveEditSub').onclick = async () => {
      const newName = qs('editSubName').value.trim();
      const newParent = qs('editSubParent').value;
      const newColor = qs('editSubColor').value;
      if (!newName) return showPremiumAlert('يرجى إدخال اسم الفرع', 'error');

      await trackAction(async () => {
        if (newName !== oldName || newParent !== sub.parentCategory) {
          window._ap_products.forEach(p => {
            if (p.category === sub.parentCategory && p.subcategory === oldName) {
              p.category = newParent;
              p.subcategory = newName;
            }
          });
        }
        sub.name = newName;
        sub.parentCategory = newParent;
        sub.color = newColor;
        await persistSubcategories();
        await persistProducts();
      });

      // Update search dropdown if relevant
      if (qs('ap_subcategorySearchSelect')) qs('ap_subcategorySearchSelect').value = newName;

      renderSubcategoryList(newName, 'subcategory');

      const prods = window._ap_products.filter(p =>
        (p.category === sub.parentCategory && p.subcategory === newName) ||
        (p.category === sub.parentCategory && p.subSubcategory === newName)
      );
      renderProductList(prods);

      modal.remove();
      showPremiumAlert('تم تحديث الفرع بنجاح', 'success');
    };
    qs('cancelEditSub').onclick = () => modal.remove();

    // Custom Picker Hook
    const colorWrap = modal.querySelector('.color-picker-wrap');
    const colorInput = qs('editSubColor');
    if (colorWrap && colorInput) {
      colorInput.style.pointerEvents = 'none';
      colorWrap.onclick = () => {
        openCustomColorPicker(colorInput.value, (newColor) => {
          colorInput.value = newColor;
        });
      };
    }
  }

  function openEditProductModal(idx) {
    const p = window._ap_products[idx];
    const catOptions = window._ap_categories.map(c => `<option value="${c.name}" ${c.name === p.category ? 'selected' : ''}>${c.name}</option>`).join('');

    // Function to get subcategory options for edit modal
    const getSubOptions = (cat) => {
      const filtered = window._ap_subcategories.filter(s => s.parentCategory === cat);
      return '<option value="">-- بدون فرع --</option>' +
        filtered.map(s => `<option value="${s.name}" ${s.name === p.subcategory ? 'selected' : ''}>${s.name}</option>`).join('');
    };

    const content = `
      <div style="display:flex; flex-direction:column; gap:20px; text-align:right; padding:10px;">
        <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:10px;">
          <div class="form-group">
            <label>القسم الرئيسي</label>
            <select id="editProdCat" style="background:rgba(0,0,0,0.3); border-radius:14px;">${catOptions}</select>
          </div>
          <div class="form-group">
            <label>الفرع</label>
            <select id="editProdSub" style="background:rgba(0,0,0,0.3); border-radius:14px;">${getSubOptions(p.category)}</select>
          </div>
          <div class="form-group">
            <label>الفرع الفرعي</label>
            <select id="editProdSubSub" style="background:rgba(0,0,0,0.3); border-radius:14px;"></select>
          </div>
        </div>
        
        <div class="form-group">
          <label>اسم المنتج</label>
          <input id="editProdName" value="${p.name}" style="background:rgba(0,0,0,0.3); border-radius:14px; font-size:1.1rem; font-weight:900;">
        </div>

        <div style="display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:10px;">
          <div class="form-group"><label>الباركود</label><input id="editProdBarcode" value="${escapeAttributeValue(p.barcode)}"></div>
          <div class="form-group"><label>المادة الفعالة</label><input id="editProdActiveIngredient" value="${escapeAttributeValue(p.activeIngredient)}"></div>
          <div class="form-group"><label>التركيز</label><input id="editProdStrength" value="${escapeAttributeValue(p.strength)}"></div>
          <div class="form-group"><label>الشكل الدوائي</label><input id="editProdDosageForm" value="${escapeAttributeValue(p.dosageForm)}"></div>
          <div class="form-group"><label>وحدة البيع</label><input id="editProdUnit" value="${escapeAttributeValue(p.unit)}"></div>
          <label style="display:flex; align-items:center; gap:8px;"><input id="editProdRequiresPrescription" type="checkbox" ${p.requiresPrescription ? 'checked' : ''}> يتطلب وصفة طبية</label>
        </div>

        <div class="form-group">
          <label style="color:var(--accent);"><i class="fas fa-coins"></i> الأسعار والخيارات</label>
          <div id="editPriceContainer" style="display:flex; flex-direction:column; gap:10px; background:rgba(255,255,255,0.02); padding:15px; border-radius:18px; border:1px solid var(--border-glass);"></div>
          <button id="addPriceEdit" class="btn btn-secondary" style="margin-top:12px; width:100%; height:45px; font-size:0.85rem;"><i class="fas fa-plus"></i> إضافة خيار سعر إضافي</button>
        </div>

        <div style="display:grid; grid-template-columns:1fr 1fr; gap:15px;">
          <div class="form-group">
            <label>رصيد المخزون الحالي</label>
            <input id="editProdStock" type="number" step="0.001" value="${p.stockQuantity || 0}" style="background:rgba(0,0,0,0.3); border-radius:14px;">
          </div>
          <div class="form-group">
            <label>لون المنتج</label>
            <div class="color-picker-wrap">
                  <input id="editProdColor" type="color" value="${p.color}">
            </div>
          </div>
        </div>

        <div class="form-group" style="padding:14px; border:1px solid var(--border-glass); border-radius:12px;">
          <label style="display:block; margin-bottom:10px;"><i class="fas fa-calendar-xmark"></i> التشغيلات وتواريخ الصلاحية</label>
          <div id="editProductBatchExpiryRows" style="display:grid; gap:10px;"></div>
        </div>

        <div style="display: flex; gap: 15px; align-items: center; background: rgba(16, 185, 129, 0.05); padding: 15px; border-radius: 18px; border: 1px solid rgba(16, 185, 129, 0.1); margin-bottom: 15px;">
            <input id="editProdIsRaw" type="checkbox" ${p.isRaw ? 'checked' : ''} style="width: 22px; height: 22px;">
            <label for="editProdIsRaw" style="font-weight: 800; color: var(--success); cursor: pointer; margin-bottom:0;">صنف خام / مادة أولية</label>
        </div>

        <div id="editRecipeSection" style="padding:15px; background:rgba(129,140,248,0.05); border:1px dashed var(--accent-primary); border-radius:12px; margin-bottom: 20px;">
           <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
               <label style="font-weight:700; color:var(--accent-primary); font-size:0.95em;"><i class="fas fa-utensils"></i> مكونات المنتج (Recipe):</label>
               <button type="button" id="editRecipeBtn" class="btn secondary" style="padding: 4px 10px; font-size: 0.8rem;">إدارة المكونات</button>
           </div>
           <div id="editRecipeSummary" style="font-size: 0.8em; color: rgba(255,255,255,0.5); min-height: 15px;"></div>
        </div>

        <div style="margin-bottom: 20px; border: 1px solid rgba(255,255,255,0.3); padding: 15px; border-radius: 12px;">
          <label style="font-weight: 800; display: block; margin-bottom: 10px;">
            <i class="fas fa-print"></i> تحديد برنترات الطباعة (يجب اختيار برنتر واحد على الأقل) <span>*</span>
          </label>
          <div id="editPrinterLocationsContainer" style="display: flex; flex-wrap: wrap; gap: 10px; padding: 5px;">
          </div>
        </div>

        <div style="display:grid; grid-template-columns:1fr 1fr; gap:15px;">
          <button type="button" id="saveEditProd" class="btn btn-primary" style="height:55px;"><i class="fas fa-rotate"></i> تحديث الصنف</button>
          <button type="button" id="cancelEditProd" class="btn btn-secondary" style="height:55px;">إلغاء</button>
        </div>
      </div>
    `;
    const modal = createModal(`✏️ تعديل المنتج: <span style="color: #ffeb3b;">${p.name}</span>`, content, true);
    document.body.appendChild(modal);

    const editPriceContainer = qs('editPriceContainer');
    p.prices.forEach(pr => addPriceRow(editPriceContainer, pr.price, pr.label, pr.stockQuantity));

    const batchExpiryRows = [];
    const addBatchExpiryRow = (batch, scope, label, batchIndex, priceLabel = '') => {
      batchExpiryRows.push(`
        <div class="edit-product-batch-row" data-batch-scope="${scope}" data-batch-index="${batchIndex}" data-price-label="${escapeAttributeValue(priceLabel)}" data-batch-quantity="${Number(batch.quantity) || 0}" style="display:grid; grid-template-columns:minmax(120px, 1fr) minmax(150px, 1fr); gap:8px; align-items:end;">
          <label style="font-size:0.82rem;">${escapeAttributeValue(label)}<input class="edit-batch-number" value="${escapeAttributeValue(batch.batchNumber || '')}" placeholder="رقم التشغيلة" autocomplete="off"></label>
          <label style="font-size:0.82rem;">الصلاحية<input class="edit-batch-expiry" type="date" value="${escapeAttributeValue(batch.expiryDate || '')}"></label>
        </div>
      `);
    };
    const hasSplitPrices = p.prices.some(price => price.label);
    const hasVariantBatches = p.prices.some(price => Array.isArray(price.batches));
    if (Array.isArray(p.batches)) {
      p.batches.forEach((batch, batchIndex) => {
        addBatchExpiryRow(batch, 'product', `الكمية ${Number(batch.quantity) || 0}`, batchIndex);
      });
    } else if (!hasSplitPrices && !hasVariantBatches && Number(p.stockQuantity) > 0) {
      addBatchExpiryRow({ batchNumber: '', expiryDate: '', quantity: p.stockQuantity }, 'legacy-product', `الرصيد الحالي ${Number(p.stockQuantity) || 0}`, -1);
    }
    p.prices.forEach((price, priceIndex) => {
      if (Array.isArray(price.batches)) {
        price.batches.forEach((batch, batchIndex) => {
          addBatchExpiryRow(batch, 'variant', `${price.label || 'العبوة'} - الكمية ${Number(batch.quantity) || 0}`, batchIndex, price.label || '');
        });
      } else if (hasSplitPrices && Number(price.stockQuantity) > 0) {
        addBatchExpiryRow({ batchNumber: '', expiryDate: '', quantity: price.stockQuantity }, 'legacy-variant', `${price.label || 'العبوة'} - الرصيد ${Number(price.stockQuantity) || 0}`, -1, price.label || '');
      }
    });
    const batchExpiryContainer = qs('editProductBatchExpiryRows');
    batchExpiryContainer.innerHTML = batchExpiryRows.length
      ? batchExpiryRows.join('')
      : '<div style="color:var(--text-muted); font-size:0.85rem;">لا توجد دفعات مسجلة لهذا الصنف.</div>';

    qs('addPriceEdit').onclick = () => addPriceRow(editPriceContainer);

    const getSubSubOptions = (cat, sub) => {
      const filtered = window._ap_subcategories.filter(s => s.parentCategory === cat && s.parentSubcategory === sub);
      return '<option value="">-- بدون --</option>' +
        filtered.map(s => `<option value="${s.name}" ${s.name === p.subSubcategory ? 'selected' : ''}>${s.name}</option>`).join('');
    };

    qs('editProdSubSub').innerHTML = getSubSubOptions(p.category, p.subcategory);

    qs('editProdCat').onchange = (e) => {
      qs('editProdSub').innerHTML = getSubOptions(e.target.value);
      qs('editProdSubSub').innerHTML = '<option value="">-- اختر الفرع أولاً --</option>';
    };

    qs('editProdSub').onchange = (e) => {
      qs('editProdSubSub').innerHTML = getSubSubOptions(qs('editProdCat').value, e.target.value);
    };

    // Recipe logic for Edit Modal
    let tempEditRecipe = p.recipe ? JSON.parse(JSON.stringify(p.recipe)) : [];
    updateRecipeSummary(tempEditRecipe, 'editRecipeSummary');

    qs('editRecipeBtn').onclick = () => {
      openRecipeModal(tempEditRecipe, (newRecipe) => {
        tempEditRecipe = newRecipe;
        updateRecipeSummary(tempEditRecipe, 'editRecipeSummary');
      });
    };

    // Populate printer locations in edit modal
    (function populateEditPrinters() {
      const editPrinterContainer = modal.querySelector('#editPrinterLocationsContainer');
      if (!editPrinterContainer) return;
      let printerLocations = [];
      try {
        const stored = localStorage.getItem('printerLocations');
        if (stored) printerLocations = JSON.parse(stored);
      } catch (e) {}
      if (!Array.isArray(printerLocations) || printerLocations.length === 0) {
        printerLocations = ['المطبخ', 'المشروبات', 'الكاشير'];
      }
      const escHtml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      const currentPrinters = Array.isArray(p.printerLocations) ? p.printerLocations : [];
      editPrinterContainer.innerHTML = printerLocations.map(loc => {
        const isObj = loc && typeof loc === 'object';
        const locId = isObj ? (loc.id || loc.alias || loc.printer) : loc;
        const locName = isObj ? (loc.alias || loc.printer || loc.id) : loc;
        const isChecked = currentPrinters.includes(locId) || (isObj && (currentPrinters.includes(loc.alias) || currentPrinters.includes(loc.printer))) ? 'checked' : '';
        return `<label class="custom-checkbox" style="padding:6px 12px; font-size:0.85rem; border-radius:8px; margin:0; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.2);">
          <input type="checkbox" class="edit-printer-checkbox" value="${escHtml(locId)}" ${isChecked} style="width:16px;height:16px;cursor:pointer;">
          <span style="font-weight:700;"><i class="fas fa-print" style="margin-left:5px;color:var(--primary);"></i> ${escHtml(locName)}</span>
        </label>`;
      }).join('');
    })();

    qs('saveEditProd').onclick = async () => {
      const originalName = p.name;
      const name = qs('editProdName').value.trim();
      const barcode = normalizeBarcode(qs('editProdBarcode').value);
      const newPrices = collectPricesFromContainer(editPriceContainer);
      const batchExpiryUpdates = Array.from(modal.querySelectorAll('.edit-product-batch-row')).map(row => ({
        scope: row.dataset.batchScope,
        batchIndex: Number(row.dataset.batchIndex),
        priceLabel: row.dataset.priceLabel || '',
        batchNumber: row.querySelector('.edit-batch-number').value.trim(),
        expiryDate: row.querySelector('.edit-batch-expiry').value,
        quantity: Number(row.dataset.batchQuantity) || 0
      }));

      if (isInventoryControlEnabled()) {
        for (const batch of batchExpiryUpdates) {
          if (batch.quantity > 0 && (!batch.batchNumber || !batch.expiryDate)) {
            return showPremiumAlert('أدخل رقم التشغيلة وتاريخ صلاحية مستقبلي للدفعة.', 'error');
          }
          if (batch.expiryDate) {
            const expiryStatus = getExpiryStatus(batch.expiryDate);
            if (expiryStatus.state === 'expired' || expiryStatus.state === 'invalid') {
              return showPremiumAlert('تعذر حفظ المنتج: هناك دفعة بتاريخ صلاحية منتهي أو غير صحيح.', 'error');
            }
            if (expiryStatus.state === 'warning') {
              showPremiumAlert(`تنبيه صلاحية: يبقى على انتهاء الدفعة ${expiryStatus.days} يومًا.`, 'warning');
            }
          }
        }
      }

      if (batchExpiryUpdates.some(batch =>
        (batch.scope === 'legacy-product' || batch.scope === 'legacy-variant') &&
        Boolean(batch.batchNumber) !== Boolean(batch.expiryDate)
      )) {
        return showPremiumAlert('أدخل رقم التشغيلة وتاريخ الصلاحية معًا لتحويل الرصيد السابق إلى دفعة.', 'error');
      }

      const editInitialStock = Number(qs('editProdStock').value) || 0;
      const totalEditQty = newPrices.reduce((sum, pr) => sum + (Number(pr.stockQuantity) || 0), 0);
      const hasTrackedVariantBatches = Array.isArray(p.prices) && p.prices.some(price => Array.isArray(price.batches));
      const trackedBatchQty = Array.isArray(p.batches)
        ? p.batches.reduce((sum, batch) => sum + (Number(batch.quantity) || 0), 0)
        : (hasTrackedVariantBatches
          ? p.prices.reduce((sum, price) => sum + (Array.isArray(price.batches)
            ? price.batches.reduce((batchSum, batch) => batchSum + (Number(batch.quantity) || 0), 0)
            : 0), 0)
          : null);

      if (trackedBatchQty !== null && Math.abs(trackedBatchQty - editInitialStock) > 0.001) {
        return showPremiumAlert('يتم تعديل رصيد هذا الدواء من شاشة الدفعات حتى تبقى الكميات والصلاحية متطابقة.', 'error');
      }

      // Only validate sub-types total if sub-types actually have quantities assigned
      if (editInitialStock > 0 && totalEditQty > 0 && totalEditQty !== editInitialStock) {
        return showPremiumAlert(`⚠️ إجمالي كميات الأنواع (${totalEditQty}) يجب أن يساوي رصيد المخزون (${editInitialStock})`, 'error');
      }

      if (!name || newPrices.length === 0) return showPremiumAlert('يرجى إدخال اسم المنتج وسعر واحد على الأقل', 'error');
      const currentBarcode = normalizeBarcode(p.barcode);
      if (barcode && barcode !== currentBarcode && window._ap_products.some(product => product !== p && normalizeBarcode(product.barcode) === barcode)) {
        return showPremiumAlert('هذا الباركود مسجل بالفعل لصنف آخر.', 'error');
      }

      // جلب البرنترات المحددة في modal التعديل
      let selectedEditPrinters = Array.from(modal.querySelectorAll('.edit-printer-checkbox:checked')).map(cb => cb.value);
      if (selectedEditPrinters.length === 0) {
        // Fallback to product existing printers or default printer so saving is never blocked unnecessarily
        selectedEditPrinters = (Array.isArray(p.printerLocations) && p.printerLocations.length > 0) ? p.printerLocations : ['المطبخ'];
      }

      let syncError = null;
      try {
        await trackAction(async () => {
          p.name = name;
          p.category = qs('editProdCat').value;
          p.subcategory = qs('editProdSub').value;
          p.subSubcategory = qs('editProdSubSub').value;
          const existingPrices = Array.isArray(p.prices) ? p.prices : [];
          p.prices = newPrices.map(price => {
            const existingPrice = existingPrices.find(item => (item.label || '') === (price.label || ''));
            return existingPrice && Array.isArray(existingPrice.batches)
              ? {
                ...price,
                batches: existingPrice.batches,
                stockQuantity: existingPrice.batches.reduce((sum, batch) => sum + (Number(batch.quantity) || 0), 0)
              }
              : price;
          });
          batchExpiryUpdates.forEach(batchUpdate => {
            if (batchUpdate.scope === 'legacy-product') {
              if (batchUpdate.batchNumber && batchUpdate.expiryDate) {
                p.batches = [{
                  batchNumber: batchUpdate.batchNumber,
                  expiryDate: batchUpdate.expiryDate,
                  quantity: batchUpdate.quantity,
                  purchasePrice: 0,
                  receivedAt: new Date().toISOString()
                }];
              }
              return;
            }

            const target = batchUpdate.scope === 'product'
              ? p
              : p.prices.find(price => (price.label || '') === batchUpdate.priceLabel);
            if (!target || !Array.isArray(target.batches) || !target.batches[batchUpdate.batchIndex]) return;
            target.batches[batchUpdate.batchIndex].batchNumber = batchUpdate.batchNumber;
            target.batches[batchUpdate.batchIndex].expiryDate = batchUpdate.expiryDate;
          });
          batchExpiryUpdates.filter(batch => batch.scope === 'legacy-variant' && batch.batchNumber && batch.expiryDate)
            .forEach(batchUpdate => {
              const target = p.prices.find(price => (price.label || '') === batchUpdate.priceLabel);
              if (!target) return;
              target.batches = [{
                batchNumber: batchUpdate.batchNumber,
                expiryDate: batchUpdate.expiryDate,
                quantity: batchUpdate.quantity,
                purchasePrice: 0,
                receivedAt: new Date().toISOString()
              }];
              target.stockQuantity = batchUpdate.quantity;
            });
          p.barcode = barcode;
          p.activeIngredient = qs('editProdActiveIngredient').value.trim();
          p.strength = qs('editProdStrength').value.trim();
          p.dosageForm = qs('editProdDosageForm').value.trim();
          p.unit = qs('editProdUnit').value.trim();
          p.requiresPrescription = qs('editProdRequiresPrescription').checked;
          p.stockQuantity = trackedBatchQty !== null ? trackedBatchQty : (Number(qs('editProdStock').value) || 0);
          p.color = qs('editProdColor').value;
          p.isRaw = qs('editProdIsRaw').checked;
          p.recipe = tempEditRecipe;
          p.printerLocations = selectedEditPrinters;
          await persistProducts();
        });
      } catch (error) {
        console.error('تعذر مزامنة تعديل المنتج:', error);
        syncError = error;

        let localProduct = null;
        try {
          const savedProducts = JSON.parse(localStorage.getItem('products') || '[]');
          localProduct = savedProducts.find(product =>
            p.id !== undefined && p.id !== null
              ? product.id === p.id
              : product.name === p.name || product.name === originalName
          );
        } catch (readError) {
          console.error('تعذر التحقق من الحفظ المحلي للمنتج:', readError);
        }

        const wasSavedLocally = localProduct &&
          localProduct.name === p.name &&
          localProduct.barcode === p.barcode &&
          localProduct.activeIngredient === p.activeIngredient &&
          localProduct.strength === p.strength &&
          localProduct.dosageForm === p.dosageForm &&
          localProduct.unit === p.unit &&
          localProduct.requiresPrescription === p.requiresPrescription &&
          JSON.stringify(localProduct.prices || []) === JSON.stringify(p.prices || []);
        if (!wasSavedLocally) {
          return showPremiumAlert(`تعذر حفظ تعديل المنتج: ${error.message || 'خطأ غير معروف'}`, 'error');
        }
      }

      // Re-render product list with search or current filters
      const q = qs('searchInput').value.toLowerCase().trim();
      if (q) {
        qs('searchInput').oninput();
      } else {
        const subName = qs('ap_subcategorySearchSelect').value;
        if (subName) {
          qs('ap_subcategorySearchSelect').onchange();
        } else {
          const catName = qs('ap_categorySearchSelect').value;
          if (catName) qs('ap_categorySearchSelect').onchange();
          else renderProductList(window._ap_products);
        }
      }

      modal.remove();
      if (syncError) {
        showPremiumAlert(`تم حفظ التعديل على هذا الجهاز، لكن تعذرت مزامنته مع الخادم: ${syncError.message || 'تحقق من اتصال النظام'}`, 'warning');
      } else {
        showPremiumAlert('تم تحديث المنتج بنجاح', 'success');
      }
    };
    qs('cancelEditProd').onclick = () => modal.remove();

    // Custom Picker Hook
    const colorWrap = modal.querySelector('.color-picker-wrap');
    const colorInput = qs('editProdColor');
    if (colorWrap && colorInput) {
      colorInput.style.pointerEvents = 'none';
      colorWrap.onclick = () => {
        openCustomColorPicker(colorInput.value, (newColor) => {
          colorInput.value = newColor;
        });
      };
    }
  }

  function updateCategorySelects() {
    const prodCatSel = qs('ap_productCategorySelect');
    const subCatParentCatSel = qs('ap_subParentCategorySelect');
    const catSearchSel = qs('ap_categorySearchSelect');

    const options = window._ap_categories.map(c => `<option value="${c.name}">${c.name}</option>`).join('');

    if (prodCatSel) {
      const currentVal = prodCatSel.value;
      prodCatSel.innerHTML = '<option value="">-- اختر القسم الأساسي --</option>' + options;
      if (currentVal) prodCatSel.value = currentVal;
    }

    if (subCatParentCatSel) {
      const currentVal = subCatParentCatSel.value;
      subCatParentCatSel.innerHTML = '<option value="">-- اختر القسم الرئيسي --</option>' + options;
      if (currentVal) subCatParentCatSel.value = currentVal;
    }

    if (catSearchSel) {
      const currentVal = catSearchSel.value;
      catSearchSel.innerHTML = '<option value="">-- اختر قسماً للعرض أو التعديل --</option>' + options;
      if (currentVal) catSearchSel.value = currentVal;
    }

    const quickRawSel = qs('ap_quickRawSelect');
    if (quickRawSel) {
      const currentVal = quickRawSel.value;
      const rawOptions = window._ap_products.map(p => `<option value="${p.name}">${p.isRaw ? '[خامة] ' : ''}${p.name}</option>`).join('');
      quickRawSel.innerHTML = '<option value="">-- لا يوجد ارتباط (خصم من الصنف نفسه) --</option>' + rawOptions;
      if (currentVal) quickRawSel.value = currentVal;
    }
  }

  window.updateSubParentBranchDropdown = function () {
    const categorySelect = qs('ap_subParentCategorySelect');
    const branchSel = qs('ap_subParentBranchSelect');
    if (!categorySelect || !branchSel) return;
    const catName = categorySelect.value;

    if (!catName) {
      branchSel.innerHTML = '<option value="">-- اختر القسم أولاً --</option>';
      return;
    }

    const filtered = window._ap_subcategories.filter(s => s.parentCategory === catName && !s.parentSubcategory);
    branchSel.innerHTML = '<option value="">-- فرع رئيسي (بدون أب) --</option>' +
      filtered.map(s => `<option value="${s.name}">${s.name}</option>`).join('');
  };

  window.updateSubcategoryDropdown = function (isForSearch = false) {
    const categorySelect = qs(isForSearch ? 'ap_categorySearchSelect' : 'ap_productCategorySelect');
    if (!categorySelect) return;
    const catName = categorySelect.value;
    const subSel = qs('ap_productSubcategorySelect');
    const subSubSel = qs('ap_productSubSubcategorySelect');
    const subSearchSel = qs('ap_subcategorySearchSelect');

    const filteredSubs = window._ap_subcategories.filter(s => s.parentCategory === catName && !s.parentSubcategory);

    if (!isForSearch && subSel) {
      subSel.innerHTML = '<option value="">-- بدون فرع --</option>' +
        filteredSubs.map(s => `<option value="${s.name}">${s.name}</option>`).join('');
    }

    if (!isForSearch && subSubSel) {
      subSubSel.innerHTML = '<option value="">-- اختر الفرع أولاً --</option>';
    }

    if (subSearchSel) {
      const itemsToUse = catName ? window._ap_subcategories.filter(s => s.parentCategory === catName) : window._ap_subcategories;
      subSearchSel.innerHTML = '<option value="">-- اختر فرعاً للعرض أو التعديل --</option>' +
        itemsToUse.map(s => `<option value="${s.name}">${s.name}</option>`).join('');
    }

    // Auto-trigger list rendering if it's for search
    if (isForSearch) {
      renderCategoryList(catName);
      const filteredProds = catName ? window._ap_products.filter(p => p.category === catName) : window._ap_products;
      renderProductList(filteredProds);
    }
  };

  window.updateSubSubcategoryDropdown = function () {
    const categorySelect = qs('ap_productCategorySelect');
    const subcategorySelect = qs('ap_productSubcategorySelect');
    const subSubSel = qs('ap_productSubSubcategorySelect');
    if (!categorySelect || !subcategorySelect || !subSubSel) return;
    const catName = categorySelect.value;
    const subName = subcategorySelect.value;

    if (!subName) {
      subSubSel.innerHTML = '<option value="">-- اختر الفرع أولاً --</option>';
      return;
    }

    const filtered = window._ap_subcategories.filter(s => s.parentCategory === catName && s.parentSubcategory === subName);
    subSubSel.innerHTML = '<option value="">-- بدون (مباشرة في الفرع) --</option>' +
      filtered.map(s => `<option value="${s.name}">${s.name}</option>`).join('');
  };

  // actions
  async function addCategory(name, color) {
    if (!name) return showPremiumAlert('يرجى إدخال اسم القسم', 'error');
    if (window._ap_categories.find(x => x.name === name)) return showPremiumAlert('هذا القسم موجود بالفعل', 'error');

    await trackAction(async () => {
      window._ap_categories.push({ name, color: color || 'rgba(25, 225, 240, 1)' });
      await persistCategories();
      renderCategoryList(name);
    });
    showPremiumAlert('تم إضافة القسم بنجاح', 'success');
  }

  async function addSubcategory(parentCategory, parentSubcategory, name, color) {
    if (!parentCategory || !name) return showPremiumAlert('يرجى اختيار القسم المباشر واسم الفرع الجديد', 'error');

    if (window._ap_subcategories.find(x => x.name === name && x.parentCategory === parentCategory && x.parentSubcategory === parentSubcategory)) {
      return showPremiumAlert('هذا الفرع موجود مسبقاً في هذا المكان', 'error');
    }

    await trackAction(async () => {
      window._ap_subcategories.push({ parentCategory, parentSubcategory, name, color: color || '#0ea5e9' });
      await persistSubcategories();

      // Auto-refresh the view to show the newly added branch
      if (parentSubcategory) {
        renderSubcategoryList(parentSubcategory, 'subcategory');
      } else {
        renderSubcategoryList(parentCategory, 'category');
      }
    });
    showPremiumAlert('تم إضافة الفرع بنجاح', 'success');
  }

  async function addProduct(category, subcategory, subSubcategory, name, prices, color, initialStock, lowStockThreshold, recipe = [], isRaw = false, medicineDetails = {}) {
    if (!category || !name) return showPremiumAlert('يرجى إكمال جميع بيانات المنتج الأساسية', 'error');

    let addedProduct = null;
    await trackAction(async () => {
      const hasSplitPrices = prices.some(price => price.label);
      const initialBatch = quantity => ({
        batchNumber: medicineDetails.batchNumber || '',
        expiryDate: medicineDetails.expiryDate || '',
        quantity: Number(quantity) || 0,
        purchasePrice: 0,
        receivedAt: new Date().toISOString()
      });
      const storedPrices = hasSplitPrices
        ? prices.map(price => ({ ...price, batches: (Number(price.stockQuantity) || 0) > 0 ? [initialBatch(price.stockQuantity)] : [] }))
        : prices;
      const p = {
        id: `p-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        category,
        subcategory: subcategory || '',
        subSubcategory: subSubcategory || '',
        name,
        prices: storedPrices,
        color: color || '#764ba2',
        stockQuantity: Number(initialStock) || 0,
        lowStockThreshold: Number(lowStockThreshold) || 5,
        isRaw: !!isRaw,
        recipe: recipe || [],
        image: null,
        barcode: normalizeBarcode(medicineDetails.barcode),
        activeIngredient: medicineDetails.activeIngredient || '',
        strength: medicineDetails.strength || '',
        dosageForm: medicineDetails.dosageForm || '',
        unit: medicineDetails.unit || '',
        requiresPrescription: medicineDetails.requiresPrescription === true,
        batches: hasSplitPrices
          ? undefined
          : (Number(initialStock) > 0 ? [initialBatch(initialStock)] : [])
      };
      addedProduct = p;
      window._ap_products.push(p);
      try {
        await persistProducts();
      } catch (error) {
        window._ap_products.pop();
        window.products = window._ap_products.slice();
        try {
          saveJSON('products', window._ap_products);
        } catch (rollbackError) {
          console.error('تعذر التراجع عن حفظ المنتج محلياً:', rollbackError);
        }
        throw error;
      }
    });
    return addedProduct;
  }

  // event handlers
  function setupHandlers() {
    // Categories
    qs('ap_addCategoryBtn').onclick = async () => {
      const name = qs('ap_newCategoryName').value.trim();
      const color = qs('ap_newCategoryColor').value;
      await addCategory(name, color);
      qs('ap_newCategoryName').value = '';
    };

    qs('ap_categoryList').onclick = (e) => {
      const t = e.target.closest('button');
      const colorInput = e.target.closest('.ap-cat-color-inline');

      if (colorInput) {
        e.preventDefault();
        e.stopPropagation();
        openCustomColorPicker(colorInput.value, (newColor) => {
          colorInput.value = newColor;
          colorInput.dispatchEvent(new Event('change', { bubbles: true }));
        });
        return;
      }

      if (!t) return;
      const idx = t.getAttribute('data-idx');
      if (idx === null) return;

      if (t.classList.contains('ap-cat-select')) {
        const cat = window._ap_categories[idx];
        if (qs('ap_categorySearchSelect')) {
          qs('ap_categorySearchSelect').value = cat.name;
          qs('ap_categorySearchSelect').onchange();
        }
      } else if (t.classList.contains('ap-cat-delete')) {
        const cat = window._ap_categories[idx];
        const name = cat.name;

        // Safety Check: check for branches or products
        const hasBranches = window._ap_subcategories.some(s => s.parentCategory === name);
        const hasProducts = window._ap_products.some(p => p.category === name);

        if (hasBranches || hasProducts) {
          return showPremiumAlert(`❌ لا يمكن حذف القسم [${name}] لأنه يحتوي على (أفرع أو منتجات). يرجى مسح المحتويات أولاً لضمان الأمان.`, 'error');
        }

        showPremiumConfirm('⚠️ تأكيد الحذف', `هل أنت متأكد من حذف القسم [${name}]؟`, async function () {
          await trackAction(async () => {
            window._ap_categories.splice(idx, 1);
            await persistCategories();
            renderCategoryList(null);
          });
          showPremiumAlert('تم حذف القسم بنجاح', 'success');
        });
      } else if (t.classList.contains('ap-cat-edit')) {
        openEditCategoryModal(idx);
      }
    };

    // Subcategories
    qs('ap_addSubcategoryBtn').onclick = async () => {
      await addSubcategory(
        qs('ap_subParentCategorySelect').value,
        qs('ap_subParentBranchSelect').value,
        qs('ap_newSubcategoryName').value.trim(),
        qs('ap_newSubcategoryColor').value
      );
      qs('ap_newSubcategoryName').value = '';
    };

    qs('ap_subcategoryList').onclick = (e) => {
      const t = e.target.closest('button');
      const colorInput = e.target.closest('.ap-sub-color-inline');

      if (colorInput) {
        e.preventDefault();
        e.stopPropagation();
        openCustomColorPicker(colorInput.value, (newColor) => {
          colorInput.value = newColor;
          colorInput.dispatchEvent(new Event('change', { bubbles: true }));
        });
        return;
      }

      if (!t) return;
      const idx = t.getAttribute('data-idx');
      if (idx === null) return;

      if (t.classList.contains('ap-sub-delete')) {
        const sub = window._ap_subcategories[idx];
        const name = sub.name;

        // Safety Check: check for child branches or products
        const hasChildBranches = window._ap_subcategories.some(s => s.parentCategory === sub.parentCategory && s.parentSubcategory === name);
        const hasProducts = window._ap_products.some(p => p.category === sub.parentCategory && (p.subcategory === name || p.subSubcategory === name));

        if (hasChildBranches || hasProducts) {
          return showPremiumAlert(`❌ لا يمكن حذف الفرع [${name}] لأنه يحتوي على منتجات أو فروع فرعية.`, 'error');
        }

        showPremiumConfirm('تأكيد الحذف', `هل أنت متأكد من حذف الفرع [${name}]؟`, async function () {
          await trackAction(async () => {
            window._ap_subcategories.splice(idx, 1);
            await persistSubcategories();

            const catName = qs('ap_categorySearchSelect').value;
            renderSubcategoryList(catName, catName ? 'category' : 'none');
          });
          showPremiumAlert('تم حذف الفرع بنجاح', 'success');
        });
      } else if (t.classList.contains('ap-sub-edit')) {
        openEditSubcategoryModal(idx);
      }
    };

    // Products
    qs('ap_addPriceBtn').onclick = () => addPriceRow(qs('ap_priceContainer'));

    qs('ap_openRecipeBtn').onclick = () => {
      openRecipeModal(currentNewProductRecipe, (newRecipe) => {
        currentNewProductRecipe = newRecipe;
        updateRecipeSummary(currentNewProductRecipe, 'ap_recipeSumary');
      });
    };

    const addProductButton = qs('ap_addProductBtn');
    addProductButton.onclick = async () => {
      if (addProductButton.disabled) return;
      addProductButton.disabled = true;
      const originalButtonContent = addProductButton.innerHTML;
      addProductButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري حفظ المنتج...';
      try {
        const isInventoryEnabled = localStorage.getItem('inventoryControlEnabled') !== 'false';
        const cat = qs('ap_productCategorySelect').value;
        const sub = qs('ap_productSubcategorySelect').value;
        const subsub = qs('ap_productSubSubcategorySelect').value;
        const name = qs('ap_newProductName').value.trim();
        const medicineDetails = {
          barcode: normalizeBarcode(qs('ap_productBarcode').value),
          activeIngredient: qs('ap_activeIngredient').value.trim(),
          strength: qs('ap_strength').value.trim(),
          dosageForm: qs('ap_dosageForm').value.trim(),
          unit: qs('ap_productUnit').value.trim(),
          requiresPrescription: qs('ap_requiresPrescription').checked,
          batchNumber: qs('ap_initialBatchNumber').value.trim(),
          expiryDate: qs('ap_initialExpiryDate').value
        };
        const color = qs('ap_newProductColor').value;
        const initialStockRaw = qs('ap_initialStock').value;
        const initialStock = Number(initialStockRaw) || 0;
        const threshold = Number(qs('ap_lowStockWarn').value) || 5;
        const isRaw = qs('ap_isRawMaterial').checked;

        if (isInventoryEnabled && initialStockRaw === '') {
          return showPremiumAlert('⚠️ النظام متصل بالمخازن، يجب إدخال كمية المخزون الأولية.', 'error');
        }
        if (isInventoryControlEnabled() && initialStock > 0) {
          if (!medicineDetails.batchNumber || !medicineDetails.expiryDate) {
            return showPremiumAlert('أدخل رقم التشغيلة وتاريخ صلاحية مستقبلي للرصيد الافتتاحي.', 'error');
          }
          const expiryStatus = getExpiryStatus(medicineDetails.expiryDate);
          if (expiryStatus.state === 'expired' || expiryStatus.state === 'invalid') {
            return showPremiumAlert('تعذر إضافة المنتج: تاريخ صلاحية الرصيد الافتتاحي منتهي أو غير صحيح.', 'error');
          }
        }

        let prices = collectPricesFromContainer(qs('ap_priceContainer'));
        const backupPriceEl = qs('ap_newProductPrice');
        if (prices.length === 0 && backupPriceEl && backupPriceEl.value) {
          prices = [{
            price: Number(backupPriceEl.value),
            label: (qs('ap_newProductPriceLabel') && qs('ap_newProductPriceLabel').value) || ''
          }];
        }

        if (!cat || !name || prices.length === 0) return showPremiumAlert('اكمل بيانات المنتج (الاسم والفرع والسعر)', 'error');
        if (medicineDetails.barcode && window._ap_products.some(product => normalizeBarcode(product.barcode) === medicineDetails.barcode)) {
          return showPremiumAlert('هذا الباركود مسجل بالفعل لصنف آخر.', 'error');
        }

        const totalPartsQty = prices.reduce((sum, p) => sum + (p.stockQuantity || 0), 0);
        if (initialStock > 0 && totalPartsQty !== initialStock) {
          return showPremiumAlert(`⚠️ إجمالي كميات الأنواع (${totalPartsQty}) يجب أن يساوي رصيد البداية (${initialStock})`, 'error');
        }

        const recipe = [...currentNewProductRecipe];
        const quickRawName = qs('ap_quickRawSelect')?.value || '';
        const quickRawFactor = parseFloat(qs('ap_quickRawFactor')?.value) || 0;

        if (quickRawName && quickRawFactor > 0 && !recipe.find(r => r.name === quickRawName)) {
          recipe.push({ name: quickRawName, factor: quickRawFactor });
        }

        const addedProduct = await addProduct(cat, sub, subsub, name, prices, color, initialStock, threshold, recipe, isRaw, medicineDetails);
        if (!addedProduct) return;
        if (isInventoryControlEnabled() && medicineDetails.expiryDate) {
          const expiryStatus = getExpiryStatus(medicineDetails.expiryDate);
          if (expiryStatus.state === 'warning') {
            showPremiumAlert(`تنبيه صلاحية: يبقى على انتهاء الصنف ${expiryStatus.days} يومًا.`, 'warning');
          }
        }

        qs('ap_newProductName').value = '';
        qs('ap_productBarcode').value = '';
        qs('ap_activeIngredient').value = '';
        qs('ap_strength').value = '';
        qs('ap_dosageForm').value = '';
        qs('ap_productUnit').value = '';
        qs('ap_initialBatchNumber').value = '';
        qs('ap_initialExpiryDate').value = '';
        qs('ap_requiresPrescription').checked = false;
        qs('ap_isRawMaterial').checked = false;
        if (qs('ap_newProductPrice')) qs('ap_newProductPrice').value = '';
        qs('ap_initialStock').value = '';
        qs('ap_lowStockWarn').value = '';
        qs('ap_priceContainer').innerHTML = '';
        if (qs('ap_quickRawSelect')) qs('ap_quickRawSelect').value = '';
        if (qs('ap_quickRawFactor')) qs('ap_quickRawFactor').value = '';
        addPriceRow(qs('ap_priceContainer'));

        currentNewProductRecipe = [];
        updateRecipeSummary(currentNewProductRecipe, 'ap_recipeSumary');

        const searchQuery = qs('searchInput').value;
        if (searchQuery.trim()) renderProductsMatchingQuery(searchQuery);
        else renderProductList([addedProduct]);
        showPremiumAlert('تم حفظ المنتج بنجاح');
      } catch (error) {
        console.error('تعذر إضافة المنتج:', error);
        const message = error && error.message ? error.message : 'حدث خطأ غير متوقع';
        if (typeof window.showPremiumAlert === 'function') {
          showPremiumAlert(`تعذر إضافة المنتج: ${message}`, 'error');
        } else {
          alert(`تعذر إضافة المنتج: ${message}`);
        }
      } finally {
        addProductButton.disabled = false;
        addProductButton.innerHTML = originalButtonContent;
      }
    };

    qs('ap_productList').onclick = (e) => {
      const t = e.target.closest('button');
      const colorInput = e.target.closest('.ap-prod-color-inline');

      if (colorInput) {
        e.preventDefault();
        e.stopPropagation();
        openCustomColorPicker(colorInput.value, (newColor) => {
          colorInput.value = newColor;
          colorInput.dispatchEvent(new Event('change', { bubbles: true }));
        });
        return;
      }

      if (!t) return;
      const idx = t.getAttribute('data-idx');
      if (idx === null) return;

      if (t.classList.contains('ap-prod-delete')) {
        showPremiumConfirm('تأكيد الحذف', 'هل أنت متأكد من حذف هذا المنتج؟', async function () {
          await trackAction(async () => {
            window._ap_products.splice(idx, 1);
            await persistProducts();
          });

          // Re-trigger search or filter to update the view
          const currentQuery = qs('searchInput').value.trim();
          if (currentQuery) {
            qs('searchInput').oninput(); // Re-run search
          } else {
            const subName = qs('ap_subcategorySearchSelect').value;
            if (subName) {
              qs('ap_subcategorySearchSelect').onchange();
            } else {
              renderProductList();
            }
          }
          showPremiumAlert('تم حذف المنتج بنجاح', 'success');
        });
      } else if (t.classList.contains('ap-prod-edit')) {
        openEditProductModal(idx);
      }
    };

    // Search Products
    qs('searchInput').oninput = function () {
      renderProductsMatchingQuery(this.value);
    };

    // Category Search Select
    qs('ap_categorySearchSelect').onchange = function () {
      const catName = this.value;
      renderCategoryList(catName);

      // Update the subcategory search dropdown to show only branches of this category
      updateSubcategoryDropdown(true);

      if (catName) {
        // Show all branches of this category (but only top-level branches)
        renderSubcategoryList(catName, 'category');
        // DON'T show products automatically anymore - only on search
        renderProductList(null);
      } else {
        renderSubcategoryList(null);
        renderProductList(null);
      }
    };

    // Subcategory Search Select
    qs('ap_subcategorySearchSelect').onchange = function () {
      const subName = this.value;

      if (subName) {
        // 1. Show this branch info and any sub-branches
        renderSubcategoryList(subName, 'selected_branch');

        const subObj = window._ap_subcategories.find(s => s.name === subName);
        if (subObj) {
          // 2. We used to show products here, but now we don't - only on search
          renderProductList(null);
        }
      } else {
        // If subcategory is cleared but category is still selected, show all branches of category
        const catName = qs('ap_categorySearchSelect').value;
        if (catName) {
          renderSubcategoryList(catName, 'category');
          renderProductList(null);
        } else {
          renderSubcategoryList(null);
          renderProductList(null);
        }
      }
    };

    if (qs('clearCategoryFilter')) {
      qs('clearCategoryFilter').onclick = () => {
        qs('ap_categorySearchSelect').value = '';
        updateSubcategoryDropdown(true);
        renderCategoryList(null);
        renderSubcategoryList(null);
        renderProductList(null); // Keep products hidden
      };
    }
    if (qs('clearSubcategoryFilter')) {
      qs('clearSubcategoryFilter').onclick = () => {
        const catName = qs('ap_categorySearchSelect').value;
        qs('ap_subcategorySearchSelect').value = '';
        if (catName) {
          renderSubcategoryList(catName, 'category');
          renderProductList(null);
        } else {
          renderSubcategoryList(null);
          renderProductList(null);
        }
      };
    }
  }

  // Init
  document.addEventListener('DOMContentLoaded', () => {
    loadAdminData();
    if (!qs('ap_categorySearchSelect') || !qs('ap_productCategorySelect')) return;
    updateCategorySelects();
    updateSubParentBranchDropdown();
    updateSubcategoryDropdown();
    renderCategoryList(null);
    renderSubcategoryList(null);
    renderProductList(null); // Show nothing initially

    updateCategorySelects();
    setupHandlers();
    addPriceRow(qs('ap_priceContainer'));
    updateLinkedProductSelect();

    // Attach custom pickers to main inputs
    attachCustomPickerToInput('ap_newCategoryColor');
    attachCustomPickerToInput('ap_newSubcategoryColor');
    attachCustomPickerToInput('ap_newProductColor');

    // Linked Stock Handlers
    const linkedStockCheck = qs('ap_isLinkedStock');
    if (linkedStockCheck) {
      linkedStockCheck.onchange = (e) => {
        const panel = qs('ap_linkedStockPanel');
        if (panel) panel.style.display = e.target.checked ? 'grid' : 'none';
        if (e.target.checked) updateLinkedProductSelect();
      };
    }

    if (window.DB) {
      const migrationAlreadyComplete = localStorage.getItem('db_persistence_v1') === 'true';
      Promise.resolve()
        .then(() => DB.migrateInitial())
        .then(() => migrationAlreadyComplete ? DB.pull() : true)
        .catch(error => console.error('تعذر تحديث بيانات شاشة المنتجات من الخادم:', error));
    }
  });

  function updateLinkedProductSelect() {
    const sel = qs('ap_linkedProductSelect');
    if (!sel) return;
    const currentVal = sel.value;
    const sorted = [...window._ap_products].sort((a, b) => a.name.localeCompare(b.name));
    sel.innerHTML = '<option value="">-- اختر المنتج الأصلي --</option>' +
      sorted.map(p => `<option value="${p.name}">${p.name} (موجود: ${p.stockQuantity})</option>`).join('');
    if (currentVal) sel.value = currentVal;
  }

  let _lastActionTime = 0;
  window._ap_lastSaveTime = 0;
  window.addEventListener('db-updated', () => {
    if (!qs('ap_categorySearchSelect') || !qs('ap_subcategorySearchSelect') || !qs('searchInput')) return;
    const timeSinceLastSave = Date.now() - (window._ap_lastSaveTime || 0);
    if (timeSinceLastSave < 20000) {
      console.log(`🛡️ db-updated ignored: Last save was only ${Math.round(timeSinceLastSave / 1000)}s ago. Skipping reload to protect fresh data.`);
      return;
    }
    console.log("♻️ Auto-refreshing admin data from storage...");
    loadAdminData();

    // Attempt to maintain current filters if possible
    const currentCat = qs('ap_categorySearchSelect').value;
    const currentSub = qs('ap_subcategorySearchSelect').value;
    const currentSearchQuery = qs('searchInput').value.trim();

    renderCategoryList(currentCat);
    if (currentSearchQuery) {
      // If searching, ignore dropdown filters and just re-run search
      qs('searchInput').oninput();
    } else if (currentSub) {
      renderSubcategoryList(currentSub, 'exact');
    } else if (currentCat) {
      renderSubcategoryList(currentCat, 'category');
    } else {
      renderSubcategoryList(null);
      renderProductList(null); // Keep hidden unless searching
    }
  });

  // Track actions to prevent sync bounce-back
  async function trackAction(fn) {
    localStorage.setItem('db_last_push_time', Date.now().toString());
    await fn();
    localStorage.setItem('db_last_push_time', Date.now().toString());
  }

  /**
   * REORDERING SYSTEM (LEGENDARY SORTER)
   */
  function openReorderModal() {
    let activeTab = 'categories'; // 'categories', 'branches', 'products'
    let selectedCatForBranches = '';
    let selectedBranchForProducts = '';
    let selectedSubBranch = '';

    const content = `
      <div style="direction:rtl; text-align:right; min-height:500px; display:flex; flex-direction:column;">
        <div style="display:flex; gap:10px; margin-bottom:20px; background:rgba(255,255,255,0.03); padding:8px; border-radius:18px;">
          <button id="re_tab_cats" class="btn secondary active-re-tab" style="flex:1; border-radius:12px;">الأقسام</button>
          <button id="re_tab_branches" class="btn secondary" style="flex:1; border-radius:12px;">الفروع</button>
          <button id="re_tab_prods" class="btn secondary" style="flex:1; border-radius:12px;">المنتجات</button>
        </div>

        <div id="re_selectors" style="display:none; flex-direction:column; gap:20px; margin-bottom:25px; animation: fadeIn 0.3s;">
           <!-- Quick Direct Access Section -->
           <div style="background:rgba(255,255,255,0.03); padding:15px; border-radius:18px; border:1px dashed rgba(255,255,255,0.1);">
              <label style="font-size:0.85rem; font-weight:800; color:var(--accent); display:block; margin-bottom:10px;">
                 <i class="fas fa-bolt"></i> عرض سريع لمنتجات "القسم" مباشرة (بدون فروع)
              </label>
              <select id="re_quick_cat_picker" style="background:rgba(0,0,0,0.3); width:100%; border-radius:12px; padding:12px; border:1px solid rgba(255,255,255,0.1); color:white; font-family:'Cairo';"></select>
           </div>

           <!-- Deep Hierarchy Section -->
           <div style="display:flex; gap:15px; align-items: flex-end; flex-wrap: wrap;">
               <div id="re_cat_picker_wrap" style="flex:1; min-width:160px;">
                  <label style="font-size:0.8rem; font-weight:800; color:var(--primary-light); display:block; margin-bottom:8px;"><i class="fas fa-folder"></i> القسم الأساسي</label>
                  <select id="re_cat_picker" style="background:rgba(0,0,0,0.3); width:100%; border-radius:12px; padding:12px; border:1px solid rgba(255,255,255,0.1); color:white; font-family:'Cairo';"></select>
               </div>
               <div id="re_branch_picker_wrap" style="flex:1; min-width:160px; display:none;">
                  <label style="font-size:0.8rem; font-weight:800; color:var(--primary-light); display:block; margin-bottom:8px;"><i class="fas fa-code-branch"></i> الفرع</label>
                  <select id="re_branch_picker" style="background:rgba(0,0,0,0.3); width:100%; border-radius:12px; padding:12px; border:1px solid rgba(255,255,255,0.1); color:white; font-family:'Cairo';"></select>
               </div>
               <div id="re_sub_branch_picker_wrap" style="flex:1; min-width:160px; display:none;">
                  <label style="font-size:0.8rem; font-weight:800; color:var(--primary-light); display:block; margin-bottom:8px;"><i class="fas fa-sitemap"></i> الفرع الفرعي</label>
                  <select id="re_sub_branch_picker" style="background:rgba(0,0,0,0.3); width:100%; border-radius:12px; padding:12px; border:1px solid rgba(255,255,255,0.1); color:white; font-family:'Cairo';"></select>
               </div>
           </div>
        </div>

        <div id="re_list_container" style="flex:1; overflow-y:auto; max-height:400px; padding:10px; background:rgba(0,0,0,0.15); border-radius:20px; border:1px solid rgba(255,255,255,0.05);"></div>
        
        <div style="margin-top:20px; padding-top:15px; border-top:1px solid rgba(255,255,255,0.1); display:flex; gap:10px;">
           <button id="re_save" class="btn btn-primary" style="flex:1; height:55px; font-size:1.1rem;"><i class="fas fa-check-circle"></i> حفظ الترتيب الجديد</button>
           <button id="re_close" class="btn btn-secondary" style="width:100px; height:55px;">إغلاق</button>
        </div>
      </div>
      <style>
        .active-re-tab { background: var(--primary) !important; color: white !important; box-shadow: 0 5px 15px rgba(99, 102, 241, 0.3); }
        .re-item { 
          display:flex; justify-content:space-between; align-items:center; 
          background:rgba(255,255,255,0.04); margin-bottom:12px; padding:15px 20px; 
          border-radius:15px; border:1px solid rgba(255,255,255,0.05); transition:0.3s;
        }
        .re-item:hover { background:rgba(255,255,255,0.08); transform:translateX(-5px); border-color:var(--primary); }
        .re-controls { display:flex; gap:8px; }
        .re-btn { 
          width:40px; height:40px; border-radius:10px; border:none; 
          background:rgba(255,255,255,0.1); color:white; cursor:pointer; 
          display:flex; align-items:center; justify-content:center; transition:0.2s;
        }
        .re-btn:hover { background:var(--primary); transform:scale(1.1); }
        .re-btn:disabled { opacity:0.1; cursor:not-allowed; }
      </style>
    `;

    const modal = createModal('🔄 إعادة ترتيب القوائم والمنتجات', content, true);
    document.body.appendChild(modal);

    const listContainer = qs('re_list_container');
    const catPicker = qs('re_cat_picker');
    const branchPicker = qs('re_branch_picker');
    const selectors = qs('re_selectors');

    let tempCats = JSON.parse(JSON.stringify(window._ap_categories));
    let tempSubs = JSON.parse(JSON.stringify(window._ap_subcategories));
    let tempProds = JSON.parse(JSON.stringify(window._ap_products));

    function renderList() {
      listContainer.innerHTML = '';
      let items = [];
      let updateFn = null;

      if (activeTab === 'categories') {
        selectors.style.display = 'none';
        items = tempCats;
        updateFn = (idx, dir) => { moveItem(tempCats, idx, dir); renderList(); };
      } else if (activeTab === 'branches') {
        selectors.style.display = 'flex';
        qs('re_cat_picker_wrap').style.display = 'block';
        qs('re_branch_picker_wrap').style.display = 'block';
        qs('re_sub_branch_picker_wrap').style.display = 'none'; // Initially hide, show if branch selected
        qs('re_quick_cat_picker').parentElement.style.display = 'none';
        
        catPicker.innerHTML = '<option value="">-- اختر القسم --</option>' + tempCats.map(c => `<option value="${c.name}" ${c.name === selectedCatForBranches ? 'selected' : ''}>${c.name}</option>`).join('');
        
        if (selectedCatForBranches) {
          const l1Branches = tempSubs.filter(s => s.parentCategory === selectedCatForBranches && (!s.parentSubcategory || s.parentSubcategory === ''));
          branchPicker.innerHTML = '<option value="">-- فروع القسم ومنتجاته المباشرة --</option>' + 
            l1Branches.map(b => `<option value="${b.name}" ${b.name === selectedBranchForProducts ? 'selected' : ''}>${b.name}</option>`).join('');

          if (selectedBranchForProducts) {
            const l2Branches = tempSubs.filter(s => s.parentCategory === selectedCatForBranches && s.parentSubcategory === selectedBranchForProducts);
            if (l2Branches.length > 0) {
              const subPickerWrap = qs('re_sub_branch_picker_wrap');
              subPickerWrap.style.display = 'block';
              const subPicker = qs('re_sub_branch_picker');
              subPicker.innerHTML = '<option value="">-- الفروع الفرعية ومنتجات الفرع الرئيسي --</option>' + 
                l2Branches.map(b => `<option value="${b.name}" ${b.name === selectedSubBranch ? 'selected' : ''}>${b.name}</option>`).join('');
            }

            if (selectedSubBranch) {
              // Show products of selected Sub-branch
              const subBranchProducts = tempProds.filter(p => p.category === selectedCatForBranches && p.subcategory === selectedBranchForProducts && p.subSubcategory === selectedSubBranch);
              items = subBranchProducts.map(p => ({ ...p, _reType: 'product' }));
            } else {
              // Show sub-branches and products direct in branch
              const branchProducts = tempProds.filter(p => p.category === selectedCatForBranches && p.subcategory === selectedBranchForProducts && (!p.subSubcategory || p.subSubcategory === ''));
              items = [
                ...l2Branches.map(s => ({ ...s, _reType: 'branch' })),
                ...branchProducts.map(p => ({ ...p, _reType: 'product' }))
              ];
            }
          } else {
            // Show contents of Category (Branches and Direct Products)
            const categoryDirectProducts = tempProds.filter(p => p.category === selectedCatForBranches && (!p.subcategory || p.subcategory === ''));
            
            items = [
              ...l1Branches.map(s => ({ ...s, _reType: 'branch' })),
              ...categoryDirectProducts.map(p => ({ ...p, _reType: 'product' }))
            ];
          }

          updateFn = (idx, dir) => { 
            const item = items[idx];
            const target = items[idx + dir];
            if (!item || !target) return;

            if (item._reType === target._reType) {
              const arr = item._reType === 'branch' ? tempSubs : tempProds;
              const g1 = arr.findIndex(x => x.name === item.name && (item._reType === 'branch' ? x.parentCategory === item.parentCategory : x.category === item.category));
              const g2 = arr.findIndex(x => x.name === target.name && (target._reType === 'branch' ? x.parentCategory === target.parentCategory : x.category === target.category));
              
              if (g1 !== -1 && g2 !== -1) {
                [arr[g1], arr[g2]] = [arr[g2], arr[g1]];
              }
            }
            renderList();
          };
        }
      } else if (activeTab === 'products') {
        selectors.style.display = 'flex';
        qs('re_cat_picker_wrap').style.display = 'block';
        qs('re_branch_picker_wrap').style.display = 'block';
        qs('re_quick_cat_picker').parentElement.style.display = 'block';
        
        const quickCatPicker = qs('re_quick_cat_picker');
        quickCatPicker.innerHTML = '<option value="">-- اختر القسم للعرض المباشر --</option>' + tempCats.map(c => `<option value="${c.name}" ${c.name === window._re_quickCat ? 'selected' : ''}>${c.name}</option>`).join('');
        catPicker.innerHTML = '<option value="">-- اختر القسم --</option>' + tempCats.map(c => `<option value="${c.name}" ${c.name === selectedCatForBranches ? 'selected' : ''}>${c.name}</option>`).join('');
        
        if (window._re_quickCat) {
           // Mode A: Quick Direct Access
           items = tempProds.filter(p => p.category === window._re_quickCat && (!p.subcategory || p.subcategory === ''));
        } else if (selectedCatForBranches) {
          // Mode B: Deep Hierarchy
          const l1Branches = tempSubs.filter(s => s.parentCategory === selectedCatForBranches && (!s.parentSubcategory || s.parentSubcategory === ''));
          branchPicker.innerHTML = '<option value="">-- منتجات القسم مباشرة --</option>' + l1Branches.map(b => `<option value="${b.name}" ${b.name === selectedBranchForProducts ? 'selected' : ''}>${b.name}</option>`).join('');

          if (selectedBranchForProducts) {
             const l2Branches = tempSubs.filter(s => s.parentCategory === selectedCatForBranches && s.parentSubcategory === selectedBranchForProducts);
             const subPickerWrap = qs('re_sub_branch_picker_wrap');
             const subPicker = qs('re_sub_branch_picker');
             
             if (l2Branches.length > 0) {
                subPickerWrap.style.display = 'block';
                subPicker.innerHTML = '<option value="">-- منتجات الفرع الرئيسي --</option>' + l2Branches.map(b => `<option value="${b.name}" ${b.name === selectedSubBranch ? 'selected' : ''}>${b.name}</option>`).join('');
             } else {
                subPickerWrap.style.display = 'none';
             }
             
             const targetBranch = selectedSubBranch || selectedBranchForProducts;
             items = tempProds.filter(p => p.category === selectedCatForBranches && (p.subcategory === targetBranch || p.subSubcategory === targetBranch));
          } else {
             qs('re_sub_branch_picker_wrap').style.display = 'none';
             items = tempProds.filter(p => p.category === selectedCatForBranches && (!p.subcategory || p.subcategory === ''));
          }
        }

        if (items.length > 0) {
          updateFn = (idx, dir) => {
            const item = items[idx];
            const globalIdx = tempProds.indexOf(item);
            const swapItem = items[idx + dir];
            const swapGlobalIdx = tempProds.indexOf(swapItem);
            if (globalIdx !== -1 && swapGlobalIdx !== -1) {
              [tempProds[globalIdx], tempProds[swapGlobalIdx]] = [tempProds[swapGlobalIdx], tempProds[globalIdx]];
              renderList();
            }
          };
        }
      }

      if (items.length === 0) {
        listContainer.innerHTML = `<div style="text-align:center; padding:60px; color:rgba(255,255,255,0.1);"><i class="fas fa-layer-group" style="font-size:4rem; display:block; margin-bottom:20px; opacity:0.1;"></i> ${activeTab === 'categories' ? 'لا توجد أقسام' : 'يرجى الاختيار من القوائم أعلاه لعرض العناصر المراد ترتيبها'}</div>`;
        return;
      }

      items.forEach((item, idx) => {
        const isBranch = item._reType === 'branch';
        const icon = isBranch ? '<i class="fas fa-folder" style="color:#0ea5e9;"></i>' : '<i class="fas fa-box" style="color:#a855f7;"></i>';
        const typeText = isBranch ? 'فرع' : 'منتج مباشر';
        const typeColor = isBranch ? '#0ea5e9' : '#a855f7';

        const div = document.createElement('div');
        div.className = 're-item';
        div.innerHTML = `
          <div style="display:flex; align-items:center; gap:15px;">
             <div style="width:8px; height:25px; background:${item.color || 'var(--primary)'}; border-radius:12px; box-shadow:0 0 10px ${item.color}44;"></div>
             <div style="display:flex; flex-direction:column;">
                <div style="display:flex; align-items:center; gap:8px;">
                   ${icon}
                   <span style="font-weight:900; font-size:1rem;">${item.name}</span>
                </div>
                <span style="font-size:0.7rem; color:${typeColor}; opacity:0.8; font-weight:bold;">${typeText}</span>
             </div>
          </div>
          <div class="re-controls">
            <button class="re-btn" title="لأعلى" ${idx === 0 ? 'disabled' : ''} id="move_up_${idx}"><i class="fas fa-chevron-up"></i></button>
            <button class="re-btn" title="لأسفل" ${idx === items.length - 1 ? 'disabled' : ''} id="move_down_${idx}"><i class="fas fa-chevron-down"></i></button>
          </div>
        `;
        listContainer.appendChild(div);
        div.querySelector(`#move_up_${idx}`).onclick = () => updateFn(idx, -1);
        div.querySelector(`#move_down_${idx}`).onclick = () => updateFn(idx, 1);
      });
    }

    function moveItem(arr, index, direction) {
      const newIndex = index + direction;
      if (newIndex < 0 || newIndex >= arr.length) return;
      [arr[index], arr[newIndex]] = [arr[newIndex], arr[index]];
    }

    const tabIds = ['re_tab_cats', 're_tab_branches', 're_tab_prods'];
    tabIds.forEach(id => {
      qs(id).onclick = () => {
        tabIds.forEach(t => qs(t).classList.remove('active-re-tab'));
        qs(id).classList.add('active-re-tab');
        activeTab = id.replace('re_tab_', '');
        if (activeTab === 'cats') activeTab = 'categories';
        renderList();
      };
    });

    qs('re_quick_cat_picker').onchange = (e) => {
      window._re_quickCat = e.target.value;
      if (window._re_quickCat) {
         // Reset other path to avoid confusion
         selectedCatForBranches = '';
         selectedBranchForProducts = '';
         selectedSubBranch = '';
      }
      renderList();
    };

    catPicker.onchange = (e) => {
      selectedCatForBranches = e.target.value;
      selectedBranchForProducts = '';
      selectedSubBranch = '';
      window._re_quickCat = ''; // Reset quick path
      renderList();
    };

    branchPicker.onchange = (e) => {
      selectedBranchForProducts = e.target.value;
      selectedSubBranch = '';
      window._re_quickCat = '';
      renderList();
    };

    qs('re_sub_branch_picker').onchange = (e) => {
      selectedSubBranch = e.target.value;
      window._re_quickCat = '';
      renderList();
    };

    qs('re_save').onclick = async () => {
      await trackAction(async () => {
        window._ap_categories = tempCats;
        window._ap_subcategories = tempSubs;
        window._ap_products = tempProds;
        await persistCategories();
        await persistSubcategories();
        await persistProducts();
        
        renderCategoryList();
        renderSubcategoryList();
        
        const currentSearch = qs('searchInput').value;
        if (currentSearch) qs('searchInput').oninput();
        else {
           const sub = qs('ap_subcategorySearchSelect').value;
           if (sub) qs('ap_subcategorySearchSelect').onchange();
           else {
             const cat = qs('ap_categorySearchSelect').value;
             if (cat) qs('ap_categorySearchSelect').onchange();
           }
        }
      });
      modal.remove();
      showPremiumAlert('تم حفظ الترتيب الجديد بنجاح ✅', 'success');
    };

    qs('re_close').onclick = () => modal.remove();

    renderList();
  }

  // Hook into setup
  const originalLoadAdminData = loadAdminData;
  loadAdminData = function() {
    originalLoadAdminData();
    const btn = qs('ap_openReorderBtn');
    if (btn) btn.onclick = openReorderModal;
  };

})();