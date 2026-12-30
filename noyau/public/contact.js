const form = document.getElementById('contactForm');
const msg = document.getElementById('msg');

function show(text, type = 'error') {
  msg.textContent = text;
  msg.className = text ? `msg ${type}` : 'msg';
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  show('');
  try {
    const res = await fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Erreur.');
    form.reset();
    show('Message envoyé. Nous vous répondrons par e-mail.', 'ok');
  } catch (err) {
    show(err.message);
  }
  button.disabled = false;
});
