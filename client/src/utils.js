import axios from 'axios';

axios.defaults.baseURL =
  import.meta.env.VITE_API_URL || '';

export const msg = (e) => {
  const error = e.response?.data?.error;

  if (typeof error === 'string') return error;
  if (error?.message) return error.message;

  return e.response?.data?.message ||
    e.message ||
    'Cannot reach the server. Please try again.';
};

export const rupees = (p) =>
  '₹' + (Number(p || 0) / 100).toFixed(2);