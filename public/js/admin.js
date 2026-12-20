const API_BASE = `${window.location.origin}/api`;
let productModal;
let generateAdminModal;
let changePasswordModal;
let googleConfigModal;
let cachedProducts = [];

// Fallback for broken product images without inline onerror attributes (CSP-safe)
document.addEventListener('error', (e) => {
    const target = e.target;
    if (target && target.tagName === 'IMG' && !target.dataset.fallbackApplied) {
        target.dataset.fallbackApplied = '1';
        target.src = './IMG/logo.png';
    }
}, true);

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function safeImageUrl(url) {
    if (!url || typeof url !== 'string') return './IMG/logo.png';
    const trimmed = url.trim();
    if (trimmed.includes('..')) return './IMG/logo.png';
    if (trimmed.startsWith('./') || trimmed.startsWith('/') || trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
        return trimmed;
    }
    return './IMG/logo.png';
}

function getToken() {
    return localStorage.getItem('authToken');
}

function showAlert(message, type = 'success') {
    const box = document.getElementById('global-alert');
    box.className = `alert alert-${type} alert-dismissible fade show`;
    document.getElementById('global-alert-text').textContent = message;
}

function hideAlert() {
    document.getElementById('global-alert').classList.add('d-none');
}

async function apiFetch(endpoint, options = {}) {
    const headers = {
        'Content-Type': 'application/json',
        ...(options.headers || {})
    };
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await fetch(`${API_BASE}${endpoint}`, { ...options, headers, cache: 'no-store' });
    const text = await res.text();
    let data = {};
    try {
        data = text ? JSON.parse(text) : {};
    } catch {
        data = {};
    }
    if (!res.ok) {
        if (res.status === 401 && endpoint !== '/login') {
            localStorage.removeItem('authToken');
            localStorage.removeItem('currentUser');
            showLoginView(data.message || 'Session expired. Please sign in again.');
        }
        throw new Error(data.message || `Request failed (${res.status})`);
    }
    return data;
}

function showLoginView(errorMsg = '') {
    document.getElementById('admin-login-section').classList.remove('d-none');
    document.getElementById('admin-dashboard-section').classList.add('d-none');
    document.getElementById('admin-logout-btn').classList.add('d-none');
    document.getElementById('open-change-password-btn').classList.add('d-none');
    document.getElementById('admin-user-badge').classList.add('d-none');
    const errBox = document.getElementById('login-error');
    if (errorMsg) {
        errBox.textContent = errorMsg;
        errBox.classList.remove('d-none');
    } else {
        errBox.classList.add('d-none');
    }
}

function showDashboardView(user) {
    document.getElementById('admin-login-section').classList.add('d-none');
    document.getElementById('admin-dashboard-section').classList.remove('d-none');
    document.getElementById('admin-logout-btn').classList.remove('d-none');
    document.getElementById('open-change-password-btn').classList.remove('d-none');
    const badge = document.getElementById('admin-user-badge');
    badge.textContent = `${user.name} (${user.email})`;
    badge.classList.remove('d-none');
    refreshAll();
}

async function checkSession() {
    const token = getToken();
    if (!token) {
        showLoginView();
        return;
    }
    try {
        const { user } = await apiFetch('/me');
        if (user.role !== 'admin') {
            showLoginView('Signed-in account does not have admin privileges.');
            return;
        }
        showDashboardView(user);
    } catch {
        showLoginView();
    }
}

async function loadStats() {
    const { stats } = await apiFetch('/admin/stats');
    const bar = document.getElementById('db-status-bar');
    const badge = document.getElementById('db-status-badge');
    const detail = document.getElementById('db-status-detail');
    if (bar && badge && detail) {
        bar.classList.remove('d-none');
        if (stats.isPostgres) {
            badge.className = 'badge bg-success';
            badge.textContent = 'Shared Postgres DB';
            detail.textContent = stats.dbPath;
        } else {
            badge.className = 'badge bg-warning text-dark';
            badge.textContent = 'Local SQLite';
            detail.textContent = stats.dbPath;
        }
    }
    document.getElementById('kpi-products').textContent = stats.products.total;
    document.getElementById('kpi-low-stock').textContent = `${stats.products.low_stock} low stock (≤ 10)`;
    document.getElementById('kpi-revenue').textContent = `GH₵${Number(stats.orders.revenue).toFixed(2)}`;
    document.getElementById('kpi-orders-count').textContent = `${stats.orders.total} total (${stats.orders.open_orders} open)`;
    document.getElementById('kpi-users').textContent = stats.users.total;
    document.getElementById('kpi-users-verified').textContent = `${stats.users.verified} verified`;
    document.getElementById('kpi-feedback').textContent = stats.feedbackCount;
}

async function loadProducts() {
    const search = document.getElementById('admin-product-search').value.trim();
    const category = document.getElementById('admin-category-filter').value;
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (category && category !== 'All') params.set('category', category);

    const { products } = await apiFetch(`/admin/products?${params.toString()}`);
    cachedProducts = products;
    const tbody = document.getElementById('products-table-body');

    if (!products.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted py-4">No products found.</td></tr>';
        return;
    }

    tbody.innerHTML = products.map(p => `
        <tr>
            <td>#${Number(p.id)}</td>
            <td>
                <div class="d-flex align-items-center gap-2">
                    <img src="${escapeHtml(safeImageUrl(p.image_url))}" class="product-thumb">
                    <div>
                        <div class="fw-semibold">${escapeHtml(p.name)}</div>
                        <div class="small text-muted">${escapeHtml(p.description)}</div>
                    </div>
                </div>
            </td>
            <td><span class="badge bg-light text-dark border">${escapeHtml(p.category)}</span></td>
            <td>GH₵${Number(p.price).toFixed(2)}</td>
            <td>
                <div class="btn-group btn-group-sm align-items-center" role="group">
                    <button class="btn btn-outline-secondary btn-stock-dec" data-id="${Number(p.id)}" title="Decrease stock">-</button>
                    <span class="badge ${p.stock <= 10 ? 'bg-warning text-dark' : 'bg-secondary'} mx-1">${Number(p.stock)}</span>
                    <button class="btn btn-outline-secondary btn-stock-inc" data-id="${Number(p.id)}" title="Increase stock">+</button>
                </div>
            </td>
            <td>
                <button class="btn btn-sm ${p.is_active ? 'btn-success' : 'btn-secondary'} btn-toggle-active" data-id="${Number(p.id)}" title="Toggle visibility">
                    ${p.is_active ? 'Active' : 'Hidden'}
                </button>
            </td>
            <td class="text-end">
                <button class="btn btn-sm btn-outline-primary me-1 btn-edit-product" data-id="${Number(p.id)}">
                    <i class="fas fa-edit"></i>
                </button>
                <button class="btn btn-sm btn-outline-danger btn-delete-product" data-id="${Number(p.id)}" data-name="${escapeHtml(p.name)}">
                    <i class="fas fa-trash"></i>
                </button>
            </td>
        </tr>
    `).join('');
}

function formatOrderLocation(loc) {
    if (!loc) return '<span class="text-muted">Not specified</span>';
    const coordMatch = String(loc).match(/(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
    const mapLink = coordMatch
        ? ` <a href="https://www.google.com/maps?q=${encodeURIComponent(coordMatch[1] + ',' + coordMatch[2])}" target="_blank" rel="noopener noreferrer" class="small ms-1" title="Open in Google Maps"><i class="fas fa-external-link-alt"></i></a>`
        : '';
    return `<span class="fw-semibold"><i class="fas fa-map-marker-alt text-danger me-1"></i>${escapeHtml(loc)}</span>${mapLink}`;
}

async function loadOrders() {
    const { orders } = await apiFetch('/admin/orders');
    const tbody = document.getElementById('orders-table-body');
    if (!orders.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-4">No orders placed yet.</td></tr>';
        return;
    }

    const statuses = ['pending', 'processing', 'completed', 'delivered', 'cancelled'];
    tbody.innerHTML = orders.map(o => {
        const itemsText = (o.products || [])
            .map(i => `${escapeHtml(i.name)} × ${Number(i.quantity)}`)
            .join('<br>');
        return `
            <tr>
                <td>#${Number(o.id)}</td>
                <td>
                    <div class="fw-semibold">${escapeHtml(o.customer_name || 'Customer')}</div>
                    <div class="small text-muted">${escapeHtml(o.customer_email || o.user_email || '')}</div>
                </td>
                <td class="small">${formatOrderLocation(o.delivery_location)}</td>
                <td class="small">${itemsText || '-'}</td>
                <td><code class="small">${escapeHtml(o.transaction_ref)}</code></td>
                <td class="fw-semibold">GH₵${Number(o.total_amount).toFixed(2)}</td>
                <td>
                    <select class="form-select form-select-sm order-status-select" data-order-id="${Number(o.id)}">
                        ${statuses.map(s => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                    </select>
                </td>
                <td class="small text-muted">${escapeHtml(o.created_at)}</td>
            </tr>
        `;
    }).join('');
}

async function loadUsers() {
    const { users } = await apiFetch('/admin/users');
    const tbody = document.getElementById('users-table-body');
    if (!users.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-4">No users found.</td></tr>';
        return;
    }

    tbody.innerHTML = users.map(u => `
        <tr>
            <td>#${Number(u.id)}</td>
            <td class="fw-semibold">${escapeHtml(u.name)}</td>
            <td>${escapeHtml(u.email)}</td>
            <td><span class="badge ${u.role === 'admin' ? 'bg-primary' : 'bg-light text-dark border'}">${escapeHtml(u.role)}</span></td>
            <td><span class="badge ${u.is_verified ? 'bg-success' : 'bg-warning text-dark'}">${u.is_verified ? 'Verified' : 'Pending'}</span></td>
            <td>${Number(u.order_count)}</td>
            <td>GH₵${Number(u.total_spent).toFixed(2)}</td>
            <td class="text-end">
                ${!u.is_verified ? `<button class="btn btn-sm btn-outline-success me-1 btn-verify-user" data-id="${Number(u.id)}">Verify</button>` : ''}
                <button class="btn btn-sm btn-outline-secondary btn-toggle-role" data-id="${Number(u.id)}" data-next-role="${u.role === 'admin' ? 'customer' : 'admin'}">
                    ${u.role === 'admin' ? 'Make Customer' : 'Make Admin'}
                </button>
            </td>
        </tr>
    `).join('');
}

async function loadFeedback() {
    const { feedback } = await apiFetch('/admin/feedback');
    const tbody = document.getElementById('feedback-table-body');
    if (!feedback.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted py-4">No customer feedback yet.</td></tr>';
        return;
    }
    tbody.innerHTML = feedback.map(f => `
        <tr>
            <td>#${Number(f.id)}</td>
            <td class="fw-semibold">${escapeHtml(f.name)}</td>
            <td>${escapeHtml(f.message)}</td>
            <td class="small text-muted">${escapeHtml(f.created_at)}</td>
            <td class="text-end">
                <button class="btn btn-sm btn-outline-danger btn-delete-feedback" data-id="${Number(f.id)}">
                    <i class="fas fa-trash"></i>
                </button>
            </td>
        </tr>
    `).join('');
}

async function refreshAll() {
    try {
        await Promise.all([loadStats(), loadProducts(), loadOrders(), loadUsers(), loadFeedback()]);
    } catch (err) {
        showAlert(err.message, 'danger');
    }
}

function setModalImagePreview(url) {
    const clean = safeImageUrl(url);
    document.getElementById('prod-image').value = clean;
    document.getElementById('prod-image-preview').src = clean;
    document.getElementById('prod-image-file').value = '';
    document.getElementById('prod-image-filename').textContent =
        clean && clean !== './IMG/logo.png'
            ? `Current image: ${clean.split('/').pop()} (choose a file to replace)`
            : 'Upload a PNG, JPG, WEBP, or GIF image (max 5 MB).';
}

async function uploadProductImageFile(file) {
    const res = await fetch(`${API_BASE}/admin/upload-image`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${getToken()}`,
            'Content-Type': file.type || 'application/octet-stream'
        },
        body: file
    });
    const text = await res.text();
    let data = {};
    try {
        data = text ? JSON.parse(text) : {};
    } catch {
        data = {};
    }
    if (!res.ok) {
        throw new Error(data.message || `Image upload failed (${res.status})`);
    }
    return data.imageUrl;
}

function setProductModalError(message = '') {
    const el = document.getElementById('product-modal-error');
    if (!el) return;
    if (message) {
        el.textContent = message;
        el.classList.remove('d-none');
    } else {
        el.classList.add('d-none');
    }
}

function openAddProduct() {
    setProductModalError('');
    document.getElementById('productModalTitle').textContent = 'Add Product';
    document.getElementById('prod-id').value = '';
    document.getElementById('prod-name').value = '';
    document.getElementById('prod-category').value = 'Poultry';
    document.getElementById('prod-price').value = '';
    document.getElementById('prod-stock').value = '50';
    setModalImagePreview('./IMG/logo.png');
    document.getElementById('prod-description').value = '';
    document.getElementById('prod-active').checked = true;
    productModal.show();
}

function openEditProduct(id) {
    const p = cachedProducts.find(item => item.id === id);
    if (!p) return;
    setProductModalError('');
    document.getElementById('productModalTitle').textContent = `Edit Product #${p.id}`;
    document.getElementById('prod-id').value = p.id;
    document.getElementById('prod-name').value = p.name;
    document.getElementById('prod-category').value = p.category;
    document.getElementById('prod-price').value = p.price;
    document.getElementById('prod-stock').value = p.stock;
    setModalImagePreview(p.image_url);
    document.getElementById('prod-description').value = p.description || '';
    document.getElementById('prod-active').checked = Boolean(p.is_active);
    productModal.show();
}

async function adjustProductStock(id, delta) {
    const p = cachedProducts.find(item => item.id === id);
    if (!p) return;
    const nextStock = Math.max(0, Number(p.stock) + delta);
    try {
        await apiFetch(`/admin/products/${id}`, {
            method: 'PUT',
            body: JSON.stringify({ stock: nextStock })
        });
        await Promise.all([loadStats(), loadProducts()]);
    } catch (err) {
        showAlert(err.message, 'danger');
    }
}

async function toggleProductActive(id) {
    const p = cachedProducts.find(item => item.id === id);
    if (!p) return;
    try {
        await apiFetch(`/admin/products/${id}`, {
            method: 'PUT',
            body: JSON.stringify({ is_active: !p.is_active })
        });
        showAlert(`"${p.name}" is now ${!p.is_active ? 'Active' : 'Hidden'}.`);
        await Promise.all([loadStats(), loadProducts()]);
    } catch (err) {
        showAlert(err.message, 'danger');
    }
}

async function removeProduct(id, name) {
    if (!confirm(`Delete "${name}" from the database?`)) return;
    try {
        await apiFetch(`/admin/products/${id}`, { method: 'DELETE' });
        showAlert(`Deleted "${name}".`);
        await Promise.all([loadStats(), loadProducts()]);
    } catch (err) {
        showAlert(err.message, 'danger');
    }
}

async function changeOrderStatus(orderId, status) {
    try {
        await apiFetch(`/admin/orders/${orderId}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status })
        });
        showAlert(`Order #${orderId} updated to "${status}".`);
        await loadStats();
    } catch (err) {
        showAlert(err.message, 'danger');
        loadOrders();
    }
}

async function verifyUser(userId) {
    try {
        await apiFetch(`/admin/users/${userId}`, {
            method: 'PATCH',
            body: JSON.stringify({ is_verified: true })
        });
        showAlert(`User #${userId} verified.`);
        await Promise.all([loadStats(), loadUsers()]);
    } catch (err) {
        showAlert(err.message, 'danger');
    }
}

async function toggleUserRole(userId, role) {
    try {
        await apiFetch(`/admin/users/${userId}`, {
            method: 'PATCH',
            body: JSON.stringify({ role })
        });
        showAlert(`User #${userId} role updated to "${role}".`);
        await loadUsers();
    } catch (err) {
        showAlert(err.message, 'danger');
    }
}

async function removeFeedback(id) {
    try {
        await apiFetch(`/admin/feedback/${id}`, { method: 'DELETE' });
        showAlert('Feedback entry removed.');
        await Promise.all([loadStats(), loadFeedback()]);
    } catch (err) {
        showAlert(err.message, 'danger');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    productModal = new bootstrap.Modal(document.getElementById('productModal'));
    generateAdminModal = new bootstrap.Modal(document.getElementById('generateAdminModal'));
    changePasswordModal = new bootstrap.Modal(document.getElementById('changePasswordModal'));
    googleConfigModal = new bootstrap.Modal(document.getElementById('googleConfigModal'));

    document.getElementById('close-alert-btn').addEventListener('click', hideAlert);
    document.getElementById('refresh-all-btn').addEventListener('click', refreshAll);
    document.getElementById('refresh-orders-btn').addEventListener('click', loadOrders);
    document.getElementById('refresh-users-btn').addEventListener('click', loadUsers);
    document.getElementById('refresh-feedback-btn').addEventListener('click', loadFeedback);

    document.getElementById('open-add-product-btn').addEventListener('click', openAddProduct);
    document.getElementById('open-google-config-btn').addEventListener('click', async () => {
        try {
            const cfg = await apiFetch('/auth/config');
            document.getElementById('google-client-id-input').value = cfg.googleClientId || '';
        } catch {
            document.getElementById('google-client-id-input').value = '';
        }
        googleConfigModal.show();
    });
    document.getElementById('open-generate-admin-btn').addEventListener('click', () => {
        document.getElementById('generated-creds-box').classList.add('d-none');
        document.getElementById('gen-admin-email').value = '';
        generateAdminModal.show();
    });
    document.getElementById('open-change-password-btn').addEventListener('click', () => {
        document.getElementById('change-password-form').reset();
        changePasswordModal.show();
    });

    document.getElementById('prod-image-file').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) {
            setModalImagePreview(document.getElementById('prod-image').value);
            return;
        }
        const allowedTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
        if (!allowedTypes.includes(file.type)) {
            showAlert('Please choose a PNG, JPG, WEBP, or GIF image.', 'danger');
            e.target.value = '';
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            showAlert('Image file must be 5 MB or smaller.', 'danger');
            e.target.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            document.getElementById('prod-image-preview').src = reader.result;
        };
        reader.readAsDataURL(file);
        document.getElementById('prod-image-filename').textContent = `Selected: ${file.name}`;
    });

    document.getElementById('admin-product-search').addEventListener('input', loadProducts);
    document.getElementById('admin-category-filter').addEventListener('change', loadProducts);

    document.querySelectorAll('#adminTabs button[data-bs-toggle="tab"]').forEach(tabBtn => {
        tabBtn.addEventListener('shown.bs.tab', (e) => {
            const target = e.target.getAttribute('data-bs-target');
            if (target === '#tab-orders') {
                loadOrders();
                loadStats();
            } else if (target === '#tab-users') {
                loadUsers();
            } else if (target === '#tab-feedback') {
                loadFeedback();
            } else if (target === '#tab-products') {
                loadProducts();
            }
        });
    });

    document.getElementById('products-table-body').addEventListener('click', (e) => {
        const decBtn = e.target.closest('.btn-stock-dec');
        if (decBtn) return adjustProductStock(Number(decBtn.dataset.id), -1);
        const incBtn = e.target.closest('.btn-stock-inc');
        if (incBtn) return adjustProductStock(Number(incBtn.dataset.id), 1);
        const activeBtn = e.target.closest('.btn-toggle-active');
        if (activeBtn) return toggleProductActive(Number(activeBtn.dataset.id));
        const editBtn = e.target.closest('.btn-edit-product');
        if (editBtn) return openEditProduct(Number(editBtn.dataset.id));
        const delBtn = e.target.closest('.btn-delete-product');
        if (delBtn) return removeProduct(Number(delBtn.dataset.id), delBtn.dataset.name);
    });

    document.getElementById('orders-table-body').addEventListener('change', (e) => {
        const select = e.target.closest('.order-status-select');
        if (select) changeOrderStatus(Number(select.dataset.orderId), select.value);
    });

    document.getElementById('users-table-body').addEventListener('click', (e) => {
        const verifyBtn = e.target.closest('.btn-verify-user');
        if (verifyBtn) return verifyUser(Number(verifyBtn.dataset.id));
        const roleBtn = e.target.closest('.btn-toggle-role');
        if (roleBtn) return toggleUserRole(Number(roleBtn.dataset.id), roleBtn.dataset.nextRole);
    });

    document.getElementById('feedback-table-body').addEventListener('click', (e) => {
        const delBtn = e.target.closest('.btn-delete-feedback');
        if (delBtn) return removeFeedback(Number(delBtn.dataset.id));
    });

    document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('admin-email').value.trim();
        const password = document.getElementById('admin-password').value;

        try {
            const data = await apiFetch('/login', {
                method: 'POST',
                body: JSON.stringify({ email, password })
            });
            if (data.user.role !== 'admin') {
                showLoginView('This account is not an admin.');
                return;
            }
            localStorage.setItem('authToken', data.token);
            localStorage.setItem('currentUser', JSON.stringify(data.user));
            showDashboardView(data.user);
        } catch (err) {
            showLoginView(err.message);
        }
    });

    document.getElementById('admin-logout-btn').addEventListener('click', async () => {
        try {
            if (getToken()) {
                await apiFetch('/logout', { method: 'POST' });
            }
        } catch {
            // Continue clearing client state
        }
        localStorage.removeItem('authToken');
        localStorage.removeItem('currentUser');
        showLoginView();
    });

    document.getElementById('product-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        setProductModalError('');
        const id = document.getElementById('prod-id').value;
        const fileInput = document.getElementById('prod-image-file');
        const submitBtn = e.target.querySelector('button[type="submit"]');
        const originalText = submitBtn ? submitBtn.textContent : 'Save Product';
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = 'Saving...';
        }

        try {
            let imageUrl = document.getElementById('prod-image').value.trim() || './IMG/logo.png';
            if (fileInput.files && fileInput.files[0]) {
                imageUrl = await uploadProductImageFile(fileInput.files[0]);
            }

            const payload = {
                name: document.getElementById('prod-name').value.trim(),
                category: document.getElementById('prod-category').value,
                price: Number(document.getElementById('prod-price').value),
                stock: Number(document.getElementById('prod-stock').value),
                image_url: imageUrl,
                description: document.getElementById('prod-description').value.trim(),
                is_active: document.getElementById('prod-active').checked
            };

            if (id) {
                await apiFetch(`/admin/products/${id}`, {
                    method: 'PUT',
                    body: JSON.stringify(payload)
                });
                showAlert(`Updated "${payload.name}".`);
            } else {
                await apiFetch('/admin/products', {
                    method: 'POST',
                    body: JSON.stringify(payload)
                });
                showAlert(`Added "${payload.name}".`);
            }
            productModal.hide();
            await Promise.all([loadStats(), loadProducts()]);
        } catch (err) {
            setProductModalError(err.message);
            showAlert(err.message, 'danger');
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = originalText;
            }
        }
    });

    document.getElementById('generate-admin-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('gen-admin-name').value.trim();
        const email = document.getElementById('gen-admin-email').value.trim();
        try {
            const data = await apiFetch('/admin/users/generate-admin', {
                method: 'POST',
                body: JSON.stringify({ name, email: email || undefined })
            });
            document.getElementById('gen-result-email').textContent = data.user.email;
            document.getElementById('gen-result-password').textContent = data.generatedPassword;
            document.getElementById('generated-creds-box').classList.remove('d-none');
            await Promise.all([loadStats(), loadUsers()]);
        } catch (err) {
            showAlert(err.message, 'danger');
        }
    });

    document.getElementById('copy-generated-creds-btn').addEventListener('click', async () => {
        const email = document.getElementById('gen-result-email').textContent;
        const password = document.getElementById('gen-result-password').textContent;
        try {
            await navigator.clipboard.writeText(`Email: ${email}\nPassword: ${password}`);
            showAlert('Admin credentials copied to clipboard.');
        } catch {
            showAlert('Could not copy automatically; please copy manually.', 'warning');
        }
    });

    document.getElementById('change-password-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const currentPassword = document.getElementById('cp-current').value;
        const newPassword = document.getElementById('cp-new').value;
        try {
            const data = await apiFetch('/admin/change-password', {
                method: 'POST',
                body: JSON.stringify({ currentPassword, newPassword })
            });
            if (data.token) {
                localStorage.setItem('authToken', data.token);
            }
            changePasswordModal.hide();
            showAlert(data.message || 'Password updated.');
        } catch (err) {
            showAlert(err.message, 'danger');
        }
    });

    document.getElementById('google-config-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const googleClientId = document.getElementById('google-client-id-input').value.trim();
        try {
            const data = await apiFetch('/admin/auth-config', {
                method: 'POST',
                body: JSON.stringify({ googleClientId })
            });
            googleConfigModal.hide();
            showAlert(data.message || 'Google Sign-In configuration saved.');
        } catch (err) {
            showAlert(err.message, 'danger');
        }
    });

    checkSession();
});
