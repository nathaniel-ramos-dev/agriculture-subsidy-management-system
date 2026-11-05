import { confirmAction } from './alerts.js';

/**
 * Any submit button marked with data-confirm asks before the form is sent.
 * Example:
 *   <button type="submit" data-confirm
 *           data-confirm-title="Archive this program?"
 *           data-confirm-text="Farmers will no longer see it.">
 */
export function initConfirmations() {
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-confirm]');
    if (!trigger) return;

    const form = trigger.form;
    if (!form) return;

    event.preventDefault();

    confirmAction({
      title: trigger.dataset.confirmTitle || 'Are you sure?',
      text: trigger.dataset.confirmText || '',
      confirmButtonText: trigger.dataset.confirmOk || 'Yes, continue',
      icon: trigger.dataset.confirmIcon || 'question',
      danger: trigger.dataset.confirmDanger === 'true',
    }).then((result) => {
      if (result.isConfirmed) {
        form.requestSubmit(trigger);
      }
    });
  });
}
