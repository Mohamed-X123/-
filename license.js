(function () {
    'use strict';

    const apiOrigin = () => window.POS_API_ORIGIN || window.location.origin;

    async function request(path, options) {
        const response = await fetch(`${apiOrigin()}/api/${path}`, options);
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || 'تعذر التحقق من الترخيص.');
        }
        return result;
    }

    window.LicenseSystem = {
        async getSystemInfo() {
            return request('machine-id', { cache: 'no-store' });
        },
        async activate(licenseKey) {
            try {
                await request('activate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ key: licenseKey })
                });
                return { success: true };
            } catch (error) {
                return { success: false, error: error.message };
            }
        },
        async isActivated() {
            const result = await request('check-activation', { cache: 'no-store' });
            return result.activated === true;
        },
        async check() {
            const result = await request('check-activation', { cache: 'no-store' });
            return {
                valid: result.activated === true,
                activated: result.activated === true,
                machineId: result.machineId || ''
            };
        }
    };
})();
