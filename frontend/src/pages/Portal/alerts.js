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

// Results show as a small card in the top-right corner and never block the page. They sit on the body, not in the
// open dialog, because the dialog usually closes right after a save.
function showToast(options) {
  Swal.fire({
    toast: true,
    position: 'top-end',
    target: document.body,
    showConfirmButton: false,
    showCloseButton: true,
    timerProgressBar: true,
    didOpen: (toast) => {
      toast.addEventListener('mouseenter', Swal.stopTimer);
      toast.addEventListener('mouseleave', Swal.resumeTimer);
    },
    ...options,
  });
}

export function successAlert(title, text) {
  showToast({ title, text, icon: 'success', timer: 3000 });
}

export function errorAlert(message) {
  // Errors stay longer so there is time to read them.
  showToast({ title: 'Action could not be completed', text: message || 'Please try again.', icon: 'error', timer: 8000 });
}
