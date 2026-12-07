/**
 * Contact message form (#167). Submits the form rendered by
 * `renderInquiryForm` in lib/inquiry-content.ts to POST /api/inquiries as JSON.
 * Field errors are written next to each field, tied with aria-describedby, and
 * focus moves to the first invalid field; the overall result is announced
 * through the form's polite status region. The server repeats every check.
 */
(function () {
  const form = document.querySelector('[data-inquiry-form]');
  if (!form) return;
  const status = form.querySelector('.inquiry-status');
  const button = form.querySelector('button[type="submit"]');
  const fields = { name: 'inquiry-name', email: 'inquiry-email', topic: 'inquiry-topic', message: 'inquiry-message', consent: 'inquiry-consent' };

  /** Removes earlier field errors and their ARIA links. */
  function clearErrors() {
    form.querySelectorAll('.inquiry-error').forEach((node) => node.remove());
    form.querySelectorAll('[aria-invalid]').forEach((node) => { node.removeAttribute('aria-invalid'); node.removeAttribute('aria-describedby'); });
  }

  /** Shows server or browser errors beside their fields and focuses the first one. */
  function showErrors(errors) {
    let first = null;
    for (const error of errors) {
      const input = document.getElementById(fields[error.field] || '');
      if (!input) continue;
      const note = document.createElement('p');
      note.className = 'inquiry-error';
      note.id = input.id + '-error';
      note.textContent = error.message;
      input.parentElement.appendChild(note);
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', note.id);
      first = first || input;
    }
    if (first) first.focus();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors();
    const data = new FormData(form);
    const body = {
      name: data.get('name') || '', email: data.get('email') || '', topic: data.get('topic') || '',
      message: data.get('message') || '', consent: form.querySelector('#inquiry-consent').checked,
      website: data.get('website') || '', turnstileToken: data.get('cf-turnstile-response') || '',
    };
    button.disabled = true;
    status.textContent = 'Sending…';
    try {
      const response = await fetch(form.dataset.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => ({}));
      if (response.ok) {
        form.reset();
        status.textContent = result.message || 'Thanks, your message was sent.';
      } else {
        status.textContent = result.error || 'Your message could not be sent. Please use Email Diamond instead.';
        if (Array.isArray(result.errors)) showErrors(result.errors);
      }
    } catch {
      status.textContent = 'Your message could not be sent. Check your connection, or use Email Diamond instead.';
    } finally {
      button.disabled = false;
      if (window.turnstile) window.turnstile.reset();
    }
  });
})();
