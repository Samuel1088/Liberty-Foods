document.addEventListener("DOMContentLoaded", () => {
    const API_URL = `${window.location.origin}/api`;
    const cartBadge = document.getElementById("cart-badge");
    const cartSummaryItemsElement = document.getElementById("cart-summary-items");
    const cartFooterElement = document.getElementById("cart-footer");
    const confirmPaymentBtn = document.getElementById("confirm-payment-btn");
    const userProfileContent = document.getElementById("user-profile-content");
    const closeCartBtn = document.getElementById("close-cart-btn");

    if (closeCartBtn) {
        closeCartBtn.addEventListener("click", () => {
            document.getElementById("dropdownMenuButton").click();
        });
    }

    // Fallback for broken product/cart images without inline onerror attributes (CSP-safe)
    document.addEventListener("error", (e) => {
        const target = e.target;
        if (target && target.tagName === "IMG" && !target.dataset.fallbackApplied) {
            target.dataset.fallbackApplied = "1";
            target.src = "./IMG/logo.png";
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

    // Load cart from localStorage or initialize as an empty object
    let cart = JSON.parse(localStorage.getItem('shoppingCart')) || {};

    function applyServerCartItems(items) {
        const nextCart = {};
        if (Array.isArray(items)) {
            for (const item of items) {
                const id = String(item.id);
                nextCart[id] = {
                    id: Number(item.id),
                    name: item.name,
                    price: Number(item.price),
                    img: safeImageUrl(item.img),
                    quantity: Number(item.quantity)
                };
            }
        }
        cart = nextCart;
        localStorage.setItem('shoppingCart', JSON.stringify(cart));
        updateCartDisplay();
    }

    async function syncCartToServer() {
        const token = localStorage.getItem('authToken');
        if (!token) return;
        const items = Object.entries(cart).map(([key, item]) => ({
            id: Number(item.id || key),
            quantity: Number(item.quantity)
        }));
        try {
            const res = await fetch(`${API_URL}/cart`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ items })
            });
            if (res.ok) {
                const data = await res.json();
                if (data.success && Array.isArray(data.items)) {
                    applyServerCartItems(data.items);
                }
            }
        } catch (err) {
            console.warn('Cart sync failed:', err);
        }
    }

    async function fetchServerCart() {
        const token = localStorage.getItem('authToken');
        if (!token) return;
        try {
            const res = await fetch(`${API_URL}/cart`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (res.ok) {
                const data = await res.json();
                if (data.success && Array.isArray(data.items)) {
                    applyServerCartItems(data.items);
                }
            }
        } catch (err) {
            console.warn('Failed to fetch saved cart:', err);
        }
    }

    async function mergeLocalCartOnLogin() {
        const token = localStorage.getItem('authToken');
        if (!token) return;
        const guestItems = Object.entries(cart).map(([key, item]) => ({
            id: Number(item.id || key),
            quantity: Number(item.quantity)
        }));
        try {
            const res = await fetch(`${API_URL}/cart/merge`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ items: guestItems })
            });
            if (res.ok) {
                const data = await res.json();
                if (data.success && Array.isArray(data.items)) {
                    applyServerCartItems(data.items);
                }
            }
        } catch (err) {
            console.warn('Cart merge on login failed:', err);
        }
    }

    function saveCart(syncRemote = true) {
        localStorage.setItem('shoppingCart', JSON.stringify(cart));
        if (syncRemote) {
            syncCartToServer();
        }
    }

    document.querySelector('.main-content').addEventListener('click', (e) => {
        if (e.target.classList.contains('add-to-cart')) {
            const button = e.target;
            const id = button.dataset.id;
            const name = button.dataset.name;
            const price = parseFloat(button.dataset.price);
            const img = button.dataset.img;
            addToCart(id, name, price, img);
        }
    });

    cartSummaryItemsElement.addEventListener('click', (e) => {
        const target = e.target;
        if (target.classList.contains('plus-btn') || target.parentElement.classList.contains('plus-btn')) {
            const id = target.dataset.id || target.parentElement.dataset.id;
            changeQuantity(id, 1);
        }
        if (target.classList.contains('minus-btn') || target.parentElement.classList.contains('minus-btn')) {
            const id = target.dataset.id || target.parentElement.dataset.id;
            changeQuantity(id, -1);
        }
    });

    cartFooterElement.addEventListener('click', (e) => {
        if (e.target.id === 'clear-cart-btn') {
            clearCart();
        } else if (e.target.closest('[data-target="#paymentModal"]')) {
            if (!deliveryLocationInput.value) {
                requestLiveLocation();
            }
        }
    });

    // Live Geolocation for Checkout
    const detectLocationBtn = document.getElementById('detect-location-btn');
    const deliveryLocationInput = document.getElementById('delivery-location');
    const deliveryLocationDisplay = document.getElementById('delivery-location-display');
    const locationStatusEl = document.getElementById('location-status');
    const mapContainerEl = document.getElementById('delivery-map-container');
    let deliveryMap = null;
    let deliveryMarker = null;
    let activeWatchId = null;
    let activeWatchTimer = null;

    async function applySelectedCoordinates(lat, lon, accuracyMeters = null, isManualPin = false) {
        const fallbackLabel = `GPS: ${lat.toFixed(5)}, ${lon.toFixed(5)}`;
        let resolvedLabel = fallbackLabel;

        try {
            const res = await fetch(`${API_URL}/reverse-geocode?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`);
            const data = await res.json();
            if (data.success && data.location) {
                resolvedLabel = data.location;
            }
        } catch {
            // Keep coordinate fallback if reverse geocode fails
        }

        deliveryLocationInput.value = resolvedLabel;
        deliveryLocationDisplay.value = resolvedLabel;

        if (isManualPin) {
            locationStatusEl.className = 'form-text text-success';
            locationStatusEl.textContent = `Exact delivery pin set (${lat.toFixed(5)}, ${lon.toFixed(5)}).`;
        } else if (accuracyMeters !== null && accuracyMeters > 200) {
            locationStatusEl.className = 'form-text text-warning';
            locationStatusEl.textContent = `Approximate location captured (±${Math.round(accuracyMeters)}m — desktop IP/Wi-Fi). Drag the pin on the map to adjust to your exact spot.`;
        } else {
            const accLabel = accuracyMeters !== null ? ` (±${Math.round(accuracyMeters)}m accuracy)` : '';
            locationStatusEl.className = 'form-text text-success';
            locationStatusEl.textContent = `Live location captured${accLabel}.`;
        }

        if (window.L) {
            mapContainerEl.classList.remove('d-none');
            if (!deliveryMap) {
                deliveryMap = L.map('delivery-map').setView([lat, lon], accuracyMeters && accuracyMeters > 500 ? 14 : 17);
                L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                    attribution: '&copy; OpenStreetMap'
                }).addTo(deliveryMap);
                deliveryMarker = L.marker([lat, lon], { draggable: true }).addTo(deliveryMap);
                deliveryMarker.on('dragend', () => {
                    const pos = deliveryMarker.getLatLng();
                    applySelectedCoordinates(pos.lat, pos.lng, null, true);
                });
                deliveryMap.on('click', (evt) => {
                    deliveryMarker.setLatLng(evt.latlng);
                    applySelectedCoordinates(evt.latlng.lat, evt.latlng.lng, null, true);
                });
            } else {
                deliveryMap.setView([lat, lon], Math.max(deliveryMap.getZoom(), 16));
                deliveryMarker.setLatLng([lat, lon]);
            }
            setTimeout(() => deliveryMap && deliveryMap.invalidateSize(), 150);
        }
    }

    function stopActiveWatch() {
        if (activeWatchId !== null && navigator.geolocation) {
            navigator.geolocation.clearWatch(activeWatchId);
            activeWatchId = null;
        }
        if (activeWatchTimer !== null) {
            clearTimeout(activeWatchTimer);
            activeWatchTimer = null;
        }
    }

    function requestLiveLocation() {
        if (!navigator.geolocation) {
            locationStatusEl.className = 'form-text text-danger';
            locationStatusEl.textContent = 'Geolocation is not supported by your browser.';
            return;
        }

        stopActiveWatch();
        detectLocationBtn.disabled = true;
        detectLocationBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Refining GPS...';
        locationStatusEl.className = 'form-text text-info';
        locationStatusEl.textContent = 'Getting accurate live location... Please allow location access.';

        let bestPos = null;
        let finalized = false;

        const finalizeWatch = async () => {
            if (finalized) return;
            finalized = true;
            stopActiveWatch();

            if (bestPos) {
                await applySelectedCoordinates(bestPos.coords.latitude, bestPos.coords.longitude, bestPos.coords.accuracy, false);
                detectLocationBtn.disabled = false;
                detectLocationBtn.innerHTML = '<i class="fas fa-sync-alt"></i> Refresh Location';
            } else {
                locationStatusEl.className = 'form-text text-danger';
                locationStatusEl.textContent = 'Location request timed out. Check device GPS/Wi-Fi and try again.';
                detectLocationBtn.disabled = false;
                detectLocationBtn.innerHTML = '<i class="fas fa-location-arrow"></i> Try Again';
            }
        };

        activeWatchId = navigator.geolocation.watchPosition(
            (pos) => {
                if (!bestPos || pos.coords.accuracy < bestPos.coords.accuracy) {
                    bestPos = pos;
                }
                if (pos.coords.accuracy <= 35) {
                    finalizeWatch();
                }
            },
            (err) => {
                if (bestPos) {
                    finalizeWatch();
                    return;
                }
                finalized = true;
                stopActiveWatch();

                if (!window.isSecureContext) {
                    applySelectedCoordinates(5.60370, -0.18700, null, true).then(() => {
                        locationStatusEl.className = 'form-text text-warning';
                        locationStatusEl.textContent = 'Phone GPS requires HTTPS on LAN URLs. Tap or drag the map pin to set your exact delivery spot.';
                    });
                    detectLocationBtn.disabled = false;
                    detectLocationBtn.innerHTML = '<i class="fas fa-location-arrow"></i> Try Again';
                    return;
                }

                const msgMap = {
                    1: 'Location permission denied. Please allow location access in your browser settings and try again.',
                    2: 'Unable to determine your live location. Check device GPS/Wi-Fi and retry.',
                    3: 'Location request timed out. Please try again.'
                };
                locationStatusEl.className = 'form-text text-danger';
                locationStatusEl.textContent = msgMap[err.code] || 'Could not capture live location.';
                detectLocationBtn.disabled = false;
                detectLocationBtn.innerHTML = '<i class="fas fa-location-arrow"></i> Try Again';
            },
            { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
        );

        activeWatchTimer = setTimeout(finalizeWatch, 4500);
    }

    detectLocationBtn.addEventListener('click', requestLiveLocation);
    document.getElementById('paymentModal').addEventListener('shown.bs.modal', () => {
        if (deliveryMap) deliveryMap.invalidateSize();
        if (!deliveryLocationInput.value) {
            requestLiveLocation();
        }
    });

    confirmPaymentBtn.addEventListener('click', () => {
        const token = localStorage.getItem('authToken');
        const email = document.getElementById('email-address').value.trim();
        const deliveryLocation = deliveryLocationInput.value.trim();

        if (!token) {
            alert("You must be logged in to make a payment.");
            return;
        }

        if (!email) {
            alert("Please enter your email address.");
            return;
        }

        if (!deliveryLocation) {
            alert("Please allow live location access to capture your delivery location.");
            requestLiveLocation();
            return;
        }

        const totalAmount = Object.values(cart).reduce((sum, item) => sum + (item.price * item.quantity), 0);
        const cartItems = Object.values(cart);

        confirmPaymentBtn.disabled = true;
        confirmPaymentBtn.textContent = "Processing...";

        fetch(`${API_URL}/initiate-payment`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({
                email: email,
                deliveryLocation: deliveryLocation,
                amount: totalAmount,
                cart: cartItems
            })
        })
            .then(response => response.json())
            .then(data => {
                if (data.success && data.accessCode && window.PaystackPop) {
                    $('#paymentModal').modal('hide');
                    const popup = new window.PaystackPop();
                    popup.resumeTransaction(data.accessCode, {
                        onSuccess: (transaction) => {
                            const ref = transaction.reference || data.reference;
                            window.location.href = `/success.html?reference=${encodeURIComponent(ref)}`;
                        },
                        onCancel: () => {
                            confirmPaymentBtn.disabled = false;
                            confirmPaymentBtn.textContent = "Pay Now";
                        }
                    });
                } else if (data.success && data.authUrl) {
                    window.location.href = data.authUrl;
                } else {
                    alert(data.message || "Payment initiation failed.");
                    confirmPaymentBtn.disabled = false;
                    confirmPaymentBtn.textContent = "Pay Now";
                }
            })
            .catch(error => {
                console.error('Error:', error);
                alert("Failed to connect to payment server.");
                confirmPaymentBtn.disabled = false;
                confirmPaymentBtn.textContent = "Pay Now";
            });
    });

    function addToCart(id, name, price, img) {
        if (cart[id]) {
            cart[id].quantity++;
        } else {
            cart[id] = { id: Number(id), name, price, img: safeImageUrl(img), quantity: 1 };
        }
        saveCart();
        updateCartDisplay();
        alert("Item added to cart! Check the bottom right to access the cart.");
    }

    function changeQuantity(id, amount) {
        if (cart[id]) {
            cart[id].quantity += amount;
            if (cart[id].quantity <= 0) {
                delete cart[id];
            }
        }
        saveCart();
        updateCartDisplay();
    }

    function clearCart() {
        if (confirm('Are you sure you want to clear your cart?')) {
            cart = {};
            saveCart();
            updateCartDisplay();
        }
    }

    function updateCartDisplay() {
        const totalItems = Object.values(cart).reduce((sum, item) => sum + item.quantity, 0);
        cartBadge.textContent = totalItems;

        cartSummaryItemsElement.innerHTML = "";
        cartFooterElement.innerHTML = "";

        if (Object.keys(cart).length === 0) {
            cartSummaryItemsElement.innerHTML = '<div class="text-center text-muted p-3">Cart is empty</div>';
            return;
        }

        let grandTotal = 0;
        Object.entries(cart).forEach(([id, item]) => {
            const safeId = escapeHtml(id);
            const safeName = escapeHtml(item.name);
            const safeImg = escapeHtml(safeImageUrl(item.img));
            const price = Number(item.price) || 0;
            const qty = Number(item.quantity) || 0;
            grandTotal += price * qty;
            cartSummaryItemsElement.innerHTML += `
            <div class="d-flex align-items-center p-2 border-bottom">
                <img src="${safeImg}" alt="${safeName}" style="width: 50px; height: 50px; object-fit: cover; border-radius: 4px;">
                <div class="flex-grow-1 mx-2">
                    <div class="font-weight-bold" style="font-size: 0.9rem;">${safeName}</div>
                    <div class="text-muted" style="font-size: 0.8rem;">GH₵${price.toFixed(2)}</div>
                </div>
                <div class="d-flex align-items-center">
                    <button class="btn btn-sm btn-outline-secondary minus-btn" data-id="${safeId}">-</button>
                    <span class="mx-2">${qty}</span>
                    <button class="btn btn-sm btn-outline-secondary plus-btn" data-id="${safeId}">+</button>
                </div>
            </div>`;
        });

        cartFooterElement.innerHTML = `
        <div class="d-flex justify-content-between align-items-center font-weight-bold p-2">
            <span>Grand Total:</span>
            <span>GH₵${grandTotal.toFixed(2)}</span>
        </div>
        <button class="btn btn-primary btn-block mt-2" data-toggle="modal" data-target="#paymentModal">
            Proceed to Checkout
        </button>
        <button class="btn btn-outline-danger btn-sm btn-block mt-2" id="clear-cart-btn">Clear Cart</button>`;

        const modalTotalEl = document.querySelector('.grand-total-modal');
        if (modalTotalEl) {
            modalTotalEl.innerHTML = `<strong>Grand Total: GH₵${grandTotal.toFixed(2)}</strong>`;
        }
        const emailInput = document.getElementById('email-address');
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || 'null');
        if (emailInput && !emailInput.value && currentUser && currentUser.email) {
            emailInput.value = currentUser.email;
        }
    }

    updateCartDisplay();

    const shopNowButton = document.querySelector('a[href="#products"]');
    if (shopNowButton) {
        shopNowButton.addEventListener('click', function (e) {
            e.preventDefault();
            const targetId = this.getAttribute('href');
            const targetElement = document.querySelector(targetId);
            if (targetElement) {
                const targetPosition = targetElement.getBoundingClientRect().top + window.pageYOffset;
                const startPosition = window.pageYOffset;
                const distance = targetPosition - startPosition;
                const duration = 500;
                let start = null;

                function step(timestamp) {
                    if (!start) start = timestamp;
                    const progress = timestamp - start;
                    const ease = t => t * (2 - t);
                    window.scrollTo(0, startPosition + distance * ease(Math.min(progress / duration, 1)));
                    if (progress < duration) window.requestAnimationFrame(step);
                }
                window.requestAnimationFrame(step);
            }
        });
    }

    const feedbackForm = document.getElementById('feedback-form');
    if (feedbackForm) {
        feedbackForm.addEventListener('submit', function (e) {
            e.preventDefault();

            const submitBtn = this.querySelector('button[type="submit"]');
            const originalText = submitBtn.textContent;
            submitBtn.disabled = true;
            submitBtn.textContent = 'Sending...';

            const name = this.querySelector('[name="name"]').value.trim();
            const message = this.querySelector('[name="message"]').value.trim();

            fetch(`${API_URL}/feedback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, message })
            })
                .then(response => response.json())
                .then(data => {
                    if (data.success) {
                        alert('Thank you for your feedback!');
                        feedbackForm.reset();
                    } else {
                        alert(data.message || 'Something went wrong. Please try again.');
                    }
                })
                .catch(() => alert('Something went wrong. Please try again.'))
                .finally(() => {
                    submitBtn.disabled = false;
                    submitBtn.textContent = originalText;
                });
        });
    }

    const productListEl = document.getElementById('product-list');
    const searchInput = document.getElementById('product-search');
    const categoryFilter = document.getElementById('category-filter');

    async function loadStoreProducts() {
        const search = searchInput.value.trim();
        const category = categoryFilter.value;
        const params = new URLSearchParams();
        if (search) params.set('search', search);
        if (category && category !== 'All') params.set('category', category);

        try {
            const res = await fetch(`${API_URL}/products?${params.toString()}`, { cache: 'no-store' });
            const data = await res.json();
            if (!data.success) throw new Error(data.message || 'Failed to load products');

            if (!data.products.length) {
                productListEl.innerHTML = '<div class="col-12 text-center py-5 text-muted">No matching products found.</div>';
                return;
            }

            productListEl.innerHTML = data.products.map(p => {
                const outOfStock = Number(p.stock) <= 0;
                const safeImg = escapeHtml(safeImageUrl(p.image_url));
                return `
                <div class="col-md-3 mb-4">
                    <div class="card h-100">
                        <img src="${safeImg}" class="card-img-top" alt="${escapeHtml(p.name)}">
                        <div class="card-body d-flex flex-column">
                            <div class="d-flex justify-content-between align-items-start mb-1">
                                <h5 class="card-title mb-0">${escapeHtml(p.name)}</h5>
                            </div>
                            <small class="text-muted mb-2">${escapeHtml(p.category)}${outOfStock ? ' • Out of stock' : ` • ${p.stock} in stock`}</small>
                            <p class="card-text font-weight-bold mt-auto">GH&#8373;${Number(p.price).toFixed(2)}</p>
                            <button class="btn btn-primary add-to-cart" ${outOfStock ? 'disabled' : ''}
                                data-id="${p.id}"
                                data-name="${escapeHtml(p.name)}"
                                data-price="${Number(p.price).toFixed(2)}"
                                data-img="${safeImg}">
                                ${outOfStock ? 'Out of Stock' : 'Add to Cart'}
                            </button>
                        </div>
                    </div>
                </div>
            `;
            }).join('');
        } catch (err) {
            console.error('Error loading products:', err);
            productListEl.innerHTML = '<div class="col-12 text-center py-5 text-danger">Unable to load products from the database.</div>';
        }
    }

    searchInput.addEventListener('input', loadStoreProducts);
    categoryFilter.addEventListener('change', loadStoreProducts);
    loadStoreProducts();

    function renderUserProfile() {
        let user = JSON.parse(localStorage.getItem('currentUser'));
        if (user && user.role === 'admin') {
            localStorage.removeItem('currentUser');
            localStorage.removeItem('authToken');
            user = null;
        }
        if (user) {
            userProfileContent.innerHTML = `
            <div class="text-center">
                <div class="mb-2"><i class="fas fa-user-circle fa-3x text-primary"></i></div>
                <h5>${escapeHtml(user.name)}</h5>
                <p class="text-muted small">${escapeHtml(user.email)}</p>
                <hr>
                <button id="my-orders-btn" class="btn btn-info btn-sm btn-block mb-2">My Orders</button>
                <button id="logout-btn" class="btn btn-danger btn-sm btn-block">Logout</button>
            </div>
        `;
            document.getElementById('my-orders-btn').addEventListener('click', showMyOrders);
            document.getElementById('logout-btn').addEventListener('click', async () => {
                const token = localStorage.getItem('authToken');
                if (token) {
                    try {
                        await fetch(`${API_URL}/logout`, {
                            method: 'POST',
                            headers: { 'Authorization': `Bearer ${token}` }
                        });
                    } catch {
                        // Continue clearing client state even if offline
                    }
                }
                localStorage.removeItem('currentUser');
                localStorage.removeItem('authToken');
                cart = {};
                localStorage.removeItem('shoppingCart');
                updateCartDisplay();
                renderUserProfile();
            });
        } else {
            userProfileContent.innerHTML = `
            <div id="login-view">
                <h6 class="text-center mb-3">Sign In</h6>
                <div id="alert-msg" class="alert alert-danger p-1 small" style="display:none;"></div>
                <form id="login-form">
                    <div class="form-group">
                        <input type="email" id="login-email" class="form-control form-control-sm" placeholder="Email" required>
                    </div>
                    <div class="form-group">
                        <input type="password" id="login-password" class="form-control form-control-sm" placeholder="Password" required>
                    </div>
                    <button type="submit" class="btn btn-primary btn-sm btn-block">Login</button>
                </form>
                <div class="my-2 text-center text-muted small">- OR -</div>
                <div id="google-btn-login" class="d-flex justify-content-center"></div>
                <p class="text-center mt-2 small">New here? <a href="#" id="show-signup">Sign Up</a></p>
            </div>
            <div id="signup-view" style="display:none;">
                <h6 class="text-center mb-3">Create Account</h6>
                <div id="signup-alert-msg" class="alert alert-info p-1 small" style="display:none;"></div>
                <form id="signup-form">
                    <div class="form-group">
                        <input type="text" id="signup-name" class="form-control form-control-sm" placeholder="Full Name" required>
                    </div>
                    <div class="form-group">
                        <input type="email" id="signup-email" class="form-control form-control-sm" placeholder="Email" required>
                    </div>
                    <div class="form-group">
                        <input type="password" id="signup-password" class="form-control form-control-sm" placeholder="Password" required>
                        <div class="progress mt-1" style="height: 4px;">
                            <div id="signup-strength-bar" class="progress-bar" role="progressbar" style="width: 0%;"></div>
                        </div>
                        <small id="signup-strength-text" class="form-text text-muted" style="font-size: 0.72rem;">
                            Use 8+ chars with uppercase, lowercase, number &amp; symbol.
                        </small>
                    </div>
                    <button type="submit" id="signup-submit-btn" class="btn btn-success btn-sm btn-block" disabled>Sign Up</button>
                </form>
                <div class="my-2 text-center text-muted small">- OR -</div>
                <div id="google-btn-signup" class="d-flex justify-content-center"></div>
                <p class="text-center mt-2 small">Already have an account? <a href="#" id="show-login">Login</a></p>
            </div>
        `;

            document.getElementById('show-signup').addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                document.getElementById('login-view').style.display = 'none';
                document.getElementById('signup-view').style.display = 'block';
            });
            document.getElementById('show-login').addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                document.getElementById('signup-view').style.display = 'none';
                document.getElementById('login-view').style.display = 'block';
            });

            let googleInitDone = false;
            async function setupGoogleButtons() {
                const loginEl = document.getElementById('google-btn-login');
                const signupEl = document.getElementById('google-btn-signup');
                if (!loginEl && !signupEl) return;

                try {
                    const cfgRes = await fetch(`${API_URL}/auth/config`);
                    const cfg = await cfgRes.json();

                    if (!cfg.googleSignInEnabled || !cfg.googleClientId) {
                        const fallbackHtml = `
                        <button type="button" class="btn btn-outline-secondary btn-sm btn-block google-setup-hint">
                            <i class="fab fa-google mr-1"></i> Continue with Google (Configure Client ID)
                        </button>`;
                        if (loginEl) loginEl.innerHTML = fallbackHtml;
                        if (signupEl) signupEl.innerHTML = fallbackHtml;
                        document.querySelectorAll('.google-setup-hint').forEach(btn => {
                            btn.addEventListener('click', () => {
                                const alertBox = document.getElementById('alert-msg');
                                if (alertBox) {
                                    alertBox.textContent = 'Google Sign-In is not configured yet. Please contact the store administrator.';
                                    alertBox.style.display = 'block';
                                }
                            });
                        });
                        return;
                    }

                    const tryRender = (attempts = 0) => {
                        if (window.google && window.google.accounts && window.google.accounts.id) {
                            if (!googleInitDone) {
                                google.accounts.id.initialize({
                                    client_id: cfg.googleClientId,
                                    callback: handleGoogleResponse
                                });
                                googleInitDone = true;
                            }
                            if (loginEl) google.accounts.id.renderButton(loginEl, { theme: "outline", size: "medium", width: "250" });
                            if (signupEl) google.accounts.id.renderButton(signupEl, { theme: "outline", size: "medium", width: "250" });
                        } else if (attempts < 25) {
                            setTimeout(() => tryRender(attempts + 1), 200);
                        }
                    };
                    tryRender();
                } catch (err) {
                    console.error('Failed to load Google Sign-In config:', err);
                }
            }

            setupGoogleButtons();

            document.getElementById('login-form').addEventListener('submit', (e) => {
                e.preventDefault();
                const email = e.target.querySelector('input[type="email"]').value;
                const password = e.target.querySelector('input[type="password"]').value;
                const alertBox = document.getElementById('alert-msg');

                fetch(`${API_URL}/login`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, password })
                })
                    .then(res => res.json())
                    .then(async data => {
                        if (data.success) {
                            localStorage.setItem('currentUser', JSON.stringify(data.user));
                            localStorage.setItem('authToken', data.token);
                            await mergeLocalCartOnLogin();
                            renderUserProfile();
                        } else {
                            alertBox.textContent = data.message;
                            alertBox.style.display = 'block';
                        }
                    });
            });

            const signupNameInput = document.getElementById('signup-name');
            const signupEmailInput = document.getElementById('signup-email');
            const signupPasswordInput = document.getElementById('signup-password');
            const signupSubmitBtn = document.getElementById('signup-submit-btn');
            const strengthBar = document.getElementById('signup-strength-bar');
            const strengthText = document.getElementById('signup-strength-text');

            const COMMON_WEAK_PASSWORDS = new Set([
                'password', 'password1', 'password123', 'password123!', 'passw0rd', 'p@ssword', 'p@ssword1', 'p@ssw0rd',
                '12345678', '123456789', '1234567890', 'qwerty123', 'qwerty123!', 'qwertyuiop',
                'admin123', 'admin@123', 'letmein', 'welcome1', 'welcome123', 'welcome123!',
                'abc12345', 'iloveyou', 'changeme', 'libertyfoods', 'liberty123', 'liberty123!'
            ]);

            function checkPasswordStrength(pw, nameVal = '', emailVal = '') {
                const checks = [
                    { ok: pw.length >= 8 && pw.length <= 128, label: '8+ chars' },
                    { ok: /[A-Z]/.test(pw), label: 'uppercase' },
                    { ok: /[a-z]/.test(pw), label: 'lowercase' },
                    { ok: /[0-9]/.test(pw), label: 'number' },
                    { ok: /[^A-Za-z0-9\s]/.test(pw), label: 'symbol' }
                ];
                const missing = checks.filter(c => !c.ok).map(c => c.label);
                const noRepeat = !/(.)\1{3,}/.test(pw);
                const lower = pw.toLowerCase();
                const notCommon = !COMMON_WEAK_PASSWORDS.has(lower);
                const emailLocal = emailVal.split('@')[0].trim().toLowerCase();
                const noPersonal = !(emailLocal.length >= 3 && lower.includes(emailLocal)) &&
                    !(nameVal.trim().length >= 3 && lower.includes(nameVal.trim().toLowerCase()));
                const passed = checks.filter(c => c.ok).length;
                const valid = missing.length === 0 && noRepeat && notCommon && noPersonal;
                return { passed, missing, noRepeat, notCommon, noPersonal, valid };
            }

            function updateSignupStrengthUI() {
                const pw = signupPasswordInput.value;
                const nameVal = signupNameInput.value;
                const emailVal = signupEmailInput.value;
                const res = checkPasswordStrength(pw, nameVal, emailVal);
                const pct = (res.passed / 5) * 100;
                strengthBar.style.width = `${pct}%`;

                if (!pw) {
                    strengthBar.className = 'progress-bar';
                    strengthText.className = 'form-text text-muted';
                    strengthText.textContent = 'Use 8+ chars with uppercase, lowercase, number & symbol.';
                    signupSubmitBtn.disabled = true;
                } else if (!res.valid) {
                    strengthBar.className = `progress-bar ${res.passed >= 3 ? 'bg-warning' : 'bg-danger'}`;
                    strengthText.className = 'form-text text-danger';
                    const hints = [...res.missing];
                    if (!res.noRepeat) hints.push('avoid 4+ repeated chars');
                    if (!res.notCommon) hints.push('avoid common password');
                    if (!res.noPersonal) hints.push('avoid name/email');
                    strengthText.textContent = `Weak — needs: ${hints.join(', ')}`;
                    signupSubmitBtn.disabled = true;
                } else {
                    strengthBar.className = 'progress-bar bg-success';
                    strengthText.className = 'form-text text-success';
                    strengthText.textContent = 'Strong password — ready to create account';
                    signupSubmitBtn.disabled = false;
                }
            }

            signupPasswordInput.addEventListener('input', updateSignupStrengthUI);
            signupPasswordInput.addEventListener('keyup', updateSignupStrengthUI);
            signupPasswordInput.addEventListener('change', updateSignupStrengthUI);
            signupNameInput.addEventListener('input', updateSignupStrengthUI);
            signupEmailInput.addEventListener('input', updateSignupStrengthUI);
            updateSignupStrengthUI();

            document.getElementById('signup-form').addEventListener('submit', (e) => {
                e.preventDefault();
                const name = signupNameInput.value;
                const email = signupEmailInput.value;
                const password = signupPasswordInput.value;
                const alertBox = document.getElementById('signup-alert-msg');

                const strength = checkPasswordStrength(password, name, email);
                if (!strength.valid) {
                    alertBox.className = 'alert alert-danger p-1 small';
                    const hints = [...strength.missing];
                    if (!strength.noRepeat) hints.push('avoid 4+ repeated chars');
                    if (!strength.notCommon) hints.push('avoid common password');
                    if (!strength.noPersonal) hints.push('avoid using your name/email');
                    alertBox.textContent = `Password is too weak. Missing: ${hints.join(', ')}.`;
                    alertBox.style.display = 'block';
                    return;
                }

                fetch(`${API_URL}/signup`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name, email, password })
                })
                    .then(res => res.json())
                    .then(data => {
                        alertBox.className = data.success ? 'alert alert-success p-1 small' : 'alert alert-danger p-1 small';
                        alertBox.textContent = data.message;
                        alertBox.style.display = 'block';
                    });
            });
        }
    }

    function handleGoogleResponse(response) {
        fetch(`${API_URL}/google-login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ credential: response.credential })
        })
            .then(res => res.json())
            .then(async data => {
                if (data.success) {
                    localStorage.setItem('currentUser', JSON.stringify(data.user));
                    localStorage.setItem('authToken', data.token);
                    await mergeLocalCartOnLogin();
                    renderUserProfile();
                } else {
                    const alertBox = document.getElementById('alert-msg');
                    if (alertBox) {
                        alertBox.textContent = data.message || 'Google Sign-In failed.';
                        alertBox.style.display = 'block';
                    }
                }
            })
            .catch(error => console.error('Google login fetch error:', error));
    }

    async function showMyOrders() {
        const token = localStorage.getItem('authToken');
        if (!token) return;

        userProfileContent.innerHTML = `<div class="text-center p-3"><div class="spinner-border spinner-border-sm"></div></div>`;

        try {
            const response = await fetch(`${API_URL}/orders`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const data = await response.json();

            if (data.success) {
                let ordersHtml = `
                <div class="d-flex justify-content-between align-items-center mb-3">
                    <h6 class="m-0">My Orders</h6>
                    <button id="back-to-profile-btn" class="btn btn-sm btn-outline-secondary">&larr; Back</button>
                </div>
            `;
                if (data.orders.length === 0) {
                    ordersHtml += `<p class="text-center text-muted small">You have no past orders.</p>`;
                } else {
                    ordersHtml += `<div style="max-height: 400px; overflow-y: auto;">`;
                    data.orders.forEach(order => {
                        const itemsSummary = (order.products || [])
                            .map(item => `${escapeHtml(item.name)} × ${item.quantity}`)
                            .join(', ');
                        const orderDate = order.created_at || order.createdAt;
                        const total = order.total_amount !== undefined ? order.total_amount : order.totalAmount;
                        const ref = order.transaction_ref || order.transactionRef;
                        ordersHtml += `
                        <div class="card mb-2">
                            <div class="card-body p-2">
                                <div class="d-flex justify-content-between align-items-center mb-1">
                                    <strong class="small">Order #${Number(order.id) || ''}</strong>
                                    <span class="badge badge-info">${escapeHtml(order.status || 'completed')}</span>
                                </div>
                                ${itemsSummary ? `<p class="card-text small text-muted mb-1">${itemsSummary}</p>` : ''}
                                ${order.delivery_location ? `<p class="card-text small m-0"><strong>Delivery:</strong> ${escapeHtml(order.delivery_location)}</p>` : ''}
                                <p class="card-text small m-0"><strong>Date:</strong> ${new Date(orderDate).toLocaleDateString()}</p>
                                <p class="card-text small m-0"><strong>Total:</strong> GH₵${Number(total).toFixed(2)}</p>
                                <p class="card-text small m-0"><strong>Ref:</strong> ${escapeHtml(ref)}</p>
                            </div>
                        </div>`;
                    });
                    ordersHtml += `</div>`;
                }
                userProfileContent.innerHTML = ordersHtml;
                document.getElementById('back-to-profile-btn').addEventListener('click', renderUserProfile);
            }
        } catch (error) {
            userProfileContent.innerHTML = `<p class="text-danger small text-center p-2">Failed to load orders.</p>`;
        }
    }

    renderUserProfile();
    if (localStorage.getItem('authToken')) {
        fetchServerCart();
    }
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && localStorage.getItem('authToken')) {
            fetchServerCart();
        }
    });
    window.addEventListener('focus', () => {
        if (localStorage.getItem('authToken')) {
            fetchServerCart();
        }
    });
});
