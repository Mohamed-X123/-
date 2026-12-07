// auth-check.js

(function () {
    const isLoggedIn = sessionStorage.getItem('isLoggedIn') === 'true';

    if (!isLoggedIn) {
        window.location.replace('login.html');
    }
})();
