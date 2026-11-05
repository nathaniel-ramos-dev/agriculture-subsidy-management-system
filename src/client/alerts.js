import Swal from 'sweetalert2';

const GREEN = '#166534';
const GREY = '#4b5563';

const base = {
  confirmButtonColor: GREEN,
  cancelButtonColor: GREY,
  confirmButtonText: 'Yes, continue',
  cancelButtonText: 'Cancel',
  reverseButtons: true,
  focusCancel: true,
  buttonsStyling: true,
};

export function successToast(message) {
  return Swal.fire({
    toast: true,
    position: 'top-end',
    icon: 'success',
    title: message,
    showConfirmButton: false,
    timer: 4500,
    timerProgressBar: true,
    didOpen: (toast) => {
      toast.addEventListener('mouseenter', Swal.stopTimer);
      toast.addEventListener('mouseleave', Swal.resumeTimer);
    },
  });
}

export function errorAlert(message) {
  return Swal.fire({
    ...base,
    icon: 'error',
    title: 'Please check this',
    text: message,
    confirmButtonText: 'OK',
    showCancelButton: false,
    focusCancel: false,
  });
}

export function confirmAction({
  title,
  text,
  confirmButtonText = 'Yes, continue',
  icon = 'question',
  danger = false,
}) {
  return Swal.fire({
    ...base,
    icon,
    title,
    text,
    confirmButtonText,
    showCancelButton: true,
    confirmButtonColor: danger ? '#b91c1c' : GREEN,
    focusCancel: true,
  });
}
