import Swal from 'sweetalert2';
import 'sweetalert2/dist/sweetalert2.min.css';

const confirmColor = '#102544';
const dangerColor = '#c62828';
const alertTarget = () => document.querySelector('dialog[open]') ?? document.body;

async function showAlert(options) {
  // Keep the parent dialog mounted until SweetAlert restores page scrolling.
  let finish;
  const closed = new Promise((resolve) => { finish = resolve; });
  const result = Swal.fire({ ...options, target: alertTarget(), didDestroy: finish });
  const [answer] = await Promise.all([result, closed]);
  return answer;
}

export async function confirmAction(title, text, confirmText = 'Continue') {
  const result = await showAlert({
    title,
    text,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: 'Cancel',
    confirmButtonColor: dangerColor,
    cancelButtonColor: confirmColor,
    reverseButtons: true,
    focusCancel: true,
  });
  return result.isConfirmed;
}

export function confirmDelete(name) {
  return confirmAction(`Delete ${name}?`, 'This action cannot be undone.', 'Delete');
}

export function successAlert(title, text) {
  return showAlert({
    title,
    text,
    icon: 'success',
    // Closes by itself after a second, so no click is needed. Clicking outside or pressing Escape also closes it.
    timer: 1000,
    timerProgressBar: true,
    showConfirmButton: false,
  });
}

export function errorAlert(message) {
  return showAlert({
    title: 'Action could not be completed',
    text: message || 'Please try again.',
    icon: 'error',
    confirmButtonText: 'OK',
    confirmButtonColor: confirmColor,
  });
}
