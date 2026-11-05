import { errorAlert, successToast } from './alerts.js';

/**
 * Turns the server-rendered flash banner into an alert dialog.
 * The banner stays in the page for visitors without JavaScript.
 */
export function initFeedback() {
  const { flashType, flashMessage } = document.body.dataset;
  if (!flashType || !flashMessage) return;

  document.querySelector('[data-flash-banner]')?.classList.add('hidden');

  if (flashType === 'error') {
    errorAlert(flashMessage);
    return;
  }

  successToast(flashMessage);
}
