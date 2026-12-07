import Swal from 'sweetalert2';
import 'sweetalert2/dist/sweetalert2.min.css';

const confirmColor = '#102544';
const dangerColor = '#c62828';
const alertTarget = () => document.querySelector('dialog[open]') ?? document.body;

export async function confirmAction(title, text, confirmText = 'Continue') {
  const result = await Swal.fire({
    target: alertTarget(),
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
  return Swal.fire({
    target: alertTarget(),
    title,
    text,
    icon: 'success',
    confirmButtonText: 'OK',
    confirmButtonColor: confirmColor,
  });
}

export function errorAlert(message) {
  return Swal.fire({
    target: alertTarget(),
    title: 'Action could not be completed',
    text: message || 'Please try again.',
    icon: 'error',
    confirmButtonText: 'OK',
    confirmButtonColor: confirmColor,
  });
}
