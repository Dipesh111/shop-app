const form = document.getElementById('login-form');
const errorEl = document.querySelector('[data-test="error"]');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorEl.hidden = true;
  const data = new FormData(form);
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: data.get('username'), password: data.get('password') }),
    });
    if (res.ok) {
      window.location.href = '/shop';
      return;
    }
    const body = await res.json().catch(() => ({}));
    errorEl.textContent = body.error || 'Login failed';
  } catch {
    errorEl.textContent = 'Network error, please try again';
  }
  errorEl.hidden = false;
});
