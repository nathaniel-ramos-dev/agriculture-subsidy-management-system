/**
 * Stops a double click from sending the same form twice, and shows that the
 * form is working. The clicked button is never disabled, because some forms
 * rely on its name and value (for example the approve/reject buttons).
 */
export function initSubmitGuard() {
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;

    if (form.dataset.submitting === 'true') {
      event.preventDefault();
      return;
    }

    form.dataset.submitting = 'true';
    form.setAttribute('aria-busy', 'true');
    for (const button of form.querySelectorAll(
      'button[type="submit"], input[type="submit"]',
    )) {
      button.classList.add('opacity-60', 'pointer-events-none');
    }
  });

  // Restore the page when it comes back from the browser's back/forward cache.
  window.addEventListener('pageshow', () => {
    for (const form of document.querySelectorAll('form[data-submitting]')) {
      form.dataset.submitting = 'false';
      form.removeAttribute('aria-busy');
      for (const button of form.querySelectorAll(
        'button[type="submit"], input[type="submit"]',
      )) {
        button.classList.remove('opacity-60', 'pointer-events-none');
      }
    }
  });
}
