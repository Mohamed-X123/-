const fs = require('fs');
const http = require('http');
const path = require('path');

const HOST = '127.0.0.1';
const PORT = 3002;
const UPSTREAM_HOST = '127.0.0.1';
const UPSTREAM_PORT = 3001;
const MENU_FILE = path.join(__dirname, 'customer_menu.html');
const MAX_ORDER_BYTES = 128 * 1024;
const ORDER_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const ORDER_LIMIT_PER_WINDOW = 30;
const orderAttempts = new Map();

function sendJson(response, status, data) {
    response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
    });
    response.end(JSON.stringify(data));
}

async function upstreamRequest(route, method = 'GET', body = null, port = UPSTREAM_PORT) {
    const options = {
        method,
        headers: body === null ? {} : { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8000)
    };
    if (body !== null) options.body = body;

    const response = await fetch(`http://${UPSTREAM_HOST}:${port}${route}`, options);
    return {
        status: response.status,
        body: await response.text()
    };
}

async function upstreamJson(route, port = UPSTREAM_PORT) {
    const result = await upstreamRequest(route, 'GET', null, port);
    if (result.status < 200 || result.status >= 300) {
        throw new Error(`Upstream returned HTTP ${result.status}`);
    }
    return JSON.parse(result.body);
}

function branchPort(branchId) {
    if (!/^[1-9]\d*$/.test(String(branchId || ''))) {
        throw new Error('Selected branch is unavailable');
    }
    const port = 3100 + Number(branchId);
    if (!Number.isSafeInteger(port) || port > 65535) {
        throw new Error('Selected branch is unavailable');
    }
    return port;
}

function parseSetting(response) {
    if (!response || response.value === null || response.value === undefined ||
        response.value === '__deleted__') return [];
    try {
        const value = typeof response.value === 'string' ? JSON.parse(response.value) : response.value;
        return Array.isArray(value) ? value : [];
    } catch (error) {
        return [];
    }
}

function parseSettingText(response, fallback = '') {
    if (!response || response.value === null || response.value === undefined || response.value === '__deleted__') {
        return fallback;
    }

    let value = response.value;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (/^"/.test(trimmed)) {
            try { value = JSON.parse(trimmed); } catch (error) { value = trimmed.replace(/^"|"$/g, ''); }
        }
    }

    return String(value ?? '').trim() || fallback;
}

function getMenuStatus(openTimeResponse, closeTimeResponse, manualClosedResponse) {
    const openTime = parseSettingText(openTimeResponse, '10:00');
    const closeTime = parseSettingText(closeTimeResponse, '23:59');
    const manualClosed = parseSettingText(manualClosedResponse, 'false') === 'true';

    const toMinutes = value => {
        const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value).trim());
        return match ? (Number(match[1]) * 60) + Number(match[2]) : null;
    };
    const openMinutes = toMinutes(openTime);
    const closeMinutes = toMinutes(closeTime);
    const now = new Date();
    const currentMinutes = (now.getHours() * 60) + now.getMinutes();

    let withinSchedule = true;
    if (openMinutes !== null && closeMinutes !== null) {
        withinSchedule = openMinutes <= closeMinutes
            ? currentMinutes >= openMinutes && currentMinutes <= closeMinutes
            : currentMinutes >= openMinutes || currentMinutes <= closeMinutes;
    }

    const open = !manualClosed && withinSchedule;
    return {
        open,
        manualClosed,
        openTime,
        closeTime,
        withinSchedule,
        message: open ? '' : 'عذرًا، الفرع مغلق الآن.',
        reason: manualClosed ? 'manual' : (withinSchedule ? '' : 'schedule')
    };
}

async function getPublicMenuStatus(dataPort = UPSTREAM_PORT) {
    const [openTime, closeTime, manualClosed] = await Promise.all([
        upstreamJson('/api/settings/customerMenuOpenTime', dataPort).catch(() => ({ value: '10:00' })),
        upstreamJson('/api/settings/customerMenuCloseTime', dataPort).catch(() => ({ value: '23:59' })),
        upstreamJson('/api/settings/customerMenuManualClosed', dataPort).catch(() => ({ value: 'false' }))
    ]);
    return getMenuStatus(openTime, closeTime, manualClosed);
}

function publicProduct(product, metadata, branchProduct = null) {
    const saved = metadata.get(product.name) || {};
    const merged = { ...saved, ...product };
    let prices = merged.prices;
    if (branchProduct) {
        try {
            prices = typeof branchProduct.prices === 'string'
                ? JSON.parse(branchProduct.prices)
                : branchProduct.prices;
        } catch (error) {
            throw new Error(`Branch prices are invalid for product ${product.name}`);
        }
    }
    return {
        id: Number(merged.id) || null,
        name: String(merged.name || ''),
        category: String(merged.category || ''),
        subcategory: String(merged.subcategory || ''),
        subSubcategory: String(merged.subSubcategory || ''),
        prices: Array.isArray(prices) ? prices.map(price => ({
            price: Number(price && typeof price === 'object' ? price.price : price) || 0,
            label: price && typeof price === 'object' ? String(price.label || '') : ''
        })) : [],
        color: String(merged.color || '#4f46e5'),
        image: typeof merged.image === 'string' && merged.image.startsWith('data:image/')
            ? merged.image : null,
        fontSize: Number(merged.fontSize) || 16
    };
}

async function getPublicMenuData(selectedBranchId = '') {
    const branchRows = await upstreamJson('/api/branches?active_only=1');
    if (!Array.isArray(branchRows)) throw new Error('Branch API returned an invalid response');
    const selectedBranch = selectedBranchId
        ? branchRows.find(branch => String(branch.id) === String(selectedBranchId))
        : null;
    if (selectedBranchId && !selectedBranch) throw new Error('Selected branch is unavailable');

    const dataPort = selectedBranch ? branchPort(selectedBranch.id) : UPSTREAM_PORT;
    const [products, categories, savedProducts, hallsApp, hallsDirect, tablesApp, tablesDirect, stoppedSetting, hallRows, customerPageSetting, dealSetting, legacyDealSetting, branchProducts, areas] = await Promise.all([
        upstreamJson('/api/products', dataPort),
        upstreamJson('/api/categories', dataPort),
        upstreamJson('/api/settings/appdata%3Aproducts', dataPort),
        upstreamJson('/api/settings/appdata%3Arestaurant_halls', dataPort).catch(() => ({ value: '[]' })),
        upstreamJson('/api/settings/restaurant_halls', dataPort).catch(() => ({ value: '[]' })),
        upstreamJson('/api/settings/appdata%3Aall_hall_tables', dataPort).catch(() => ({ value: '[]' })),
        upstreamJson('/api/settings/all_hall_tables', dataPort).catch(() => ({ value: '[]' })),
        upstreamJson('/api/settings/stopped_products', dataPort).catch(() => ({ value: '[]' })),
        upstreamJson('/api/hall_tables', dataPort).catch(() => []),
        upstreamJson('/api/settings/customerPageSettings', dataPort).catch(() => ({ value: '{}' })),
        upstreamJson('/api/settings/appdata%3Adeals', dataPort).catch(() => ({ value: '[]' })),
        upstreamJson('/api/settings/deals', dataPort).catch(() => ({ value: '[]' })),
        selectedBranch
            ? upstreamJson(`/api/branches/${encodeURIComponent(selectedBranch.id)}/products`, dataPort)
            : Promise.resolve([]),
        selectedBranch
            ? upstreamJson(`/api/area_pricing?branch_id=${encodeURIComponent(selectedBranch.id)}&active_only=1`, dataPort)
            : Promise.resolve([])
    ]);

    const saved = parseSetting(savedProducts);
    const deals = parseSetting(dealSetting).length
        ? parseSetting(dealSetting)
        : parseSetting(legacyDealSetting);
    const menuStatus = await getPublicMenuStatus(dataPort);
    const branches = branchRows.map(branch => ({
        id: String(branch.id),
        name: String(branch.name || ''),
        is_active: Number(branch.is_active) === 1,
        areas: selectedBranch && String(branch.id) === String(selectedBranch.id) && Array.isArray(areas)
            ? areas : []
    }));
    if (selectedBranch && !Array.isArray(branchProducts)) {
        throw new Error('Branch products API returned an invalid response');
    }
    const savedHallsApp = parseSetting(hallsApp);
    const savedHallsDirect = parseSetting(hallsDirect);
    const savedTablesApp = parseSetting(tablesApp);
    const savedTablesDirect = parseSetting(tablesDirect);
    const halls = savedHallsApp.length ? savedHallsApp : savedHallsDirect;
    let tables = savedTablesApp.length ? savedTablesApp : savedTablesDirect;
    if (!tables.length && Array.isArray(hallRows)) {
        tables = hallRows.map(table => ({
            id: table.id,
            number: table.number,
            hallId: String(table.hallId ?? table.hallId ?? ''),
            occupied: table.occupied === true || table.occupied === 1 || table.occupied === '1'
        }));
    }
    let stoppedProducts = [];
    try {
        const stoppedValue = stoppedSetting && stoppedSetting.value;
        stoppedProducts = stoppedValue && stoppedValue !== '__deleted__'
            ? JSON.parse(stoppedValue)
            : [];
        if (!Array.isArray(stoppedProducts)) stoppedProducts = [];
        stoppedProducts = stoppedProducts.map(name => String(name).trim());
    } catch (error) {
        stoppedProducts = [];
    }
    let customerPage = {};
    try {
        const pageValue = customerPageSetting && customerPageSetting.value;
        customerPage = pageValue && pageValue !== '__deleted__'
            ? (typeof pageValue === 'string' ? JSON.parse(pageValue) : pageValue)
            : {};
        if (!customerPage || Array.isArray(customerPage)) customerPage = {};
    } catch (error) {
        customerPage = {};
    }
    const metadata = new Map(saved.filter(item => item && item.name)
        .map(item => [item.name, item]));
    let menuProducts = Array.isArray(products) ? products : [];
    const productNames = new Set(menuProducts.map(item => item.name));
    for (const product of saved) {
        if (product && product.name && !productNames.has(product.name)) menuProducts.push(product);
    }
    const branchProductById = new Map((branchProducts || [])
        .filter(product => Number(product.is_available) === 1)
        .map(product => [String(product.id), product]));
    if (selectedBranch) {
        menuProducts = menuProducts.filter(product => branchProductById.has(String(product.id)));
    }

    return {
        products: menuProducts.map(product => publicProduct(
            product,
            metadata,
            selectedBranch ? branchProductById.get(String(product.id)) : null
        ))
            .filter(product => product.name)
            .map(product => ({ ...product, stopped: stoppedProducts.includes(product.name) })),
        categories: Array.isArray(categories) ? categories.map(category => ({
            name: String(typeof category === 'string' ? category : category.name || ''),
            color: String(category && category.color || '#667eea'),
            textColor: String(category && category.textColor || '#ffffff')
        })).filter(category => category.name) : [],
        areas: selectedBranch ? areas : [],
        branches,
        halls: (() => {
            const normalized = (savedHallsApp.length ? savedHallsApp : savedHallsDirect).map(hall => {
                let details = hall && hall.data;
                if (typeof details === 'string') {
                    try { details = JSON.parse(details); } catch (error) { details = {}; }
                }
                details = details || {};
                return {
                    id: String(hall.id ?? details.id ?? ''),
                    name: String(hall.name ?? details.name ?? ''),
                    service: Number(hall.service ?? details.service ?? 0),
                    tax: Number(hall.tax ?? details.tax ?? 0)
                };
            }).filter(hall => hall.id && hall.name);
            if (!normalized.length) {
                const seen = new Set();
                for (const table of (savedTablesApp.length ? savedTablesApp : savedTablesDirect) ) {
                    const hallId = String(table.hallId ?? table.hall ?? '');
                    if (hallId && !seen.has(hallId)) {
                        seen.add(hallId);
                        normalized.push({ id: hallId, name: `صالة ${hallId}`, service: 0, tax: 0 });
                    }
                }
            }
            return normalized;
        })(),
        tables: (savedTablesApp.length ? savedTablesApp : (savedTablesDirect.length ? savedTablesDirect : tables)).map(table => ({
            id: table.id,
            number: table.number,
            hallId: String(table.hallId ?? table.hall ?? ''),
            occupied: !!(table.occupied === true || table.occupied === 1 || table.occupied === '1')
        })),
        customerPage,
        menuStatus,
        deals: deals.filter(deal => deal && deal.status !== 'disabled' &&
            (deal.expiryType !== 'temporary' || !deal.expiryDate ||
                (Number.isFinite(new Date(deal.expiryDate).getTime()) &&
                    new Date(deal.expiryDate).getTime() >= Date.now())))
    };
}

function publicOrder(row) {
    let order = {};
    try {
        order = typeof row.order_data === 'string' ? JSON.parse(row.order_data) : (row.order_data || {});
    } catch (error) {
        console.error('Could not parse an order for public table status:', error.message);
    }
    return {
        id: row.id,
        order_number: row.order_number || order.order_number,
        customer_session_id: order.customer_session_id || '',
        status: row.status,
        saleType: order.saleType || 'تيك اواي',
        items: Array.isArray(order.items) ? order.items : [],
        total: row.total ?? order.total ?? 0,
        subtotal: order.subtotal ?? 0,
        paymentMethod: order.paymentMethod || 'كاش',
        customer_name: row.customer_name || order.customer_name || '',
        customer_phone: row.customer_phone || order.customer_phone || '',
        customer_address: row.customer_address || order.customer_address || '',
        customer_note: row.customer_note || order.customer_note || '',
        created_at: row.created_at || order.created_at || '',
        table_number: order.table_number || '',
        table_id: order.table_id || '',
        hall_id: order.hall_id || '',
        cancellation_reason: row.cancellation_reason || order.cancellation_reason || '',
        prep_status: row.prep_status || order.prep_status || '',
        system_invoice_number: row.system_invoice_number || order.system_invoice_number || ''
    };
}

function remoteAddress(request) {
    const forwarded = request.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length < 200) {
        return forwarded.split(',')[0].trim();
    }
    return request.socket.remoteAddress || 'unknown';
}

function allowOrder(address) {
    const now = Date.now();
    const recent = (orderAttempts.get(address) || []).filter(
        timestamp => now - timestamp < ORDER_LIMIT_WINDOW_MS
    );
    if (recent.length >= ORDER_LIMIT_PER_WINDOW) {
        orderAttempts.set(address, recent);
        return false;
    }
    recent.push(now);
    orderAttempts.set(address, recent);
    return true;
}

function readRequestBody(request) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        request.on('data', chunk => {
            size += chunk.length;
            if (size > MAX_ORDER_BYTES) {
                reject(new Error('Order request is too large'));
                request.destroy();
                return;
            }
            chunks.push(chunk);
        });
        request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        request.on('error', reject);
    });
}

const server = http.createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://localhost');
    const pathname = url.pathname;
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');

    if (request.method === 'GET' && pathname === '/customer_menu.html') {
        fs.readFile(MENU_FILE, (error, content) => {
            if (error) {
                sendJson(response, 500, { error: 'Customer menu is unavailable' });
                return;
            }
            response.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Frame-Options': 'DENY'
            });
            response.end(content);
        });
        return;
    }

    if (request.method === 'GET' && (pathname === '/customer-manifest.json' || pathname === '/customer-service-worker.js' || pathname === '/pwa-icon-192.png' || pathname === '/pwa-icon-512.png')) {
        const fileName = path.basename(pathname);
        const filePath = path.join(__dirname, fileName);
        fs.readFile(filePath, (error, content) => {
            if (error) {
                sendJson(response, 404, { error: 'PWA resource unavailable' });
                return;
            }
            const contentTypes = {
                '.json': 'application/manifest+json; charset=utf-8',
                '.js': 'application/javascript; charset=utf-8',
                '.png': 'image/png'
            };
            response.writeHead(200, {
                'Content-Type': contentTypes[path.extname(fileName)] || 'application/octet-stream',
                'Cache-Control': 'no-cache'
            });
            response.end(content);
        });
        return;
    }

    if (request.method === 'GET' && pathname === '/api/area_pricing') {
        try {
            const branchId = url.searchParams.get('branch_id') || '';
            const route = `/api/area_pricing?branch_id=${encodeURIComponent(branchId || '1')}&active_only=${url.searchParams.get('active_only') || '1'}`;
            const result = await upstreamRequest(route, 'GET');
            let payload = {};
            try { payload = JSON.parse(result.body); } catch (error) { payload = []; }
            if (payload && payload.value !== undefined) {
                try {
                    payload = typeof payload.value === 'string' ? JSON.parse(payload.value) : payload.value;
                } catch (error) { payload = []; }
            }
            if (!Array.isArray(payload)) payload = [];
            sendJson(response, result.status, payload);
            return;
        } catch (error) {
            sendJson(response, 502, { error: 'تعذر تحميل مناطق التوصيل' });
            return;
        }
    }

    if (request.method === 'GET' && pathname === '/api/qr_info') {
        try {
            const tunnelResponse = await upstreamRequest('/api/qr_info', 'GET').catch(() => null);
            let liveMenuUrl = '';
            let liveTunnelUrl = '';

            try {
                const controller = AbortSignal.timeout(3000);
                const ngrokResponse = await fetch('http://127.0.0.1:4040/api/tunnels', { signal: controller });
                if (ngrokResponse.ok) {
                    const tunnelData = await ngrokResponse.json();
                    const httpsTunnel = (tunnelData.tunnels || []).find(tunnel => tunnel.proto === 'https') ||
                        (tunnelData.tunnels || []).find(tunnel => tunnel.public_url && tunnel.public_url.startsWith('https://'));
                    if (httpsTunnel && httpsTunnel.public_url) {
                        liveTunnelUrl = httpsTunnel.public_url.replace(/\/$/, '');
                        liveMenuUrl = liveTunnelUrl + '/customer_menu.html';
                        await upstreamRequest('/api/ngrok_url', 'POST', JSON.stringify({ url: liveTunnelUrl })).catch(() => null);
                    }
                }
            } catch (error) {}

            if (!liveMenuUrl && tunnelResponse && tunnelResponse.status >= 200 && tunnelResponse.status < 300) {
                try {
                    const savedQr = JSON.parse(tunnelResponse.body);
                    liveTunnelUrl = savedQr.ngrok_url || '';
                    liveMenuUrl = savedQr.menu_url || '';
                } catch (error) {}
            }

            if (liveMenuUrl) {
                try {
                    const menuCheck = await fetch(liveMenuUrl, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
                    const menuHtml = await menuCheck.text();
                    if (!menuCheck.ok || /ERR_NGROK|endpoint .* is offline|تعديل رابط/i.test(menuHtml)) {
                        liveMenuUrl = '';
                        liveTunnelUrl = '';
                    }
                } catch (error) {
                    liveMenuUrl = '';
                    liveTunnelUrl = '';
                }
            }

            sendJson(response, 200, {
                ngrok_url: liveTunnelUrl,
                menu_url: liveMenuUrl,
                active: !!liveMenuUrl
            });
        } catch (error) {
            sendJson(response, 502, { ngrok_url: '', menu_url: '', active: false, error: 'Live menu link is unavailable' });
        }
        return;
    }

    if (request.method === 'GET' && pathname === '/api/public/menu-status') {
        try {
            sendJson(response, 200, await getPublicMenuStatus(UPSTREAM_PORT));
        } catch (error) {
            sendJson(response, 502, { open: false, message: 'عذرًا، الفرع مغلق الآن.' });
        }
        return;
    }

    if (request.method === 'GET' && pathname === '/api/public/menu-data') {
        try {
            sendJson(response, 200, await getPublicMenuData(url.searchParams.get('branch_id') || ''));
        } catch (error) {
            console.error('Public menu data request failed:', error.message);
            sendJson(response, error.message === 'Selected branch is unavailable' ? 404 : 502,
                { error: error.message === 'Selected branch is unavailable'
                    ? 'Selected branch is unavailable' : 'Menu data is temporarily unavailable' });
        }
        return;
    }

    if (request.method === 'GET' && pathname === '/api/public/deals') {
        try {
            const selectedBranchId = url.searchParams.get('branch_id') || '';
            if (!selectedBranchId) {
                let dealSetting = await upstreamJson('/api/settings/appdata%3Adeals', UPSTREAM_PORT).catch(() => ({ value: '[]' }));
                let deals = parseSetting(dealSetting);
                if (!deals.length) {
                    dealSetting = await upstreamJson('/api/settings/deals', UPSTREAM_PORT).catch(() => ({ value: '[]' }));
                    deals = parseSetting(dealSetting);
                }
                sendJson(response, 200, deals.filter(deal => deal && deal.status !== 'disabled'));
                return;
            }
            const branchRows = await upstreamJson('/api/branches?active_only=1');
            if (!Array.isArray(branchRows) ||
                !branchRows.some(branch => String(branch.id) === selectedBranchId)) {
                sendJson(response, 404, { error: 'Selected branch is unavailable' });
                return;
            }
            const dataPort = branchPort(selectedBranchId);
            const setting = await upstreamJson('/api/settings/appdata%3Adeals', dataPort);
            let deals = parseSetting(setting);
            if (!deals.length) {
                const legacySetting = await upstreamJson('/api/settings/deals', dataPort).catch(() => ({ value: '[]' }));
                deals = parseSetting(legacySetting);
            }
            deals = deals.filter(deal => deal && deal.status !== 'disabled' &&
                (deal.expiryType !== 'temporary' || !deal.expiryDate ||
                    (Number.isFinite(new Date(deal.expiryDate).getTime()) &&
                        new Date(deal.expiryDate).getTime() >= Date.now())));
            sendJson(response, 200, deals);
        } catch (error) {
            console.error('Public customer deals request failed:', error.message);
            sendJson(response, 502, { error: 'Customer deals are temporarily unavailable' });
        }
        return;
    }

    if (request.method === 'GET' && pathname === '/api/hall_tables') {
        try {
            let tables = [];
            const [appSetting, directSetting, serverRows] = await Promise.all([
                upstreamJson('/api/settings/appdata%3Aall_hall_tables').catch(() => ({ value: '[]' })),
                upstreamJson('/api/settings/all_hall_tables').catch(() => ({ value: '[]' })),
                upstreamJson('/api/hall_tables').catch(() => [])
            ]);
            try {
                const appTables = appSetting && appSetting.value && appSetting.value !== '__deleted__'
                    ? JSON.parse(appSetting.value) : [];
                const directTables = directSetting && directSetting.value && directSetting.value !== '__deleted__'
                    ? JSON.parse(directSetting.value) : [];
                tables = Array.isArray(appTables) && appTables.length ? appTables :
                    (Array.isArray(directTables) ? directTables : []);
            } catch (error) {
                tables = [];
            }
            if (!tables.length && Array.isArray(serverRows)) tables = serverRows;
            tables = Array.isArray(tables) ? tables.map(table => ({
                id: table.id,
                number: table.number,
                hallId: table.hallId || '',
                occupied: !!table.occupied
            })) : [];
            sendJson(response, 200, tables);
        } catch (error) {
            console.error('Public table list request failed:', error.message);
            sendJson(response, 502, { error: 'Table list is temporarily unavailable' });
        }
        return;
    }

    if (pathname === '/api/online_orders' && request.method === 'POST') {
        if (!allowOrder(remoteAddress(request))) {
            sendJson(response, 429, { error: 'Too many order attempts. Please try again later.' });
            return;
        }
        try {
            const menuStatus = await getPublicMenuStatus(UPSTREAM_PORT);
            if (!menuStatus.open) {
                sendJson(response, 403, { error: menuStatus.message || 'عذرًا، الفرع مغلق الآن.' });
                return;
            }

            let rawBody = await readRequestBody(request);
            const order = JSON.parse(rawBody);
            const requiresPhone = order && order.saleType === 'توصيل';
            if (!order || !Array.isArray(order.items) || order.items.length === 0 ||
                order.items.length > 100 || !String(order.customer_name || '').trim() ||
                (requiresPhone && !/^\d{11}$/.test(String(order.customer_phone || '').trim())) ||
                !Number.isFinite(Number(order.total)) || Number(order.total) < 0) {
                sendJson(response, 400, { error: 'Order details are invalid' });
                return;
            }

            const dataPort = UPSTREAM_PORT;
            const stoppedSetting = await upstreamJson('/api/settings/stopped_products', dataPort)
                .catch(() => ({ value: '[]' }));
            let stoppedProducts = [];
            try {
                stoppedProducts = typeof stoppedSetting.value === 'string'
                    ? JSON.parse(stoppedSetting.value || '[]')
                    : (Array.isArray(stoppedSetting.value) ? stoppedSetting.value : []);
                if (!Array.isArray(stoppedProducts)) stoppedProducts = [];
                stoppedProducts = stoppedProducts.map(name => String(name).trim());
            } catch (error) {
                stoppedProducts = [];
            }
            if (!order.branch_id) order.branch_id = '1';
            if (!order.branch_name) order.branch_name = 'الفرع الرئيسي';
            if (order.saleType === 'توصيل' && !order.delivery_area_id) order.delivery_area_id = '1';
            rawBody = JSON.stringify(order);
            let stoppedItem = order.items.find(item => stoppedProducts.includes(String(item.name || '').trim()));
            if (!stoppedItem) {
                for (const item of order.items) {
                    const components = item.isDeal && Array.isArray(item.components) ? item.components : [];
                    const unavailableComponent = components.find(component =>
                        stoppedProducts.includes(String(component.productName || '').trim()));
                    if (unavailableComponent) {
                        stoppedItem = { name: item.name, componentName: unavailableComponent.productName };
                        break;
                    }
                }
            }
            if (stoppedItem) {
                const message = stoppedItem.componentName
                    ? `عذراً، العرض "${stoppedItem.name}" يحتوي على الصنف "${stoppedItem.componentName}" غير المتوفر حالياً.`
                    : `عذراً، الصنف "${stoppedItem.name}" غير متاح الآن.`;
                sendJson(response, 409, { error: message });
                return;
            }

            const result = await upstreamRequest('/api/online_orders', 'POST', rawBody, dataPort);
            if (result.status < 200 || result.status >= 300) {
                console.error(`Restaurant server rejected an online order: HTTP ${result.status}`);
            }
            response.writeHead(result.status, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store'
            });
            response.end(result.body);
        } catch (error) {
            console.error('Public order submission failed:', error.message);
            sendJson(response, 400, { error: 'Order could not be submitted' });
        }
        return;
    }

    if (pathname === '/api/online_orders' && request.method === 'GET') {
        const status = url.searchParams.get('status') || 'all';
        const customerSessionId = url.searchParams.get('customer_session_id') || '';
        if (!['all', 'pending', 'accepted', 'rejected'].includes(status)) {
            sendJson(response, 400, { error: 'Unsupported order status filter' });
            return;
        }
        try {
            const rows = await upstreamJson(`/api/online_orders?status=${encodeURIComponent(status)}`);
            let publicRows = Array.isArray(rows) ? rows.map(publicOrder) : [];
            if (customerSessionId) {
                publicRows = publicRows.filter(row =>
                    String(row.customer_session_id || '') === customerSessionId
                );
            }
            sendJson(response, 200, publicRows);
        } catch (error) {
            console.error('Public order status list request failed:', error.message);
            sendJson(response, 502, { error: 'Order status is temporarily unavailable' });
        }
        return;
    }

    const orderMatch = pathname.match(/^\/api\/online_orders\/(\d{1,12})$/);
    if (request.method === 'DELETE' && orderMatch) {
        try {
            const result = await upstreamRequest(`/api/online_orders/${orderMatch[1]}`, 'DELETE');
            response.writeHead(result.status, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store'
            });
            response.end(result.body);
        } catch (error) {
            sendJson(response, 502, { error: 'تعذر حذف الطلب من الخادم' });
        }
        return;
    }
    if (request.method === 'GET' && orderMatch) {
        try {
            const order = await upstreamJson(`/api/online_orders/${orderMatch[1]}`);
            let payload = {};
            try {
                payload = typeof order.order_data === 'string'
                    ? JSON.parse(order.order_data)
                    : (order.order_data || {});
            } catch (error) {
                payload = {};
            }
            sendJson(response, 200, {
                ...payload,
                id: order.id,
                order_number: order.order_number,
                status: order.status,
                prep_status: order.prep_status || '',
                cancellation_reason: order.cancellation_reason || '',
                system_invoice_number: order.system_invoice_number || '',
                items: Array.isArray(payload.items) ? payload.items : [],
                total: payload.total ?? order.total
            });
        } catch (error) {
            sendJson(response, 404, { error: 'Order not found' });
        }
        return;
    }

    sendJson(response, 404, { error: 'Not found' });
});

server.listen(PORT, HOST, () => {
    console.log(`Customer menu public proxy listening on http://${HOST}:${PORT}`);
});

server.on('error', error => {
    console.error('Customer menu public proxy failed:', error.message);
    process.exitCode = 1;
});
