//s Get the currently logged-in user
function getActiveUser() {
    const token = localStorage.getItem('token');
    const username = localStorage.getItem('username');
    const role = localStorage.getItem('role');

    if (!token || !username || !role) {
        return null;
    }

    return { token, username, role };
}

// Save login information
function setActiveUser(data) {
    if (!data || !data.token) {
        console.error('Login response does not contain a token.');
        return false;
    }

    let username = data.username || data.user?.username;
    let role = data.role || data.user?.role;

    // Read username and role from the JWT if necessary
    if (!username || !role) {
        try {
            const payload = JSON.parse(
                atob(
                    data.token.split('.')[1]
                        .replace(/-/g, '+')
                        .replace(/_/g, '/')
                )
            );

            username = username || payload.username;
            role = role || payload.role;
        } catch (error) {
            console.error('Could not read JWT payload:', error);
            return false;
        }
    }

    if (!username || !role) {
        console.error('Username or role is missing.');
        return false;
    }

    localStorage.setItem('token', data.token);
    localStorage.setItem('username', username);
    localStorage.setItem('role', role);

    updateNavbarForUser();
    return true;
}

// Show or hide a navbar element
function setElementDisplay(id, display) {
    const element = document.getElementById(id);

    if (element) {
        element.style.display = display;
    }
}

// Update navbar according to login status and role
function updateNavbarForUser() {
    const user = getActiveUser();

    setElementDisplay('login-nav', user ? 'none' : '');
    setElementDisplay('register-nav', user ? 'none' : '');
    setElementDisplay('logout-nav', user ? '' : 'none');

    const usernameDisplay = document.getElementById('username-display');

    if (usernameDisplay) {
        usernameDisplay.textContent = user ? user.username : '';
    }

    setElementDisplay(
        'my-orders-nav',
        user && user.role === 'user' ? '' : 'none'
    );

    setElementDisplay(
        'admin-nav',
        user && user.role === 'admin' ? '' : 'none'
    );

    setElementDisplay(
        'admin-orders-nav',
        user && user.role === 'admin' ? '' : 'none'
    );

    setElementDisplay(
        'admin-supplier-orders-nav',
        user && user.role === 'admin' ? '' : 'none'
    );

    setElementDisplay(
        'supplier-nav',
        user && user.role === 'supplier' ? '' : 'none'
    );

    setElementDisplay(
        'request-admin-nav',
        user && user.role === 'user' ? '' : 'none'
    );
}

// Remove saved login information
function clearActiveUser() {
    localStorage.removeItem('token');
    localStorage.removeItem('username');
    localStorage.removeItem('role');
}

// Log out the current user
function logout(event) {
    if (event) {
        event.preventDefault();
    }

    if (!confirm('Are you sure you want to log out?')) {
        return;
    }

    clearActiveUser();
    updateNavbarForUser();

    window.location.href = 'index.html';
}

// Redirect after login
function redirectAfterLogin() {
    const user = getActiveUser();

    if (!user) {
        window.location.href = 'login.html';
        return;
    }

    switch (user.role) {
        case 'admin':
            window.location.href = 'admin-orders.html';
            break;

        case 'supplier':
            window.location.href = 'supplier.html';
            break;

        case 'user':
            window.location.href = 'index.html';
            break;

        default:
            clearActiveUser();
            window.location.href = 'login.html';
    }
}

// Restrict access to pages by role
function requireRole(allowedRoles) {
    const user = getActiveUser();

    if (!user) {
        window.location.replace('login.html');
        return false;
    }

    if (!allowedRoles.includes(user.role)) {
        alert('You do not have permission to access this page.');

        if (user.role === 'admin') {
            window.location.replace('admin-orders.html');
        } else if (user.role === 'supplier') {
            window.location.replace('supplier.html');
        } else {
            window.location.replace('index.html');
        }

        return false;
    }

    return true;
}

function requireLogin() {
    return requireRole(['user', 'admin', 'supplier']);
}

function requireAdmin() {
    return requireRole(['admin']);
}

function requireSupplier() {
    return requireRole(['supplier']);
}

// Send requests with the saved authentication token
async function fetchWithAuth(url, options = {}) {
    const user = getActiveUser();
    const headers = new Headers(options.headers || {});

    if (user) {
        headers.set('Authorization', `Bearer ${user.token}`);
    }

    if (
        options.body &&
        !(options.body instanceof FormData) &&
        !headers.has('Content-Type')
    ) {
        headers.set('Content-Type', 'application/json');
    }

    const response = await fetch(url, {
        ...options,
        headers
    });

    if (response.status === 401) {
        clearActiveUser();
        updateNavbarForUser();
    }

    return response;
}

// Register navbar event handlers ONCE
document.addEventListener('DOMContentLoaded', function () {
    updateNavbarForUser();

    const logoutLink = document.getElementById('logout-link');

    if (logoutLink) {
        logoutLink.addEventListener('click', logout);
    }

    const requestAdminLink = document.getElementById('request-admin-link');

    if (requestAdminLink) {
        requestAdminLink.addEventListener('click', function (event) {
            event.preventDefault();

            if (typeof window.requestAdmin === 'function') {
                window.requestAdmin();
            } else {
                alert('The admin request function is not configured yet.');
            }
        });
    }
});

// Make functions available to other JavaScript files
window.getActiveUser = getActiveUser;
window.setActiveUser = setActiveUser;
window.updateNavbarForUser = updateNavbarForUser;
window.clearActiveUser = clearActiveUser;
window.logout = logout;
window.redirectAfterLogin = redirectAfterLogin;
window.requireLogin = requireLogin;
window.requireAdmin = requireAdmin;
window.requireSupplier = requireSupplier;
window.requireRole = requireRole;
window.fetchWithAuth = fetchWithAuth;
