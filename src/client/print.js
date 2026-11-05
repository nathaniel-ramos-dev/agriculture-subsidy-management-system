/**
 * Any button marked with data-print opens the browser's print dialog.
 * The print stylesheet hides navigation, filters and buttons.
 */
export function initPrint() {
  for (const button of document.querySelectorAll('[data-print]')) {
    button.addEventListener('click', () => window.print());
  }
}
