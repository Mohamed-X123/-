/**
 * System Activation Logic
 * This file handles the registration/activation of the system on the device.
 * Password: 21102002
 */
(function () {
    const ACTIVATION_CODE = '21102002';
    const STORAGE_KEY = 'pos_system_activated_v1';

    function initActivation() {
        if (localStorage.getItem(STORAGE_KEY) === 'true') {
            return;
        }

        // Create the activation interface
        injectStyles();
        showActivationOverlay();
    }

    function injectStyles() {
        const style = document.createElement('style');
        style.id = 'activation-styles';
        style.innerHTML = `
            #activation-screen-overlay {
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: #0f172a;
                z-index: 2147483647;
                display: flex;
                align-items: center;
                justify-content: center;
                font-family: 'Segoe UI', Arial, sans-serif;
                direction: rtl;
            }
            .activation-card {
                background: rgba(30, 41, 59, 0.7);
                backdrop-filter: blur(16px);
                -webkit-backdrop-filter: blur(16px);
                border: 1px solid rgba(255, 255, 255, 0.1);
                padding: 40px;
                border-radius: 24px;
                box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5);
                width: 100%;
                max-width: 400px;
                text-align: center;
                animation: contentFadeIn 0.5s cubic-bezier(0.16, 1, 0.3, 1);
            }
            @keyframes contentFadeIn {
                from { opacity: 0; transform: scale(0.9) translateY(20px); }
                to { opacity: 1; transform: scale(1) translateY(0); }
            }
            .activation-card h1 {
                color: #f8fafc;
                font-size: 24px;
                margin-bottom: 8px;
                font-weight: 700;
            }
            .activation-card p {
                color: #94a3b8;
                font-size: 14px;
                margin-bottom: 32px;
            }
            .input-group {
                margin-bottom: 24px;
                text-align: right;
            }
            .input-group label {
                display: block;
                color: #cbd5e1;
                margin-bottom: 8px;
                font-size: 13px;
                padding-right: 4px;
            }
            .input-group input {
                width: 100%;
                padding: 14px 16px;
                background: rgba(0, 0, 0, 0.2);
                border: 1.5px solid rgba(255, 255, 255, 0.1);
                border-radius: 12px;
                color: white;
                font-size: 18px;
                text-align: center;
                letter-spacing: 4px;
                transition: all 0.3s ease;
                box-sizing: border-box;
            }
            .input-group input:focus {
                outline: none;
                border-color: #3b82f6;
                background: rgba(0, 0, 0, 0.4);
                box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.1);
            }
            .activate-button {
                width: 100%;
                padding: 14px;
                background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%);
                border: none;
                border-radius: 12px;
                color: white;
                font-size: 16px;
                font-weight: 600;
                cursor: pointer;
                transition: all 0.3s ease;
                box-shadow: 0 4px 12px rgba(37, 99, 235, 0.3);
            }
            .activate-button:hover {
                transform: translateY(-2px);
                box-shadow: 0 6px 20px rgba(37, 99, 235, 0.4);
                filter: brightness(1.1);
            }
            .activate-button:active {
                transform: translateY(0);
            }
            .error-message {
                color: #f43f5e;
                font-size: 12px;
                margin-top: 12px;
                display: none;
                background: rgba(244, 63, 94, 0.1);
                padding: 8px;
                border-radius: 8px;
            }
            /* Hide all other content when not activated */
            body.not-activated > *:not(#activation-screen-overlay) {
                display: none !important;
            }
            body.not-activated {
                overflow: hidden !important;
                background: #0f172a !important;
            }
        `;
        document.head.appendChild(style);
    }

    function showActivationOverlay() {
        document.body.classList.add('not-activated');

        const overlay = document.createElement('div');
        overlay.id = 'activation-screen-overlay';
        overlay.innerHTML = `
            <div class="activation-card">
                <h1>تفعيل النظام</h1>
                <p>يرجى إدخال رمز التفعيل الخاص بالجهاز للمتابعة</p>
                
                <div class="input-group">
                    <label>رمز التفعيل</label>
                    <input type="text" id="activation-password-input" placeholder="••••••••" autocomplete="off" style="-webkit-text-security: disc;">
                </div>
                
                <button class="activate-button" id="confirm-activation-btn">تأكيد التفعيل</button>
                <div id="activation-error" class="error-message">رمز التفعيل غير صحيح، يرجى المحاولة مرة أخرى</div>
            </div>
        `;

        document.body.appendChild(overlay);

        const input = document.getElementById('activation-password-input');
        const btn = document.getElementById('confirm-activation-btn');
        const error = document.getElementById('activation-error');

        function handleActivate() {
            if (input.value === ACTIVATION_CODE) {
                localStorage.setItem(STORAGE_KEY, 'true');
                // Success animation
                btn.innerHTML = 'تم التفعيل بنجاح! جارِ التحميل...';
                btn.style.background = '#10b981';
                setTimeout(() => {
                    location.reload();
                }, 1000);
            } else {
                error.style.display = 'block';
                input.value = '';
                input.focus();
                // Shake effect
                document.querySelector('.activation-card').animate([
                    { transform: 'translateX(0)' },
                    { transform: 'translateX(-10px)' },
                    { transform: 'translateX(10px)' },
                    { transform: 'translateX(-10px)' },
                    { transform: 'translateX(10px)' },
                    { transform: 'translateX(0)' }
                ], { duration: 400 });
            }
        }

        btn.addEventListener('click', handleActivate);
        input.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') handleActivate();
        });

        input.focus();
    }

    // Run when script loads or DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initActivation);
    } else {
        initActivation();
    }
})();
