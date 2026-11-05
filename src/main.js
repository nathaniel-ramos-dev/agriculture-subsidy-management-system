import './main.css';
import 'sweetalert2/dist/sweetalert2.min.css';
import { initBarangayAutocomplete } from './client/barangay-autocomplete.js';
import { initConfirmations } from './client/confirmations.js';
import { initFeedback } from './client/feedback.js';
import { initPrint } from './client/print.js';
import { initSubmitGuard } from './client/submit-guard.js';

initFeedback();
initConfirmations();
initSubmitGuard();
initPrint();
initBarangayAutocomplete();
