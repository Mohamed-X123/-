// ملف الحماية - تعطيل أدوات المطور وزر الماوس الأيمن
// Protection File - Disable Developer Tools and Right Click

(function () {
    'use strict';

    // تعطيل زر الماوس الأيمن (Right Click)
    document.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        return false;
    });

    // تعطيل F12 وأدوات المطور
    document.addEventListener('keydown', function (e) {
        // F12
        if (e.key === 'F12' || e.keyCode === 123) {
            e.preventDefault();
            return false;
        }

        // Ctrl+Shift+I (فتح أدوات المطور)
        if (e.ctrlKey && e.shiftKey && (e.key === 'I' || e.keyCode === 73)) {
            e.preventDefault();
            return false;
        }

        // Ctrl+Shift+J (Console)
        if (e.ctrlKey && e.shiftKey && (e.key === 'J' || e.keyCode === 74)) {
            e.preventDefault();
            return false;
        }

        // Ctrl+Shift+C (Inspect Element)
        if (e.ctrlKey && e.shiftKey && (e.key === 'C' || e.keyCode === 67)) {
            e.preventDefault();
            return false;
        }

        // Ctrl+U (View Source)
        if (e.ctrlKey && (e.key === 'U' || e.keyCode === 85)) {
            e.preventDefault();
            return false;
        }
    });

    // منع اختصارات المطور فقط دون إعادة تحميل قسرية
})();
