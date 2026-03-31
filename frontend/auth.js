// ================= AUTH.JS =================

// Get active user info from localStorage
function getActiveUser() {
    const token = localStorage.getItem('token');
    const username = localStorage.getItem('username');
    const role = localStorage.getItem('role');

    if (!token || !username || !role) return null;
    return { token, username, role };
}

// Set active user after login
function setActiveUser(data) {
    localStorage.setItem('token', data.token);
    localStorage.setItem('username', data.username);
    localStorage.setItem('role', data.role);
    updateNavbarForUser();
}

// Logout function
function logout() {
    if (confirm('Logout?')) {
        localStorage.removeItem('token');
        localStorage.removeItem('username');
        localStorage.removeItem('role');
        updateNavbarForUser();
        window.location.href = 'index.html';
    }
}

// Update navbar links/buttons based on role
function updateNavbarForUser() {
    const user = getActiveUser();

    const loginNav = document.getElementById('login-nav');
    const registerNav = document.getElementById('register-nav');
    const logoutNav = document.getElementById('logout-nav');
    const usernameDisplay = document.getElementById('username-display');
    const adminNav = document.getElementById('admin-nav');
    const addBookBtn = document.getElementById('add-book-btn');

    if (user) {
        loginNav.style.display = 'none';
        registerNav.style.display = 'none';
        logoutNav.style.display = 'block';
        usernameDisplay.textContent = user.username;

        // Admin-only elements
        if (adminNav) adminNav.style.display = user.role === 'admin' ? 'block' : 'none';
        if (addBookBtn) addBookBtn.style.display = user.role === 'admin' ? 'block' : 'none';
    } else {
        loginNav.style.display = 'block';
        registerNav.style.display = 'block';
        logoutNav.style.display = 'none';
        usernameDisplay.textContent = '';
        if (adminNav) adminNav.style.display = 'none';
        if (addBookBtn) addBookBtn.style.display = 'none';
    }
}

// Helper: fetch with auth token
async function fetchWithAuth(url, options = {}) {
    const token = getActiveUser()?.token;
    if (!options.headers) options.headers = {};
    if (token) options.headers['Authorization'] = `Bearer ${token}`;
    return fetch(url, options);
}

// Expose functions globally
window.updateNavbarForUser = updateNavbarForUser;
window.logout = logout;
window.getActiveUser = getActiveUser;
window.setActiveUser = setActiveUser;
window.fetchWithAuth = fetchWithAuth;

// Initialize navbar on page load
window.addEventListener('DOMContentLoaded', updateNavbarForUser);