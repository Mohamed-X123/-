// auth-check.js

(function () {
    // 1. تحقق مما إذا كان المستخدم قد قام بتسجيل الدخول بالفعل
    const isLoggedIn = sessionStorage.getItem('isLoggedIn') === 'true' || localStorage.getItem('isLoggedIn') === 'true';

    // 2. إذا لم يكن مسجلاً، اطرده فوراً إلى صفحة تسجيل الدخول
    if (!isLoggedIn) {
        window.location.replace('login.html');
    }
})();
