document.addEventListener('DOMContentLoaded', () => {
    const params = new URLSearchParams(window.location.search);
    const reference = params.get('reference') || params.get('trxref');

    if (!reference) {
        document.getElementById('loading-view').style.display = 'none';
        document.getElementById('error-view').style.display = 'block';
        return;
    }

    const token = localStorage.getItem('authToken');
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    fetch('/api/verify-payment', {
        method: 'POST',
        headers,
        body: JSON.stringify({ reference })
    }).then(res => res.json()).then(data => {
        document.getElementById('loading-view').style.display = 'none';
        if (data.success) {
            localStorage.removeItem('shoppingCart');
            document.getElementById('success-view').style.display = 'block';
        } else {
            if (data.message) {
                document.getElementById('error-message').textContent = data.message;
            }
            document.getElementById('error-view').style.display = 'block';
        }
    }).catch(() => {
        document.getElementById('loading-view').style.display = 'none';
        document.getElementById('error-view').style.display = 'block';
    });
});
