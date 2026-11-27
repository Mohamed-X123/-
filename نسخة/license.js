/**
 * LicenseSystem - Handles system activation and license verification
 */
(function () {
    'use strict';

    const STORAGE_KEY = 'systemActivated';
    const LICENSE_KEY_STORAGE = 'systemActivationCode';

    const LicenseSystem = {
        getSystemInfo: function () {
            return { fingerprint: 'portable-license', platform: navigator.platform };
        },
        activate: function (licenseKey) {
            const rawPath = decodeURIComponent(window.location.pathname.split('/').pop()) || 'index.html';
            const PAGE_PATH = rawPath.replace(/\s+/g, '_');
            // Use unified check from activation.js
            if (typeof isValidActivationCode === 'function') {
                if (isValidActivationCode(licenseKey)) {
                    localStorage.setItem('systemActivated_' + PAGE_PATH, 'true');
                    localStorage.setItem('systemActivationCode', licenseKey);
                    return { success: true };
                }
            }
            return { success: false, error: 'كود التفعيل غير صحيح أو تم إيقافه' };
        },
        isActivated: function () {
            const rawPath = decodeURIComponent(window.location.pathname.split('/').pop()) || 'index.html';
            const PAGE_PATH = rawPath.replace(/\s+/g, '_');
            return localStorage.getItem('systemActivated_' + PAGE_PATH) === 'true';
        },
        check: function () {
            const activated = this.isActivated();
            const key = localStorage.getItem('systemActivationCode');
            return {
                valid: activated && !!key,
                activated: activated,
                key: key
            };
        }
    };

    window.LicenseSystem = LicenseSystem;
})();
