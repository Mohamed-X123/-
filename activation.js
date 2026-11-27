(function () {
    'use strict';

    const apiOrigin = () => window.POS_API_ORIGIN || window.location.origin;

    window.POSActivation = {
        async getStatus() {
            const response = await fetch(`${apiOrigin()}/api/check-activation`, { cache: 'no-store' });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || 'تعذر التحقق من التفعيل.');
            return result;
        },
        async activate(key) {
            const response = await fetch(`${apiOrigin()}/api/activate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ key })
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || 'كود التفعيل غير صالح.');
            return result;
        }
    };
})();
